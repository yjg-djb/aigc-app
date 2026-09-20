"""Real Linux clock, journal and immutable file; synthetic accepted DB proof."""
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


H = load('journal_rehearsal', 'rehearse-session-switch-journal.py')
W = load('window', 'session-review-proof-window.py')


class WindowTests(unittest.TestCase):
    reopen = H.JournalTests.reopen

    def setUp(self):
        H.JournalTests.setUp(self)
        self.now = {'bootId': '12345678-1234-1234-1234-123456789abc', 'uptime': 1000, 'wall': 1800000000}
        self.queries = 0
        self.window = W.RestartWindow(H.C, self.journal, H.F.PLAN, lambda: dict(self.now))

    def database(self, sql):
        self.assertEqual(sql, W.SQL)
        self.queries += 1
        return {'databaseNow': self.now['wall'], 'acceptanceId': W.ACCEPTANCE, 'scopeHash': W.SCOPE,
                'state': 'completed', 'purpose': 'probe', 'decision': 'allow', 'completedAt': self.now['wall'] - 3600}

    def advance(self, seconds):
        self.now['uptime'] += seconds
        self.now['wall'] += seconds

    def test_real_linux_clock(self):
        first, last = W.clock(), W.clock()
        self.assertGreaterEqual(W.elapsed(first, last), 0)

    def test_persist_reopen_without_new_query(self):
        self.assertTrue(self.window.prepare(self.database))
        initial = self.window.path.read_bytes()
        self.assertEqual(self.window.path.stat().st_mode & 0o777, 0o400)
        self.reopen()
        self.window = W.RestartWindow(H.C, self.journal, H.F.PLAN, lambda: dict(self.now))
        self.advance(200)
        self.assertTrue(self.window.prepare(self.database))
        self.assertEqual(self.queries, 1)
        self.assertEqual(self.window.path.read_bytes(), initial)

    def test_expired_stop_window_never_refreshes(self):
        self.window.prepare(self.database)
        initial = self.window.path.read_bytes()
        self.advance(301)
        with self.assertRaises(ValueError):
            self.window.prepare(self.database)
        self.assertEqual(self.queries, 1)
        self.assertEqual(self.window.path.read_bytes(), initial)

    def test_later_stages_do_not_query_stopped_database(self):
        self.window.prepare(self.database)
        self.advance(500)
        self.assertTrue(self.window.verify('select'))
        self.advance(300)
        self.assertTrue(self.window.verify('start'))
        self.advance(600)
        self.assertTrue(self.window.verify('finish'))
        self.assertEqual(self.queries, 1)

    def test_partial_file_does_not_trigger_query(self):
        H.C.write_new(self.window.path, b'{', 0o400)
        with self.assertRaises(ValueError):
            self.window.prepare(self.database)
        self.assertEqual(self.queries, 0)

    def test_symlink_refused(self):
        self.window.path.symlink_to(self.progress.path)
        with self.assertRaises(OSError):
            self.window.prepare(self.database)
        self.assertEqual(self.queries, 0)

    def test_cannot_capture_after_switch_begins(self):
        self.journal.write_entry(H.entry('prepared'))
        with self.assertRaises(ValueError):
            self.window.prepare(self.database)
        self.assertEqual(self.queries, 0)

    def test_boot_change_invalidates_persisted_window(self):
        self.window.prepare(self.database)
        self.now['bootId'] = '87654321-1234-1234-1234-123456789abc'
        with self.assertRaises(ValueError):
            self.window.verify('start')


if __name__ == '__main__':
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(WindowTests))
    print(json.dumps({'suite': 'session-proof-window-linux', 'tests': result.testsRun, 'passed': result.wasSuccessful(),
                      'realLinuxClockAndFiles': True, 'databaseSynthetic': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
