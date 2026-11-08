"""Docker evidence comes from a real disposable local PostgreSQL lifecycle, not server receipts."""
import copy,importlib.util,json,tempfile,types,unittest
from pathlib import Path
def load(name):
    path=Path('/source')/name;spec=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
def evidence(phase):return json.loads(Path('/evidence/helper-'+phase+'.json').read_text(encoding='utf-8-sig'))[0]
class RealDockerShapeTests(unittest.TestCase):
    def test_actual_created_running_stopped_inspections_pass(self):
        for phase in ('created','running','stopped'):
            v=evidence(phase);S=load('schema.py');S.NAME=v['Name'][1:];S.ID='synthetic-helper-test';S.DB_IMAGE=v['Image'];S.VOLUME='codex-schema-mount-check-20261107'
            C=types.SimpleNamespace(inspect=lambda *a:v,docker=lambda *a:(v['Id']+'\n').encode())
            with self.subTest(phase=phase):self.assertEqual(S.helper(C,readonly=True),v)
    def test_all_isolation_fields_and_read_only_command_remain_enforced(self):
        for change in ('tmpfs-mode','extra-mount','readonly-command','entrypoint','network'):
            v=evidence('created');S=load('schema.py');S.NAME=v['Name'][1:];S.ID='synthetic-helper-test';S.DB_IMAGE=v['Image'];S.VOLUME='codex-schema-mount-check-20261107'
            if change=='tmpfs-mode':v['HostConfig']['Tmpfs']['/tmp']='rw'
            elif change=='extra-mount':v['Mounts'].append(dict(Type='bind',Destination='/etc'))
            elif change=='readonly-command':v['Config']['Cmd']=['postgres']
            elif change=='entrypoint':v['Config']['Entrypoint']=['sh']
            else:v['HostConfig']['NetworkMode']='host'
            C=types.SimpleNamespace(inspect=lambda *a:v,docker=lambda *a:(v['Id']+'\n').encode())
            with self.subTest(change=change),self.assertRaises(ValueError):S.helper(C,readonly=True)
    def test_recovery_accepts_only_never_started_container(self):
        R=load('recover-created-helper.py');R.prove_never_started(evidence('created'))
        for phase in ('running','stopped'):
            with self.subTest(phase=phase),self.assertRaisesRegex(ValueError,'MAY_HAVE_STARTED'):R.prove_never_started(evidence(phase))
        v=evidence('created');v['RestartCount']=1
        with self.assertRaises(ValueError):R.prove_never_started(v)

class ReadOnlyBaselineTests(unittest.TestCase):
    def run_probe(self,wrong=None):
        R=load('recover-created-helper.py');S=load('schema.py');S.INPUTS={'before':[{'id':'0138','checksum':'test-only'}]}
        calls=[];live=False;created=False
        class DeployError(Exception):pass
        def docker(args,raw=None,**kw):
            nonlocal live,created
            calls.append((args,raw))
            if args[:3]==['container','ls','-aq']:return b'test\n' if created else b''
            if args[0]=='create':created=True
            elif args[0]=='start':live=True
            elif args[0]=='stop':live=False
            elif args[0]=='rm':created=False
            elif args[0]=='exec':
                if raw==S.IDENTITY_SQL.encode():return json.dumps({} if wrong=='identity' else S.IDENTITY).encode()
                if raw==b'SHOW default_transaction_read_only;':return b'off' if wrong=='readOnly' else b'on'
                if b'jsonb_agg' in raw:return json.dumps([] if wrong=='ledger' else S.INPUTS['before']).encode()
                raise AssertionError('Unexpected SQL')
            return b''
        S.helper=lambda C,readonly=False:{'Id':'test','State':{'Running':live}}
        C=types.SimpleNamespace(docker=docker,DeployError=DeployError)
        host=types.SimpleNamespace(C=C,stopped=lambda:None,record=lambda *a:None)
        if wrong:
            with self.assertRaises(ValueError):R.read_only_baseline(host,S)
        else:R.read_only_baseline(host,S)
        self.assertFalse(created);self.assertFalse(live)
        self.assertIn('default_transaction_read_only=on',next(a for a,b in calls if a[0]=='create'))
        self.assertTrue(any(a[0]=='rm' and len(a)==2 for a,b in calls))
        self.assertTrue(all(b is None or b.startswith((b'select ',b'SHOW ')) for a,b in calls))
    def test_exact_old_ledger_is_checked_before_restore(self):self.run_probe()
    def test_identity_drift_cleans_up_and_refuses_restore(self):self.run_probe('identity')
    def test_schema_drift_cleans_up_and_refuses_restore(self):self.run_probe('ledger')
    def test_read_only_setting_required(self):self.run_probe('readOnly')
