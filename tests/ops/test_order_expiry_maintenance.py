"""Maintenance adaptation/cleanup guards; no actual container or secret access."""
import copy
import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from unittest.mock import Mock

spec = importlib.util.spec_from_file_location('expiry_maintenance', Path(__file__).resolve().parents[2] / 'ops/mobile-candidate/order-expiry-maintenance.py')
M = importlib.util.module_from_spec(spec)
spec.loader.exec_module(M)


class Tests(unittest.TestCase):
    def setUp(self):
        self.leased = self.stopped = self.authorized = self.fresh = True
        self.opened = False
        self.entry = {'stage': 'stop-intent', 'stopAttempted': True}
        self.op = SimpleNamespace(plan=copy.deepcopy(M.B.binding.PLAN), mode='apply',
            journal=SimpleNamespace(assert_lease=lambda: self.leased),
            assert_lease_and_plan=lambda plan: self.leased,
            read_entry=lambda: dict(self.entry), backup_guard=lambda: self.fresh,
            host=SimpleNamespace(authorize=lambda *args: self.authorized,
                                 admission=lambda: self.opened, verify_all_stopped=lambda: self.stopped))
        self.scope = M.Scope(object(), self.op)

    def test_expired_window_blocks_work_but_allows_owned_cleanup_guard(self):
        self.fresh = False
        with self.assertRaises(ValueError):
            self.scope.guard()
        self.assertTrue(self.scope.guard(cleanup=True))

    def test_cleanup_does_not_bypass_lease_authority_or_stopped_state(self):
        for field in ('leased', 'stopped', 'authorized'):
            setattr(self, field, False)
            with self.assertRaises(ValueError):
                self.scope.guard(cleanup=True)
            setattr(self, field, True)
        self.opened = True
        with self.assertRaises(ValueError):
            self.scope.guard(cleanup=True)

    def test_before_stop_or_after_start_refused(self):
        for stage in ('prepared', 'closed', 'started', 'complete'):
            self.entry['stage'] = stage
            with self.assertRaises(ValueError):
                self.scope.guard(cleanup=True)

    def test_wrong_plan_refused(self):
        self.op.plan['scope'] = 'old-cutover'
        with self.assertRaises(ValueError):
            self.scope.guard(cleanup=True)

    def test_close_uses_original_verification_and_resets_cleanup_mode(self):
        obj = M.Maintenance.__new__(M.Maintenance)
        obj.op, obj.closing = self.scope, False
        self.fresh = False
        def close(instance):
            self.assertTrue(instance.closing)
            self.assertTrue(instance.stopped())
            raise RuntimeError('synthetic container ownership failure')
        with patch.object(M.B.Maintenance, 'close', close):
            with self.assertRaises(RuntimeError):
                obj.close()
        self.assertFalse(obj.closing)

    def test_stopped_uses_new_scope_not_old_operator_shape(self):
        obj = M.Maintenance.__new__(M.Maintenance)
        obj.op, obj.closing = self.scope, False
        self.assertTrue(obj.stopped())
        self.assertFalse(hasattr(self.scope, 'parent'))
        self.assertFalse(hasattr(self.scope, 'R'))

    def container_fixture(self):
        spec = importlib.util.spec_from_file_location('old_cutover_tests', Path(__file__).with_name('test_management_cutover.py'))
        old = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(old)
        case = old.CutoverTests()
        case.setUp()
        obj, value = case.maintenance()
        obj.__class__ = M.Maintenance
        del obj.stopped
        obj.op, obj.closing = self.scope, False
        value['Name'] = '/' + obj.name('app-db')
        value['Config']['Labels'] = {**obj.image_labels['app-db'], M.B.BASE.LABEL: 'test',
            M.B.BASE.LABEL + '.role': 'app-db', M.B.BASE.LABEL + '.plan': M.B.BASE.PLAN}
        value['Mounts'][0]['Source'] = str(self.scope.before / 'release/test/service-start.sh')
        obj.exists = lambda role: role == 'app-db'
        obj.secret = SimpleNamespace(close=Mock())
        obj.attachments = {}
        return obj, value

    def test_expired_window_still_closes_exact_owned_container(self):
        obj, value = self.container_fixture()
        calls = []
        def docker(args, **kwargs):
            calls.append(args)
            if args[:2] == ['container', 'stop']:
                value['State']['Running'] = False
            return b'abc\n'
        obj.C.docker = docker
        self.fresh = False
        obj.close()
        self.assertEqual([args[1] for args in calls if args[1] in ('stop', 'rm')], ['stop', 'rm'])
        obj.secret.close.assert_called_once()

    def test_expired_window_never_removes_foreign_container(self):
        obj, value = self.container_fixture()
        self.fresh = False
        value['Config']['Labels'][M.B.BASE.LABEL] = 'foreign'
        with self.assertRaisesRegex(ValueError, 'OWNER_CHANGED'):
            obj.close()
        self.assertFalse(any(call.args[0][1] in ('stop', 'rm') for call in obj.C.docker.call_args_list))
        obj.secret.close.assert_called_once()


if __name__ == '__main__':
    unittest.main()
