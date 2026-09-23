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
P=load('identity-private-resources.py')

class Tests(unittest.TestCase):
    def test_missing_sealed_key_contract_fails_before_live_preflight(self):
        with tempfile.TemporaryDirectory() as folder:
            h=self.host(folder);h.record=None;h.folder=Path(folder)/'not-created'
            h.resource_module=SimpleNamespace(SEALED_NAMES={'backup','administrator'})
            h.binding_module=SimpleNamespace(preflight=lambda _:self.fail('must reject before touching live service'))
            with self.assertRaises(ValueError):h.check()

    def test_host_management_uses_separate_recoverable_sealed_keys(self):
        # Exercise the real host -> PrivateResources.sealed contract. The real
        # Keycloak rehearsal previously supplied keys directly, missing this seam.
        with tempfile.TemporaryDirectory() as folder:
            h=self.host(folder);h.record.update(run='a'*24,backupVerified=True)
            h.C.PRIVATE=Path(folder)
            def require(value,code):
                if not value:raise ValueError(code)
            commands=[]
            def command(args,raw):
                commands.append(args)
                name=next(x for x in args if x.startswith('--name=')).encode()
                if args[1]=='encrypt':return name+b'\n'+raw
                require(raw.startswith(name+b'\n'),'WRONG_SEAL_CONTEXT')
                return raw[len(name)+1:]
            h.C.require=require;h.C.command=command
            h.C.read=lambda path,*args,**kwargs:path.read_bytes()
            h.verify_all_stopped=lambda:True
            h.admin_count=lambda:'0'
            h.resource_module=P;h.inspector=SimpleNamespace(KEYCLOAK='fixture')
            h.resources=P.PrivateResources(h,None);p=h.resources;p.private.mkdir()
            p.verify=lambda role:{'Id':'fixture'}
            p.public_mount=lambda *_:{}
            class ReachedBootstrap(Exception):pass
            def create(*args,**kwargs):raise ReachedBootstrap()
            p.create=create
            with self.assertRaises(ReachedBootstrap):h.manage()
            self.assertEqual(set(x.name for x in p.private.iterdir()),{'administrator.cred','policy-baseline.cred'})
            admin=p.sealed('administrator');key=p.sealed('policy-baseline')
            self.assertNotEqual(admin,key)
            self.assertEqual(key,p.sealed('policy-baseline'))
            count=len(commands)
            for name in ('unapproved','../administrator','policy-baseline/other'):
                with self.assertRaises(ValueError):p.sealed(name)
            self.assertEqual(len(commands),count)
            self.assertEqual(len([args for args in commands if args[1]=='encrypt']),2)
            admin[:]=b'\0'*len(admin);key[:]=b'\0'*len(key)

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
