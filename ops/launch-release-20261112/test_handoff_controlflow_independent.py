"""Callback-race control-flow tests with explicit mocked Journal/filesystem.

These complement, and never replace, original-Journal real Linux evidence.
"""
import hashlib
import importlib.util
import json
from pathlib import Path
import stat
import types
import unittest
from unittest.mock import patch

HERE=Path(__file__).resolve().parent
SOURCE=(HERE/'stopped-template-handoff.py' if (HERE/'stopped-template-handoff.py').is_file()
        else HERE.parent/'stopped-handoff-20261114-v1/stopped-template-handoff.py')
spec=importlib.util.spec_from_file_location('peer_handoff',SOURCE)
H=importlib.util.module_from_spec(spec);spec.loader.exec_module(H)
REPORTS=[]

class OldJournal:
    def __init__(self,value):
        self.snapshot=value;self.id='synthetic';self.pin='a'*64
        self._parent=1;self._poisoned=False
    def recheck(self):pass
    def _unchanged(self):pass
class NewJournal(OldJournal):pass

class HandoffRaceTests(unittest.TestCase):
    def exercise(self, initial, change_stage=None, change=None, refuse_stage=None):
        before,after={'revision':5},{'revision':6}
        before_raw,after_raw=H.canonical(before)+b'\n',H.canonical(after)+b'\n'
        disk={'raw':before_raw if initial=='before' else after_raw,'phase':False,'temp':b''}
        runtime=types.SimpleNamespace(canonical=H.canonical,decode=lambda raw,limit:json.loads(raw))
        old=types.SimpleNamespace(Journal=OldJournal,RUNTIME=runtime,validate=lambda value,*a:value,
                                  file_identity=lambda m:1,file_metadata=lambda m:None)
        new=types.SimpleNamespace(Journal=NewJournal,RUNTIME=runtime,validate=lambda value,*a:value,file_identity=lambda m:1)
        inputs=types.SimpleNamespace(recheck=lambda:None)
        journal=(OldJournal if initial=='before' else NewJournal)(before if initial=='before' else after)
        intent={'binding':{'operationId':'2fce23b3-f571-4bbd-812e-c5928a0f6b67'}}
        def meta():return types.SimpleNamespace(st_mode=stat.S_IFREG|0o600,st_uid=1000,st_nlink=1,st_size=len(disk['temp']))
        def write(fd,raw):disk['temp']+=raw;return len(raw)
        def replace(*a,**kw):disk['raw']=disk['temp']
        fakeos=types.SimpleNamespace(O_WRONLY=1,O_CREAT=2,O_EXCL=4,O_NOFOLLOW=8,O_CLOEXEC=16,
            open=lambda *a,**kw:4,fstat=lambda fd:meta(),stat=lambda *a,**kw:meta(),
            write=write,replace=replace,fsync=lambda fd:None,close=lambda fd:None,
            unlink=lambda *a,**kw:None,geteuid=lambda:1000)
        def phase(*args):
            if disk['phase']:raise H.Refused('HANDOFF_TARGET_OPERATION_PHASE_EXISTS')
        def guard(stage,context):
            if stage==refuse_stage:return False
            if stage==change_stage:
                if change=='body':disk['raw']=b'{"revision":99}\n'
                elif change=='phase':disk['phase']=True
            return True
        with patch.object(H,'validate_intent',return_value=(old,new,before_raw,after_raw)), \
             patch.object(H,'read_locked',side_effect=lambda *a:(disk['raw'],meta())), \
             patch.object(H,'target_phase_absent',side_effect=phase),patch.object(H,'os',fakeos):
            report=H.apply(inputs,inputs,journal,intent,guard=guard)
        REPORTS.append({'test':self.id(),'report':report})
        self.assertFalse(report['activationAllowed']);self.assertFalse(report['deploymentReady'])
        return report,journal

    def test_existing_after_guard_changes_body_cannot_return_success(self):
        report,_=self.exercise('after','after-observation','body')
        self.assertEqual(report['status'],'handoff-refused')
        self.assertEqual(report['diskState'],'different')
        self.assertFalse(report['sameLockReadbackConfirmed'])
        self.assertFalse(report['stateWritePerformed'])

    def test_existing_after_guard_creates_target_phase_cannot_return_success(self):
        report,_=self.exercise('after','after-observation','phase')
        self.assertEqual(report['status'],'handoff-refused')
        self.assertIn('HANDOFF_TARGET_OPERATION_PHASE_EXISTS',report['errors'])
        self.assertFalse(report['stateWritePerformed'])

    def test_existing_after_initial_guard_refusal_does_not_invent_write(self):
        report,_=self.exercise('after',refuse_stage='before-observation')
        self.assertEqual(report['diskState'],'after')
        self.assertFalse(report['replacementAttempted'])
        self.assertFalse(report['stateWritePerformed'])

    def test_guard_changes_body_after_durable_replace_reports_unknown(self):
        report,journal=self.exercise('before','after-write','body')
        self.assertEqual(report['status'],'handoff-outcome-unknown')
        self.assertTrue(report['durabilityAcknowledged'])
        self.assertTrue(report['outcomeUnknown'])
        self.assertFalse(report['sameLockReadbackConfirmed'])
        self.assertTrue(journal._poisoned)

    def test_guard_creates_phase_after_replace_refuses_activation(self):
        report,journal=self.exercise('before','after-write','phase')
        self.assertEqual(report['status'],'handoff-refused')
        self.assertTrue(report['stateWritePerformed'])
        self.assertFalse(report['postWriteGuardVerified'])
        self.assertTrue(journal._poisoned)

if __name__=='__main__':
    pin=hashlib.sha256(SOURCE.read_bytes()).hexdigest()
    result=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(HandoffRaceTests))
    assert hashlib.sha256(SOURCE.read_bytes()).hexdigest()==pin,'HANDOFF_SOURCE_CHANGED'
    proof={'status':'passed' if result.wasSuccessful() else 'failed','tests':result.testsRun,
        'sourceSha256':pin,'journalMocked':True,'filesystemMocked':True,'trustedGuardSynthetic':True,
        'realDatabaseEvidence':False,'realManagerEvidence':False,'reports':REPORTS,'serverExecuted':False}
    (HERE/'handoff-controlflow-proof.json').write_text(json.dumps(proof,sort_keys=True,indent=2)+'\n',encoding='utf8')
    raise SystemExit(0 if result.wasSuccessful() else 1)
