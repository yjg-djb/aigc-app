"""Focused local failure-boundary tests. Does not create containers or contact servers."""
import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import time
from types import SimpleNamespace
import unittest

ROOT=Path(__file__).resolve().parents[1]
def load(name):
    spec=importlib.util.spec_from_file_location(name,ROOT/'ops/mobile-candidate'/name)
    result=importlib.util.module_from_spec(spec);spec.loader.exec_module(result);return result
H=load('consumer-session-live-host.py');A=load('consumer-session-live-audit.py')

class Tests(unittest.TestCase):
    def host(self,folder):
        h=H.SessionHost.__new__(H.SessionHost);h.folder=Path(folder);h.cleanup_mode=False;h.revision=0
        h.record=dict(startedAt=time.time()-1,startClock='fixture')
        h.bound=SimpleNamespace(lease=lambda:True,selected=lambda:'after',binding=SimpleNamespace(verify_effective_units=lambda _:True),
            reader=SimpleNamespace(read=lambda:dict(runtimeTemplateSha256=H.TEMPLATE)),
            clock=SimpleNamespace(clock=lambda:None,elapsed=lambda *_:1))
        def write(path,data,mode):
            with path.open('xb') as stream:stream.write(data)
        h.C=SimpleNamespace(read=lambda path,**_:path.read_bytes(),write_new=write,canonical=lambda value:json.dumps(value).encode())
        return h

    def test_first_claim_and_tampered_journal(self):
        with tempfile.TemporaryDirectory() as folder:
            h=self.host(folder);h.mutate('prepared');self.assertEqual(h.revision,1)
            h.mutate('stop-intent',stopClaimed=True);self.assertEqual(h.revision,2)
            (Path(folder)/'state-0002.json').write_text('{}')
            with self.assertRaises(ValueError):h.mutate('unexpected')

    def test_deadline_and_runtime_drift(self):
        with tempfile.TemporaryDirectory() as folder:
            h=self.host(folder);h.record['startedAt']=time.time()-1801
            with self.assertRaises(ValueError):h.guard()
            h.cleanup_mode=True;self.assertTrue(h.guard())
            h.bound.selected=lambda:'before'
            with self.assertRaises(ValueError):h.guard()

    def test_start_claim_cannot_dispatch_a_second_start(self):
        with tempfile.TemporaryDirectory() as folder:
            h=self.host(folder);h.cleanup_mode=True
            h.record.update(identityPreserved=True,adminRevoked=True,startClaimed=True)
            h.bound.health=SimpleNamespace(verify_ready=lambda *_:False)
            h.bound.systemctl=lambda *_:self.fail('must not retry a claimed start')
            with self.assertRaises(ValueError):h.restore()

    def test_only_two_policy_states_and_exact_durable_rows(self):
        audit=SimpleNamespace(VOLATILE={'event_entity'})
        before=dict(metadata={'schema':'same'},tables={'realm':['normalized'],'credential':['hash'],'event_entity':[]})
        after=copy.deepcopy(before);after['tables']['event_entity']=['allowed-event']
        query=lambda _:json.dumps([2592000,7776000,60,True,0])
        self.assertEqual(A.verify(audit,before,after,query),'applied')
        after['tables']['credential'].append('unexpected')
        with self.assertRaises(ValueError):A.verify(audit,before,after,query)
        with self.assertRaises(ValueError):A.verify(audit,before,before,lambda _:json.dumps([2592000,600,60,True,0]))

    def test_only_consumer_realm_two_fields_are_normalized(self):
        sql="SELECT encode(sha256(convert_to(row_to_json(t)::text,'UTF8')),'hex') h FROM public.\"realm\" t"
        observed=[];audit=SimpleNamespace(snapshot=lambda query:query(sql))
        A.snapshot(audit,lambda query:observed.append(query))
        self.assertIn("t.name='"+A.REALM+"'",observed[0])
        self.assertIn("-'sso_idle_timeout'-'sso_max_lifespan'",observed[0])
        self.assertIn('ELSE row_to_json(t)::text',observed[0])
        with self.assertRaises(ValueError):A.snapshot(SimpleNamespace(snapshot=lambda query:query(sql+sql)),lambda _:None)

if __name__=='__main__':unittest.main()
