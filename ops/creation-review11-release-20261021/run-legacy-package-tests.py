"""Validate v4 assembly from held public source and cached fixed Git blobs; no network."""
import ast
import base64
import contextlib
import copy
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
REPO = Path('C:/Users/pp/Documents/Codex/ido-claude-full-20261013')
OPS = REPO / 'ops/creation-review11-release-20261021'
FIXED = HERE.parent / 'release11-database/process-entry-public-fixture'
TOOL = '1' * 40
V3 = REPO / 'deliverables/creation-review11-release-20261021-process-observation-v3/creation-review11-process-observation-v3.py'
V3_PIN = (370389, 'f828a769f538835aa08c5e99f4cbfd3fe08a85591bec06c40e885ce278c35fb7')


def pin(raw):
    return {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}


def assigned(raw, key):
    values = [ast.literal_eval(n.value) for n in ast.parse(raw).body
              if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == key for t in n.targets)]
    assert len(values) == 1
    return values[0]


def pure_entry(raw):
    body = [n for n in ast.parse(raw).body if isinstance(n, ast.FunctionDef)
            and n.name in ('require', 'held_sources')]
    assert len(body) == 2
    ns = {'base64': base64, 'hashlib': hashlib}
    exec(compile(ast.Module(body=body, type_ignores=[]), 'actual-entry-held-sources', 'exec'), ns)
    return ns


class PackageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        path = HERE / 'prepare-process-observation-v4.py'
        spec = importlib.util.spec_from_file_location('prepare_v4', path)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)
        m = cls.m
        cls.held = {}
        for name in (*m.OWN, path.name):
            source = HERE / name if (HERE / name).is_file() else OPS / name
            cls.held[m.HERE + name] = source.read_bytes()
        cls.fixed = {(m.BASE_COMMIT, m.BASE_PATH): (FIXED / m.BASE_COMMIT / m.BASE_PATH).read_bytes()}
        for name in ('release-database-gates.py', 'rollback-zone-compatibility.mjs', *m.COMPONENTS):
            if name in m.TOOL_SOURCES:
                continue
            rel = m.HERE + name
            cls.fixed[m.COMPONENT, rel] = (FIXED / m.COMPONENT / rel).read_bytes()
        for commit in (m.OLD, m.NEW):
            for name in ('app/composition/zones.py', 'app/composition/render.py', 'app/schemas/composition.py'):
                rel = 'ido-ai-engine/backend/' + name
                cls.fixed[commit, rel] = (FIXED / commit / rel).read_bytes()
        cls.script, cls.manifest, cls.pack = m.assemble(TOOL, cls.reader)
        cls.entry = pure_entry(cls.script)
        v3 = V3.read_bytes()
        assert (len(v3), pin(v3)['sha256']) == V3_PIN
        cls.old_pack = assigned(v3, 'PACK')

    @classmethod
    def reader(cls, commit, path):
        if commit == TOOL and path in cls.held:
            return cls.held[path]
        if (commit, path) in cls.fixed:
            return cls.fixed[commit, path]
        raise AssertionError('PUBLIC_SOURCE_OUTSIDE_ALLOWLIST')

    def test_all_nineteen_source_pins_are_exact_and_thirteen_worker_paths_are_explicit(self):
        m, pack = self.m, self.pack
        self.assertEqual(m.assemble(TOOL, self.reader), (self.script, self.manifest, pack))
        self.assertEqual(pack['format'], 'ido-review11-process-package-v2')
        self.assertEqual(len(pack['files']), 19)
        self.assertEqual(len(pack['workerPaths']), 13)
        self.assertEqual(set(pack['workerPaths']), set(self.old_pack['workerPaths']))
        self.assertNotIn('binding-order-observation.py', pack['workerPaths'].values())
        self.assertEqual(assigned(self.script, 'PACK'), pack)
        for key, value in pack['files'].items():
            commit, path = value['source'].split(':', 1)
            raw = self.reader(commit, path)
            self.assertEqual(raw, base64.b64decode(value['data'], validate=True))
            self.assertEqual(pin(raw), {k: value[k] for k in ('bytes', 'sha256')})
            self.assertEqual(self.manifest['sources'][key], {k: v for k, v in value.items() if k != 'data'})
        self.assertEqual(self.manifest['script'], dict(filename=m.FILENAME, **pin(self.script)))

    def test_revision_mapping_and_unchanged_files_match_the_delivered_v3(self):
        files, old = self.pack['files'], self.old_pack['files']
        self.assertEqual(set(files), set(old) | {'binding-order-observation.py'})
        changed = {'compatibility-composition-paths.py', 'process-scan-worker.py'}
        for key in old:
            raw, before = (base64.b64decode(item[key]['data'], validate=True) for item in (files, old))
            if key in changed:
                self.assertNotEqual(raw, before)
            else:
                self.assertEqual(raw, before, key)
        self.assertEqual(files['compatibility-composition-paths.py']['source'], TOOL + ':' + self.m.HERE + 'compatibility-composition-paths-v2.py')
        self.assertEqual(files['process-scan-worker.py']['source'], TOOL + ':' + self.m.HERE + 'process-scan-worker-v4.py')
        for name in ('compatibility-zone-paths.py', 'rollback-composition-compatibility.py'):
            self.assertEqual(files[name]['source'].split(':')[0], self.m.COMPONENT)
        self.assertEqual(len(self.fixed), 11)

    def test_worker_only_component_pin_changes_no_executable_logic_changes(self):
        before = ast.parse(base64.b64decode(self.old_pack['files']['process-scan-worker.py']['data']))
        after = ast.parse(self.held[self.m.HERE + 'process-scan-worker-v4.py'])
        def without_pin(tree):
            tree.body = [n for n in tree.body if not (isinstance(n, ast.Assign)
                         and any(isinstance(t, ast.Name) and t.id == 'COMPONENT_PINS' for t in n.targets))]
            return ast.dump(tree, include_attributes=False)
        self.assertEqual(without_pin(before), without_pin(after))
        worker = self.held[self.m.HERE + 'process-scan-worker-v4.py']
        exact = assigned(worker, 'COMPONENT_PINS')
        for key, expected in exact.items():
            item = self.pack['files'][key]
            self.assertEqual(expected, (item['bytes'], item['sha256']))

    def test_cross_revision_worker_projector_and_aggregate_mix_are_refused_before_export(self):
        for name, key in (
            ('compatibility-composition-paths-v2.py', 'compatibility-composition-paths.py'),
            ('process-scan-worker-v4.py', 'process-scan-worker.py'),
            ('compatibility-process-scan.py', 'compatibility-process-scan.py'),
        ):
            def mixed(commit, path):
                raw = self.reader(commit, path)
                if commit == TOOL and path == self.m.HERE + name:
                    raw = base64.b64decode(self.old_pack['files'][key]['data'])
                    if key == 'compatibility-process-scan.py':
                        raw += b'\n'
                return raw
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, 'WORKER_COMPONENT_PINS'):
                self.m.assemble(TOOL, mixed)

    def test_tool_reread_stability_covers_every_held_pack_source(self):
        for name in self.m.TOOL_SOURCES.values():
            calls = 0
            def changed(commit, path):
                nonlocal calls
                raw = self.reader(commit, path)
                if commit == TOOL and path == self.m.HERE + name:
                    calls += 1
                    if calls == 2:
                        return raw + b'\n'
                return raw
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, 'SOURCE_STABLE'):
                self.m.assemble(TOOL, changed)

    def test_held_sources_reject_hash_size_missing_extra_format_and_old_package(self):
        actual = self.entry['held_sources'](self.pack)
        self.assertEqual(len(actual), 19)
        for mutation in ('hash', 'size', 'missing', 'extra', 'format', 'v3'):
            value = copy.deepcopy(self.pack)
            if mutation == 'hash':
                item = value['files']['compatibility-composition-paths.py']
                raw = base64.b64decode(item['data'])
                item['data'] = base64.b64encode(raw[:-1] + b' ').decode()
            elif mutation == 'size':
                value['files']['binding-order-observation.py']['bytes'] += 1
            elif mutation == 'missing':
                del value['files']['binding-order-observation.py']
            elif mutation == 'extra':
                value['files']['extra.py'] = value['files']['base-v2.py']
            elif mutation == 'format':
                value['format'] = 'ido-review11-process-package-v1'
            else:
                value = self.old_pack
            with self.subTest(mutation=mutation), self.assertRaisesRegex(ValueError, 'PACKAGE_CHANGED'):
                self.entry['held_sources'](value)

    def test_fixed_base_pin_and_invalid_tool_commit_refuse(self):
        for commit in ('', 'main', '1' * 39, '../outside', 'A' * 40):
            with self.subTest(commit=commit), patch.object(self, 'reader') as reader:
                with self.assertRaisesRegex(ValueError, 'COMMIT'):
                    self.m.assemble(commit, reader)
                reader.assert_not_called()
        def changed(commit, path):
            raw = self.reader(commit, path)
            return raw[:-1] + b' ' if (commit, path) == (self.m.BASE_COMMIT, self.m.BASE_PATH) else raw
        with self.assertRaisesRegex(ValueError, 'BASE'):
            self.m.assemble(TOOL, changed)

    def test_transport_exact_worker_pins_and_scope_unchanged(self):
        ns = {'__name__': 'verified_transport'}
        raw = self.held[self.m.HERE + 'process-worker-transport.py']
        exec(compile(raw, 'verified-transport', 'exec'), ns)
        sources = self.entry['held_sources'](self.pack)
        bundle = {path: sources[key] for path, key in self.pack['workerPaths'].items()}
        self.assertEqual(set(bundle), ns['PYTHON_PATHS'] | ns['NODE_PATHS'])
        self.assertIsNone(ns['SOURCE_PINS'])
        ns['SOURCE_PINS'] = {path: pin(raw) for path, raw in bundle.items()}
        self.assertEqual(ns['WorkerTransport']({}, object(), bundle).sources, bundle)
        old_projector = base64.b64decode(self.old_pack['files']['compatibility-composition-paths.py']['data'])
        bad = dict(bundle, **{'/proof/process-components/compatibility-composition-paths.py': old_projector})
        with self.assertRaisesRegex(ValueError, 'SOURCE_HASH'):
            ns['WorkerTransport']({}, object(), bad)
        bad = dict(bundle, **{'/proof/binding-order-observation.py': sources['binding-order-observation.py']})
        with self.assertRaisesRegex(ValueError, 'SOURCE_SCOPE'):
            ns['WorkerTransport']({}, object(), bad)

    def test_launcher_checks_same_bytes_before_exec_and_needs_only_v4_upload(self):
        command = self.m.command(self.script).decode()
        body = command.split('\n', 2)[2].rsplit('IDO_REVIEW11_PROCESS_CHECK_V4', 1)[0]
        self.assertNotIn('diagnostic-v1', command)
        self.assertNotIn('process-observation-v3', command)
        self.assertIn(pin(self.script)['sha256'], body)
        real_open = os.open
        with tempfile.TemporaryDirectory(prefix='v4-launcher-', dir=HERE) as folder:
            source = Path(folder) / 'script.py'
            events = []
            def opened(path, flags):
                self.assertEqual(path, '/home/ecs-user/' + self.m.FILENAME)
                return real_open(source, flags)
            def executed(code, ns):
                self.assertEqual(ns, {'__name__': '__main__'})
                events.append(code)
            for raw, error in ((self.script, None), (self.script[:-1] + b' ', 'UPLOAD_CHANGED'), (self.script + b' ', 'UPLOAD_FILE')):
                source.write_bytes(raw)
                with patch.object(os, 'open', side_effect=opened), \
                     patch.object(os, 'O_NOFOLLOW', getattr(os, 'O_NOFOLLOW', 0), create=True), \
                     patch.object(os, 'O_NONBLOCK', getattr(os, 'O_NONBLOCK', 0), create=True), \
                     patch.object(os, 'O_CLOEXEC', getattr(os, 'O_CLOEXEC', 0), create=True):
                    if error:
                        with self.assertRaisesRegex(SystemExit, error):
                            exec(compile(body, 'launch', 'exec'), {'exec': executed})
                    else:
                        exec(compile(body, 'launch', 'exec'), {'exec': executed})
            self.assertEqual(len(events), 1)

    def test_marker_guard_manifest_and_scope_do_not_claim_release_or_reference_integrity(self):
        self.assertFalse(self.manifest['referenceIntegrityVerified'])
        for key in ('rolloutReady', 'serverExecuted'):
            self.assertFalse(self.manifest[key])
        for key in ('databaseWrites', 'paidCalls', 'mobileBuilds'):
            self.assertEqual(self.manifest[key], 0)
        for raw in (b'PACK = {}\n', b'PACK = None\nPACK = None\n', b'NOT_PACK = None\n'):
            with self.assertRaisesRegex(ValueError, 'ENTRY_MARKER'):
                self.m.seal(raw, self.pack)

    def test_main_requires_its_committed_source_and_does_not_overwrite_delivery(self):
        m = self.m
        actual = m.assemble
        with tempfile.TemporaryDirectory(prefix='v4-export-', dir=HERE) as folder:
            target = Path(folder) / 'delivery'
            with patch.object(sys, 'argv', [m.__file__, TOOL, str(target)]), \
                 patch.object(m, 'blob', side_effect=self.reader), \
                 patch.object(m, 'assemble', side_effect=lambda tool: actual(tool, self.reader)), \
                 contextlib.redirect_stdout(io.StringIO()):
                m.main()
                before = {p.name: p.read_bytes() for p in target.iterdir()}
                manifest = json.loads(before['manifest.json'])
                self.assertEqual(manifest['script']['sha256'], pin(before[m.FILENAME])['sha256'])
                self.assertEqual(manifest['command']['sha256'], pin(before['01检查现有设计.txt'])['sha256'])
                with self.assertRaisesRegex(ValueError, 'OUTPUT_EXISTS'):
                    m.main()
                self.assertEqual(before, {p.name: p.read_bytes() for p in target.iterdir()})
            with patch.object(sys, 'argv', [m.__file__, TOOL, str(Path(folder) / 'other')]), \
                 patch.object(m, 'blob', return_value=b'changed'):
                with self.assertRaisesRegex(ValueError, 'NOT_COMMITTED'):
                    m.main()


