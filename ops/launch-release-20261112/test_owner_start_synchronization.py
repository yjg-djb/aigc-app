"""Exercise the selected owner and real startup channel across a slow journal write."""
import contextlib
import json
import os
from pathlib import Path
import socket
import tempfile
import time
import types
import unittest
from unittest.mock import Mock, patch

import maintenance_owner_channel as channel
import production_owner_start as startup


class StartupTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir='/run')
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.base.chmod(0o755)
        self.marker = self.base / channel.DATABASE_VERIFICATION_MARKER
        self.selection = dict(uid=1000, gid=1000, operationId='local-fixture',
                              endpoint=str(self.base / 'owner.sock'), main='fixture.service',
                              rootProcess=channel.process(os.getpid()), synchronizeDatabaseStart=True)

    def test_client_rejects_replaced_signal_deadline_cancel_and_lost_grant(self):
        client = channel.Client(self.selection, lambda: None)
        client.request = Mock(return_value=True)
        self.marker.symlink_to(self.base)
        with self.assertRaisesRegex(ValueError, 'START_MARKER'):
            client.authorize_database_start({}, 2, lambda: False)
        self.assertEqual(client.request.call_count, 1)
        self.marker.unlink()
        with self.assertRaisesRegex(ValueError, 'WINDOW'):
            client.authorize_database_start({}, .02, lambda: False)
        client.request.reset_mock()
        with self.assertRaisesRegex(ValueError, 'CANCELLED'):
            client.authorize_database_start({}, 2, lambda: True)
        client.request.assert_not_called()
        self.marker.mkdir(mode=0o700)
        client.request.side_effect = [True, ValueError('REFUSED')]
        with self.assertRaisesRegex(ValueError, 'REFUSED'):
            client.authorize_database_start({}, 2, lambda: False)
        self.assertEqual(client.request.call_count, 2)

    def test_no_marker_before_verify_dispatch_and_no_stale_marker(self):
        owner = object.__new__(startup.MaintenanceOwnerStart)
        owner.s = self.selection
        owner.server = Mock(process={'pid': 2}, ready=None)
        owner._guard = Mock()
        owner.journal = Mock()
        owner.journal.snapshot.return_value = {'revision': 10}
        owner.journal.authorize_dispatch.side_effect = [True, ValueError('REFUSED')]
        owner.transition = Mock()
        owner.used = False
        with self.assertRaisesRegex(ValueError, 'REFUSED'):
            owner.start()
        self.assertFalse(self.marker.exists())
        self.marker.mkdir(mode=0o700)
        owner.used = False
        owner.transition.reset_mock()
        with self.assertRaisesRegex(ValueError, 'START_MARKER_EXISTS'):
            owner.start()
        owner.transition.dispatch.assert_not_called()

    def test_root_can_take_longer_than_a_grant_without_losing_the_owner(self):
        selection = self.selection
        listener = socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET)
        self.addCleanup(listener.close)
        listener.bind(selection['endpoint'])
        os.chown(selection['endpoint'], 0, 1000)
        os.chmod(selection['endpoint'], 0o660)
        listener.listen(4)
        listener.settimeout(.1)
        state = {'revision': 5916}
        records = []
        def dispatch(token):
            if token == 'verify-maintenance-db':
                self.assertEqual(server.requests, 1)
                self.assertFalse(self.marker.exists())
                time.sleep(21)
        journal = types.SimpleNamespace(plan={'expiresAt': time.time()+60},
            lease=types.SimpleNamespace(readonly_sources=contextlib.nullcontext, private=self.base),
            _check=Mock(), _run_allowed=Mock(), snapshot=lambda:{'revision':10},
            attempt=lambda action:action, authorize_dispatch=dispatch,
            complete=lambda token,*args:records.append(token))
        (self.base/'launch0149-maintenance').mkdir()
        server = object.__new__(channel.RootControl)
        server.listener, server.s, server.journal = listener, selection, journal
        server.enabled, server.failed, server.requests = False, False, 0
        server.ready = server.process = None
        server.authenticate = lambda: True
        server.read_state = lambda: state
        server.verify_ready = lambda _: {'databaseReady': True}
        owner = object.__new__(startup.MaintenanceOwnerStart)
        owner.used, owner.s, owner.journal, owner.server = False, selection, journal, server
        owner._guard, owner.transition = Mock(), Mock()
        owner.verify_ready = server.verify_ready
        owner.resources, owner.newer = Mock(), Mock()
        pid = os.fork()
        if pid == 0:
            try:
                listener.close()
                os.setgroups([]); os.setgid(1000); os.setuid(1000)
                client = channel.Client(selection, lambda: None)
                assert client.authorize_database_start(state, 40, lambda: False)
                assert client.request('ready', state)
            except BaseException:
                os._exit(1)
            os._exit(0)
        def alive():
            outcome = os.waitid(os.P_PID, pid, os.WEXITED|os.WNOHANG|os.WNOWAIT)
            self.assertIsNone(outcome, 'client exited before database readiness')
            self.assertLess(time.monotonic(), limit)
            return True
        limit = time.monotonic()+45
        try:
            with patch.object(channel, 'manager', return_value={'MainPID':str(pid), 'NRestarts':'0', 'InvocationID':'a'*32}):
                result = owner.start(pulse=alive)
        finally:
            _, status = os.waitpid(pid, 0)
        self.assertEqual(status, 0)
        self.assertEqual(result['status'], 'maintenance-databases-confirmed')
        self.assertEqual(records, ['start-maintenance-db', 'verify-maintenance-db'])
        self.assertEqual(server.requests, 3)
        self.assertTrue(server.ready['databaseReady'])
