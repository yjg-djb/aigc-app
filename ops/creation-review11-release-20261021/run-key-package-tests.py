"""Offline candidate packaging/regression suites, immutable public fixtures and fake host I/O."""
import contextlib
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
IMAGE = 'sha256:6ab976fc578362a3ef82eb2001dfc734687986f9ba58c180b35860b01cfa2b7c'
SUITES = ('test_prepare_process_observation', 'test_process_worker_transport',
          'test_process_scan_worker', 'test_compatibility_process_scan',
          'test_process_entry_integration', 'test_compatibility_process_integration')
DIAGNOSTIC_SHA = 'cbeb5ea3790767325284622a1d83741ecd07a0f52bb9fd0eeaa57bad9d7b7a2c'


def pin(raw):
    return {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}


def inside():
    sys.path.insert(0, '/repo/ops/review11')
    import test_prepare_process_observation as exporter_tests
    old_load = exporter_tests.load
    def fixture_load(name):
        module = old_load(name)
        if name == 'prepare-process-observation.py':
            # Read the exact previously exported Git blobs, no Git executable or network.
            module.blob = lambda commit, path: (Path('/fixed') / commit / path).read_bytes()
        return module
    exporter_tests.load = fixture_load
    suite = unittest.TestSuite(unittest.defaultTestLoader.loadTestsFromName(name) for name in SUITES)
    log = io.StringIO()
    result = unittest.TextTestRunner(stream=log, verbosity=2).run(suite)
    if not result.wasSuccessful():
        print(log.getvalue())
        raise SystemExit(1)

    import test_process_entry_integration as integration
    raw, pack = integration.package()
    assert len(pack['files']) == 18 and len(pack['workerPaths']) == 13
    for item in pack['files'].values():
        import base64
        assert pin(base64.b64decode(item['data'], validate=True)) == {k:item[k] for k in ('bytes','sha256')}
    diagnostic_raw = Path('/diagnostic.py').read_bytes()
    assert len(diagnostic_raw) == 14004 and hashlib.sha256(diagnostic_raw).hexdigest() == DIAGNOSTIC_SHA
    outcomes = []
    for case in ('success', 'node-proof', 'projection-refused'):
        entry = {'__name__': 'sealed_v3_diagnostic_test'}
        exec(compile(raw, 'sealed-v3', 'exec'), entry)
        diagnostic = {'__name__': 'held_diagnostic_test'}
        exec(compile(diagnostic_raw, 'held-diagnostic', 'exec'), diagnostic)
        host = integration.FakeHost(case)
        original_module = entry['module']
        def module(source, name):
            loaded = original_module(source, name)
            if name == 'review11_gates':
                original_load = loaded.load_base
                def load_base(held):
                    namespace = host.install(original_load(held))
                    namespace['Snapshot'] = lambda: contextlib.nullcontext(host.guard)
                    return namespace
                loaded.load_base = load_base
            elif name == 'review11_transport':
                loaded.bounded_start = host.bounded_start
            return loaded
        entry['module'] = module
        original_instrument = diagnostic['instrument']
        def instrument(value, report):
            original_instrument(value, report)
            configure = value['configure']
            def configure_fake_io(pack_value):
                namespace = configure(pack_value)
                # Install fake worker I/O after the real diagnostic adds its pipe observer.
                # Keep original entry main, source checks, classifier and receipt handling.
                sys.modules['review11_transport'].bounded_start = host.bounded_start
                return namespace
            value['configure'] = configure_fake_io
        diagnostic['instrument'] = instrument
        output = io.StringIO()
        with patch('sys.argv', ['check']), patch('socket.gethostname', return_value='ido-staging-app-01'), contextlib.redirect_stdout(output):
            returned = diagnostic['diagnose'](entry)
        text = output.getvalue()
        messages, decoder = [], json.JSONDecoder()
        while text.strip():
            text = text.lstrip()
            message, used = decoder.raw_decode(text)
            messages.append(message)
            text = text[used:]
        report = messages[-1]
        assert report['status'] == 'CLASSIFIER_DIAGNOSTIC'
        assert report['entryReturnCode'] == returned
        assert report['rolloutReady'] is False
        assert set(host.created) == set(host.removed)
        if case == 'success':
            assert returned == 0 and report['classificationReturned'] is True
            assert report['completedModes'] == ['extract-zones', 'node', 'scan']
            assert messages[0]['status'] == 'creation-review11-process-database-observed'
        elif case == 'node-proof':
            assert returned == 1 and report['classificationReturned'] is False
            assert report['phase'] == 'node'
            assert report['transportCode'] == 'REVIEW11_PROCESS_TRANSPORT_NODE_RESULT'
        else:
            assert returned == 1 and not host.created and report['classifierEntered'] is False
            assert messages[0]['code'] == 'REVIEW11_DATABASE_PROCESS_PROJECTION_REFUSED'
        outcomes.append({'case': case, 'exitCode': returned, 'created': len(host.created),
                         'removed': len(host.removed), 'phase': report['phase']})
    print(json.dumps({'status': 'passed', 'testsRun': result.testsRun + len(outcomes),
                      'unitIntegrationTests': result.testsRun, 'diagnosticIntegrationSmokes': outcomes,
                      'failures': 0, 'errors': 0, 'skipped': len(result.skipped),
                      'sealedSyntheticToolScript': pin(raw), 'packFiles': 18, 'workerPins': 13,
                      'sealedPackSourcePins': {name: {key:item[key] for key in ('bytes','sha256','source')}
                                               for name,item in pack['files'].items()},
                      'workerSourceMappings': pack['workerPaths'],
                      'testSuites': list(SUITES)}))


