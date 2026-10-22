"""Actual Linux descriptors/flock/O_EXCL/fsync tests; no Docker or server."""
import importlib.util
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

from durable_action_log import DurableActionLog, ActionRefused

HERE = Path(__file__).resolve().parent
SUPPORT = Path(os.environ.get('REVIEW11_TEST_SUPPORT', HERE if (HERE / 'posix_release_journal.py').is_file()
                             else HERE.parent / 'release11-host-adapter'))
if sys.platform == 'linux':
    spec = importlib.util.spec_from_file_location('tested_posix_journal', SUPPORT / 'posix_release_journal.py')
    J = importlib.util.module_from_spec(spec); sys.modules[spec.name] = J; spec.loader.exec_module(J)


@unittest.skipUnless(sys.platform == 'linux', 'real POSIX journal requires Linux')
class ActionLogTests(unittest.TestCase):
    def setUp(self):
        self.parent = Path(tempfile.mkdtemp(prefix='review11-actions-', dir='/var/lib'))
        self.parent.chmod(0o700)
        self.root = self.parent / 'journal'; self.root.mkdir(mode=0o700)
        self.actions_root = self.parent / 'journal-actions'; self.actions_root.mkdir(mode=0o700)
        self.binding = J.Binding('deployment-one', 'execution-one', 'lease-one', 'window-one',
                                 'claim-one', 'a' * 64)
        self.main = J.ReleaseJournal(str(self.root), self.binding)
        self.main.persist_intent(); self.main.consume_stop_claim()
        self.allowed = True
        self.log = DurableActionLog(self.main, J, lambda: self.allowed)

    def tearDown(self):
        self.log.close(); self.main.close()
        shutil.rmtree(self.parent)

    def claim(self, action='db-create-app-db'):
        return self.log.claim(action, {'scopeSha256': 'b' * 64})

    def record(self, action='db-create-app-db'):
        value = {'verified': True, 'resultSha256': 'c' * 64}
        if action.startswith('db-create-'):
            value.update(role=action.removeprefix('db-create-'), containerId='d' * 64)
        return self.log.record(action, value)

    def test_real_records_bind_main_root_and_capture_identifier(self):
        self.assertTrue(self.claim()['freshDispatchClaim'])
        self.assertTrue(self.record()['durableAcknowledged'])
        state = self.log.read_state()
        self.assertFalse(state['dispatchAuthorized'])
        self.assertEqual(state['results']['db-create-app-db']['containerId'], 'd' * 64)
        self.assertEqual(sorted(p.name for p in self.actions_root.iterdir()),
                         ['action-000001.json', 'action-000002.json', 'owner.lock'])
        for name in ('action-000001.json', 'action-000002.json'):
            self.assertEqual((self.actions_root / name).stat().st_mode & 0o777, 0o400)

    def test_pending_claim_blocks_any_next_action_and_same_owner_replay(self):
        self.claim()
        with self.assertRaises(ActionRefused): self.claim('db-create-identity-db')
        self.assertEqual(len(list(self.actions_root.glob('action-*.json'))), 1)

    def test_completed_action_cannot_replay(self):
        self.claim(); self.record()
        with self.assertRaises(ActionRefused): self.claim()

    def test_reopen_completed_log_read_only(self):
        self.claim(); self.record(); self.log.close()
        self.log = DurableActionLog(self.main, J, lambda: True)
        self.assertTrue(self.log.read_state()['reopenedReadOnly'])
        with self.assertRaises(ActionRefused): self.claim('db-create-identity-db')

    def test_reopen_pending_log_cannot_record_or_dispatch(self):
        self.claim(); self.log.close()
        self.log = DurableActionLog(self.main, J, lambda: True)
        self.assertEqual(self.log.read_state()['pending'], 'db-create-app-db')
        with self.assertRaises(ActionRefused): self.record()

    def test_second_process_lock_and_forked_handle_refuse(self):
        pid = os.fork()
        if pid == 0:
            try:
                with self.assertRaises(ActionRefused): self.claim()
                with self.assertRaises(ActionRefused): DurableActionLog(self.main, J, lambda: True)
                os._exit(0)
            except BaseException:
                os._exit(1)
        _, status = os.waitpid(pid, 0)
        self.assertEqual(os.waitstatus_to_exitcode(status), 0)
        self.assertTrue(self.claim()['freshDispatchClaim'])

    def test_fsync_unknown_preserves_record_and_never_retries(self):
        with patch.object(J.os, 'fsync', side_effect=OSError('PRIVATE_SENTINEL')):
            with self.assertRaises(ActionRefused) as error: self.claim()
        self.assertNotIn('PRIVATE_SENTINEL', str(error.exception))
        self.assertTrue((self.actions_root / 'action-000001.json').exists())
        with self.assertRaises(ActionRefused): self.claim()
        self.log.close()
        self.log = DurableActionLog(self.main, J, lambda: True)
        self.assertEqual(self.log.read_state()['pending'], 'db-create-app-db')
        with self.assertRaises(ActionRefused): self.record()

    def test_partial_write_poison_survives_reopen(self):
        original = J.os.write
        called = False
        def partial(fd, raw):
            nonlocal called
            if called: raise OSError('PRIVATE_SENTINEL')
            called = True
            return original(fd, raw[:15])
        with patch.object(J.os, 'write', side_effect=partial):
            with self.assertRaises(ActionRefused): self.claim()
        self.log.close(); self.log = DurableActionLog(self.main, J, lambda: True)
        self.assertTrue(self.log.read_state()['uncertain'])
        with self.assertRaises(ActionRefused): self.claim()

    def test_parent_and_owner_lock_replacement_refuse(self):
        lock = self.actions_root / 'owner.lock'
        lock.rename(self.actions_root / 'saved-lock')
        lock.touch(mode=0o600)
        with self.assertRaises(ActionRefused): self.claim()

    def test_fixed_actions_root_replacement_refuses(self):
        self.actions_root.rename(self.parent / 'old-actions')
        self.actions_root.mkdir(mode=0o700)
        with self.assertRaises(ActionRefused): self.claim()
        self.assertFalse(list(self.actions_root.iterdir()))

    def test_second_log_handle_cannot_acquire_same_actions_lock(self):
        with self.assertRaises(ActionRefused): DurableActionLog(self.main, J, lambda: True)
        self.assertTrue(self.claim()['freshDispatchClaim'])

    def test_scope_closed_schema_rejects_plaintext_and_bool_digest(self):
        with self.assertRaises(ActionRefused): self.log.claim('backup-session', {'scopeSha256': True})
        self.assertFalse(list(self.actions_root.glob('action-*.json')))

    def test_external_guard_failure_no_record(self):
        self.allowed = False
        with self.assertRaises(ActionRefused): self.claim()
        self.assertFalse(list(self.actions_root.glob('action-*.json')))

    def test_capture_id_requires_fixed_role_and_complete_id(self):
        self.claim()
        with self.assertRaises(ActionRefused):
            self.log.record('db-create-app-db', {'verified': True, 'resultSha256': 'c' * 64,
                'role': 'identity-db', 'containerId': 'd' * 64})
        self.assertEqual(len(list(self.actions_root.glob('action-*.json'))), 1)

    def test_recovery_open_is_one_use_and_never_aliases_candidate_open(self):
        self.log.claim('recovery-open', {'scopeSha256': 'b' * 64})
        self.log.record('recovery-open', {'verified': True, 'resultSha256': 'c' * 64})
        self.assertEqual(self.log.read_state()['actions'], ['recovery-open'])
        with self.assertRaises(ActionRefused):
            self.log.claim('recovery-open', {'scopeSha256': 'b' * 64})


if __name__ == '__main__':
    unittest.main(verbosity=2)
