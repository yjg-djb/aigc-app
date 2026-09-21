"""Real root -> uid 1000 pipe, inherited lease, owner journal and unit files.

Only account lookup/Python path/source paths and systemd/DB/delivery observations
are fixtures. This is an isolated composition, not a production host acceptance.
"""
import os
from pathlib import Path
import pwd
import sys
import types
import unittest
from unittest.mock import patch

import test_designer_unit_selection as U
import test_designer_state_transition as S


class SelectionCompositionTests(U.UnitSelectionTests):
    def setUp(self):
        super().setUp()
        self.initial_state = dict(format=S.OLD.FORMAT, executionId=S.T.ID, authoritySha256=S.T.AUTHORITY,
            runtimeTemplateSha256=S.T.BEFORE, revision=7, status='stopped', pending=None,
            resources={'container': {}, 'network': {}, 'volume': {
                role: 'ido-mobile-candidate-v1-' + S.T.ID + '-' + role for role in ('app-db', 'identity-db')}})
        S.write(self.initial_state)
        os.chown(S.STATE, 1000, 1000)
        bundle = S.sources()
        by_path = {path: bundle[name] for name, (path, _) in S.W.PINS.items()}
        worker_common = types.SimpleNamespace(read=lambda path: by_path[path])
        self.worker = S.W.StateTransitionWorker(worker_common, self.progress.fd, self.read_state)
        account = pwd.struct_passwd(('ecs-user', 'x', 1000, 1000, '', '/home/ecs-user', '/bin/sh'))
        self.account_patch = patch.object(S.W.BASE.pwd, 'getpwnam', return_value=account)
        original_command = S.W.BASE.worker_command
        self.command_patch = patch.object(S.W.BASE, 'worker_command',
            side_effect=lambda sources: [sys.executable, *original_command(sources)[1:]])
        self.account_patch.start()
        self.command_patch.start()
        self.selection.stopped = self.check_stopped

    def read_state(self):
        value = S.read()
        validator = S.OLD if value['runtimeTemplateSha256'] == S.T.BEFORE else S.NEW
        validator.validate(value, S.T.ID, S.T.AUTHORITY)
        S.T.stopped(value)
        return value

    def check_stopped(self):
        self.read_state()
        return self.stopped

    def fresh_selection(self):
        value = self.create()
        value.stopped = self.check_stopped
        return value

    def tearDown(self):
        self.command_patch.stop()
        self.account_patch.stop()
        for path in S.DIRECTORY.iterdir():
            path.unlink()  # Disposable container tmpfs only.
        super().tearDown()

    def test_real_child_transition_and_replay_preserve_revision_and_inode(self):
        result = self.selection.select_and_transition(self.worker)
        self.assertEqual(result['status'], 'candidate-selected-stopped')
        self.assertFalse(result['serviceStarted'] or result['admissionOpened'])
        self.assertEqual(S.read(), {**self.initial_state, 'runtimeTemplateSha256': S.T.AFTER, 'revision': 8})
        inode = S.STATE.stat().st_ino
        self.assertEqual(S.STATE.stat().st_uid, 1000)
        self.assertEqual(self.fresh_selection().select_and_transition(self.worker), result)
        self.assertEqual(S.STATE.stat().st_ino, inode)
        self.assertEqual(self.progress.value['revision'], 10)
        self.assertFalse(any('start' in call or 'stop' in call for call in self.calls))

    def test_partial_units_do_not_transition_state_and_resume_forward(self):
        original = self.selection.units.replace
        def interrupt(*args):
            original(*args)
            raise OSError('AFTER_FIRST_UNIT')
        self.selection.units.replace = interrupt
        with self.assertRaises(OSError):
            self.selection.select_and_transition(self.worker)
        self.assertEqual(S.read(), self.initial_state)
        self.fresh_selection().select_and_transition(self.worker)
        self.assertEqual(S.read()['revision'], 8)

    def test_lost_success_after_actual_transition_reobserves_without_second_increment(self):
        def interrupt(guard):
            self.worker.transition_candidate(guard)
            raise OSError('LOST_WORKER_SUCCESS')
        with self.assertRaises(OSError):
            self.selection.select_and_transition(types.SimpleNamespace(transition_candidate=interrupt))
        inode = S.STATE.stat().st_ino
        self.fresh_selection().select_and_transition(self.worker)
        self.assertEqual(S.read()['revision'], 8)
        self.assertEqual(S.STATE.stat().st_ino, inode)

    def test_unit_drift_before_child_guard_refuses_state_write(self):
        def drift(guard):
            path = U.U.BASE.ROOT / (U.U.BASE.MAIN + '.d') / U.U.BASE.DROPIN
            path.write_bytes(U.U.BASE.dropins(U.U.BEFORE)[U.U.BASE.MAIN])
            return self.worker.transition_candidate(guard)
        with self.assertRaises(ValueError):
            self.selection.select_and_transition(types.SimpleNamespace(transition_candidate=drift))
        self.assertEqual(S.read(), self.initial_state)

    def test_window_revocation_after_child_write_fails_closed_and_can_resume(self):
        def window():
            return S.read()['runtimeTemplateSha256'] == S.T.BEFORE
        self.selection.window = window
        with self.assertRaises(ValueError):
            self.selection.select_and_transition(self.worker)
        self.assertEqual(S.read()['revision'], 8)
        # Fresh fixture authorization models a separately valid recovery window;
        # the production flow must never extend its immutable window implicitly.
        self.fresh_selection().select_and_transition(self.worker)
        self.assertEqual(S.read()['revision'], 8)
        self.assertFalse(any('start' in call or 'stop' in call for call in self.calls))


if __name__ == '__main__':
    unittest.main()
