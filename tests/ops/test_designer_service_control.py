"""Real Linux Progress/dispatch receipts; controlled systemd and readiness."""
import unittest
import test_designer_unit_selection as F

M = F.load(F.ROOT / 'ops/designer-orders/maintenance-service-control.py')


class ServiceControlTests(unittest.TestCase):
    def setUp(self):
        F.UnitSelectionTests.setUp(self)
        self.service_calls = []
        self.active = False
        self.healthy = True
        self.fail_start = False
        self.fail_stop = False
        self.allowed_start = True
        self.allowed_stop = True
        self.selected = True
        self.closed = True
        self.cleaned = True
        self.volumes_released = True
        self.commands = {}
        def command(args, **kwargs):
            self.service_calls.append(args)
            self.assertEqual(args[0], '/usr/bin/systemctl')
            action = args[1]
            if action == 'show':
                self.assertEqual(args[3:], ['--property=LoadState,ActiveState,Result', '--all'])
                active = self.active and args[2] == M.BASE.MAIN
                return ('LoadState=loaded\nActiveState=' + ('active' if active else 'inactive') + '\nResult=success\n').encode()
            self.commands[action] = self.commands.get(action, 0) + 1
            if action == 'start':
                self.assertEqual(args[2:], [M.BASE.MAIN])
                self.assertTrue(self.control.receipt('start'))
                self.active = True
                if self.fail_start:
                    raise OSError('START_REPLY_LOST')
            elif action == 'stop':
                self.assertEqual(args[2:], [M.BASE.MAIN, M.BASE.RECOVERY])
                self.assertTrue(self.control.receipt('stop'))
                if self.fail_stop:
                    raise OSError('STOP_REPLY_LOST')
                self.active = False
            else:
                self.fail('Unexpected mutation ' + action)
            return b''
        self.common.command = command
        self.control = self.new_control()

    # Share the actual journal/unit fixture setup, not its tests.
    create = F.UnitSelectionTests.create
    tearDown = F.UnitSelectionTests.tearDown

    def new_control(self):
        return M.ServiceControl(self.common, self.journal, self.plan,
            guard=lambda action: self.selected and self.closed and
                (self.allowed_start if action == 'start' else self.allowed_stop),
            ready=lambda: self.active and self.healthy and self.closed,
            stopped=lambda: not self.active and self.cleaned and self.closed,
            released=lambda: self.volumes_released)

    def test_attached_volumes_block_start_before_claim(self):
        self.volumes_released = False
        with self.assertRaises(ValueError):
            self.control.start()
        self.assertFalse(self.control.receipt('start'))
        self.assertEqual(self.commands, {})

    def test_reappearing_attachment_after_claim_blocks_start(self):
        original = self.control.claim
        def claimed(*args):
            original(*args)
            self.volumes_released = False
        self.control.claim = claimed
        with self.assertRaisesRegex(RuntimeError, 'CANDIDATE_STOPPED'):
            self.control.start()
        self.assertEqual(self.commands, {'stop': 1})

    def test_ready_replay_allows_new_runtime_to_own_volumes(self):
        self.control.start()
        self.volumes_released = False
        self.assertEqual(self.new_control().start()['status'], 'candidate-ready-closed')
        self.assertEqual(self.commands, {'start': 1})

    def test_start_ready_closed_and_replay_never_redispatches(self):
        result = self.control.start()
        self.assertEqual(result['status'], 'candidate-ready-closed')
        self.assertFalse(result['admissionOpened'] or result['oldRuntimeRestarted'])
        self.assertEqual(self.new_control().start(), result)
        self.assertEqual(self.commands, {'start': 1})
        self.assertEqual(self.progress.value['revision'], 10)

    def test_failed_start_stops_candidate_and_blocks_restart(self):
        self.fail_start = True
        with self.assertRaisesRegex(RuntimeError, 'CANDIDATE_STOPPED'):
            self.control.start()
        self.assertEqual(self.commands, {'start': 1, 'stop': 1})
        self.assertFalse(self.active)
        with self.assertRaises(ValueError):
            self.new_control().start()
        self.new_control().recover_candidate()
        self.assertEqual(self.commands, {'start': 1, 'stop': 1})

    def test_failed_readiness_stops_even_after_successful_systemctl(self):
        self.healthy = False
        with self.assertRaisesRegex(RuntimeError, 'CANDIDATE_STOPPED'):
            self.control.start()
        self.assertEqual(self.commands, {'start': 1, 'stop': 1})

    def test_uncertain_stop_requires_observation_and_never_repeats_stop(self):
        self.fail_start = self.fail_stop = True
        with self.assertRaisesRegex(RuntimeError, 'RECOVERY_REQUIRED'):
            self.control.start()
        with self.assertRaises(ValueError):
            self.new_control().recover_candidate()
        self.assertEqual(self.commands, {'start': 1, 'stop': 1})
        self.active = False  # Separate fresh observation of completed systemd stop.
        self.new_control().recover_candidate()
        self.assertEqual(self.commands, {'start': 1, 'stop': 1})

    def test_crash_after_claim_does_not_guess_that_start_was_not_sent(self):
        self.control.claim('start', 'start-intent')
        with self.assertRaises(ValueError):
            self.new_control().start()
        self.assertEqual(self.commands, {})
        self.new_control().recover_candidate()
        self.assertEqual(self.commands, {'stop': 1})

    def test_expired_start_can_only_cleanup_when_stop_is_authorized(self):
        self.control.start()
        self.allowed_start = False
        with self.assertRaises(ValueError):
            self.new_control().start()
        self.new_control().recover_candidate()
        self.assertEqual(self.commands, {'start': 1, 'stop': 1})

    def test_wrong_selection_open_gate_or_lost_lease_refuses_commands(self):
        for name in ('selected', 'closed', 'allowed_start'):
            setattr(self, name, False)
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.control.start()
            setattr(self, name, True)
        self.progress.path.write_bytes(self.common.canonical({**self.progress.value, 'revision': 99}))
        with self.assertRaises(ValueError):
            self.control.start()
        self.assertEqual(self.service_calls, [])

    def test_foreign_claim_refuses_commands(self):
        self.common.write_new(self.common.PRIVATE / 'designer-service-start-dispatch.json', b'foreign', 0o400)
        with self.assertRaises(ValueError):
            self.control.start()
        self.assertEqual(self.commands, {})

    def test_original_stop_receipt_is_preserved_in_separate_namespace(self):
        original = self.common.PRIVATE / 'designer-stop-dispatch.json'
        self.common.write_new(original, b'original-maintenance-stop', 0o400)
        self.healthy = False
        with self.assertRaisesRegex(RuntimeError, 'CANDIDATE_STOPPED'):
            self.control.start()
        self.assertEqual(original.read_bytes(), b'original-maintenance-stop')
        self.assertTrue(self.control.receipt('start') and self.control.receipt('stop'))

    def test_revoked_cleanup_does_not_claim_or_dispatch_stop(self):
        self.fail_start = True
        self.allowed_stop = False
        with self.assertRaisesRegex(RuntimeError, 'RECOVERY_REQUIRED'):
            self.control.start()
        self.assertEqual(self.commands, {'start': 1})
        self.assertFalse(self.control.receipt('stop'))

    def test_cleanup_is_not_success_until_runtime_resources_are_gone(self):
        self.healthy = False
        self.cleaned = False
        # Start is refused before any command if initially not fully stopped.
        with self.assertRaises(ValueError):
            self.control.start()
        self.cleaned = True
        original = self.control.ready
        def failed_ready():
            self.cleaned = False
            return original()
        self.control.ready = failed_ready
        with self.assertRaisesRegex(RuntimeError, 'RECOVERY_REQUIRED'):
            self.control.start()
        self.assertEqual(self.commands, {'start': 1, 'stop': 1})


if __name__ == '__main__':
    unittest.main()
