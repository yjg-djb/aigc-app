"""Real Linux unit file replacement and Progress; controlled systemd/DB/delivery observations."""
import hashlib
import importlib.util
import json
from pathlib import Path
import unittest


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


ROOT = Path(__file__).parents[2]
F = load(Path(__file__).with_name('test_designer_real_progress.py'))
U = load(ROOT / 'ops/designer-orders/maintenance-selection.py')


class UnitSelectionTests(unittest.TestCase):
    def setUp(self):
        F.RealProgressTests.setUp(self)
        self.progress = self.common.Progress(F.MANIFEST)
        self.plan = dict(executionId=self.common.ID, databaseIdentity='a' * 64,
                         deliverySha256=U.MANIFEST, image=U.IMAGE, backupSha256='b' * 64)
        sha = hashlib.sha256(json.dumps([self.plan[k] for k in ('executionId', 'databaseIdentity', 'deliverySha256', 'image', 'backupSha256')],
                                       separators=(',', ':')).encode()).hexdigest()
        self.journal = F.J.MaintenanceJournal(self.common, self.progress, baseline_sha256=self.baseline,
                                            baseline_revision=8, baseline_phase='runtime-installed', plan_sha256=sha)
        intent = dict(planSha256=sha, stage='migration-intent')
        self.journal.compare_and_set(None, intent)
        self.journal.compare_and_set(intent, dict(planSha256=sha, stage='migration-complete'))
        self.prior_root = U.BASE.ROOT
        U.BASE.ROOT = self.root / 'systemd'
        U.BASE.ROOT.mkdir(mode=0o755)
        self.baseline_units = {unit: dict(unit=b'fixture-base-unit', theme=b'fixture-theme') for unit in U.BASE.UNITS}
        for unit, baseline in self.baseline_units.items():
            folder = U.BASE.ROOT / (unit + '.d')
            folder.mkdir(mode=0o755)
            self.common.write_new(U.BASE.ROOT / unit, baseline['unit'], 0o644)
            self.common.write_new(folder / U.BASE.THEME, baseline['theme'], 0o644)
            self.common.write_new(folder / U.BASE.DROPIN, U.BASE.dropins(U.BEFORE)[unit], 0o644)
        self.window, self.stopped, self.delivery, self.backup = True, True, True, True
        self.outcome = 'target'
        self.calls = []

        def command(args, **kwargs):
            self.calls.append(args)
            self.assertEqual(args[0], '/usr/bin/systemctl')
            if args[1:] == ['daemon-reload']:
                return b''
            self.assertEqual(args[1], 'show')
            unit = args[2]
            self.assertIn(unit, U.BASE.UNITS)
            if args[3:] == ['--property=ActiveState', '--value']:
                return b'inactive'
            self.assertEqual(args[3:], ['--property=FragmentPath,DropInPaths,NeedDaemonReload'])
            folder = U.BASE.ROOT / (unit + '.d')
            return (f'FragmentPath={U.BASE.ROOT / unit}\nDropInPaths={folder / U.BASE.THEME} {folder / U.BASE.DROPIN}\nNeedDaemonReload=no\n').encode()

        self.common.command = command
        self.selection = self.create()

    def create(self):
        return U.UnitSelection(self.common, self.journal, self.plan, self.baseline_units,
            window=lambda: self.window, stopped=lambda: self.stopped,
            delivery=lambda folder, manifest, image: self.delivery and (folder, manifest, image) == (U.AFTER, U.MANIFEST, U.IMAGE),
            backup=lambda plan: dict(backupSha256=plan['backupSha256'], backupAfterStop=True, backupRestoreVerified=self.backup),
            readback=lambda: dict(state=self.outcome, schema={'target': '0138_designer_order_intents',
                'source': '0123_management_account_domains', 'unknown': None}[self.outcome],
                databaseIdentity=self.plan['databaseIdentity'], admissionOpened=False))

    def files(self):
        return {unit: (U.BASE.ROOT / (unit + '.d') / U.BASE.DROPIN).read_bytes() for unit in U.BASE.UNITS}

    def tearDown(self):
        U.BASE.ROOT = self.prior_root
        self.progress.close()
        F.RealProgressTests.tearDown(self)

    def test_selects_both_units_without_start_and_replays_without_rewriting(self):
        revision = self.progress.value['revision']
        result = self.selection.select()
        self.assertFalse(result['serviceStarted'] or result['admissionOpened'])
        self.assertEqual(self.files(), U.BASE.dropins(U.AFTER))
        metadata = {unit: (U.BASE.ROOT / (unit + '.d') / U.BASE.DROPIN).stat().st_ino for unit in U.BASE.UNITS}
        self.assertEqual(self.create().select(), result)
        self.assertEqual(metadata, {unit: (U.BASE.ROOT / (unit + '.d') / U.BASE.DROPIN).stat().st_ino for unit in U.BASE.UNITS})
        self.assertEqual(self.progress.value['revision'], revision)
        self.assertFalse(any('start' in call or 'stop' in call for call in self.calls))

    def test_partial_replacement_resumes_only_forward(self):
        replace = self.selection.units.replace
        def interrupted(*args):
            replace(*args)
            raise OSError('SYNTHETIC_AFTER_FIRST_UNIT_REPLACEMENT')
        self.selection.units.replace = interrupted
        with self.assertRaises(OSError):
            self.selection.select()
        self.assertEqual(sum(self.files()[unit] == U.BASE.dropins(U.AFTER)[unit] for unit in U.BASE.UNITS), 1)
        self.create().select()
        self.assertEqual(self.files(), U.BASE.dropins(U.AFTER))

    def test_source_or_unknown_database_refused_before_intent(self):
        for outcome in ('source', 'unknown'):
            self.outcome = outcome
            with self.subTest(outcome=outcome), self.assertRaises(ValueError):
                self.selection.select()
            self.assertFalse(self.selection.intent.exists())
        self.assertEqual(self.files(), U.BASE.dropins(U.BEFORE))

    def test_missing_window_stop_backup_or_delivery_refuses_writes(self):
        for name in ('window', 'stopped', 'backup', 'delivery'):
            setattr(self, name, False)
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.selection.select()
            setattr(self, name, True)
        self.assertEqual(self.files(), U.BASE.dropins(U.BEFORE))
        self.assertFalse(self.selection.intent.exists())

    def test_foreign_second_unit_blocks_first_replacement(self):
        second = U.BASE.ROOT / (U.BASE.RECOVERY + '.d') / U.BASE.DROPIN
        second.write_bytes(b'foreign-unit')
        with self.assertRaises(ValueError):
            self.selection.select()
        self.assertEqual(self.files()[U.BASE.MAIN], U.BASE.dropins(U.BEFORE)[U.BASE.MAIN])

    def test_progress_drift_refuses_service_commands(self):
        self.progress.path.write_bytes(self.common.canonical({**self.progress.value, 'revision': 99}))
        with self.assertRaises(ValueError):
            self.selection.select()
        self.assertEqual(self.calls, [])


if __name__ == '__main__':
    unittest.main()
