"""Controlled runtime/SQL observations for fixed successor adapter boundaries."""
import copy
import hashlib
import json
import types
import unittest
import test_session_review_database as F
import test_designer_unit_selection as L

D = L.load(L.ROOT / 'ops/designer-orders/maintenance-successor-database.py')


class SuccessorDatabaseTests(unittest.TestCase):
    guard = F.DatabaseTests.guard
    docker = F.DatabaseTests.docker

    def setUp(self):
        F.DatabaseTests.setUp(self)
        self.state['runtimeTemplateSha256'] = D.TEMPLATE
        runtime = self.runtimes['after']
        runtime['manifest'] = dict(newTemplateSha256=D.TEMPLATE, schema=D.SCHEMA)
        runtime['state'].RUNTIME = types.SimpleNamespace(TEMPLATE_SHA256=D.TEMPLATE)
        self.identity = ['ido-designer-maintenance-database-v1', '123456789', '16384', 'ido_mobile_candidate_' + D.BASE.ID]
        self.identity_sha = hashlib.sha256(json.dumps(self.identity, separators=(',', ':')).encode()).hexdigest()
        self.db = D.SuccessorDatabase(self.common, runtime, lambda: copy.deepcopy(self.state), self.guard, self.identity_sha)
        self.result = dict(identity=self.identity, ledger=D.LEDGER)
        self.output = json.dumps(self.result).encode()

    def test_fixed_read_only_socket_query_and_fresh_replay(self):
        expected = dict(state='target', schema=D.SCHEMA, databaseIdentity=self.identity_sha, admissionOpened=False)
        self.assertEqual(self.db.readback(), expected)
        self.assertEqual(self.db.readback(), expected)
        self.assertEqual(len(self.calls), 2)
        args, raw, options = self.calls[0]
        self.assertEqual(args[:5], ['exec', '-i', '--user', 'postgres', self.container['Id']])
        self.assertIn('/var/run/postgresql', args)
        self.assertNotIn('PGPASSWORD', str(args))
        self.assertEqual(raw, (D.BASE.PREFIX + D.SQL + '\nROLLBACK;\n').encode())
        self.assertEqual(options, dict(timeout=15, limit=65536))

    def test_foreign_cluster_or_database_identity_refused(self):
        for index, value in [(1, '999'), (2, '999'), (3, 'other_database')]:
            result = copy.deepcopy(self.result)
            result['identity'][index] = value
            self.output = json.dumps(result).encode()
            with self.subTest(index=index), self.assertRaises(ValueError):
                self.db.readback()

    def test_incomplete_extra_or_changed_ledger_refused(self):
        for change in [dict(count=126), dict(count=128), dict(head='0123_management_account_domains'),
                       dict(sha256='0' * 64), dict(count=True)]:
            self.output = json.dumps({**self.result, 'ledger': {**D.LEDGER, **change}}).encode()
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.db.readback()

    def test_wrong_runtime_and_container_binding_refuse_before_query(self):
        self.state['status'] = 'stopped'
        with self.assertRaises(ValueError):
            self.db.readback()
        self.state['status'] = 'ready'
        self.container['Config']['Labels']['io.ido.mobile-candidate-role'] = 'identity-db'
        with self.assertRaises(ValueError):
            self.db.readback()
        self.assertEqual(self.calls, [])

    def test_restart_or_runtime_change_during_query_refuses_result(self):
        original = copy.deepcopy(self.state)
        for mutation in [lambda: self.container.update(RestartCount=self.container['RestartCount'] + 1),
                         lambda: self.state.update(pending={'changed': True})]:
            self.state = copy.deepcopy(original)
            def changed(*args, **kwargs):
                mutation()
                return self.output
            self.common.docker = changed
            with self.assertRaises(ValueError):
                self.db.readback()

    def test_arbitrary_sql_and_revoked_guard_never_query(self):
        for sql in ('SELECT 1;', D.SQL + 'DELETE FROM payments;', 'BEGIN READ WRITE;'):
            with self.assertRaises(ValueError):
                self.db.database(sql)
        self.db.guard = lambda: False
        with self.assertRaises(ValueError):
            self.db.readback()
        self.assertEqual(self.calls, [])

    def test_malformed_duplicate_or_multiple_rows_refused(self):
        for raw in (b'{', b'{"identity":[],"identity":[]}', b'{}\n{}', b'[]', b''):
            self.output = raw
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                self.db.readback()


if __name__ == '__main__':
    unittest.main()