def outside():
    repo = Path('C:/Users/pp/Documents/Codex/ido-claude-full-20261013')
    ops = repo / 'ops/creation-review11-release-20261021'
    fixed = HERE.parent / 'release11-database/process-entry-public-fixture'
    fixtures = HERE.parent / 'release11-database/composition-fixtures'
    tree = HERE / 'package-test-tree'
    tests = tree / 'ops/review11'
    tests.mkdir(parents=True, exist_ok=True)
    sources = {}
    names = [name + '.py' for name in SUITES] + [
        'prepare-process-observation.py', 'process-observation-entry.py',
        'process-snapshot-query.py', 'process-database-observation.py',
        'process-worker-transport.py', 'process-scan-worker.py', 'process-zone-worker.mjs',
        'compatibility-process-scan.py', 'test_compatibility_composition_paths.py',
        'test_process_database_observation.py', 'test_database_observation.py',
        'database-observation.py', 'test_rollback_composition.py']
    for name in names:
        source = HERE / name if (HERE / name).exists() else ops / name
        raw = source.read_bytes()
        (tests / name).write_bytes(raw)
        sources[name] = pin(raw)
    for name in ('compatibility-composition-paths.py', 'compatibility-zone-paths.py',
                 'rollback-composition-compatibility.py'):
        raw = (fixed / '85e36d1808d62fa237be3b9f0789edabe7748bf1' / 'ops/creation-review11-release-20261021' / name).read_bytes()
        (tests / name).write_bytes(raw)
        sources[name] = pin(raw)
    base = 'deliverables/creation-review11-release-20261021-database-observation-v2/creation-review11-database-observation-v2.py'
    (tree / base).parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(fixed / '536b0369d4d9a547fa07b6100682136fcbbfd153' / base, tree / base)
    proof = HERE / 'package-test-proof'
    proof.mkdir(exist_ok=True)
    for name in ('compatibility-composition-paths.py', 'compatibility-zone-paths.py',
                 'rollback-composition-compatibility.py', 'compatibility-process-scan.py'):
        shutil.copyfile(tests / name, proof / name)
    diagnostic = HERE.parent / 'release11-capacity/diagnose-process-classifier.py'
    docker = ['C:/Program Files/Docker/Docker/resources/bin/docker.exe', '--host',
              'npipe:////./pipe/dockerDesktopLinuxEngine', 'run', '--rm', '--pull=never',
              '--network', 'none', '--read-only', '--cap-drop', 'ALL',
              '--security-opt', 'no-new-privileges', '--memory', '768m',
              '--pids-limit', '64', '--tmpfs', '/tmp:rw,nosuid,nodev,noexec,size=128m,mode=0700']
    for source, destination in ((tree, '/repo'), (fixed, '/fixed'), (fixtures, '/proof/composition-fixtures'),
                                (proof, '/proof/process-components'), (HERE / Path(__file__).name, '/runner.py'),
                                (diagnostic, '/diagnostic.py')):
        docker += ['--mount', f'type=bind,source={source},target={destination},readonly']
    docker += ['--env', 'PROCESS_ENTRY_SOURCE_FIXTURE=/fixed', '--env',
               'REVIEW11_COMPAT_FIXTURES=/proof/composition-fixtures', '--env', 'TMPDIR=/tmp',
               '--workdir', '/repo/ops/review11', '--entrypoint', 'python', IMAGE,
               '-I', '-B', '/runner.py', '--inside']
    ran = subprocess.run(docker, capture_output=True, timeout=150)
    if ran.returncode:
        print(ran.stdout.decode(errors='replace'))
        print(ran.stderr.decode(errors='replace'))
        raise SystemExit(ran.returncode)
    report = json.loads(ran.stdout)
    assert report['status'] == 'passed' and report['skipped'] == 0
    report.update(sourcePins=sources, runner=pin(Path(__file__).read_bytes()),
                  diagnostic=pin(diagnostic.read_bytes()), localPythonImage=IMAGE,
                  network='none', imagePulls=0, fixedPublicSourcesOnly=True,
                  serverAccessed=False, databaseAccessed=False, productionImagesTested=False,
                  rolloutReady=False, fakeHostAndWorkerIO=True,
                  originalCandidateAndTestFilesUnmodified=True,
                  limitations=['Synthetic tool commit reader; final committed exporter not run here.',
                               'Worker I/O is synthetic except real bounded local child pipes; real worker container run reported separately.',
                               'No production host, database rows, or production image contents are tested.'])
    for name, source_pin in sources.items():
        assert pin((tests / name).read_bytes()) == source_pin
        if (HERE / name).exists():
            assert pin((HERE / name).read_bytes()) == source_pin
    (HERE / 'local-key-package-validation.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({key: report[key] for key in ('status','testsRun','unitIntegrationTests','diagnosticIntegrationSmokes','packFiles','workerPins')}))


if __name__ == '__main__':
    inside() if '--inside' in sys.argv else outside()
