"""Sealed v4 main, real pinned Python classifiers, synthetic host/SQL/container I/O."""
import argparse
import ast
import base64
import contextlib
import copy
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
IMAGE = 'sha256:6ab976fc578362a3ef82eb2001dfc734687986f9ba58c180b35860b01cfa2b7c'
PRIVATE = 'PRIVATE_LEGACY_RECORD_ID_KEY_URL_OR_VALUE_MUST_NOT_ESCAPE'
TABLE = 'ai_designer_generations'


def pin(raw):
    return {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}


def execute(raw):
    ns = {'__name__': 'sealed_legacy_entry_test'}
    exec(compile(raw, 'held-legacy-entry', 'exec'), ns)
    return ns


def messages(text):
    output, decoder = [], json.JSONDecoder()
    while text.strip():
        text = text.lstrip()
        value, used = decoder.raw_decode(text)
        output.append(value)
        text = text[used:]
    return output


def inside():
    sys.path.insert(0, '/repo/ops/review11')
    import test_process_entry_integration as integration
    import test_compatibility_composition_paths as shapes
    import test_rollback_composition as contracts
    sealed_raw = Path('/sealed.py').read_bytes()
    v3_raw = Path('/sealed-v3.py').read_bytes()
    sealed = execute(sealed_raw)
    worker_raw = base64.b64decode(sealed['PACK']['files']['process-scan-worker.py']['data'], validate=True)
    worker = execute(worker_raw)
    old_pack = execute(v3_raw)['PACK']
    old_worker_raw = base64.b64decode(old_pack['files']['process-scan-worker.py']['data'], validate=True)
    old_worker = execute(old_worker_raw)
    # Test-only filesystem placement; each module's exact content pins remain enforced.
    old_worker['COMPONENT_ROOT'] = Path('/proof/process-components-v3')

    def row(size=6, process='数码直喷', absent=False):
        body = shapes.wrapped()
        body['creative_agent']['image']['composition'] = contracts.command(process)
        body['creative_agent']['creative']['text'] = PRIVATE
        if absent:
            body['creative_agent'].pop('image')
        snap = {'template': {}, 'attributes': {}, 'design': {}, 'command': {
            'id': PRIVATE, 'agent': 'creative', 'projectId': PRIVATE,
            'expectedPriceVersion': 'v1', 'input': body, 'fingerprint': 'a' * 64}}
        if size >= 5:
            snap['referenceCatalog'] = None
        if size >= 6:
            snap['referenceMaterialIds'] = []
        return {'snapshot': snap}

    class Host(integration.FakeHost):
        def __init__(self, case, rows, selected_worker, binding_event=None):
            super().__init__(case)
            self.rows = copy.deepcopy(rows)
            self.selected_worker = selected_worker
            self.binding_event = binding_event
            self.binding_samples = 0
            self.binding_event_applied = False
            self.snapshot = None
            self.classification = None
            self.file_bytes_changed = False
            self.post_verify_failed = False

        def run(self, guard, args, data=b'', timeout=20, limit=131072):
            raw = super().run(guard, args, data=data, timeout=timeout, limit=limit)
            if args[0] == 'inspect' and args[-1] not in self.created:
                if args[2] == 'container':
                    self.binding_samples += 1
                if self.binding_event is not None:
                    sample, group, change = self.binding_event
                    if self.binding_samples == sample and args[2] == group:
                        value = json.loads(raw)
                        if change in ('mounts-order', 'both-order'):
                            value['mounts'].reverse()
                        if change in ('configured-order', 'both-order'):
                            value['configuredMounts'].reverse()
                        if change == 'restart':
                            value['restartCount'] += 1
                        elif change == 'network-address':
                            next(iter(value['networks'].values()))['IPAddress'] = '192.0.2.123'
                        elif change == 'mount-extra-field':
                            value['mounts'][0][PRIVATE] = PRIVATE
                        elif change == 'volume-created':
                            value['created'] = '2026-10-22T00:00:00Z'
                        elif change == 'network-extra-field':
                            value[PRIVATE] = PRIVATE
                        elif change == 'duplicate-target':
                            value['mounts'][1]['Destination'] = value['mounts'][0]['Destination']
                        elif change == 'readonly':
                            value['configuredMounts'][0]['ReadOnly'] = not value['configuredMounts'][0].get('ReadOnly', False)
                        self.binding_event_applied = True
                        raw = self.namespace['canonical'](value)
            if args[0] == 'exec' and self.case != 'projection-refused':
                outer = json.loads(raw)
                projection = outer['process']
                projection['snapshot']['tables'][TABLE] = {'totalRows': len(self.rows), 'rows': copy.deepcopy(self.rows)}
                projection['enumeration'][TABLE] = {'totalRows': len(self.rows), 'selectedRows': len(self.rows)}
                self.snapshot = copy.deepcopy(projection['snapshot'])
                raw = self.namespace['canonical'](outer)
            return raw

        def bounded_start(self, namespace, guard, identifier, packet):
            raw = super().bounded_start(namespace, guard, identifier, packet)
            mode = self.created[identifier]['mode']
            payload = json.loads(packet)['payload']
            if mode == 'extract-zones':
                extracted = json.loads(raw)
                extracted['zoneInputs'] = self.selected_worker['prepare_zone_inputs'](payload['snapshot'])
                raw = namespace['canonical'](extracted)
            elif mode == 'scan':
                if self.case == 'worker-failure':
                    raise ValueError('REVIEW11_PROCESS_TRANSPORT_WORKER_FAILED')
                self.classification = self.selected_worker['scan'](payload['snapshot'], payload['rawZoneVerdicts'])
                raw = namespace['canonical'](self.classification)
                if self.case in ('state-bytes', 'template-bytes'):
                    key = 'STATE' if self.case == 'state-bytes' else 'TEMPLATE'
                    self.guard.data[namespace[key]] += b'\n'
                    self.file_bytes_changed = True
                if self.case == 'post-file-verify':
                    original_verify, later_checks = self.guard.verify, 0
                    def changed():
                        nonlocal later_checks
                        later_checks += 1
                        if later_checks == 1:
                            return original_verify()
                        self.post_verify_failed = True
                        raise ValueError('REVIEW11_DATABASE_FILE_CHANGED')
                    self.guard.verify = changed
            return raw

    def run(rows=None, case='success', v3=False, binding_event=None, wrong_host=False, wrong_uid=False):
        original_rows = [row()] if rows is None else copy.deepcopy(rows)
        entry = execute(v3_raw if v3 else sealed_raw)
        host = Host(case, original_rows, old_worker if v3 else worker, binding_event)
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
        output = io.StringIO()
        with patch('sys.argv', ['check']), patch('socket.gethostname', return_value='wrong-host' if wrong_host else 'ido-staging-app-01'), patch('os.geteuid', return_value=1000 if wrong_uid else 0), contextlib.redirect_stdout(output):
            code = entry['main']()
        text = output.getvalue()
        assert PRIVATE not in text
        assert host.rows == original_rows
        assert set(host.created) == set(host.removed)
        parsed = messages(text)
        for message in parsed:
            assert message.get('rolloutReady') is False
        return code, parsed, host

    class LegacyEntryTests(unittest.TestCase):
        def successful(self, rows, **kwargs):
            code, output, host = run(rows, **kwargs)
            self.assertEqual(code, 0, output)
            self.assertEqual(len(output), 1)
            receipt = output[0]
            self.assertEqual(receipt['status'], 'creation-review11-process-database-observed')
            self.assertEqual(receipt['databaseBindingFormat'], 'ido-review11-validated-mount-order-v1')
            self.assertEqual(len(receipt['bindingObservations']), 3)
            self.assertEqual(host.started, ['extract-zones', 'node', 'scan'])
            self.assertEqual(len(host.created), 3)
            self.assertEqual(sum(name == 'exec' for name, _ in host.calls), 1)
            self.assertEqual(receipt['processScan'], host.classification)
            self.assertEqual(hashlib.sha256(host.namespace['canonical'](host.snapshot)).hexdigest(), receipt['processScan']['snapshotSha256'])
            for key in ('referenceIntegrityVerified', 'rolloutReady', 'formalPreflightPassed', 'writerBarrierEstablished', 'fullDatabaseIntegrityAudited', 'rawDatabaseRowsEmitted', 'servicesChanged'):
                self.assertFalse(receipt[key])
            for key in ('referenceIntegrityVerified', 'compatibilityScopeComplete', 'rolloutReady', 'formalPreflightPassed', 'writerBarrierEstablished', 'rawRowsEmitted'):
                self.assertFalse(receipt['processScan'][key])
            self.assertEqual(receipt['databaseWrites'], 0)
            return receipt, host

        def test_all_three_layouts_preserve_old_new_and_unknown_classification(self):
            for size in (4, 5, 6):
                with self.subTest(size=size):
                    missing = row(size)
                    missing['snapshot'].pop('command')
                    rows = [row(size), row(size, 'UV 打印'), missing, row(size, absent=True)]
                    receipt, host = self.successful(rows)
                    count = receipt['processScan']['tables'][TABLE]
                    self.assertEqual(count, {'rows': 4, 'compatible': 1, 'incompatible': 1, 'unknown': 1, 'absent': 1, 'valuesClassified': 2})
                    self.assertIn('PROCESS_UNKNOWN', receipt['blockerCodes'])
                    self.assertIn('PROCESS_INCOMPATIBLE', receipt['blockerCodes'])
                    self.assertFalse(receipt['addedProcessRollbackCompatibleOnlyAtSnapshot'])

        def test_bad_reference_types_extra_keys_and_unhistorical_layout_remain_unknown(self):
            bad_catalog, bad_ids, materials_only, extra = row(5), row(6), row(6), row(4)
            bad_catalog['snapshot']['referenceCatalog'] = []
            bad_ids['snapshot']['referenceMaterialIds'] = PRIVATE
            materials_only['snapshot'].pop('referenceCatalog')
            extra['snapshot'][PRIVATE] = PRIVATE
            receipt, _ = self.successful([bad_catalog, bad_ids, materials_only, extra])
            self.assertEqual(receipt['processScan']['tables'][TABLE], {'rows': 4, 'compatible': 0, 'incompatible': 0, 'unknown': 4, 'absent': 0, 'valuesClassified': 0})

        def test_modern_six_field_classification_exactly_matches_original_v3(self):
            unknown = row()
            unknown['snapshot']['command']['input']['creative_agent']['image']['composition'][PRIVATE] = PRIVATE
            rows = [row(), row(process='UV 打印'), row(absent=True), unknown]
            old_code, old_output, old_host = run(rows, v3=True)
            receipt, host = self.successful(rows)
            self.assertEqual(old_code, 0)
            self.assertEqual(receipt['processScan'], old_output[0]['processScan'])
            self.assertEqual(host.snapshot, old_host.snapshot)

        def test_original_v3_refuses_legacy_roots_v4_processes_them_without_defaults(self):
            rows = [row(4), row(5)]
            code, output, old_host = run(rows, v3=True)
            self.assertEqual(code, 0)
            self.assertEqual(output[0]['processScan']['unknownRows'], 2)
            receipt, host = self.successful(rows)
            self.assertEqual(receipt['processScan']['unknownRows'], 0)
            self.assertEqual(receipt['processScan']['tables'][TABLE]['compatible'], 2)
            self.assertEqual(host.snapshot, old_host.snapshot)
            self.assertNotIn('referenceCatalog', host.snapshot['tables'][TABLE]['rows'][0]['snapshot'])
            self.assertNotIn('referenceMaterialIds', host.snapshot['tables'][TABLE]['rows'][1]['snapshot'])

        def test_mount_order_changes_all_three_samples_remain_semantically_equal(self):
            baseline, _ = self.successful([row(4)])
            for sample in (1, 2, 3):
                for change in ('mounts-order', 'configured-order', 'both-order'):
                    with self.subTest(sample=sample, change=change):
                        receipt, host = self.successful([row(4)], binding_event=(sample, 'container', change))
                        self.assertTrue(host.binding_event_applied)
                        self.assertEqual(receipt['databaseBindingSha256'], baseline['databaseBindingSha256'])
                        self.assertEqual(receipt['processScan'], baseline['processScan'])
                        self.assertTrue(all(not item['normalizedChanged'] for item in receipt['bindingObservations'][1:]))

        def test_real_metadata_changes_still_refuse_and_emit_no_success_receipt(self):
            changes = (('container', 'restart'), ('container', 'network-address'), ('container', 'mount-extra-field'), ('volume', 'volume-created'), ('network', 'network-extra-field'))
            for sample in (2, 3):
                for group, change in changes:
                    with self.subTest(sample=sample, change=change):
                        code, output, host = run([row(4)], binding_event=(sample, group, change))
                        self.assertEqual(code, 1)
                        self.assertTrue(host.binding_event_applied)
                        self.assertIn('BINDING_CHANGED', output[0]['code'])
                        self.assertNotIn('processScan', output[0])
                        self.assertEqual(output[-1]['status'], 'creation-review11-process-binding-observations')
                        self.assertTrue(output[-1]['bindingObservations'][-1]['normalizedChanged'])
                        self.assertEqual(len(host.created), 0 if sample == 2 else 3)

        def test_invalid_mount_content_is_rejected_before_normalization(self):
            for change in ('duplicate-target', 'readonly'):
                code, output, host = run(binding_event=(2, 'container', change))
                self.assertEqual(code, 1)
                self.assertIn('MOUNTS', output[0]['code'])
                self.assertFalse(host.created)
                self.assertEqual(len(output[-1]['bindingObservations']), 1)

        def test_postclassification_state_and_template_hash_changes_refuse(self):
            for case in ('state-bytes', 'template-bytes'):
                code, output, host = run([row(4)], case)
                self.assertEqual(code, 1)
                self.assertTrue(host.file_bytes_changed)
                self.assertEqual(output[0]['code'], 'REVIEW11_DATABASE_PROCESS_BINDING_CHANGED')
                self.assertEqual(len(host.created), 3)
                self.assertEqual(len(output[-1]['bindingObservations']), 2)
                self.assertNotIn('processScan', output[0])

        def test_postclassification_file_verifier_remains_active(self):
            code, output, host = run(case='post-file-verify')
            self.assertEqual(code, 1)
            self.assertTrue(host.post_verify_failed)
            self.assertEqual(output[0]['code'], 'REVIEW11_DATABASE_FILE_CHANGED')
            self.assertEqual(len(host.created), 3)
            self.assertNotIn('processScan', output[0])

        def test_worker_failures_and_cleanup_uncertainty_still_refuse(self):
            for case, count in (('worker-failure', 3), ('node-proof', 2), ('cleanup', 1)):
                code, output, host = run(case=case)
                self.assertEqual(code, 1)
                self.assertEqual(output[0]['code'], 'REVIEW11_DATABASE_PROCESS_CLASSIFIER_FAILED')
                self.assertEqual(len(host.created), count)
                self.assertNotIn('processScan', output[0])

        def test_projection_refusal_starts_no_workers(self):
            code, output, host = run(case='projection-refused')
            self.assertEqual(code, 1)
            self.assertEqual(output[0]['code'], 'REVIEW11_DATABASE_PROCESS_PROJECTION_REFUSED')
            self.assertFalse(host.created or host.started)

        def test_original_host_and_uid_guards_refuse_before_io(self):
            for kwargs in ({'wrong_host': True}, {'wrong_uid': True}):
                code, output, host = run(**kwargs)
                self.assertEqual(code, 1)
                self.assertFalse(host.calls)
                self.assertEqual(output[0]['code'], 'REVIEW11_PROCESS_PACKAGE_REFUSED')

        def test_empty_generation_scope_still_preserves_partial_acceptance_only(self):
            receipt, _ = self.successful([])
            self.assertEqual(receipt['processScan']['rowsClassified'], 0)
            self.assertEqual(receipt['processScan']['unknownRows'], 0)
            self.assertTrue(receipt['addedProcessRollbackCompatibleOnlyAtSnapshot'])

    log = io.StringIO()
    result = unittest.TextTestRunner(stream=log, verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(LegacyEntryTests))
    if not result.wasSuccessful():
        print(log.getvalue())
        raise SystemExit(1)
    print(json.dumps({'status': 'passed', 'testsRun': result.testsRun, 'failures': 0, 'errors': 0, 'skipped': len(result.skipped),
        'sealedV4': pin(sealed_raw), 'sealedV3': pin(v3_raw), 'workerV4': pin(worker_raw),
        'originalEntryMainAndGuardsExecuted': True, 'actualPythonProjectorAndSchemas': True,
        'modernClassificationMatchesV3': True, 'legacyShapes': [4, 5, 6],
        'sameSnapshotSingleSyntheticQuery': True, 'noDefaultsWrittenIntoSnapshot': True,
        'rawSyntheticSentinelAbsent': True, 'metadataChangeCases': 10, 'mountOrderCases': 9,
        'postClassificationFileChecksRetained': True, 'workerCleanupFailureNotAccepted': True,
        'fakeHostSqlAndContainerControlIO': True, 'nodeZonesEmpty': True}))


