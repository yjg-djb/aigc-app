"""Finite child-ledger token control tests; no units, lease or filesystem writes."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import unittest

HERE=Path(__file__).resolve().parent
SOURCE=HERE/'unit-control.py'
if not SOURCE.is_file():SOURCE=HERE.parent/'maintenance-control-20261114-v1/unit-control.py'
spec=importlib.util.spec_from_file_location('peer_unit_control',SOURCE)
M=importlib.util.module_from_spec(spec);spec.loader.exec_module(M)

class UnitTokenTests(unittest.TestCase):
    def fixture(self,guard_refused=False,final_check_refused=False):
        ledger=M.UnitLedger.__new__(M.UnitLedger)
        ledger.pid=os.getpid();ledger.token=M.Dispatch(ledger,0,'mask-runtime','fixture.service',b'bound-attempt')
        ledger.poisoned=False;ledger.records=[]
        checks=[]
        def check():
            checks.append(1)
            if final_check_refused and len(checks)==2:raise ValueError('FIXTURE_LAST_CHECK_REFUSED')
            if ledger.poisoned:raise ValueError('FIXTURE_POISONED')
        def guard(action):
            if guard_refused:raise ValueError('FIXTURE_GUARD_REFUSED')
        ledger._check=check;ledger._external=guard
        ledger._new=lambda *args:ledger.records.append(args)
        return ledger,ledger.token
    def test_guard_refusal_cannot_confirm_undispatched_child(self):
        ledger,token=self.fixture(guard_refused=True)
        with self.assertRaises(ValueError):ledger.authorize_dispatch(token)
        with self.assertRaises(ValueError):ledger.complete(token,{'outcome':'confirmed'})
        self.assertEqual(ledger.records,[])
    def test_final_recheck_refusal_cannot_confirm_undispatched_child(self):
        ledger,token=self.fixture(final_check_refused=True)
        with self.assertRaises(ValueError):ledger.authorize_dispatch(token)
        with self.assertRaises(ValueError):ledger.complete(token,{'outcome':'confirmed'})
        self.assertEqual(ledger.records,[])
    def test_successful_dispatch_and_result_remain_one_shot(self):
        ledger,token=self.fixture()
        self.assertTrue(ledger.authorize_dispatch(token))
        with self.assertRaises(ValueError):ledger.authorize_dispatch(token)
        ledger.complete(token,{'outcome':'confirmed'})
        with self.assertRaises(ValueError):ledger.complete(token,{'outcome':'confirmed'})
        self.assertEqual(len(ledger.records),1)

if __name__=='__main__':
    pin=hashlib.sha256(SOURCE.read_bytes()).hexdigest()
    result=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(UnitTokenTests))
    assert pin==hashlib.sha256(SOURCE.read_bytes()).hexdigest()
    proof=dict(status='passed' if result.wasSuccessful() else 'failed',tests=result.testsRun,
        failures=len(result.failures),errors=len(result.errors),sourceSha256=pin,
        persistenceMocked=True,leaseMocked=True,systemdMocked=True,externalActionsExecuted=0)
    (HERE/'unit-token-proof.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf8')
    raise SystemExit(0 if result.wasSuccessful() else 1)
