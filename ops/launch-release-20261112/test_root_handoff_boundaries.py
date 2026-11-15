"""Real Linux plan compatibility and authenticated kernel-credential frames."""
import copy
import array
import os
import socket
import signal
import time
import types
import unittest
from unittest.mock import patch

import maintenance_journal as M
import root_template_handoff as T
from test_maintenance_journal import JournalTests


class PlanTests(JournalTests):
    def v2(self):
        self.plan['format'] = 'ido-launch0149-maintenance-plan-v2'
        self.plan['handoffBindingSha256'] = self.plan.pop('handoffIntentSha256')

    def test_v2_full_chain_and_readonly_reopen(self):
        self.v2(); journal = self.create()
        for action in M.ACTIONS:
            token = journal.attempt(action); journal.authorize_dispatch(token)
            journal.complete(token, 'confirmed', 'e'*64, lambda *_: True)
        self.assertEqual(journal.snapshot()['revision'], 14)
        self.assertEqual(self.reopen().snapshot(), journal.snapshot())

    def test_v2_rejects_v1_intent_field(self):
        self.v2(); self.plan['handoffIntentSha256'] = 'a'*64
        with self.assertRaisesRegex(ValueError, 'PLAN_SCHEMA'): self.create()
        self.assertFalse((self.private/M.DIRECTORY).exists())

    def test_v1_cannot_substitute_binding_field(self):
        self.plan['handoffBindingSha256'] = self.plan.pop('handoffIntentSha256')
        with self.assertRaisesRegex(ValueError, 'PLAN_SCHEMA'): self.create()

    def test_version_is_never_inferred_from_fields(self):
        self.v2(); self.plan['format'] = 'ido-launch0149-maintenance-plan-v3'
        with self.assertRaisesRegex(ValueError, 'PLAN_VERSION'): self.create()

    def test_guard_cannot_authorize_after_window_expires_during_observation(self):
        self.v2(); journal=self.create(); clock=[time.time()]
        control=T.RootTemplateHandoff.__new__(T.RootTemplateHandoff)
        control.pid=os.getpid();control.journal=journal;control.raw=None;control.intent=None;control.deadline=None
        control.older=control.newer=types.SimpleNamespace(recheck=lambda:None)
        def authenticate(*_):clock[0]=self.plan['expiresAt']+1;return True
        control.authenticate=authenticate
        with patch.object(M.time,'time',lambda:clock[0]):
            with self.assertRaisesRegex(ValueError,'WINDOW_EXPIRED'):control.check('before-replace')

    def test_slow_authentication_cannot_authorize_past_operation_deadline(self):
        self.v2();journal=self.create();clock=[10.0]
        control=T.RootTemplateHandoff.__new__(T.RootTemplateHandoff)
        control.pid=os.getpid();control.journal=journal;control.raw=None;control.intent=None;control.deadline=20.0
        control.older=control.newer=types.SimpleNamespace(recheck=lambda:None)
        def authenticate(*_):clock[0]=21.0;return True
        control.authenticate=authenticate
        with patch.object(T.time,'monotonic',lambda:clock[0]):
            with self.assertRaisesRegex(ValueError,'OPERATION_TIMEOUT'):control.check('before-replace')


