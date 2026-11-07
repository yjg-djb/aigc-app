"""Offline tests with synthetic image identifiers. Never deployment-success evidence."""
import copy,hashlib,importlib.util,json,os,stat,tempfile,types,unittest
from pathlib import Path
from unittest.mock import patch
ROOT=Path('/fixture');FILES=ROOT/'files'
def load(n):
    p=FILES/n;spec=importlib.util.spec_from_file_location(n.replace('.','_'),p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':')).encode()
def sha(b):return hashlib.sha256(b).hexdigest()
INPUTS=json.loads((ROOT/'image-inputs.json').read_bytes())
OLD={p.relative_to(ROOT/'runtime32').as_posix():p.read_bytes() for p in (ROOT/'runtime32').rglob('*') if p.is_file()}
WEB={p.relative_to(FILES/'web').as_posix():p.read_bytes() for p in (FILES/'web').rglob('*') if p.is_file()}
def fixture_receipt():
    # Obviously synthetic IDs, confined to this test function and never packaged as a receipt.
    return dict(apiImage='sha256:'+'a'*64,agentImage='sha256:'+'b'*64,apiParentImage=INPUTS['api']['parentImage'],
        agentParentImage=INPUTS['agent']['parentImage'],apiProof=INPUTS['api']['expectedProof'],agentProof=INPUTS['agent']['expectedProof'],
        sourceCommit=INPUTS['sourceCommit'],status='unified-images-built-not-deployed',imagesBuilt=2,mobileBuilds=0,databaseWrites=0,
        paidCalls=0,servicesChanged=False,runtime=dict(directory='/srv/ido-mobile-candidate-v1/creation-review32-20261106-v1',
            manifestSha256='b38d5af0c7157bfa56cea897fab162b30ffe7ca3df6fe24684edc12271e66501',
            templateSha256='21024cc9e49d519e8a63724464c5e6138424eb224a0eb7b49b84308b885ddc66',verifiedFiles=107))
def derive():
    D=load('derive-unified.py');D.CORE=load('core-derive.py');D.bind(fixture_receipt());return D,D.derive(OLD.__getitem__,WEB.__getitem__)

class ReceiptTests(unittest.TestCase):
    def test_validates_original_bytes_and_rejects_wrong_digest(self):
        R=load('receipt.py');raw=canonical(fixture_receipt())
        self.assertEqual(R.validate_original(raw,INPUTS,sha(raw)),fixture_receipt())
        with self.assertRaisesRegex(ValueError,'ORIGINAL_RECEIPT_CHANGED'):R.validate_original(raw,INPUTS)
    def test_checks_every_proof_stat_and_both_parent_images(self):
        R=load('receipt.py')
        for field in ('apiProof','agentProof','apiParentImage','agentParentImage','sourceCommit','runtime','imagesBuilt','servicesChanged','databaseWrites'):
            v=copy.deepcopy(fixture_receipt());v[field]=None;raw=canonical(v)
            with self.subTest(field=field),self.assertRaises(ValueError):R.validate_original(raw,INPUTS,sha(raw))
    def test_rejects_extra_keys_bool_integer_coercion_and_duplicate_keys(self):
        R=load('receipt.py')
        values=[{**fixture_receipt(),'secret':'never accepted'},{**fixture_receipt(),'databaseWrites':False}]
        for v in values:
            raw=canonical(v)
            with self.assertRaises(ValueError):R.validate_original(raw,INPUTS,sha(raw))
        raw=canonical(fixture_receipt()).replace(b'"imagesBuilt":2',b'"imagesBuilt":2,"imagesBuilt":2')
        with self.assertRaisesRegex(ValueError,'DUPLICATE_RECEIPT_KEY'):R.validate_original(raw,INPUTS,sha(raw))
    def test_reader_requires_original_regular_root_owned_private_file(self):
        R=load('receipt.py');folder=Path('/var/tmp')/R.RECEIPT_FOLDER;folder.mkdir(mode=0o700)
        try:
            path=folder/'receipt.json';raw=canonical(fixture_receipt());path.write_bytes(raw);path.chmod(0o600)
            self.assertEqual(R.read_image_receipt(),raw)
            path.chmod(0o644)
            with self.assertRaises(ValueError):R.read_image_receipt()
            path.unlink();path.symlink_to('/etc/passwd')
            with self.assertRaises(OSError):R.read_image_receipt()
            path.unlink()
        finally:folder.rmdir()