def outside():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sealed', type=Path, default=HERE / 'assembled-process-v4.py')
    args = parser.parse_args()
    repo = Path('C:/Users/pp/Documents/Codex/ido-claude-full-20261013')
    ops = repo / 'ops/creation-review11-release-20261021'
    base = repo / 'deliverables/creation-review11-release-20261021-database-observation-v2'
    v3 = repo / 'deliverables/creation-review11-release-20261021-process-observation-v3/creation-review11-process-observation-v3.py'
    fixtures = HERE.parent / 'release11-database/composition-fixtures'
    components = HERE / 'entry-proof-components'
    components.mkdir(exist_ok=True)
    sealed = args.sealed.resolve()
    source_pin = pin(sealed.read_bytes())
    assignments = [ast.literal_eval(node.value) for node in ast.parse(sealed.read_bytes()).body
                   if isinstance(node, ast.Assign) and any(isinstance(target, ast.Name) and target.id == 'PACK' for target in node.targets)]
    assert len(assignments) == 1
    pack = assignments[0]
    for name in ('compatibility-zone-paths.py', 'compatibility-composition-paths.py', 'compatibility-process-scan.py', 'rollback-composition-compatibility.py'):
        held = pack['files'][name]
        raw = base64.b64decode(held['data'], validate=True)
        assert pin(raw) == {'bytes': held['bytes'], 'sha256': held['sha256']}
        (components / name).write_bytes(raw)
    docker = ['C:/Program Files/Docker/Docker/resources/bin/docker.exe', '--host', 'npipe:////./pipe/dockerDesktopLinuxEngine',
        'run', '--rm', '--pull=never', '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
        '--memory', '512m', '--pids-limit', '64', '--tmpfs', '/tmp:rw,nosuid,nodev,noexec,size=64m,mode=0700']
    for source, target in ((ops, '/repo/ops/review11'), (base, '/repo/deliverables/creation-review11-release-20261021-database-observation-v2'),
                           (fixtures, '/proof/composition-fixtures'), (components, '/proof/process-components'),
                           (HERE.parent / 'release11-key-compat/package-test-proof', '/proof/process-components-v3'),
                           (sealed, '/sealed.py'), (v3, '/sealed-v3.py'), (Path(__file__), '/runner.py')):
        docker += ['--mount', f'type=bind,source={source},target={target},readonly']
    docker += ['--env', 'REVIEW11_COMPAT_FIXTURES=/proof/composition-fixtures', '--env', 'TMPDIR=/tmp',
               '--entrypoint', 'python', IMAGE, '-I', '-B', '/runner.py', '--inside']
    ran = subprocess.run(docker, capture_output=True, timeout=150)
    if ran.returncode:
        print(ran.stdout.decode(errors='replace'))
        print(ran.stderr.decode(errors='replace'))
        raise SystemExit(ran.returncode)
    report = json.loads(ran.stdout)
    assert report['status'] == 'passed' and report['skipped'] == 0
    assert pin(sealed.read_bytes()) == source_pin == report['sealedV4']
    report.update(runner=pin(Path(__file__).read_bytes()), localPythonImage=IMAGE,
        serverAccessed=False, databaseAccessed=False, productionRowsRead=False, imagePulls=0, network='none', rolloutReady=False,
        limitations=['Synthetic host, database and Docker control I/O; no live environment queried.',
                     'Pinned Python extraction and classification execute; Node zone tables empty.',
                     'This verifies main/control-flow handling, not a production release or real upload.'])
    (HERE / 'local-legacy-entry-integration-validation.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(report))


if __name__ == '__main__':
    inside() if '--inside' in sys.argv else outside()