class PeerTests(unittest.TestCase):
    def setUp(self):
        self.a, self.b = socket.socketpair(socket.AF_UNIX, socket.SOCK_SEQPACKET)
        self.b.setsockopt(socket.SOL_SOCKET, socket.SO_PASSCRED, 1)
    def tearDown(self): self.a.close(); self.b.close()
    def test_actual_kernel_identity_is_accepted(self):
        T.packet(self.a, {'stage':'test'})
        self.assertEqual(T.receive(self.b, os.getpid(), os.getuid(), os.getgid()), {'stage':'test'})
    def test_payload_identity_cannot_impersonate_nonroot_child(self):
        T.packet(self.a, {'pid':os.getpid(), 'uid':1000, 'gid':1000})
        with self.assertRaisesRegex(ValueError, 'PEER'): T.receive(self.b, os.getpid(), 1000, 1000)
    def test_different_pid_rejected(self):
        T.packet(self.a, {})
        with self.assertRaisesRegex(ValueError, 'PEER'): T.receive(self.b, os.getpid()+1, os.getuid(), os.getgid())
    def test_oversized_frame_rejected(self):
        self.a.send(b'a'*(T.LIMIT+1))
        with self.assertRaisesRegex(ValueError, 'FRAME'): T.receive(self.b, os.getpid(), os.getuid(), os.getgid())
    def test_noncanonical_frame_rejected(self):
        self.a.send(b'{ "stage": "test" }')
        with self.assertRaisesRegex(ValueError, 'NONCANONICAL'): T.receive(self.b, os.getpid(), os.getuid(), os.getgid())
    def test_unexpected_descriptor_is_rejected_without_leak(self):
        fd=os.open('/dev/null',os.O_RDONLY)
        try:
            before=len(os.listdir('/proc/self/fd'))
            self.a.sendmsg([b'{}'],[(socket.SOL_SOCKET,socket.SCM_RIGHTS,array.array('i',[fd]))])
            with self.assertRaisesRegex(ValueError,'FRAME|PEER'):T.receive(self.b,os.getpid(),os.getuid(),os.getgid())
            self.assertEqual(len(os.listdir('/proc/self/fd')),before)
        finally:os.close(fd)


class LifecycleTests(unittest.TestCase):
    def test_root_death_kills_dropped_child_and_descriptors_are_closed(self):
        # Exercise the real child prologue. The dummy Journal stops before
        # template handling, so this proves process lifecycle only.
        a,b=socket.socketpair(socket.AF_UNIX,socket.SOCK_SEQPACKET)
        for channel in (a,b): channel.settimeout(5)
        private=os.open('/dev/null',os.O_RDONLY)
        worker=os.fork(); child=None
        if worker==0:
            a.close(); root_pid=os.getpid()
            channel,peer=socket.socketpair(socket.AF_UNIX,socket.SOCK_SEQPACKET)
            channel.setsockopt(socket.SOL_SOCKET,socket.SO_PASSCRED,1)
            child=os.fork()
            if child==0:
                channel.close()
                class BlockingJournal:
                    def __init__(self,*_):
                        try:os.fstat(private)
                        except OSError:closed=True
                        else:closed=False
                        T.packet(peer,dict(closed=closed,uid=os.geteuid(),groups=os.getgroups()))
                        signal.pause()
                try:T.child_main(peer,root_pid,types.SimpleNamespace(modules={'linux-state':types.SimpleNamespace(Journal=BlockingJournal)}),
                    types.SimpleNamespace(modules={'linux-state':None}),'unused','unused',1000,1000)
                except BaseException:os._exit(1)
                os._exit(2)
            peer.close()
            value=T.receive(channel,child,1000,1000)
            T.packet(b,dict(child=child,**value))
            signal.pause();os._exit(3)
        b.close()
        try:
            value=M.decode(a.recv(4096));child=value['child']
            self.assertEqual({k:v for k,v in value.items() if k!='child'},dict(closed=True,uid=1000,groups=[]))
            os.kill(worker,signal.SIGKILL);os.waitpid(worker,0);worker=None
            deadline=time.monotonic()+5
            while time.monotonic()<deadline:
                try:status=open('/proc/'+str(child)+'/stat').read().rsplit(')',1)[1].split()[0]
                except FileNotFoundError:break
                if status=='Z':break
                time.sleep(.02)
            else:self.fail('CHILD_SURVIVED_ROOT_DEATH')
        finally:
            if worker is not None:os.kill(worker,signal.SIGKILL);os.waitpid(worker,0)
            if child is not None:
                try:os.kill(child,signal.SIGKILL)
                except ProcessLookupError:pass
            a.close();os.close(private)


if __name__ == '__main__':
    assert os.geteuid() == 0
    # Load inherited journal cases once, not again under the imported base name.
    suite=unittest.TestSuite([unittest.defaultTestLoader.loadTestsFromTestCase(cls) for cls in (PlanTests,PeerTests,LifecycleTests)])
    result=unittest.TextTestRunner(verbosity=2).run(suite)
    raise SystemExit(0 if result.wasSuccessful() else 1)