class RuntimeTests(unittest.TestCase):
    def test_derives_exact_schema_engine_web_and_pin_chain(self):
        D,result=derive();m=json.loads(result['ai-deployment-manifest.json']);t=json.loads(result['runtime/linux-runtime-template.json'])
        self.assertEqual(m['schema'],D.SCHEMA);self.assertEqual(m['newTemplateSha256'],sha(result['runtime/linux-runtime-template.json']))
        for n,p in m['files'].items():self.assertEqual(p,dict(bytes=len(result[n]),sha256=sha(result[n])))
        self.assertEqual(t['compose']['services']['api']['image'],D.IMAGE);self.assertEqual(t['compose']['services']['agent']['image'],D.AGENT_IMAGE)
        e=t['compose']['services']['api']['environment'];self.assertEqual(e['APP_SCHEMA_VERSION'],D.SCHEMA)
        self.assertEqual(e['CANDIDATE_DESIGNER_ORDER_HOST_PROFILE'],'display-products-0148')
        self.assertEqual(e['CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE'],'staging-edge-0148')
        self.assertEqual(e['DESIGNER_DEPLOYMENT_CONTRACT_SHA256'],sha(result['release/'+D.ID+'/designer-deployment-contract.json']))
        self.assertIn(m['newTemplateSha256'].encode(),result['runtime/linux-runtime.py'])
        for launcher in t['launchers']:
            b=result['release/'+D.ID+'/'+launcher['name']];self.assertEqual({k:launcher[k] for k in ('bytes','sha256')},dict(bytes=len(b),sha256=sha(b)))
        self.assertEqual(result['release/'+D.ID+'/ido-native-auth.jar'],OLD['release/'+D.ID+'/ido-native-auth.jar'])
        self.assertEqual(m['creationReview33Release']['schemaChanges'],9)
    def test_keeps_unrelated_service_configuration_and_original_management_controls(self):
        D,result=derive();before=json.loads(OLD['runtime/linux-runtime-template.json'].replace(D.BEFORE.encode(),D.AFTER.encode()));after=json.loads(result['runtime/linux-runtime-template.json'])
        for name in before['compose']['services']:
            b=copy.deepcopy(before['compose']['services'][name]);a=copy.deepcopy(after['compose']['services'][name])
            if name in ('api','agent'):a['image']=b['image']
            if name=='api':
                expected_changes={'APP_SCHEMA_VERSION','CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE','CANDIDATE_DESIGNER_ORDER_HOST_PROFILE','DESIGNER_DEPLOYMENT_CONTRACT_SHA256','DISPLAY_PRODUCTS_ENABLED','VEHICLE_DISPLAY_ENABLED'}
                changed={k for k in set(a['environment'])|set(b['environment']) if a['environment'].get(k)!=b['environment'].get(k)}
                self.assertEqual(changed,expected_changes);a['environment']=b['environment']
            self.assertEqual(a,b)
        for n,b in WEB.items():
            if n!='management-web-manifest.json':self.assertEqual(result['management-web/'+n],b)
    def test_refuses_unbound_images_tampered_runtime_or_web(self):
        D=load('derive-unified.py');D.CORE=load('core-derive.py')
        with self.assertRaisesRegex(ValueError,'ORIGINAL_RECEIPT_REQUIRED'):D.derive(OLD.__getitem__,WEB.__getitem__)
        D.bind(fixture_receipt())
        with self.assertRaisesRegex(ValueError,'BIND_ONCE'):D.bind(fixture_receipt())
        wrong=dict(OLD);wrong['runtime/linux-start.py']+=b'\n'
        with self.assertRaises(ValueError):D.derive(wrong.__getitem__,WEB.__getitem__)
        wrong=dict(WEB);wrong['index.html']+=b'\n'
        with self.assertRaises(ValueError):D.derive(OLD.__getitem__,wrong.__getitem__)

