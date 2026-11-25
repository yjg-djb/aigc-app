"""Regression for single-delivery recovery replies after two protected writes."""
import json
import os
from pathlib import Path
import socket
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch

import maintenance_owner_channel as ipc
from production_backup_custody import OwnerKeys


class RecoveryReplyTests(unittest.TestCase):
    def exchange(self, mode, expires, delay, expected_error=None, *, recheck_seconds=0):
        clock = [1000.0]
        window = []
        requests = []
        with tempfile.TemporaryDirectory(dir='/run') as root:
            path = Path(root) / 'control.sock'
            with socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET) as listener:
                listener.bind(str(path))
                path.chmod(0o660)
                listener.listen()
                listener.settimeout(0.5)
                selection = dict(operationId='test-operation', endpoint=str(path), uid=os.geteuid(),
                                 gid=os.getegid(), rootProcess=ipc.process(os.getpid()))
                def reply():
                    try:
                        conn, _ = listener.accept()
                    except TimeoutError:
                        return
                    with conn:
                        raw = conn.recv(4096)
                        if raw:
                            requests.append(json.loads(raw))
                            answer = dict(requestSha256=ipc.sha(raw), allowed=True)
                            if mode != 'completed': answer['data'] = 'T0s='
                            conn.send(ipc.canonical(answer))
                server = threading.Thread(target=reply)
                server.start()
                actual_receive = ipc.receive
                def receive(conn, limit):
                    window.append(conn.gettimeout())
                    answer = actual_receive(conn, limit)
                    clock[0] += delay
                    return answer
                def recheck():
                    if window:
                        clock[0] += recheck_seconds
                client = ipc.Client(selection, recheck)
                try:
                    with patch.object(ipc.time, 'monotonic', side_effect=lambda:clock[0]), \
                         patch.object(ipc.time, 'time', side_effect=lambda:clock[0]), \
                         patch.object(ipc, 'receive', side_effect=receive):
                        def request():
                            if mode == 'completed':
                                return client.request('completed', {}, expires_at=expires)
                            return client.custody(mode, b'fixture', {}, expires_at=expires)
                        if expected_error:
                            with self.assertRaisesRegex(ValueError, expected_error):
                                request()
                        else:
                            self.assertEqual(request(), True if mode == 'completed' else b'OK')
                finally:
                    server.join(2)
        self.assertFalse(server.is_alive())
        return window,requests

    def test_completion_checks_can_outlive_regular_rpc_and_never_outlive_lease(self):
        window, requests = self.exchange('completed', 1500, 35)
        self.assertEqual(window, [180]); self.assertEqual(len(requests), 1)
        self.assertEqual(requests[0]['action'], 'completed')
        window, requests = self.exchange('completed', 1010, 11, 'WINDOW_EXPIRED')
        self.assertEqual(window, [10]); self.assertEqual(len(requests), 1)

    def test_export_with_slow_valid_reply_sends_once(self):
        window,requests=self.exchange('recovery-export', 1100, 24)
        self.assertEqual(window,[45]);self.assertEqual(len(requests),1)

    def test_local_timeout_and_expired_lease_reject_late_signed_frames(self):
        for expires,delay,expected in [(1100,46,45),(1004,5,4)]:
            with self.subTest(expires=expires):
                window,requests=self.exchange('recovery-verify',expires,delay,'WINDOW_EXPIRED')
                self.assertEqual(window,[expected]);self.assertEqual(len(requests),1)

    def test_expired_request_and_ordinary_grant_cannot_request_more_time(self):
        self.assertEqual(self.exchange('recovery-export',999,0,'WINDOW_EXPIRED'),([],[]))
        self.assertEqual(self.exchange('seal',1050,0,'REPLY_WINDOW'),([],[]))
        self.assertEqual(self.exchange('seal',None,0)[0],[20])

    def test_status_transport_and_source_recheck_have_distinct_bounded_deadlines(self):
        budget, sent = self.exchange('recovery-status', 1200, 43.959, recheck_seconds=1.5)
        self.assertEqual(budget, [45])
        self.assertEqual(len(sent), 1)
        for lease, arrival, recheck in [(1200,45,0), (1200,44,45), (1045,43.959,1.5)]:
            with self.subTest(lease=lease, arrival=arrival, recheck=recheck):
                self.exchange('recovery-status', lease, arrival, 'WINDOW_EXPIRED', recheck_seconds=recheck)
        self.exchange('recovery-verify', 1200, 43.959, 'WINDOW_EXPIRED', recheck_seconds=1.5)

    def test_owner_supplies_its_existing_phase_deadline_only_for_recovery(self):
        client,owner=Mock(),Mock()
        owner.phase.value={'expiresAt':1070};owner.journal.snapshot={'fixture':True}
        keys=OwnerKeys(client,owner)
        keys.call('recovery-status',b'file')
        client.custody.assert_called_once_with('recovery-status', b'file', {'fixture':True}, expires_at=1070)
        client.reset_mock()
        keys.call('journal-read',b'READ')
        client.custody.assert_called_once_with('journal-read',b'READ',{'fixture':True})
