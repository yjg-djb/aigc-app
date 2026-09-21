"""Real Progress/window/backup records/unit files; controlled service and DB observations."""
import json
import unittest
import test_designer_maintenance_flow as F

FLOW, U = F.FLOW, F.FLOW.U


class SelectionEvidenceTests(F.MaintenanceFlowTests):
    def stage(self, complete=True):
        self.scope.update(deliverySha256=U.MANIFEST, image=U.IMAGE)
        self.flow = self.new_flow()
        self.flow.prepare(1800)
        self.plan, journal, _ = self.flow.prepare_migration(self.backup)
        intent = dict(planSha256=self.flow.plan_sha(self.plan), stage='migration-intent')
        journal.compare_and_set(None, intent)
        if complete:
            journal.compare_and_set(intent, {**intent, 'stage': 'migration-complete'})
        self.frozen_bytes = self.flow.frozen.read_bytes()
        self.window_bytes = self.flow.intent.read_bytes()
        self.backup_path = self.common.PRIVATE / 'designer-backup-complete.json'
        self.backup_bytes = self.backup_path.read_bytes()
        prior = U.BASE.ROOT
        self.addCleanup(setattr, U.BASE, 'ROOT', prior)
        U.BASE.ROOT = self.root / 'units'
        U.BASE.ROOT.mkdir(mode=0o755)
        self.units = {unit: dict(unit=b'base-unit', theme=b'theme') for unit in U.BASE.UNITS}
        for unit, baseline in self.units.items():
            folder = U.BASE.ROOT / (unit + '.d')
            folder.mkdir(mode=0o755)
            self.common.write_new(U.BASE.ROOT / unit, baseline['unit'], 0o644)
            self.common.write_new(folder / U.BASE.THEME, baseline['theme'], 0o644)
            self.common.write_new(folder / U.BASE.DROPIN, U.BASE.dropins(U.BEFORE)[unit], 0o644)
        original = self.common.command
        def command(args, **kwargs):
            if args == ['/usr/bin/systemctl', 'daemon-reload']:
                return b''
            if args[1] == 'show' and args[-1] == '--property=FragmentPath,DropInPaths,NeedDaemonReload':
                unit = args[2]
                folder = U.BASE.ROOT / (unit + '.d')
                return (f'FragmentPath={U.BASE.ROOT / unit}\nDropInPaths={folder / U.BASE.THEME} {folder / U.BASE.DROPIN}\nNeedDaemonReload=no\n').encode()
            return original(args, **kwargs)
        self.common.command = command

    def selector(self):
        return self.new_flow().prepare_selection(self.flow.stop_guard, self.backup, self.units,
            readback=lambda: dict(state='target', schema='0138_designer_order_intents',
                                 databaseIdentity=self.plan['databaseIdentity'], admissionOpened=False),
            delivery=lambda *args: args == (U.AFTER, U.MANIFEST, U.IMAGE))

    def partial(self):
        selection = self.selector()
        original = selection.units.replace
        def interrupt(*args):
            original(*args)
            self.units_valid = False
            raise OSError('PARTIAL_UNIT_SWITCH')
        selection.units.replace = interrupt
        with self.assertRaises(OSError):
            selection.select()

    def test_partial_selection_reopens_original_window_and_backup_without_old_unit_guard(self):
        self.stage()
        self.partial()
        with self.assertRaises(ValueError):
            self.flow.guard('migration')
        result = self.selector().select()
        self.assertFalse(result['serviceStarted'] or result['admissionOpened'])
        self.assertEqual((self.stops, self.backups), (1, 1))
        self.assertEqual(self.flow.intent.read_bytes(), self.window_bytes)
        self.assertEqual(self.flow.frozen.read_bytes(), self.frozen_bytes)
        self.assertEqual(self.backup_path.read_bytes(), self.backup_bytes)
        self.assertEqual(self.progress.value['revision'], 10)

    def test_expired_or_revoked_window_after_partial_switch_never_refreshes(self):
        self.stage()
        self.partial()
        self.allowed = False
        with self.assertRaises(ValueError):
            self.selector()
        self.allowed = True
        self.now.update(uptime=1810, wall=2800)
        with self.assertRaises(ValueError):
            self.selector()
        self.assertEqual(self.flow.intent.read_bytes(), self.window_bytes)
        self.assertEqual((self.stops, self.backups), (1, 1))

    def test_incomplete_migration_refuses_selection(self):
        self.stage(complete=False)
        with self.assertRaises(ValueError):
            self.selector()
        self.assertFalse((self.common.PRIVATE / 'designer-select-intent.json').exists())

    def test_missing_or_changed_backup_refused_without_recreation(self):
        self.stage()
        self.backup_path.unlink()
        with self.assertRaises(FileNotFoundError):
            self.selector()
        record = json.loads(self.backup_bytes)
        record['receipt']['run'] = '0' * 32
        self.common.write_new(self.backup_path, self.common.canonical(record), 0o400)
        with self.assertRaises(ValueError):
            self.selector()
        self.assertEqual((self.stops, self.backups), (1, 1))

    def test_stop_dispatch_binding_drift_refused(self):
        self.stage()
        self.flow.dispatch.chmod(0o600)
        self.flow.dispatch.write_bytes(self.common.canonical(dict(format='ido-designer-stop-dispatch-v1', stopIntentSha256='0' * 64)))
        self.flow.dispatch.chmod(0o400)
        with self.assertRaises(ValueError):
            self.selector()


if __name__ == '__main__':
    unittest.main()
