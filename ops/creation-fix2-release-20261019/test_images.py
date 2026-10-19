"""Offline tests for the creation-fix-2 release image build (engine only). Never run on the deployment host."""
import copy
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, HERE / file)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


B = load('creation_fix2_builder', 'build-images.py')
P = load('creation_fix2_prepare', 'prepare-images.py')
COMMIT = subprocess.check_output(['git', 'log', '-1', '--format=%H', '--', 'ops/creation-fix2-release-20261019/prepare-images.py'], cwd=ROOT).decode().strip()
AGENT_NEW = 'sha256:' + 'b' * 64
DELIVERABLE = ROOT / 'deliverables/creation-fix2-release-20261019-images-v1'


class FakeDocker:
    """Answers only the exact calls build() makes; any other call fails the test."""
    def __init__(self, inputs, agent_parent_proof=None, live=None):
        self.inputs, self.calls, self.built = inputs, [], []
        base = dict(Id=B.AGENT_PARENT, Os='linux', Architecture='amd64', RootFS=dict(Layers=['l1']), Config=dict(User='1000:1000', Labels={'p': '1'}))
        successor = copy.deepcopy(base); successor['Id'] = AGENT_NEW; successor['RootFS']['Layers'].append('l2')
        successor['Config']['Labels'] = {**successor['Config']['Labels'], **inputs['agent']['labels']}
        self.images = {B.AGENT_PARENT: base, AGENT_NEW: successor}
        self.agent_parent_proof = agent_parent_proof or B.AGENT_PARENT_PROOF
        self.live = live or {'api': B.API_LIVE, 'agent': B.AGENT_PARENT}

    def __call__(self, *args, timeout=60):
        self.calls.append(args)
        if args[:3] == ('inspect', '--type', 'container'):
            role = args[-1].rsplit('-', 1)[1]
            return json.dumps(dict(image=self.live[role], running=True, deployment=B.DEPLOYMENT, role=role)).encode()
        if args[:2] == ('image', 'inspect'):
            name = B.AGENT_PARENT if args[2] == self.inputs['agent']['parentAlias'] else args[2]
            return json.dumps([self.images[name]]).encode()
        if args[:2] in (('image', 'ls'), ('image', 'tag')): return b''
        if args[0] == 'build':
            self.built.append(Path(args[args.index('--file') + 1]).parent.name)
            Path(args[args.index('--iidfile') + 1]).write_text(AGENT_NEW); return b''
        if args[0] == 'run':
            if B.AGENT_PARENT in args and '/app/verify-creation-fix-agent.py' in args: return json.dumps(self.agent_parent_proof).encode()
            if AGENT_NEW in args and '/app/verify-creation-fix2-agent.py' in args:
                return json.dumps(dict(sourceCommit=self.inputs['sourceCommit'], **B.AGENT_PROOF_KEYS)).encode()
        raise AssertionError(args)


