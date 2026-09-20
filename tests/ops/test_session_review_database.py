"""Deterministic database adapter checks; no real Docker/SQL in this suite."""
import copy
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace
import unittest

ROOT = Path(__file__).resolve().parents[2]


def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'ops/mobile-candidate' / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


D = load('session-review-database')
R = load('renew-session-review')
W = load('session-review-proof-window')


class DatabaseTests(unittest.TestCase):
    def setUp(self):
        self.state = {'runtimeTemplateSha256': 'before', 'status': 'ready', 'pending': None,
                      'resources': {'container': {'app-db': 'a' * 64}}}
        self.container = {'Id': 'a' * 64, 'Image': 'sha256:' + 'b' * 64, 'RestartCount': 0,
                          'State': {'Running': True, 'OOMKilled': False, 'StartedAt': '2026-09-20T00:00:00Z'},
                          'Config': {'Labels': {'io.ido.mobile-candidate-deployment': D.ID,
                                                'io.ido.mobile-candidate-role': 'app-db'}}}
        self.calls, self.guard_calls = [], 0
        self.output = json.dumps(dict.fromkeys(D.IDLE_KEYS, 0)).encode()
        self.runtimes = {key: {'manifest': {'newTemplateSha256': key},
                              'template': {'compose': {'services': {'app-db': {'image': self.container['Image']}}}},
                              'state': SimpleNamespace(validate=lambda *args: True)} for key in ('before', 'after')}
        self.common = SimpleNamespace(inspect=lambda *args: copy.deepcopy(self.container), docker=self.docker)
        self.db = D.Database(self.common, self.runtimes, lambda: copy.deepcopy(self.state), self.guard, R, W)

    def guard(self):
        self.guard_calls += 1
        return True

    def docker(self, args, raw, **kwargs):
        self.calls.append((args, raw, kwargs))
        return self.output

    def test_exact_read_only_command_and_idle(self):
        self.assertTrue(self.db.verify_idle(copy.deepcopy(self.state)))
        args, raw, options = self.calls[0]
        self.assertEqual(args, ['exec', '-i', '--user', 'postgres', 'a' * 64, 'psql', '-X', '--no-password',
                               '-h', '/var/run/postgresql', '-p', '5432', '-U', 'postgres',
                               '-d', 'ido_mobile_candidate_' + D.ID, '-qAt', '-v', 'ON_ERROR_STOP=1'])
        self.assertEqual(raw, (D.PREFIX + D.IDLE_SQL + '\nROLLBACK;\n').encode())
        self.assertEqual(options, {'timeout': 15, 'limit': 65536})
        self.assertEqual(self.guard_calls, 2)

    def test_arbitrary_or_extended_sql_never_dispatched(self):
        for sql in ('SELECT 1;', D.IDLE_SQL + 'DELETE FROM payments;', '\\! whoami', 'BEGIN READ WRITE;'):
            with self.assertRaises(ValueError):
                self.db.database(sql)
        self.assertEqual(self.calls, [])

    def test_guard_denial_never_dispatched(self):
        self.db.guard = lambda: False
        with self.assertRaises(ValueError):
            self.db.database(D.IDLE_SQL)
        self.assertEqual(self.calls, [])

    def test_wrong_image_role_deployment_and_stopped_refused(self):
        baseline = copy.deepcopy(self.container)
        for field in ('image', 'role', 'deployment', 'running'):
            self.container = copy.deepcopy(baseline)
            if field == 'image': self.container['Image'] = 'sha256:' + 'c' * 64
            if field == 'role': self.container['Config']['Labels']['io.ido.mobile-candidate-role'] = 'api'
            if field == 'deployment': self.container['Config']['Labels']['io.ido.mobile-candidate-deployment'] = 'wrong'
            if field == 'running': self.container['State']['Running'] = False
            with self.assertRaises(ValueError): self.db.database(D.IDLE_SQL)
        self.assertEqual(self.calls, [])

    def test_stopped_runtime_never_dispatched(self):
        self.state['status'] = 'stopped'
        with self.assertRaises(ValueError): self.db.database(D.IDLE_SQL)
        self.assertEqual(self.calls, [])

    def test_state_changed_during_query_refused(self):
        def changed(*args, **kwargs):
            self.state['pending'] = {'kind': 'container', 'role': 'api'}
            return self.output
        self.common.docker = changed
        with self.assertRaises(ValueError): self.db.database(D.IDLE_SQL)

    def test_container_restart_during_query_refused(self):
        def changed(*args, **kwargs):
            self.container['RestartCount'] += 1
            return self.output
        self.common.docker = changed
        with self.assertRaises(ValueError): self.db.database(D.IDLE_SQL)

    def test_each_active_category_blocks(self):
        for key in D.IDLE_KEYS:
            self.output = json.dumps({**dict.fromkeys(D.IDLE_KEYS, 0), key: 1}).encode()
            with self.assertRaises(ValueError): self.db.verify_idle(copy.deepcopy(self.state))

    def test_missing_extra_and_noninteger_counts_block(self):
        for counts in ({}, {**dict.fromkeys(D.IDLE_KEYS, 0), 'extra': 0},
                       {**dict.fromkeys(D.IDLE_KEYS, 0), 'jobs': False},
                       {**dict.fromkeys(D.IDLE_KEYS, 0), 'jobs': '0'}):
            self.output = json.dumps(counts).encode()
            with self.assertRaises(ValueError): self.db.verify_idle(copy.deepcopy(self.state))

    def test_malformed_duplicate_nonfinite_and_multiple_rows_refused(self):
        for raw in (b'{', b'{"a":1,"a":2}', b'{"a":NaN}', b'{}\n{}', b'[]', b''):
            self.output = raw
            with self.assertRaises(ValueError): self.db.database(D.IDLE_SQL)

    def test_output_limit_refused(self):
        self.output = b' ' * 65537
        with self.assertRaises(ValueError): self.db.database(D.IDLE_SQL)

    def test_query_failure_propagates_without_retry(self):
        def failed(*args, **kwargs):
            self.calls.append('attempt')
            raise TimeoutError('synthetic timeout')
        self.common.docker = failed
        with self.assertRaises(TimeoutError): self.db.database(D.IDLE_SQL)
        self.assertEqual(self.calls, ['attempt'])

    def test_all_existing_evidence_queries_are_allowlisted(self):
        count = len(self.db.allowed)
        self.assertEqual(count, 5)
        self.assertIn(W.SQL, self.db.allowed)
        self.output = ('f' * 64 + '\n').encode()
        self.assertEqual(self.db.database(D.ROW_SQL), 'f' * 64)
        self.output = b'not-a-digest'
        with self.assertRaises(ValueError): self.db.database(D.ROW_SQL)


if __name__ == '__main__':
    unittest.main()