class SwitchTests(unittest.TestCase):
    def make(self,failure=None,committed=False):
        D,result=derive();S=load('switch.py');events=[]
        def stage(name):
            def run(*a,**k):
                events.append(name)
                if name==failure:raise ValueError('INJECTED_FAILURE')
                return True
            return run
        schema=types.SimpleNamespace(backup=stage('backup'))
        def migrate(h):
            events.append('migrate');h.schema_committed=committed
            if failure=='migrate':raise ValueError('INJECTED_FAILURE')
            h.schema_committed=True
        schema.install=migrate;S.SCHEMA=schema
        S.NATIVE=types.SimpleNamespace(prepare=lambda h:{'installedNow':False})
        S.RETENTION=types.SimpleNamespace(install_own=stage('retention-install'),disable_own=stage('retention-disable'),NAME='test-timer')
        C=types.SimpleNamespace(fsync_directory=stage('fsync'))
        H=S.host_class(types.SimpleNamespace(Switch=object),D,result,{}, {},C,None,None)
        h=object.__new__(H);tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup)
        h.folder=Path(tmp.name)/'operation';h.window=types.SimpleNamespace(clock=lambda:{'clock':1});h.initial_raw=b'{}'
        h.schema_committed=False;h.stale_payments=0;h.reader=types.SimpleNamespace(read=lambda:{})
        h.native={'realmReconciled':True,'availability':'sms'};h.units=types.SimpleNamespace(UNITS=('main','recovery'))
        h.live_review=lambda:{'schemaHead':'0138'};h.expected_review=h.live_review;h.check=stage('check');h.guard=stage('guard')
        h.record=lambda n,v:events.append('record:'+n);h.close_gates=stage('close');h.health=types.SimpleNamespace(verify_ready=lambda *a:True)
        h.live_database=stage('idle');h.verify_startup_tls=stage('tls');h.systemctl=stage('stop');h.stopped=stage('stopped')
        h.select=stage('select');h.start=stage('start');h.reopen=stage('reopen');h.restore_old=stage('restore-old');h.safe_stop=stage('safe-stop')
        return h,events,H
    def test_backs_up_and_rehearses_then_stops_before_migration_and_start(self):
        h,e,_=self.make();r=h.apply();self.assertEqual(r['status'],'creation-review33-service-live')
        order=[x for x in e if x in ('backup','stop','migrate','select','start','reopen')]
        self.assertEqual(order,['backup','stop','migrate','select','start','reopen']);self.assertEqual(r['schemaChanges'],9)
    def test_never_restarts_0138_after_committed_or_uncertain_migration(self):
        for point in ('migrate','select','start','reopen'):
            h,e,_=self.make(point,True);r=h.apply()
            self.assertEqual(r['status'],'unified-recovery-required');self.assertIn('safe-stop',e);self.assertNotIn('restore-old',e)
    def test_recovers_old_on_confirmed_transaction_rollback(self):
        h,e,_=self.make('migrate',False);r=h.apply();self.assertEqual(r['status'],'mainline-restored-old');self.assertIn('restore-old',e)
    def test_backup_failure_does_not_stop_or_migrate(self):
        h,e,_=self.make('backup');r=h.apply();self.assertEqual(r['status'],'mainline-restored-old')
        self.assertNotIn('stop',e);self.assertNotIn('migrate',e)
    def test_restore_method_has_its_own_schema_guard(self):
        h,e,H=self.make();h.schema_committed=True
        with self.assertRaisesRegex(ValueError,'LEGACY_RESTART'):H.restore_old(h)
        self.assertNotIn('stop',e)

class SchemaHelperTests(unittest.TestCase):
    def info(self,S):
        return dict(Id='c'*64,Name='/'+S.NAME,Image=S.DB_IMAGE,Config={'Labels':{S.LABEL:S.ID},'Entrypoint':['/usr/local/bin/docker-entrypoint.sh'],'Cmd':['postgres','-c','listen_addresses=']},
            State={'Running':True,'OOMKilled':False},Mounts=[dict(Type='volume',Name=S.VOLUME,Destination='/var/lib/postgresql/data',RW=True)],
            HostConfig=dict(NetworkMode='none',PortBindings={},Privileged=False,Binds=[],RestartPolicy={'Name':'no'},
                LogConfig={'Type':'none'},Memory=512*1024*1024,PidsLimit=128,SecurityOpt=['no-new-privileges'],Tmpfs={'/tmp':'rw,nosuid,nodev,size=32m','/var/run/postgresql':'rw,nosuid,nodev,size=16m'}))
    def test_rejects_other_volume_container_or_published_network(self):
        S=load('schema.py');value=self.info(S);C=types.SimpleNamespace(inspect=lambda *a:value,docker=lambda *a:b'c'*64+b'\n')
        self.assertEqual(S.helper(C),value)
        for change in ('volume','network','extra-mount','identity','other-container'):
            v=copy.deepcopy(value);other=False
            if change=='volume':v['Mounts'][0]['Name']='someone-else'
            elif change=='network':v['HostConfig']['NetworkMode']='host'
            elif change=='extra-mount':v['Mounts'].append({'Type':'bind','Destination':'/host'})
            elif change=='identity':v['Config']['Labels']={}
            else:other=True
            C=types.SimpleNamespace(inspect=lambda *a:v,docker=lambda *a:(b'c'*64+b'\n'+(b'd'*64+b'\n' if other else b'')))
            with self.subTest(change=change),self.assertRaises(ValueError):S.helper(C)
    def test_schema_pin_guard_refuses_changed_sql_before_docker(self):
        S=load('schema.py');S.INPUTS=json.loads((FILES/'migration-inputs.json').read_bytes());S.INSTALL=(FILES/'install.sql').read_bytes();S.VERIFY=(FILES/'verify.sql').read_bytes()
        S.inputs();S.INSTALL+=b'\n'
        with self.assertRaisesRegex(ValueError,'SQL_CHANGED'):S.install(types.SimpleNamespace())
    def test_live_verification_preserves_database_binding(self):
        S=load('schema.py');S.INPUTS=json.loads((FILES/'migration-inputs.json').read_bytes());S.INSTALL=(FILES/'install.sql').read_bytes();S.VERIFY=(FILES/'verify.sql').read_bytes()
        states=[('db','image'),('other','image')]
        h=types.SimpleNamespace(reader=types.SimpleNamespace(read=lambda:{}),db=types.SimpleNamespace(binding=lambda s:states.pop(0)),
            C=types.SimpleNamespace(docker=lambda *a,**k:b'{"status":"unified-schema-verified","schema":"0148_display_payload_erasure_candidate"}\n'))
        with self.assertRaisesRegex(ValueError,'DATABASE_CHANGED'):S.live(h)

if __name__=='__main__':unittest.main()