class CreationFix2ImageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files, cls.agent_scope = P.assemble(COMMIT)
        cls.inputs = json.loads(cls.files['inputs.json'])

    def setUp(self):
        self.work = Path(tempfile.mkdtemp())
        self.context = self.work / 'context'
        for name, raw in self.files.items():
            path = self.context / name; path.parent.mkdir(parents=True, exist_ok=True); path.write_bytes(raw)
        self.expected = P.sha(self.files['inputs.json'])
        runtime = dict(directory=str(B.BEFORE), manifestSha256=B.RUNTIME_MANIFEST, templateSha256=B.RUNTIME_TEMPLATE, verifiedFiles=100)
        for patcher in (patch.object(B, 'public_runtime', return_value=runtime), patch.object(B.sys, 'platform', 'linux'),
                        patch.object(B.os, 'geteuid', lambda: 0, create=True), patch.object(B.socket, 'gethostname', return_value='ido-staging-app-01'),
                        # Linux-only on the host; the receipt mode is not under test here.
                        patch.object(B.os, 'fchmod', getattr(B.os, 'fchmod', lambda fd, mode: None), create=True)):
            patcher.start(); self.addCleanup(patcher.stop)

    def run_build(self, docker):
        with patch.object(B, 'docker', docker):
            return B.build(self.context, self.expected, self.work / 'receipt.json')

    def test_scope_is_exactly_the_four_fix_files(self):
        files = self.agent_scope['files']
        self.assertEqual(sorted(files), sorted(P.REPLACED))
        self.assertTrue(all(len(pins['parent']) == 2 and pins['successor'] not in pins['parent'] for pins in files.values()))
        self.assertEqual(sorted(n for n in self.files if n.startswith('agent/payload/')), sorted('agent/payload/' + n for n in P.REPLACED))
        self.assertNotIn('api', self.inputs)  # The API image is not built here.
        docker = self.files['agent/Dockerfile'].decode()
        # The parent check runs before any engine file is replaced.
        self.assertLess(docker.index('verify-creation-fix2-agent.py parent'), docker.index('COPY --chown=1000:1000 payload/app/'))

    def test_builds_only_the_engine_and_writes_a_receipt_without_touching_services(self):
        docker = FakeDocker(self.inputs)
        result = self.run_build(docker)
        self.assertEqual(result['status'], 'creation-fix2-images-built-not-deployed')
        self.assertEqual((result['agentImage'], result['apiLiveImage'], result['servicesChanged']), (AGENT_NEW, B.API_LIVE, False))
        self.assertEqual(docker.built, ['agent'])
        self.assertTrue((self.work / 'receipt.json').is_file())
        self.assertFalse(any(call[0] in ('stop', 'rm', 'start', 'restart', 'compose', 'push') for call in docker.calls))

    def test_refuses_a_changed_live_service_or_parent_proof(self):
        for docker, code in ((FakeDocker(self.inputs, live={'api': 'sha256:' + 'c' * 64, 'agent': B.AGENT_PARENT}), 'CREATION_FIX2_LIVE_API_CHANGED'),
                             (FakeDocker(self.inputs, live={'api': B.API_LIVE, 'agent': 'sha256:' + 'c' * 64}), 'CREATION_FIX2_LIVE_AGENT_CHANGED'),
                             (FakeDocker(self.inputs, agent_parent_proof={**B.AGENT_PARENT_PROOF, 'files': 10}), 'CREATION_FIX2_AGENT_PARENT_PROOF')):
            with self.subTest(code=code), self.assertRaisesRegex(ValueError, code):
                self.run_build(docker)
            self.assertFalse(docker.built)
        self.assertFalse((self.work / 'receipt.json').exists())

    def test_refuses_changed_context_and_existing_receipt(self):
        target = 'agent/payload/app/schemas/tasks.py'
        (self.context / target).write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError, 'CREATION_FIX2_CONTEXT_CHANGED'):
            self.run_build(FakeDocker(self.inputs))
        (self.context / target).write_bytes(self.files[target])
        (self.work / 'receipt.json').write_text('{}')
        with self.assertRaisesRegex(ValueError, 'CREATION_FIX2_RECEIPT_ALREADY_EXISTS'):
            self.run_build(FakeDocker(self.inputs))

    @unittest.skipUnless(DELIVERABLE.is_dir(), 'package not exported yet')
    def test_exported_archive_matches_the_sealed_context(self):
        packed = (DELIVERABLE / P.FILENAME).read_bytes()
        with tarfile.open(fileobj=io.BytesIO(packed), mode='r:gz') as archive:
            members = {m.name: archive.extractfile(m).read() for m in archive.getmembers()}
        self.assertEqual({n.removeprefix('context/'): b for n, b in members.items() if n.startswith('context/')}, self.files)
        self.assertEqual(members['build-images.py'], (HERE / 'build-images.py').read_bytes())


class EngineOverlayVerifierTests(unittest.TestCase):
    """Runs the sealed in-image verifier against the live engine source (aa70dd36) and against the successor tree."""

    def run_verifier(self, tree, mode):
        files, _ = P.assemble(COMMIT)
        verifier = files['agent/verify-creation-fix2-agent.py']
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / 'app'
            for name, raw in tree.items():
                path = root / name; path.parent.mkdir(parents=True, exist_ok=True); path.write_bytes(raw)
            (root / 'verify.py').write_bytes(verifier.replace(b"ROOT = Path('/app')", ("ROOT = Path(" + repr(str(root)) + ")").encode()))
            return subprocess.run([sys.executable, '-I', '-B', str(root / 'verify.py'), mode], capture_output=True, timeout=300)

    def test_parent_and_successor_modes(self):
        for mode in ('parent', 'successor'):
            with self.subTest(mode=mode):
                result = self.run_verifier(engine_tree(mode), mode)
                if mode == 'successor' and result.returncode and b'No module named' in result.stderr:
                    self.skipTest('engine dependencies are not installed here; run in the engine test image')
                self.assertEqual(result.returncode, 0, result.stderr.decode()[-2000:])
                status = json.loads(result.stdout.decode().strip().splitlines()[-1])['status']
                self.assertEqual(status, 'creation-fix2-agent-parent-verified' if mode == 'parent' else 'creation-fix2-agent-source-verified')

    def test_a_parent_that_already_differs_is_refused(self):
        tree = {**engine_tree('parent'), 'app/schemas/tasks.py': b'x'}
        self.assertIn(b'CREATION_FIX2_AGENT_PARENT_CHANGED', self.run_verifier(tree, 'parent').stderr)


def engine_tree(kind):
    """The live engine source (aa70dd36), or it plus the overlay."""
    commit = P.AGENT_PARENT_COMMIT if kind == 'parent' else COMMIT
    names = [n for n in subprocess.check_output(['git', 'ls-tree', '-r', '--name-only', commit, '--', P.ENGINE + 'app/'], cwd=ROOT).decode().split('\n') if n]
    return {n.removeprefix(P.ENGINE): subprocess.check_output(['git', 'show', commit + ':' + n], cwd=ROOT) for n in names}


if __name__ == '__main__':
    unittest.main(verbosity=2)
