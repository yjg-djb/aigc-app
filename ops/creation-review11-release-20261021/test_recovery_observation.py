"""Explicit old/new stopped-state selector; v4 SQL and workers stay pinned."""
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
SUPPORT = Path(os.environ.get('REVIEW11_TEST_SUPPORT', HERE if (HERE / 'test_maintenance_observation_transport.py').is_file()
                             else HERE.parent / 'release11-host-adapter'))
sys.path.insert(0, str(SUPPORT))
import test_maintenance_observation_transport as base
ORIGINAL_FIXTURE = base.Fixture
spec = importlib.util.spec_from_file_location('maintenance_recovery_under_test', HERE / 'maintenance-observation-transport.py')
M = importlib.util.module_from_spec(spec); sys.modules[spec.name] = M; spec.loader.exec_module(M)


def fixture(selected=M.OLD_STOPPED_TEMPLATE):
    original = M.MaintenanceObservation
    def construct(*args, **kwargs):
        return original(*args, **kwargs, stopped_template_sha256=selected)
    with patch.object(base, 'm', M), patch.object(M, 'MaintenanceObservation', construct):
        value = ORIGINAL_FIXTURE()
    # Only public fixture manifest/template hashes are substituted by the
    # original test helper. The selected owner-state template stays an exact
    # reviewed OLD/NEW constant, independently of those fixture substitutions.
    value.state['runtimeTemplateSha256'] = selected
    value.update_state()
    return value


class RecoveryObservationTests(unittest.TestCase):
    def test_default_old_stopped_state_still_runs(self):
        f = fixture()
        result = f.collector.observe()
        self.assertEqual(result['stoppedTemplateSha256'], M.OLD_STOPPED_TEMPLATE)
        self.assertEqual(f.query_count, 1)
        self.assertFalse(result['rolloutReady'])

    def test_explicit_new_stopped_state_runs_with_old_parent_and_unchanged_sql(self):
        old, recovery = fixture(), fixture(M.NEW_STOPPED_TEMPLATE)
        self.assertEqual(old.collector.sql, recovery.collector.sql)
        self.assertEqual(old.collector._query_sha256, recovery.collector._query_sha256)
        self.assertEqual(old.collector.bundle, recovery.collector.bundle)
        self.assertEqual(old.collector._source, recovery.collector._source)
        self.assertEqual(old.collector.ns['PARENT_SHA'], recovery.collector.ns['PARENT_SHA'])
        self.assertEqual(old.collector.ns['TEMPLATE_SHA'], recovery.collector.ns['TEMPLATE_SHA'])
        result = recovery.collector.observe()
        self.assertEqual(result['stoppedTemplateSha256'], M.NEW_STOPPED_TEMPLATE)
        self.assertEqual(recovery.query_count, 1)
        self.assertTrue(result['fileAndDatabaseBindingsRecheckedAfterClassification'])
        self.assertNotEqual(old.collector._binding_sha, recovery.collector._binding_sha)

    def test_other_template_and_wrong_type_refuse_before_query(self):
        for value in ('0' * 64, '', None, True, M.NEW_STOPPED_TEMPLATE.upper()):
            with self.subTest(value=value):
                with self.assertRaises(M.ObservationRefused): fixture(value)

    def test_old_default_cannot_accept_new_or_unknown_owner_state(self):
        for value in (M.NEW_STOPPED_TEMPLATE, '0' * 64):
            f = fixture(); f.state['runtimeTemplateSha256'] = value; f.update_state()
            with self.assertRaises(M.ObservationRefused): f.collector.observe()
            self.assertEqual(f.query_count, 0)

    def test_new_selector_cannot_accept_old_owner_state(self):
        f = fixture(M.NEW_STOPPED_TEMPLATE)
        f.state['runtimeTemplateSha256'] = M.OLD_STOPPED_TEMPLATE; f.update_state()
        with self.assertRaises(M.ObservationRefused): f.collector.observe()
        self.assertEqual(f.query_count, 0)

    def test_changing_selector_after_construction_refuses(self):
        f = fixture(); f.collector._stopped_template_sha256 = M.NEW_STOPPED_TEMPLATE
        with self.assertRaises(M.ObservationRefused): f.collector.observe()
        self.assertEqual(f.query_count, 0)

    def test_stale_pre_stop_file_snapshot_refuses_before_query(self):
        f = fixture(M.NEW_STOPPED_TEMPLATE); f.files.fail = True
        with self.assertRaises(M.ObservationRefused): f.collector.observe()
        self.assertEqual(f.query_count, 0)

    def test_snapshot_changes_during_query_or_scan_refuse_and_cannot_replay(self):
        for when in ('after_query', 'after_scan'):
            f = fixture(M.NEW_STOPPED_TEMPLATE)
            def change():
                f.state['revision'] += 1; f.update_state()
            setattr(f, when, change)
            with self.assertRaises(M.ObservationRefused): f.collector.observe()
            self.assertEqual(f.query_count, 1)
            with self.assertRaises(M.ObservationRefused): f.collector.observe()
            self.assertEqual(f.query_count, 1)


if __name__ == '__main__':
    stream = io.StringIO()
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(RecoveryObservationTests)
    suite.addTests(unittest.defaultTestLoader.loadTestsFromTestCase(base.MaintenanceTests))
    with patch.object(base, 'm', M), patch.object(base, 'Fixture', fixture):
        result = unittest.TextTestRunner(stream=stream, verbosity=2).run(suite)
    report = {'format': 'review11-recovery-observation-validation-v1', 'passed': result.wasSuccessful(),
        'testsRun': result.testsRun, 'failures': len(result.failures), 'errors': len(result.errors),
        'actualV4SqlAndWorkersPinned': True, 'hostIoSimulated': True, 'serverConnected': False,
        'rolloutReady': False, 'files': {name: {'bytes': len((HERE / name).read_bytes()),
            'sha256': hashlib.sha256((HERE / name).read_bytes()).hexdigest()}
            for name in ('maintenance-observation-transport.py', 'test_recovery_observation.py')},
        'output': stream.getvalue()}
    (HERE / 'recovery-observation-validation.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(stream.getvalue())
    raise SystemExit(0 if result.wasSuccessful() else 1)
