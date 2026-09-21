"""Linux Progress, admission files, window, backup evidence and journal composition.
Systemd/runtime observations and backup production are explicit controlled fixtures.
"""
import copy
import json
from pathlib import Path
import types
import unittest
import importlib.util


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


ROOT = Path(__file__).parents[2]
FIX = load(Path(__file__).with_name('test_designer_stop_guard.py'))
FLOW = load(ROOT / 'ops/designer-orders/maintenance-flow.py')


class MaintenanceFlowTests(unittest.TestCase):
    tearDown = FIX.StopGuardTests.tearDown

    def setUp(self):
        FIX.StopGuardTests.setUp(self)
        self.context = self.guard.context
        self.state['status'] = 'ready'
        self.allowed, self.units_valid = True, True
        self.stops, self.backups = 0, 0
        self.fail_stop = False
        self.expire_backup = False
        self.now = dict(bootId='11111111-1111-1111-1111-111111111111', uptime=10, wall=1000)
        self.context['modules']['window'] = load(ROOT / 'ops/mobile-candidate/session-review-proof-window.py')
        self.context['binding'] = types.SimpleNamespace(verify_effective_units=lambda which: self.units_valid and which == 'after')
        admission = load(ROOT / 'ops/mobile-candidate/session-review-admission.py')
        admission.DIRECTORIES = {key: self.root / key for key in ('before', 'after')}
        for path in admission.DIRECTORIES.values():
            path.mkdir(mode=0o755)
        gate_bytes = b'{"fixture":"admission"}'

        def verify(path):
            file = path / 'open.json'
            if not file.exists():
                return False
            self.assertEqual(self.common.read(file, mode=0o444), gate_bytes)
            return True

        self.context['gates'] = {key: types.SimpleNamespace(RECORD=gate_bytes, verify=verify) for key in ('before', 'after')}
        self.common.write_new(admission.DIRECTORIES['after'] / 'open.json', gate_bytes, 0o444)
        self.context['modules']['admission'] = admission
        original = self.common.command

        def command(args, **kwargs):
            if args[:2] == ['/usr/bin/systemctl', 'stop']:
                self.assertEqual(args[2:], [FIX.H.MAIN, FIX.H.RECOVERY])
                self.assertTrue(self.flow.dispatch.exists())
                self.assertFalse(self.flow.stop_guard.admission())
                self.stops += 1
                if self.fail_stop:
                    raise OSError('SYNTHETIC_DISPATCH_LOST')
                self.state['status'] = 'stopped'
                return b''
            return original(args, **kwargs)

        self.common.command = command
        self.scope = dict(executionId=self.common.ID, databaseIdentity='a' * 64, identityDatabaseIdentity='b' * 64,
                          deliverySha256='c' * 64, image='sha256:' + 'd' * 64)
        self.flow = self.new_flow()

    def new_flow(self):
        return FLOW.MaintenanceFlow(self.context, self.progress, self.scope, baseline_sha256=self.baseline,
                                   authorize=lambda action, scope: self.allowed and scope == self.scope,
                                   sample=lambda: copy.deepcopy(self.now))

    def backup(self, scope, guard):
        def create(selected, sha):
            self.backups += 1
            self.assertEqual(self.state['status'], 'stopped')
            self.assertTrue(guard(selected))
            receipt = dict(format='ido-designer-restored-backup-v1', scopeSha256=sha, run='e' * 32,
                databases={role: dict(databaseIdentity=identity, archiveSha256='f' * 64, archiveBytes=100,
                                     sourceFingerprint='1' * 64, restoredFingerprint='1' * 64, afterFingerprint='1' * 64)
                           for role, identity in [('app-db', scope['databaseIdentity']), ('identity-db', scope['identityDatabaseIdentity'])]})
            if self.expire_backup:
                self.now.update(uptime=2000, wall=2990)
            return receipt
        return FLOW.B.BackupEvidence(self.common, scope, guard, create, lambda _: True)

    def test_stop_backup_plan_journal_and_resume_share_one_progress(self):
        self.flow.prepare(1800)
        intent = self.flow.intent.read_bytes()
        plan, journal, inspect = self.flow.prepare_migration(self.backup)
        self.assertEqual((self.stops, self.backups), (1, 1))
        self.assertEqual(inspect()['backupSha256'], plan['backupSha256'])
        entry = dict(planSha256=FLOW.MaintenanceFlow.plan_sha(plan), stage='migration-intent')
        journal.compare_and_set(None, entry)
        resumed = self.new_flow()
        resumed.prepare(1800)
        resumed_plan, resumed_journal, resumed_inspect = resumed.prepare_migration(self.backup)
        self.assertEqual(resumed_plan, plan)
        self.assertEqual(resumed_journal.read(), entry)
        self.assertTrue(resumed_inspect()['allWritersStopped'])
        self.assertEqual(self.flow.intent.read_bytes(), intent)
        self.assertEqual((self.stops, self.backups), (1, 1))
        self.assertEqual(self.progress.value['historical'], {'preserve': True})

    def test_explicit_opened_baseline_preserves_history_and_requires_real_stop(self):
        self.progress.set('opened')
        self.baseline = FLOW.B.digest(self.progress.value)
        def opened_flow():
            return FLOW.MaintenanceFlow(self.context, self.progress, self.scope,
                baseline_sha256=self.baseline, baseline_phase='opened',
                authorize=lambda action, scope: self.allowed and scope == self.scope,
                sample=lambda: copy.deepcopy(self.now))
        self.flow = opened_flow()
        self.flow.prepare(1800)
        plan, journal, inspect = self.flow.prepare_migration(self.backup)
        self.assertEqual(self.stops, 1)
        self.assertFalse(self.flow.stop_guard.admission())
        self.assertTrue(inspect()['allWritersStopped'])
        entry = dict(planSha256=self.flow.plan_sha(plan), stage='migration-intent')
        journal.compare_and_set(None, entry)
        journal.compare_and_set(entry, {**entry, 'stage': 'migration-complete'})
        resumed = opened_flow()
        self.assertTrue(resumed.lease())
        self.assertEqual(self.progress.value['phase'], 'opened')
        self.assertEqual(self.progress.value['historical'], {'preserve': True})
        self.assertEqual(self.progress.value['revision'], 11)
        with self.assertRaises(ValueError):
            self.new_flow().lease()  # Wrong historical phase cannot reinterpret the pin.

    def test_uncertain_stop_is_never_dispatched_again(self):
        self.flow.prepare(1800)
        self.fail_stop = True
        with self.assertRaises(OSError):
            self.flow.prepare_migration(self.backup)
        self.fail_stop = False
        with self.assertRaises(ValueError):
            self.new_flow().prepare_migration(self.backup)
        self.assertEqual((self.stops, self.backups), (1, 0))
        self.assertFalse(self.flow.stop_guard.admission())

    def test_lost_stop_reply_can_resume_only_after_observed_stopped(self):
        self.flow.prepare(1800)
        self.fail_stop = True
        with self.assertRaises(OSError):
            self.flow.stop()
        self.state['status'] = 'stopped'
        self.new_flow().prepare_migration(self.backup)
        self.assertEqual((self.stops, self.backups), (1, 1))

    def test_expiry_does_not_refresh_or_publish_plan(self):
        self.flow.prepare(1800)
        intent = self.flow.intent.read_bytes()
        self.expire_backup = True
        with self.assertRaises(ValueError):
            self.flow.prepare_migration(self.backup)
        with self.assertRaises(ValueError):
            self.new_flow().prepare(1800)
        self.assertEqual(intent, self.flow.intent.read_bytes())
        self.assertFalse(self.flow.frozen.exists())
        self.assertFalse(self.flow.stop_guard.admission())

    def test_boot_change_clock_rollback_and_changed_scope_refused(self):
        self.flow.prepare(1800)
        initial = copy.deepcopy(self.now)
        for change in [dict(bootId='22222222-2222-2222-2222-222222222222'), dict(wall=900), dict(uptime=9)]:
            self.now = {**initial, **change}
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.flow.stop()
        self.now = initial
        self.scope['deliverySha256'] = '0' * 64
        with self.assertRaises(ValueError):
            self.new_flow().prepare(1800)
        self.assertEqual(self.stops, 0)

    def test_revoked_authorization_and_wrong_units_prevent_dispatch(self):
        self.flow.prepare(1800)
        for attr in ('allowed', 'units_valid'):
            setattr(self, attr, False)
            with self.subTest(attr=attr), self.assertRaises(ValueError):
                self.flow.stop()
            setattr(self, attr, True)
        self.assertEqual(self.stops, 0)

    def test_frozen_plan_cannot_adopt_foreign_backup(self):
        self.flow.prepare(1800)
        self.flow.prepare_migration(self.backup)
        frozen = self.flow.read(self.flow.frozen)
        frozen['plan']['backupSha256'] = '0' * 64
        self.flow.frozen.chmod(0o600)
        self.flow.frozen.write_text(json.dumps(frozen))
        self.flow.frozen.chmod(0o400)
        with self.assertRaises(ValueError):
            self.new_flow().prepare_migration(self.backup)
        self.assertEqual((self.stops, self.backups), (1, 1))


if __name__ == '__main__':
    unittest.main()
