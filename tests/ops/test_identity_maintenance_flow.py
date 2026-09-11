import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('flow', Path(__file__).resolve().parents[2] / 'ops/mobile-candidate/identity-maintenance-flow.py')
flow = importlib.util.module_from_spec(spec)
spec.loader.exec_module(flow)


class Operations:
    def __init__(self, opened=True, failure=None, lost_lease=False):
        self.opened, self.failure, self.lost_lease = opened, failure, lost_lease
        self.events = []
        self.failed = False
        self.entry = {'admissionOpen': opened, 'binding': 'current-0119'}

    def event(self, name):
        self.events.append(name)
        if name == self.failure and not self.failed:
            self.failed = True
            raise RuntimeError('injected failure')

    def inspect_entry(self): self.event('inspect'); return self.entry
    def assert_lease_and_binding(self, entry):
        self.event('assert-lease')
        if self.failed and self.lost_lease: raise RuntimeError('lease lost')
        if entry != self.entry: raise RuntimeError('binding changed')
    def verify_ready(self, opened):
        self.event('ready-open' if opened else 'ready-closed')
        if self.opened != opened: raise RuntimeError('wrong admission')
    def verify_idle(self): self.event('idle')
    def close_admission(self): self.event('close'); self.opened = False
    def stop_current_runtime(self): self.event('stop')
    def verify_all_stopped(self): self.event('stopped')
    def start_identity_database(self): self.event('database')
    def backup_and_verify_restore(self): self.event('backup')
    def register_and_revoke(self): self.event('register'); return {'adminRevoked': True, 'clientRegistered': True}
    def verify_original_identity_preserved(self): self.event('preserved')
    def stop_offline_resources(self): self.event('cleanup')
    def verify_no_offline_writers(self): self.event('no-writers')
    def start_current_runtime(self): self.event('start')
    def open_admission(self): self.event('open'); self.opened = True
    def reconcile_registration_and_revocation(self):
        self.event('revoke'); return {'adminRevoked': True, 'clientSafe': True}
    def recover_current_runtime_closed(self): self.event('recover'); self.opened = False
    def close_owned_admission_on_failure(self):
        self.event('failure-close')
        if self.lost_lease: raise RuntimeError('not our gate')
        self.opened = False


class MaintenanceFlowTests(unittest.TestCase):
    def failed_run(self, ops):
        with self.assertRaises(flow.MaintenanceFailed) as error: flow.execute(ops)
        return error.exception.report

    def test_success_stops_before_backup_and_revokes_before_restart(self):
        ops = Operations()
        self.assertEqual(flow.execute(ops)['status'], 'client-registered-runtime-restored')
        for first, second in [('stop', 'backup'), ('backup', 'register'), ('register', 'cleanup'), ('no-writers', 'start'), ('start', 'open')]:
            self.assertLess(ops.events.index(first), ops.events.index(second))

    def test_backup_failure_recovers_current_runtime_without_bootstrap(self):
        ops = Operations(failure='backup'); report = self.failed_run(ops)
        self.assertNotIn('register', ops.events)
        self.assertTrue(report['runtimeRestored'] and report['admissionRestored'])
        self.assertFalse(report['handoffRequired'])

    def test_pre_stop_failure_reopens_only_our_gate_without_restarting(self):
        ops = Operations(failure='ready-closed'); report = self.failed_run(ops)
        self.assertTrue(ops.opened and report['admissionRestored'])
        self.assertNotIn('stop', ops.events); self.assertNotIn('recover', ops.events)

    def test_originally_closed_gate_stays_closed_on_success_and_failure(self):
        for failure in (None, 'backup', 'ready-closed'):
            ops = Operations(opened=False, failure=failure)
            report = self.failed_run(ops) if failure else flow.execute(ops)
            self.assertNotIn('open', ops.events); self.assertFalse(ops.opened)
            self.assertFalse(report['handoffRequired'])

    def test_lost_lease_never_reopens_or_restarts(self):
        ops = Operations(failure='backup', lost_lease=True); report = self.failed_run(ops)
        self.assertNotIn('open', ops.events); self.assertNotIn('recover', ops.events)
        self.assertTrue(report['handoffRequired'])

    def test_uncertain_stop_uses_current_recovery_and_never_starts_database(self):
        ops = Operations(failure='stop'); report = self.failed_run(ops)
        self.assertNotIn('database', ops.events); self.assertIn('recover', ops.events)
        self.assertTrue(report['runtimeRestored'])

    def test_uncertain_registration_reconciles_admin_before_cleanup_and_recovery(self):
        ops = Operations(failure='register'); report = self.failed_run(ops)
        self.assertLess(ops.events.index('revoke'), ops.events.index('cleanup'))
        self.assertLess(ops.events.index('cleanup'), ops.events.index('recover'))
        self.assertTrue(report['adminRevoked'])

    def test_revocation_failure_blocks_restart_and_requires_handoff(self):
        ops = Operations(failure='register')
        ops.reconcile_registration_and_revocation = lambda: {'adminRevoked': False, 'clientSafe': True}
        report = self.failed_run(ops)
        self.assertTrue(report['handoffRequired'])
        self.assertNotIn('recover', ops.events); self.assertNotIn('open', ops.events)

    def test_unconfirmed_cleanup_never_starts_shared_writer(self):
        ops = Operations(failure='backup')
        def broken_cleanup(): raise RuntimeError('unknown writer')
        ops.stop_offline_resources = broken_cleanup
        report = self.failed_run(ops)
        self.assertTrue(report['handoffRequired']); self.assertNotIn('recover', ops.events)

    def test_unknown_gate_close_result_does_not_claim_recovery(self):
        ops = Operations(failure='close'); report = self.failed_run(ops)
        self.assertTrue(report['handoffRequired']); self.assertNotIn('open', ops.events)

    def test_unknown_new_client_state_blocks_restart_even_when_admin_revoked(self):
        ops = Operations(failure='register')
        ops.reconcile_registration_and_revocation = lambda: {'adminRevoked': True, 'clientSafe': False}
        report = self.failed_run(ops)
        self.assertTrue(report['adminRevoked'] and report['handoffRequired'])
        self.assertNotIn('recover', ops.events)

    def test_identity_preservation_failure_does_not_reopen_healthy_runtime(self):
        ops = Operations(failure='preserved'); report = self.failed_run(ops)
        self.assertTrue(report['handoffRequired'])
        self.assertNotIn('recover', ops.events); self.assertNotIn('open', ops.events)

    def test_writer_check_must_succeed_before_any_restart(self):
        ops = Operations()
        def unknown_writers():
            ops.event('no-writers'); raise RuntimeError('writer state unknown')
        ops.verify_no_offline_writers = unknown_writers
        report = self.failed_run(ops)
        self.assertTrue(report['handoffRequired'])
        self.assertNotIn('start', ops.events); self.assertNotIn('recover', ops.events)

    def test_failed_post_open_recovery_cannot_keep_stale_success_flags(self):
        ops = Operations()
        original = ops.verify_ready
        checks = 0
        def fail_after_open(opened):
            nonlocal checks
            original(opened)
            if opened:
                checks += 1
                if checks == 2: raise RuntimeError('public readiness lost')
        ops.verify_ready = fail_after_open
        def failed_recovery(): raise RuntimeError('recovery not verified')
        ops.recover_current_runtime_closed = failed_recovery
        report = self.failed_run(ops)
        self.assertTrue(report['handoffRequired'])
        self.assertFalse(report['runtimeRestored'] or report['admissionRestored'] or ops.opened)


if __name__ == '__main__': unittest.main()
