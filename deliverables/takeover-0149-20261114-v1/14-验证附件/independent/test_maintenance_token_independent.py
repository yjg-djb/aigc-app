"""Independent token control-flow tests; lease and persistence are mocked."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import time
import types
import unittest

HERE=Path(__file__).resolve().parent
SOURCE=(HERE/'maintenance_journal.py' if (HERE/'maintenance_journal.py').is_file()
        else HERE.parent/'maintenance-journal-20261114-v1/maintenance_journal.py')
spec=importlib.util.spec_from_file_location('peer_maintenance',SOURCE)
M=importlib.util.module_from_spec(spec);spec.loader.exec_module(M)

class TokenTests(unittest.TestCase):
    def fixture(self,guard=True,expired=False):
        value=M.MaintenanceJournal.__new__(M.MaintenanceJournal)
        value.raw=b'synthetic-durable-attempt';value.pid=os.getpid();value.poisoned=False;value.writable=True
        value.plan={'expiresAt':int(time.time())+(-10 if expired else 60)}
        value.run_guard=lambda *args:guard
        value.records=[]
        def checked(self):M.require(not self.poisoned,'MAINTENANCE_WRITER_POISONED')
        value._check=types.MethodType(checked,value)
        value._append=lambda *args:value.records.append(args)
        value.token=M.Attempt(value,'close-admission',value.raw)
        return value,value.token

    def test_guard_refusal_cannot_be_completed_as_authorized_action(self):
        value,token=self.fixture(guard=False)
        with self.assertRaises(ValueError):value.authorize_dispatch(token)
        with self.assertRaises(ValueError):value.complete(token,'confirmed','a'*64,lambda *args:True)
        self.assertEqual(value.records,[])

    def test_expired_dispatch_cannot_be_completed_as_authorized_action(self):
        value,token=self.fixture(expired=True)
        with self.assertRaises(ValueError):value.authorize_dispatch(token)
        with self.assertRaises(ValueError):value.complete(token,'confirmed','a'*64,lambda *args:True)
        self.assertEqual(value.records,[])

    def test_successful_dispatch_and_completion_are_each_one_shot(self):
        value,token=self.fixture()
        self.assertTrue(value.authorize_dispatch(token))
        with self.assertRaises(ValueError):value.authorize_dispatch(token)
        value.complete(token,'confirmed','a'*64,lambda *args:True)
        with self.assertRaises(ValueError):value.complete(token,'confirmed','a'*64,lambda *args:True)
        self.assertEqual(value.records,[('close-admission','confirmed','a'*64)])

    def test_unverified_result_cannot_be_retried_into_success(self):
        value,token=self.fixture()
        value.authorize_dispatch(token)
        with self.assertRaises(ValueError):value.complete(token,'confirmed','a'*64,lambda *args:False)
        with self.assertRaises(ValueError):value.complete(token,'confirmed','a'*64,lambda *args:True)
        self.assertEqual(value.records,[])

if __name__=='__main__':
    pin=hashlib.sha256(SOURCE.read_bytes()).hexdigest()
    result=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(TokenTests))
    assert hashlib.sha256(SOURCE.read_bytes()).hexdigest()==pin,'SOURCE_CHANGED_DURING_PEER_TEST'
    proof={'status':'passed' if result.wasSuccessful() else 'failed','tests':result.testsRun,
        'failures':len(result.failures),'errors':len(result.errors),'sourceSha256':pin,
        'persistenceMocked':True,'leaseMocked':True,'externalActionsExecuted':0,'serverExecuted':False}
    (HERE/'maintenance-token-proof.json').write_text(json.dumps(proof,sort_keys=True,indent=2)+'\n',encoding='utf8')
    raise SystemExit(0 if result.wasSuccessful() else 1)
