"""Real Linux file/packet refusal tests; no database or service startup."""
import array
import importlib.util
import os
from pathlib import Path
import shutil
import socket
import unittest
import uuid
import maintenance_owner_channel as K


class EntryTests(unittest.TestCase):
    def setUp(self):
        self.root=Path('/run')/('ido-owner-entry-test-'+uuid.uuid4().hex);self.root.mkdir(mode=0o755)
        names=('staged_service_entry.py','maintenance_owner_channel.py');sources={}
        for name in names:
            raw=Path(__file__).with_name(name).read_bytes();p=self.root/name;p.write_bytes(raw);p.chmod(0o444)
            sources[name]=dict(bytes=len(raw),sha256=K.sha(raw))
        self.raw=K.canonical(dict(format='ido-launch0149-owner-entry-v1',selection={},sources=sources))
        self.capsule=self.root/'capsule.json';self.capsule.write_bytes(self.raw);self.capsule.chmod(0o444)
        spec=importlib.util.spec_from_file_location('test_selected_entry',self.root/'staged_service_entry.py')
        self.entry=importlib.util.module_from_spec(spec);spec.loader.exec_module(self.entry)
    def tearDown(self):
        assert self.root.parent==Path('/run') and self.root.name.startswith('ido-owner-entry-test-')
        assert self.root.stat().st_uid==0
        for p in self.root.iterdir():
            assert p.name in ('staged_service_entry.py','maintenance_owner_channel.py','capsule.json','unexpected')
            assert p.lstat().st_uid==0;p.unlink()
        self.root.rmdir()
    def package(self):return self.entry.Package(self.capsule,K.sha(self.raw))
    def test_exact_sealed_members_accepted(self):self.package().recheck()
    def test_wrong_capsule_pin_rejected(self):
        with self.assertRaisesRegex(ValueError,'CAPSULE_DIGEST'):self.entry.Package(self.capsule,'0'*64)
    def test_source_drift_after_load_rejected(self):
        value=self.package();p=self.root/'maintenance_owner_channel.py';p.chmod(0o644);p.write_bytes(b'changed');p.chmod(0o444)
        with self.assertRaisesRegex(ValueError,'SOURCE_CHANGED'):value.recheck()
    def test_extra_unsealed_file_rejected(self):
        (self.root/'unexpected').write_bytes(b'addition')
        with self.assertRaisesRegex(ValueError,'PACKAGE_CHANGED'):self.package()
    def test_source_symlink_rejected(self):
        p=self.root/'maintenance_owner_channel.py';p.unlink();p.symlink_to('/etc/passwd')
        with self.assertRaises(OSError):self.package()


class FrameTests(unittest.TestCase):
    def setUp(self):self.a,self.b=socket.socketpair(socket.AF_UNIX,socket.SOCK_SEQPACKET)
    def tearDown(self):self.a.close();self.b.close()
    def test_canonical_frame(self):
        self.a.send(K.canonical(dict(action='run')));self.assertEqual(K.receive(self.b)[1],dict(action='run'))
    def test_noncanonical_rejected(self):
        self.a.send(b'{ "action": "run" }')
        with self.assertRaisesRegex(ValueError,'CANONICAL'):K.receive(self.b)
    def test_truncated_frame_rejected(self):
        self.a.send(b'a'*(K.LIMIT+2))
        with self.assertRaisesRegex(ValueError,'FRAME'):K.receive(self.b)
    def test_descriptor_injection_does_not_leak(self):
        fd=os.open('/dev/null',os.O_RDONLY)
        try:
            before=len(os.listdir('/proc/self/fd'))
            self.a.sendmsg([b'{}'],[(socket.SOL_SOCKET,socket.SCM_RIGHTS,array.array('i',[fd]))])
            with self.assertRaisesRegex(ValueError,'FRAME'):K.receive(self.b)
            self.assertEqual(len(os.listdir('/proc/self/fd')),before)
        finally:os.close(fd)


if __name__=='__main__':unittest.main(verbosity=2)
