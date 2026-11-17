"""Real Linux filesystem and original root lease; all business evidence synthetic."""
import copy
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import time
import unittest
from unittest.mock import patch
import uuid

import deployment_lease as L
import maintenance_journal as M


class JournalTests(unittest.TestCase):
    def setUp(self):
        self.base = Path('/run/ido-maintenance-journal-test-' + uuid.uuid4().hex)
        self.base.mkdir(mode=0o700)
        self.identity = M.identity(self.base.stat())
        self.private = self.base / 'deployment'
        self.private.mkdir(mode=0o700)
        progress = dict(format='ido-ai-deployment-progress-v1', executionId=L.EXECUTION,
                        manifestSha256=L.MANIFEST, revision=289, phase='opened', history='synthetic')
        self.progress = M.canonical(progress)
        for name, raw in (('lock', b''), ('progress.json', self.progress)):
            (self.private / name).write_bytes(raw); (self.private / name).chmod(0o600)
        self.lease = L._Lease(self.private, L.EXECUTION, L.MANIFEST, M.sha(self.progress),
                              lambda: True, lambda raw: raw == self.progress)
        self.plan = dict(format='ido-launch0149-maintenance-plan-v1', executionId=L.EXECUTION,
            operationId=str(uuid.uuid4()), sourceCommit=M.SOURCE, progressRevision=289,
            expiresAt=int(time.time()) + 1700, recoveryMode='stop-only-no-replay',
            **{key:hashlib.sha256(key.encode()).hexdigest() for key in M.HASH_FIELDS})
        self.plan['progressSha256'] = M.sha(self.progress)
        self.handles = []

    def tearDown(self):
        for handle in reversed(self.handles): handle.close()
        self.lease.close()
        assert M.identity(self.base.lstat()) == self.identity and self.base.parent == Path('/run')
        shutil.rmtree(self.base)

    def create(self, **kwargs):
        value = M.MaintenanceJournal.create(self.lease, self.plan,
                    kwargs.get('auth', lambda plan: plan == self.plan), kwargs.get('guard', lambda *_: True))
        self.handles.append(value)
        return value

    def reopen(self):
        value = M.MaintenanceJournal.open_readonly(self.lease, self.plan, lambda plan: plan == self.plan)
        self.handles.append(value)
        return value

    def complete_first(self, journal, outcome='confirmed'):
        token = journal.attempt(M.ACTIONS[0])
        self.assertTrue(journal.authorize_dispatch(token))
        journal.complete(token, outcome, 'a' * 64, lambda *_: True)
        return token

    def test_real_lease_full_record_chain_and_progress_unchanged(self):
        journal = self.create()
        self.assertTrue(self.lease.assert_held())
        for action in M.ACTIONS:
            token = journal.attempt(action)
            self.assertTrue(journal.authorize_dispatch(token))
            journal.complete(token, 'confirmed', M.sha(action.encode()), lambda *_: True)
        state = journal.snapshot()
        self.assertEqual(state['revision'], 14)
        self.assertEqual(state['lastAction'], 'verify-maintenance-db')
        self.assertFalse(state['writerQuiescenceVerified'])
        self.assertFalse(state['deploymentReady'])
        self.assertEqual((self.private / 'progress.json').read_bytes(), self.progress)
        self.assertEqual(self.reopen().snapshot(), state)
        self.assertEqual((self.private/M.DIRECTORY/'plan.json').stat().st_mode & 0o777, 0o400)
        self.assertEqual((self.private/M.DIRECTORY/'events.json').stat().st_mode & 0o777, 0o600)
        with self.assertRaisesRegex(ValueError, 'NEXT_ACTION'):
            journal.attempt(M.ACTIONS[0])

    def test_existing_operation_different_uuid_cannot_be_recreated(self):
        self.create()
        self.plan['operationId'] = str(uuid.uuid4())
        with self.assertRaises(FileExistsError): self.create()
        with self.assertRaisesRegex(ValueError, 'PLAN_CHANGED'): self.reopen()

    def test_readonly_reopen_never_dispatches(self):
        self.create().close()
        value = self.reopen()
        with self.assertRaisesRegex(ValueError, 'RUN_GUARD_REFUSED'):
            value.attempt(M.ACTIONS[0])
        self.assertTrue(self.lease.poisoned)
        with self.assertRaisesRegex(ValueError,'DEPLOYMENT_LEASE_NOT_HELD'):value.snapshot()
        # Fixture postmortem bytes, never fresh authorization or a replay.
        self.assertEqual(json.loads((self.private/M.DIRECTORY/'events.json').read_bytes())['revision'],0)

    def test_skipped_and_reordered_actions_rejected_before_write(self):
        journal = self.create()
        for action in M.ACTIONS[1:]:
            with self.assertRaisesRegex(ValueError, 'NEXT_ACTION'):
                journal.attempt(action)
        self.assertEqual(journal.snapshot()['revision'], 0)

    def test_dispatch_and_result_tokens_single_use(self):
        journal = self.create()
        token = journal.attempt(M.ACTIONS[0])
        journal.authorize_dispatch(token)
        with self.assertRaisesRegex(ValueError, 'TOKEN_UNAVAILABLE'): journal.authorize_dispatch(token)
        journal.complete(token, 'confirmed', 'a' * 64, lambda *_: True)
        with self.assertRaisesRegex(ValueError, 'TOKEN_UNAVAILABLE'):
            journal.complete(token, 'confirmed', 'a' * 64, lambda *_: True)

    def test_dispatch_guard_failure_consumes_token_without_replay(self):
        allowed = [True]
        journal = self.create(guard=lambda *_: allowed[0])
        token = journal.attempt(M.ACTIONS[0]); allowed[0] = False
        with self.assertRaisesRegex(ValueError, 'RUN_GUARD_REFUSED'): journal.authorize_dispatch(token)
        allowed[0] = True
        with self.assertRaisesRegex(ValueError, 'TOKEN_UNAVAILABLE'): journal.authorize_dispatch(token)
        for outcome in ('confirmed', 'unknown'):
            with self.assertRaisesRegex(ValueError, 'TOKEN_UNAVAILABLE'):
                journal.complete(token, outcome, 'b' * 64, lambda *_: True)
        self.assertTrue(self.lease.poisoned)
        with self.assertRaisesRegex(ValueError,'DEPLOYMENT_LEASE_NOT_HELD'):journal.snapshot()
        # The failed dispatch preserves its attempted record without replay.
        self.assertEqual(json.loads((self.private/M.DIRECTORY/'events.json').read_bytes())['events'][-1]['phase'],'attempted')
        self.assertTrue(token.consumed)
        self.assertFalse(token.dispatched)

    def test_expired_dispatch_never_authorizes_completion(self):
        journal=self.create();token=journal.attempt(M.ACTIONS[0])
        with patch.object(M.time,'time',return_value=self.plan['expiresAt']+1):
            with self.assertRaisesRegex(ValueError,'WINDOW_EXPIRED'):journal.authorize_dispatch(token)
        with self.assertRaisesRegex(ValueError,'TOKEN_UNAVAILABLE'):
            journal.complete(token,'confirmed','a'*64,lambda *_:True)
        self.assertFalse(token.dispatched)

    def test_unknown_is_terminal(self):
        journal = self.create(); self.complete_first(journal, 'unknown')
        before = journal.raw
        with self.assertRaisesRegex(ValueError, 'NEXT_ACTION'): journal.attempt(M.ACTIONS[1])
        self.assertEqual(journal.raw, before)

    def test_unconfirmed_attempt_is_not_replayed_on_reopen(self):
        journal = self.create(); journal.attempt(M.ACTIONS[0]); journal.close()
        again = self.reopen()
        self.assertEqual(again.snapshot()['lastPhase'], 'attempted')
        with self.assertRaisesRegex(ValueError, 'NEXT_ACTION'): again.attempt(M.ACTIONS[0])

    def test_expired_window_blocks_action_but_allows_result_record(self):
        journal = self.create(); token = journal.attempt(M.ACTIONS[0]); journal.authorize_dispatch(token)
        with patch.object(M.time, 'time', return_value=self.plan['expiresAt'] + 1):
            journal.complete(token, 'confirmed', 'c' * 64, lambda *_: True)
            with self.assertRaisesRegex(ValueError, 'WINDOW_EXPIRED'): journal.attempt(M.ACTIONS[1])

    def test_forged_plan_cannot_authenticate(self):
        with self.assertRaisesRegex(ValueError, 'PLAN_AUTHENTICATION'): self.create(auth=lambda _: False)
        self.assertFalse((self.private/M.DIRECTORY).exists())

    def test_wrong_progress_binding_cannot_create(self):
        self.plan['progressRevision'] += 1
        with self.assertRaisesRegex(ValueError, 'PLAN_BINDING'): self.create()
        self.assertFalse((self.private/M.DIRECTORY).exists())

    def test_create_fsync_failures_keep_partial_state_and_never_recreate(self):
        real = M.os.fsync
        # Parent, plan file, plan directory, events file, final directory.
        for target in range(1, 6):
            with self.subTest(fsync=target):
                calls = [0]
                def fail(fd):
                    calls[0] += 1
                    if calls[0] == target: raise OSError('synthetic')
                    return real(fd)
                with patch.object(M.os, 'fsync', side_effect=fail):
                    with self.assertRaises(M.PersistenceFailure) as caught: self.create()
                self.assertTrue(caught.exception.report['partialStateRetained'])
                self.assertFalse(caught.exception.report['dispatchTokenIssued'])
                with self.assertRaises(FileExistsError): self.create()
                # Test-owned evidence remains until explicit per-case teardown.
                folder = self.private/M.DIRECTORY
                assert folder.parent==self.private and not folder.is_symlink()
                shutil.rmtree(folder)

    def test_append_replace_before_and_lost_response_are_poisoned(self):
        for after in (False, True):
            with self.subTest(replace_happened=after):
                if after:
                    self.lease.close()
                    self.lease = L._Lease(self.private, L.EXECUTION, L.MANIFEST, M.sha(self.progress),
                                          lambda: True, lambda raw: raw == self.progress)
                journal = self.create(); real = M.os.replace
                def fail(*args, **kwargs):
                    if after: real(*args, **kwargs)
                    raise OSError('synthetic')
                with patch.object(M.os, 'replace', side_effect=fail):
                    with self.assertRaises(M.PersistenceFailure) as caught: journal.attempt(M.ACTIONS[0])
                self.assertEqual(caught.exception.report['diskState'], 'after' if after else 'before')
                self.assertFalse(caught.exception.report['dispatchTokenIssued'])
                self.assertTrue(journal.poisoned)
                with self.assertRaisesRegex(ValueError, 'POISONED'): journal.snapshot()
                journal.close()
                folder=self.private/M.DIRECTORY; assert folder.parent==self.private
                shutil.rmtree(folder)

    def test_append_file_fsync_failure_no_dispatch_and_partial_temp_retained(self):
        journal=self.create()
        with patch.object(M.os, 'fsync', side_effect=OSError('synthetic')):
            with self.assertRaises(M.PersistenceFailure) as caught: journal.attempt(M.ACTIONS[0])
        self.assertTrue(journal.poisoned)
        self.assertFalse(caught.exception.report['dispatchTokenIssued'])
        self.assertTrue(any(p.name.startswith('.events-') for p in (self.private/M.DIRECTORY).iterdir()))
        self.assertEqual(self.reopen().snapshot()['revision'], 0)

    def test_directory_fsync_unknown_exact_after_observed_without_authority(self):
        journal=self.create(); real=M.os.fsync
        def fail(fd):
            if fd==journal.directory: raise OSError('synthetic')
            return real(fd)
        with patch.object(M.os, 'fsync', side_effect=fail):
            with self.assertRaises(M.PersistenceFailure) as caught: journal.attempt(M.ACTIONS[0])
        self.assertTrue(caught.exception.report['replacementAcknowledged'])
        self.assertEqual(caught.exception.report['diskState'],'after')
        self.assertFalse(caught.exception.report['directoryFsyncAcknowledged'])
        self.assertFalse(caught.exception.report['dispatchTokenIssued'])
        self.assertEqual(self.reopen().snapshot()['lastPhase'],'attempted')

    def test_confirmation_write_unknown_does_not_restore_action_right(self):
        journal=self.create(); token=journal.attempt(M.ACTIONS[0]); journal.authorize_dispatch(token)
        real=M.os.replace
        def fail(*args,**kwargs):
            real(*args,**kwargs); raise OSError('synthetic')
        with patch.object(M.os,'replace',side_effect=fail):
            with self.assertRaises(M.PersistenceFailure): journal.complete(token,'confirmed','f'*64,lambda *_:True)
        again=self.reopen()
        self.assertEqual(again.snapshot()['lastPhase'],'confirmed')
        with self.assertRaisesRegex(ValueError,'TOKEN_UNAVAILABLE'): journal.authorize_dispatch(token)
        with self.assertRaisesRegex(ValueError,'RUN_GUARD_REFUSED'): again.attempt(M.ACTIONS[1])

    def test_plan_and_event_substitution_rejected(self):
        journal=self.create()
        target=self.private/M.DIRECTORY/'events.json'
        target.write_bytes(M.canonical({**M.initial(self.plan),'revision':1}))
        with self.assertRaisesRegex(ValueError,'EVENTS_CHANGED'): journal.snapshot()
        # A failed guarded read latches the original lease; never reuse it.
        with self.assertRaisesRegex(ValueError,'NOT_HELD'): self.reopen()
        self.lease.close()
        self.lease = L._Lease(self.private, L.EXECUTION, L.MANIFEST, M.sha(self.progress),
                              lambda: True, lambda raw: raw == self.progress)
        with self.assertRaisesRegex(ValueError,'EVENTS_LIMIT'): self.reopen()

    def test_symlink_event_refused(self):
        journal=self.create();folder=self.private/M.DIRECTORY
        (folder/'events.json').rename(folder/'events-old')
        (folder/'events.json').symlink_to('events-old')
        with self.assertRaises(OSError): journal.snapshot()

    def test_callback_change_before_dispatch_is_detected(self):
        mutate=[False]
        def guard(*_):
            if mutate[0]: (self.private/M.DIRECTORY/'events.json').write_bytes(b'changed')
            return True
        journal=self.create(guard=guard);token=journal.attempt(M.ACTIONS[0]);mutate[0]=True
        with self.assertRaisesRegex(ValueError,'EVENTS_CHANGED'): journal.authorize_dispatch(token)
        self.assertTrue(token.consumed)
        self.assertFalse(token.dispatched)

    def test_fork_cannot_use_parent_token_or_journal(self):
        journal=self.create();token=journal.attempt(M.ACTIONS[0]);child=os.fork()
        if child==0:
            try:
                try: journal.authorize_dispatch(token)
                except ValueError: os._exit(0)
                os._exit(1)
            except BaseException: os._exit(2)
        _,status=os.waitpid(child,0)
        self.assertEqual(os.waitstatus_to_exitcode(status),0)
        self.assertTrue(journal.authorize_dispatch(token))

    def test_chain_tamper_rejected(self):
        journal=self.create();self.complete_first(journal)
        value=M.decode(journal.raw);value['events'][1]['previousSha256']='0'*64
        with self.assertRaisesRegex(ValueError,'EVENT_CHAIN'):M.validate_events(value,self.plan)

    def test_process_exit_after_durable_attempt_reopens_readonly(self):
        self.lease.close()
        child=os.fork()
        if child==0:
            try:
                lease=L._Lease(self.private,L.EXECUTION,L.MANIFEST,M.sha(self.progress),
                               lambda:True,lambda raw:raw==self.progress)
                journal=M.MaintenanceJournal.create(lease,self.plan,lambda p:p==self.plan,lambda *_:True)
                journal.attempt(M.ACTIONS[0])
                # No destructor/close path; kernel releases original lock.
                os._exit(23)
            except BaseException:os._exit(31)
        _,status=os.waitpid(child,0)
        self.assertEqual(os.waitstatus_to_exitcode(status),23)
        self.lease=L._Lease(self.private,L.EXECUTION,L.MANIFEST,M.sha(self.progress),
                            lambda:True,lambda raw:raw==self.progress)
        again=self.reopen()
        self.assertEqual(again.snapshot()['lastPhase'],'attempted')
        self.assertEqual(again.snapshot()['revision'],1)
        self.assertFalse(again.writable)
        with self.assertRaisesRegex(ValueError,'NEXT_ACTION'):again.attempt(M.ACTIONS[0])


if __name__=='__main__':
    if sys.platform!='linux' or os.geteuid()!=0: raise SystemExit('TEST_ROOT_LINUX_REQUIRED')
    unittest.main(verbosity=2)