def main():
    sources_before = {p.name: pin(p.read_bytes()) for p in HERE.glob('*.py')}
    log = io.StringIO()
    result = unittest.TextTestRunner(stream=log, verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(PackageTests))
    unchanged = all(pin((HERE / name).read_bytes()) == value for name, value in sources_before.items())
    report = {'status': 'passed' if result.wasSuccessful() and unchanged else 'failed',
              'testsRun': result.testsRun, 'failures': len(result.failures), 'errors': len(result.errors),
              'skipped': len(result.skipped), 'candidateSourcesUnchanged': unchanged,
              'sourcePins': sources_before, 'serverAccessed': False, 'networkAccessed': False,
              'databaseAccessed': False, 'containersStarted': 0,
              'fixedPublicFixturesOnly': True, 'syntheticToolCommit': TOOL,
              'realCommittedExportPerformed': False, 'rolloutReady': False}
    if hasattr(PackageTests, 'script'):
        report.update(assembledScript=pin(PackageTests.script), packFiles=len(PackageTests.pack['files']),
                      workerPaths=len(PackageTests.pack['workerPaths']),
                      sealedSourcePins=PackageTests.manifest['sources'])
    if result.wasSuccessful() and unchanged:
        (HERE / 'assembled-process-v4.py').write_bytes(PackageTests.script)
        (HERE / 'assembled-manifest.json').write_bytes(PackageTests.m.canonical(PackageTests.manifest) + b'\n')
    else:
        report['testLog'] = log.getvalue()
        print(log.getvalue())
    (HERE / 'local-legacy-package-validation.json').write_text(json.dumps(report, indent=2, sort_keys=True) + '\n', encoding='utf-8')
    print(json.dumps({k: report[k] for k in ('status', 'testsRun', 'failures', 'errors', 'skipped')}, indent=2))
    return 0 if report['status'] == 'passed' else 1


if __name__ == '__main__':
    raise SystemExit(main())
