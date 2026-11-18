import json
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock
import uuid
import execution_bundle as E
import host_execution_entry as Entry
from maintenance_backup import canonical as signed_encoding


class WindowsReceiptImportTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory(dir='/run')
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        operation = str(uuid.uuid4())
        self.expected = Path('/home/ecs-user') / ('ido-0149-' + uuid.UUID(operation).hex + '-signed.json')
        self.inbox = self.root / 'inbox'
        self.ready = self.root / 'recovery-ready.json'
        E.write(self.ready, E.canonical({'operationId':operation}))
        def read(path,limit,**checks):
            self.assertEqual(path,self.expected)
            return E.read(self.inbox,limit,**checks)
        io = SimpleNamespace(read=read,write=E.write,sha=E.sha,canonical=E.canonical)
        self.package=SimpleNamespace(E=io, value={'operationId':operation}, root=self.root, recheck=Mock())
    def deliver(self,b,mode=0o600):
        E.write(self.inbox,b,mode);os.chown(self.inbox,1000,1000)
        return Entry.transfer(self.package,'import',self.expected)
    def test_windows_proof_survives_import_byte_for_byte(self):
        raw=signed_encoding({'backup':'YQ==','journal':'Yg=='})
        self.assertEqual(self.deliver(raw)['status'],'signature-delivered-for-live-verification')
        self.assertEqual((self.root/'signed-recovery.json').read_bytes(),raw)
        self.assertEqual(json.loads((self.root/'recovery-imported.json').read_bytes()),{'sha256':E.sha(raw),'signatureVerified':False})
        with self.assertRaises(FileExistsError):Entry.transfer(self.package,'import',self.expected)
    def test_noncanonical_duplicate_or_partial_proof_is_refused_without_writing(self):
        for raw in (b'{"backup":"a","journal":"b"}\n',b'{"backup":"x","backup":"a","journal":"b"}',b'{"backup":"a"}'):
            with self.subTest(raw=raw):
                with self.assertRaisesRegex(ValueError,'IMPORT_FORMAT'):self.deliver(raw)
                self.assertFalse((self.root/'recovery-imported.json').exists())
                self.inbox.unlink()
    def test_import_still_checks_file_ownership_and_permissions(self):
        with self.assertRaisesRegex(ValueError,'FILE_OWNER'):
            self.deliver(signed_encoding({'backup':'YQ==','journal':'Yg=='}),mode=0o640)
        self.assertFalse((self.root/'signed-recovery.json').exists())
