import copy
import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest

ROOT = Path(__file__).resolve().parents[2]


def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'ops/mobile-candidate' / (name + '.py'))
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


audit = load('identity-database-audit')
server = load('identity-server-maintenance')


class IdentityAuditTests(unittest.TestCase):
    def setUp(self):
        self.before = {'metadata': {'schema': 'same'}, 'tables': {'user_entity': ['a', 'a'], 'credential': ['b'], 'client': ['c'], 'event_entity': ['d']}}

    def test_added_target_does_not_erase_original_identity(self):
        after = copy.deepcopy(self.before)
        after['tables']['client'].append('new')
        after['tables']['event_entity'] = []
        self.assertTrue(audit.preserved(self.before, after))

    def test_changed_password_or_removed_duplicate_row_fails(self):
        for table, rows in [('credential', ['new']), ('user_entity', ['a'])]:
            after = copy.deepcopy(self.before); after['tables'][table] = rows
            self.assertFalse(audit.preserved(self.before, after))

    def test_unknown_or_missing_tables_and_schema_changes_fail(self):
        for mutate in (lambda v: v['tables'].pop('credential'), lambda v: v['tables'].update(new=[]), lambda v: v['metadata'].update(schema='changed')):
            after = copy.deepcopy(self.before); mutate(after)
            self.assertFalse(audit.preserved(self.before, after))

    def test_payment_idle_requires_all_four_numeric_zeros(self):
        value = dict.fromkeys(('pendingPayments', 'queryJobs', 'pendingRefunds', 'refundCommands'), 0)
        self.assertTrue(audit.payment_idle(value))
        for field in value:
            for changed in (1, -1, False, '0', None):
                self.assertFalse(audit.payment_idle({**value, field: changed}))
        self.assertFalse(audit.payment_idle({}))

    def test_history_keeps_every_previous_integration_and_phase(self):
        value = {'revision': 53, 'phase': 'opened', 'tryOnIntegration': {'audit': 'old'}, server.FIELD: {'stage': 'new'}}
        self.assertEqual(server.history(value), {'phase': 'opened', 'tryOnIntegration': {'audit': 'old'}})


class RecoveryTests(unittest.TestCase):
    def host(self, admin=False, stop=True, gate=True):
        host = server.HostAdapter.__new__(server.HostAdapter)
        host.record = {'status': 'handoff-required', 'stopAttempted': stop, 'adminAttempted': admin,
            'backupVerified': True, 'gateOwned': gate, 'originalAdmissionOpen': gate, 'registrationAttempted': True}
        events = []
        for method in ('assert_lease_and_binding', 'close_owned_admission_on_failure', 'stop_current_runtime',
            'verify_all_stopped', 'prepare_private', 'reconcile_registration_and_revocation', 'start_current_runtime', 'open_admission'):
            setattr(host, method, lambda *a, key=method, **k: events.append(key))
        host.assert_lease_and_binding = lambda *a: {'status': 'stopped'}
        host.private = SimpleNamespace(**{key: (lambda *a, name=key: events.append(name)) for key in ('cleanup', 'start_database', 'restore_fixture')})
        host.verify_ready = lambda opened: events.append('ready-' + str(opened))
        host.mutate = lambda *a, **k: events.append('journal-complete')
        return host, events

    def test_interrupted_admin_is_reconciled_before_shared_restart(self):
        host, events = self.host(admin=True)
        host.recover()
        self.assertLess(events.index('cleanup'), events.index('start_database'))
        self.assertLess(events.index('restore_fixture'), events.index('reconcile_registration_and_revocation'))
        self.assertLess(events.index('reconcile_registration_and_revocation'), events.index('start_current_runtime'))
        self.assertLess(events.index('ready-False'), events.index('open_admission'))

    def test_interrupted_backup_recovers_without_any_admin_operation(self):
        host, events = self.host(admin=False)
        host.recover()
        self.assertNotIn('start_database', events)
        self.assertNotIn('reconcile_registration_and_revocation', events)

    def test_reconciliation_failure_never_restarts(self):
        host, events = self.host(admin=True)
        def fail(): raise ValueError('uncertain')
        host.reconcile_registration_and_revocation = fail
        with self.assertRaises(ValueError): host.recover()
        self.assertNotIn('start_current_runtime', events)
        self.assertNotIn('open_admission', events)

    def test_lost_lease_does_not_even_close_gate(self):
        host, events = self.host(admin=True)
        def fail(): raise ValueError('lost lease')
        host.assert_lease_and_binding = fail
        with self.assertRaises(ValueError): host.recover()
        self.assertEqual(events, [])

    def test_originally_closed_gate_stays_closed(self):
        host, events = self.host(admin=False, gate=False)
        host.recover()
        self.assertNotIn('open_admission', events)
        self.assertEqual(events[-2], 'ready-False')

    def test_delayed_recovery_rechecks_idle_if_runtime_already_restarted(self):
        host, events = self.host(admin=False)
        host.assert_lease_and_binding = lambda *a: {'status': 'ready'}
        def busy():
            events.append('idle-busy'); raise ValueError('payment in flight')
        host.verify_idle = busy
        with self.assertRaises(ValueError): host.recover()
        self.assertNotIn('stop_current_runtime', events)
        self.assertNotIn('open_admission', events)

    def test_failed_readiness_resumes_only_a_never_attempted_registration(self):
        host, events = self.host(admin=True)
        host.record['registrationAttempted'] = False
        host.private.manage = lambda **kw: events.append(('first-registration', kw))
        host.private.preserve = lambda: events.append('preserve')
        host.recover()
        self.assertIn(('first-registration', {'resume_before_registration': True}), events)
        self.assertNotIn('reconcile_registration_and_revocation', events)
        self.assertLess(events.index('preserve'), events.index('start_current_runtime'))


if __name__ == '__main__': unittest.main()
