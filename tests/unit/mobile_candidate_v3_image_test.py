"""Negative archive boundaries are tested without Docker or network access."""
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('candidate_v3', Path(__file__).resolve().parents[2] / 'scripts/build-mobile-candidate-v3.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class ArchiveBoundary(unittest.TestCase):
    def test_only_runtime_roots(self):
        for name in ['server/api/app-api.mjs', 'tests/contract/api.test.mjs', 'ops/staging/app-gateway/package.runtime.json']:
            self.assertEqual(module.safe_path(name), name)

    def test_escape_and_unreviewed_inputs_fail(self):
        for name in ['../server/a', '/server/a', 'server/../.env', 'server/./a', 'server//a', 'server/a:stream',
                     'server\\a', '.env', 'node_modules/a', 'ops/staging/app-gateway/.env', 'tests/unit/a']:
            with self.subTest(name=name), self.assertRaises(ValueError):
                module.safe_path(name)

    def test_no_ambient_credentials(self):
        self.assertFalse(any(k.upper().endswith(('TOKEN', 'SECRET', 'PASSWORD', 'DATABASE_URL')) for k in module.ENV))

    def test_real_git_skip_worktree_and_replace_cannot_rewrite_source_pin(self):
        with tempfile.TemporaryDirectory(prefix='ido-a4-git-') as temporary:
            parent = Path(temporary).resolve()
            self.assertEqual(parent.parent, Path(tempfile.gettempdir()).resolve())
            source = parent / 'source'
            source.mkdir()
            def git(*args):
                return subprocess.check_output(['git', '-c', 'user.name=A4 Synthetic', '-c', 'user.email=a4@candidate.invalid', *args], cwd=source, stderr=subprocess.DEVNULL)
            git('init', '-q')
            for name in module.LOCKS:
                path = source / 'ops/staging/app-gateway' / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes((module.ROOT / 'ops/staging/app-gateway' / name).read_bytes().replace(b'\r\n', b'\n'))
            probe = source / 'server/probe.mjs'
            probe.parent.mkdir()
            probe.write_bytes(b'export const reviewed = true;\n')
            git('add', '.')
            git('commit', '-qm', 'reviewed synthetic source')
            commit = git('rev-parse', 'HEAD').decode().strip()
            def archive():
                files = [probe, *sorted((source / 'ops/staging/app-gateway').iterdir())]
                entries = []
                archive_path = parent / 'candidate-runtime-source.tar.gz'
                with tarfile.open(archive_path, 'w:gz') as tar:
                    for path in files:
                        content = path.read_bytes(); name = path.relative_to(source).as_posix()
                        item = tarfile.TarInfo(name); item.size = len(content)
                        tar.addfile(item, io.BytesIO(content))
                        entries.append({'path': name, 'bytes': len(content), 'sha256': module.digest(content)})
                raw = archive_path.read_bytes(); sha = module.digest(raw)
                assembly = parent / 'assembly.json'
                assembly.write_text(json.dumps({'candidateCommit': commit, 'candidateDirectory': str(source), 'workingTreeDirty': False,
                    'archive': {'bytes': len(raw), 'sha256': sha, 'entries': entries}}), encoding='utf-8')
                return assembly, sha
            assembly, sha = archive()
            self.assertEqual(len(module.validate_source(assembly, commit, sha)), 4)
            git('update-index', '--skip-worktree', 'server/probe.mjs')
            probe.write_bytes(b'export const reviewed = false;\n')
            self.assertEqual(git('status', '--porcelain').strip(), b'')
            assembly, sha = archive()
            with self.assertRaisesRegex(ValueError, 'COMMIT_BLOB_MISMATCH'):
                module.validate_source(assembly, commit, sha)
            git('update-index', '--no-skip-worktree', 'server/probe.mjs')
            git('add', 'server/probe.mjs'); git('commit', '-qm', 'unreviewed synthetic replacement')
            replacement = git('rev-parse', 'HEAD').decode().strip()
            git('replace', commit, replacement)
            git('update-ref', 'HEAD', commit)
            self.assertEqual(git('status', '--porcelain').strip(), b'')
            with self.assertRaisesRegex(ValueError, 'SOURCE_DIRTY'):
                module.validate_source(assembly, commit, sha)

if __name__ == '__main__':
    unittest.main()
