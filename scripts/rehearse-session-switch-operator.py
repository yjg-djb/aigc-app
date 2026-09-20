"""Component integration: real root journals/files, synthetic Host/systemctl/IPC."""
import importlib.util
import json
from pathlib import Path
import unittest

SRC = Path('/work/src')


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, SRC / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


SC = load('service_rehearsal', 'rehearse-session-service-control.py')
H = SC.H
W = load('window', 'session-review-proof-window.py')
U = load('units', 'session-review-unit-switch.py')
O = load('operator', 'session-review-switch-operator.py')
MODULES = {'flow': H.F, 'journal': H.J, 'window': W, 'units': U, 'services': SC.S}
BASELINE = {u: {'unit': b'[Unit]\nDescription=synthetic baseline\n', 'theme': b'[Service]\n# synthetic theme\n'} for u in U.UNITS}


class Host:
    def __init__(self):
        self.opened, self.running, self.target = True, True, 'before'
        self.authorized, self.files, self.review = True, True, True
        self.queries, self.transitions = 0, 0
        self.after_stop_delay = 0
        self.transition_failure = False
        self.now = {'bootId': '12345678-1234-1234-1234-123456789abc', 'uptime': 1000, 'wall': 1800000000}
        self.fake = SC.Systemctl()
        self.fake.state[U.MAIN]['ActiveState'] = 'active'

    def command(self, args, **kwargs):
        if args[1] == 'show' and args[3] == '--property=ActiveState':
            return self.fake.state[args[2]]['ActiveState'].encode()
        if args[1] == 'show' and args[3] == '--property=FragmentPath,DropInPaths,NeedDaemonReload':
            unit = args[2]
            folder = U.ROOT / (unit + '.d')
            return (f'FragmentPath={U.ROOT / unit}\nDropInPaths={folder / U.THEME} {folder / U.DROPIN}\nNeedDaemonReload=no\n').encode()
        if args[1] == 'daemon-reload':
            return b''
        try:
            return self.fake.command(args, **kwargs)
        finally:
            self.running = self.fake.state[U.MAIN]['ActiveState'] == 'active'
            if args[1] == 'stop':
                self.now['uptime'] += self.after_stop_delay
                self.now['wall'] += self.after_stop_delay

    def authorize(self, plan, mode):
        return self.authorized and plan == H.F.PLAN and mode in ('apply', 'recover', 'finish')

    def verify_public_files(self, plan):
        return self.files and plan == H.F.PLAN

    def admission(self):
        return self.opened

    def set_admission(self, opened):
        self.opened = opened
        return True

    def verify_ready(self, target, opened):
        return self.running and self.target == target and self.opened == opened and self.verify_effective_units(target)

    def verify_idle(self):
        return self.running

    def verify_all_stopped(self):
        return not self.running

    def verify_candidate_state(self):
        return self.target == 'after'

    def verify_selectable_state(self):
        return not self.running and self.target in ('before', 'after')

    def verify_effective_units(self, target):
        expected = U.dropins(U.BEFORE if target == 'before' else U.AFTER)
        return all((U.ROOT / (u + '.d') / U.DROPIN).read_bytes() == expected[u] for u in U.UNITS)

    def verify_review_and_budget(self, source):
        assert source in ('live', 'preserved')
        if source == 'live':
            assert self.running  # No live DB-dependent check after stopping.
        return self.review

    def database(self, sql):
        assert self.running and sql == W.SQL
        self.queries += 1
        return {'databaseNow': self.now['wall'], 'acceptanceId': W.ACCEPTANCE, 'scopeHash': W.SCOPE,
                'state': 'completed', 'purpose': 'probe', 'decision': 'allow', 'completedAt': self.now['wall'] - 3600}

    def transition_candidate(self, guard):
        assert guard()
        if self.target != 'after':
            self.target = 'after'
            self.transitions += 1
        if self.transition_failure:
            raise RuntimeError('synthetic transition acknowledgement lost')
        return True