class RecoveryFlowTests(unittest.TestCase):
    def make(self,root,expired=False):
        R=load('recover-created-helper.py');S=load('schema.py');S.INSTALL=b'test-sql';events=[];plan={'synthetic':'scope'}
        initial=b'initial';intent={'scope':plan,'progressSha256':R.sha(initial),'started':{'historical':True}}
        def write(n,value):
            with (root/(n+'.json')).open('x') as f:json.dump(value,f)
        write('intent',intent);write('failure',dict(phase='migrate-closed-database',code='UNIFIED_SCHEMA_HELPER_CHANGED',automaticRetry=False))
        write('schema-install-claim',dict(name=S.NAME,volume=S.VOLUME,image=S.DB_IMAGE,sqlSha256=R.sha(S.INSTALL),automaticRestore=False))
        class Host:
            def guard(self,action='select'):
                if self.intent['scope']!=plan:raise ValueError('PLAN')
            def record(self,n,v):write(n,v);events.append(n)
            def lease(self):pass
            def verify_previous_recovery(self):pass
            def verify_release_inputs(self):pass
            def verify_startup_tls(self):pass
            def selected(self):return 'before'
            def stopped(self):self.guard()
            def restore_old(self):
                self.guard('start');events.append('start-before');self.record('before-start-claim',{})
                self.guard('finish');self.record('recovered-old',{})
            def safe_stop(self):self.cleanup_mode=True;events.append('safe-stop')
        host=Host();host.folder=root;host.initial_raw=initial;host.cleanup_mode=False
        host.C=types.SimpleNamespace(read=lambda p,**kw:p.read_bytes(),docker=lambda args,**kw:events.append(tuple(args)))
        host.binding=types.SimpleNamespace(verify_effective_units=lambda k:True)
        host.gates={'before':types.SimpleNamespace(verify=lambda:False),'after':types.SimpleNamespace(verify=lambda:False)}
        host.health=types.SimpleNamespace(verify_all_stopped=lambda:True)
        host.reader=types.SimpleNamespace(read=lambda:{'resources':{'volume':{'app-db':S.VOLUME}}})
        host.window=types.SimpleNamespace(clock=lambda:123,elapsed=lambda *a:1000 if expired else 1)
        S.helper=lambda c:evidence('created')
        R.read_only_baseline=lambda *a:events.append('read-only-full-ledger')
        return R,S,host,events
    def test_fresh_recovery_preserves_historical_intent_and_orders_proof_before_start(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);R,S,h,e=self.make(root);before=(root/'intent.json').read_bytes()
            result=R.recover(h,S,None,None,'test-controller')
            self.assertEqual(result['status'],'unified-original-service-restored');self.assertEqual((root/'intent.json').read_bytes(),before)
            self.assertLess(e.index('read-only-full-ledger'),e.index('start-before'))
            self.assertTrue(any(isinstance(a,tuple) and a[0]=='rm' and len(a)==2 for a in e))
            self.assertTrue((root/'incident-recovery-complete.json').exists())
    def test_replay_and_migration_evidence_forbid_start(self):
        for marker in ('schema-installed','before-start-claim','incident-recovery-intent'):
            with tempfile.TemporaryDirectory() as d:
                root=Path(d);R,S,h,e=self.make(root);(root/(marker+'.json')).write_text('{}')
                with self.assertRaisesRegex(ValueError,'ALREADY_STARTED_OR_MIGRATED'):R.recover(h,S,None,None,'test')
                self.assertNotIn('start-before',e)
    def test_expired_new_recovery_window_refuses_start_and_stays_closed(self):
        with tempfile.TemporaryDirectory() as d:
            R,S,h,e=self.make(Path(d),expired=True)
            with self.assertRaisesRegex(ValueError,'WINDOW_EXPIRED'):R.recover(h,S,None,None,'test')
            self.assertNotIn('start-before',e);self.assertIn('safe-stop',e)
    def test_running_helper_forbids_removal_or_restore(self):
        with tempfile.TemporaryDirectory() as d:
            R,S,h,e=self.make(Path(d));S.helper=lambda c:evidence('running')
            with self.assertRaisesRegex(ValueError,'MAY_HAVE_STARTED'):R.recover(h,S,None,None,'test')
            self.assertNotIn('start-before',e);self.assertFalse(any(isinstance(a,tuple) and a[0]=='rm' for a in e))
if __name__=='__main__':unittest.main()
