"""Exercise the owner's local handoff wait against real Unix socket metadata."""
import os
from pathlib import Path
import socket
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

import maintenance_owner_channel as channel


class GuardianWaitTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory(dir='/run')
        self.addCleanup(self.folder.cleanup)
        self.endpoint = Path(self.folder.name) / 'operation'
        self.endpoint.mkdir(mode=0o755)
        self.client = channel.Client({'rootProcess': channel.process(os.getpid())}, Mock())
        self.listener = socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET)
        self.addCleanup(self.listener.close)

    def test_delayed_socket_is_observed_without_sending_or_granting(self):
        def publish():
            self.listener.bind(str(self.endpoint / 'control.sock'))
            self.listener.listen()
        checked = Mock()
        with patch.object(channel.time, 'sleep', side_effect=lambda _: publish()) as sleep:
            self.client.wait_for_guardian(self.endpoint, time.time() + 60, checked)
        sleep.assert_called_once()
        self.assertEqual(checked.call_count, 2)
        self.listener.setblocking(False)
        with self.assertRaises(BlockingIOError):
            self.listener.accept()

    def test_existing_socket_does_not_extend_the_window(self):
        self.listener.bind(str(self.endpoint / 'control.sock'))
        with self.assertRaisesRegex(ValueError, 'WINDOW_EXPIRED'):
            self.client.wait_for_guardian(self.endpoint, time.time() - 1, Mock())

    def test_wrong_root_instance_fails_before_the_socket(self):
        self.client.s['rootProcess']['startTicks'] += 1
        with self.assertRaisesRegex(ValueError, 'ROOT_PEER'):
            self.client.wait_for_guardian(self.endpoint, time.time() + 60, Mock())

    def test_local_stop_interrupts_wait(self):
        guard = Mock(side_effect=[None, ValueError('STAGED_CANCELLED')])
        with patch.object(channel.time, 'sleep'), self.assertRaisesRegex(ValueError, 'STAGED_CANCELLED'):
            self.client.wait_for_guardian(self.endpoint, time.time() + 60, guard)

    def test_regular_file_cannot_signal_socket_readiness(self):
        (self.endpoint / 'control.sock').touch()
        with self.assertRaisesRegex(ValueError, 'SOCKET'):
            self.client.wait_for_guardian(self.endpoint, time.time() + 60, Mock())