class OperatorTests(unittest.TestCase):
    reopen = H.JournalTests.reopen

    def setUp(self):
        H.JournalTests.setUp(self)
        U.ROOT = H.C.PRIVATE / 'units'
        U.ROOT.mkdir(mode=0o700)
        for unit in U.UNITS:
            (U.ROOT / unit).write_bytes(BASELINE[unit]['unit'])
            folder = U.ROOT / (unit + '.d')
            folder.mkdir()
            (folder / U.THEME).write_bytes(BASELINE[unit]['theme'])
            (folder / U.DROPIN).write_bytes(U.dropins(U.BEFORE)[unit])
        self.host = Host()
        original = H.C.command
        H.C.command = self.host.command
        self.addCleanup(setattr, H.C, 'command', original)
        self.operator = self.make()

    def make(self):
        return O.SwitchOperator(MODULES, H.C, self.progress, self.host, BASELINE, lambda: dict(self.host.now))

    def rejected(self, mode='apply'):
        with self.assertRaises(H.F.SwitchFailed):
            self.operator.execute(mode)

    def test_success_all_components_except_host(self):
        self.assertEqual(self.operator.execute('apply')['status'], 'candidate-ready')
        self.assertTrue(self.host.opened)
        self.assertEqual(self.host.queries, 1)
        self.assertEqual(self.host.transitions, 1)
        self.assertEqual([a for a, _, _ in self.host.fake.calls if a != 'show'], ['stop', 'start'])
        self.assertEqual(self.operator.read_entry()['stage'], 'complete')

    def test_closed_original_stays_closed(self):
        self.host.opened = False
        self.operator.execute('apply')
        self.assertFalse(self.host.opened)

    def test_no_authorization_zero_actions(self):
        self.host.authorized = False
        self.rejected()
        self.assertEqual(self.host.fake.calls, [])
        self.assertEqual(self.host.queries, 0)

    def test_changed_files_zero_actions(self):
        self.host.files = False
        self.rejected()
        self.assertEqual(self.host.fake.calls, [])

    def test_invalid_review_does_not_close(self):
        self.host.review = False
        self.rejected()
        self.assertTrue(self.host.opened and self.host.running)

    def test_expiry_after_stop_keeps_closed_no_start(self):
        self.host.after_stop_delay = 701
        self.rejected()
        self.assertFalse(self.host.opened or self.host.running)
        self.assertFalse(any(a == 'start' for a, _, _ in self.host.fake.calls))

    def test_partial_state_transition_resumes_forward(self):
        self.host.transition_failure = True
        self.rejected()
        self.assertFalse(self.host.opened)
        self.host.transition_failure = False
        self.reopen()
        self.operator = self.make()
        self.operator.execute('recover')
        self.assertEqual(self.host.transitions, 1)
        self.assertEqual(self.host.queries, 1)

    def test_partial_unit_selection_resumes(self):
        original = self.operator.units.replace
        def replace(*args):
            original(*args)
            raise RuntimeError('synthetic interruption after one unit')
        self.operator.units.replace = replace
        self.rejected()
        self.reopen()
        self.operator = self.make()
        self.operator.execute('recover')
        self.assertEqual(self.host.transitions, 1)

    def test_unknown_start_finish_uses_finish_time_budget(self):
        self.host.fake.after_start = True
        self.rejected()
        self.host.now['uptime'] += 1100
        self.host.now['wall'] += 1100
        self.reopen()
        self.operator = self.make()
        self.operator.execute('finish')
        self.assertEqual(sum(a == 'start' for a, _, _ in self.host.fake.calls), 1)
        self.assertTrue(self.host.opened)

    def test_completed_status_after_window_expired_is_readonly(self):
        self.operator.execute('apply')
        previous = list(self.host.fake.calls)
        self.host.now['uptime'] += 3600
        self.host.now['wall'] += 3600
        self.operator.execute('finish')
        self.assertEqual(previous, self.host.fake.calls)


if __name__ == '__main__':
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(OperatorTests))
    print(json.dumps({'suite': 'session-switch-operator-linux', 'tests': result.testsRun, 'passed': result.wasSuccessful(),
                      'realJournalsClaimsWindowsUnitFiles': True, 'hostAndSystemctlSynthetic': True,
                      'serviceUserTransitionSynthetic': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
