"""Failure-boundary tests for the additive database installer. No remote access."""
from pathlib import Path
import copy
import importlib.util
import json
import subprocess
import types
import unittest
from unittest.mock import patch

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]

def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module

E=load('erasure_operator',HERE/'database-install.py')
D=load('erasure_derivation',HERE/'derive-runtime.py')
parser_path=ROOT/'.tmp/live-review20/runtime/linux-credentials.py'
if parser_path.exists(): CREDS=load('erasure_credentials',parser_path)
else:
    CREDS=types.ModuleType('erasure_credentials')
    exec(compile(subprocess.check_output(['git','show','d838b9d95b4a133c4a58d037979a70061754bb3e:ops/mobile-candidate/linux-credentials.py'],cwd=ROOT),'<credentials>','exec'),CREDS.__dict__)

def proof(scope):
    return dict(status='account-erasure-schema-installed-closed',scope=scope,sourceCommit=D.IMAGE_SOURCE,
        schemaTables=46,businessRowsUnchanged=True,businessFingerprint='f'*64,atomic=True,
        loginCreated=False,workerStarted=False,publicAdmissionEnabled=False,jobs=0)

def role(name='restore_owner'):
    return dict(name=name,super=False,inherit=False,createdb=False,createrole=False,replication=False,bypassrls=False)

class OperatorTests(unittest.TestCase):
    def setUp(self):
        E.D=D;E.CREDS=CREDS;E.SCHEMA=b'// sealed schema installer'
        E.RECEIPT=json.loads((HERE/'observed-image-receipt.json').read_bytes())

    def credential(self):
        return dict(format='ido-linux-runtime-credentials-v1',executionId=D.ID,
            secrets={n:str(i+1)*64 for i,n in enumerate(CREDS.NAMES)})

    def test_credential_uses_only_existing_sealed_runtime_channel(self):
        calls=[];value=self.credential()
        class C:
            def read(self,path,limit,mode):
                calls.append((path,limit,mode));return b'sealed'
            def systemd_secret(self,name,op,raw):
                calls.append((name,op,raw));return json.dumps(value).encode()
        frame=E.database_password(C())
        self.assertEqual(frame,b'1'*64)
        self.assertEqual(calls,[(Path('/etc/ido-mobile-candidate-v1/runtime.cred'),16384,0o400),('runtime','decrypt',b'sealed')])

    def test_wrong_deployment_credential_fails_before_operator(self):
        value=self.credential();value['executionId']='0'*32
        C=types.SimpleNamespace(read=lambda *a,**k:b'sealed',systemd_secret=lambda *a:json.dumps(value).encode())
        with self.assertRaises(CREDS.CredentialError):E.database_password(C)

    def test_role_restore_is_nologin_and_preserves_membership_options(self):
        sql=E.role_sql(dict(roles=[role()],members=[['pg_read_all_stats','restore_owner',False,False,True]]))
        self.assertIn(b'nologin nosuperuser noinherit nocreatedb nocreaterole noreplication nobypassrls',sql.lower())
        self.assertIn(b'with admin false, inherit false, set true;',sql)
        self.assertNotIn(b'password',sql)

    def test_unrepresentable_roles_and_duplicate_identity_are_rejected(self):
        for value in [dict(roles=[role('x; DROP SCHEMA public')],members=[]),
                      dict(roles=[role(),role()],members=[]),
                      dict(roles=[{**role(),'password':'secret'}],members=[]),
                      dict(roles=[role()],members=[['missing','restore_owner',False,True,True]])]:
            with self.subTest(value=value),self.assertRaises(ValueError):E.role_sql(value)

    def test_install_secret_only_on_stdin_with_contained_operator(self):
        captured=[]
        def transient(args,image,raw,**kw):
            captured.append((args,image,raw,kw));return json.dumps(proof('production')).encode()
        E.run_install(types.SimpleNamespace(transient=transient,command=lambda *a:None),'bound-db','production','private-test-value','e'*64)
        args,image,raw,kw=captured[0]
        self.assertNotIn('private-test-value',' '.join(args));self.assertEqual(json.loads(raw)['password'],'private-test-value')
        self.assertEqual(json.loads(raw)['expectedBusinessFingerprint'],'e'*64)
        self.assertEqual(image,D.IMAGE);self.assertIn('--network=container:bound-db',args)
        for flag in ['--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--log-driver=none']:self.assertIn(flag,args)
        self.assertEqual(kw['timeout'],180)

    def test_incomplete_or_open_result_never_accepted(self):
        for key,value in [('publicAdmissionEnabled',True),('workerStarted',True),('jobs',1),('atomic',False),('schemaTables',45),('scope','other')]:
            result=proof('production');result[key]=value
            C=types.SimpleNamespace(transient=lambda *a,**k:json.dumps(result).encode(),command=lambda *a:None)
            with self.subTest(key=key),self.assertRaises(ValueError):E.run_install(C,'db','production','','e'*64)

    def test_changed_image_environment_is_rejected(self):
        old=dict(Id=D.OLD_IMAGE,Config=dict(User='1000:1000',Env=['SAFE=1'],Labels={}),RootFS=dict(Layers=['parent']))
        new=dict(Id=D.IMAGE,Os='linux',Architecture='amd64',Config=dict(User='1000:1000',Env=['SAFE=1'],Labels={
            'io.ido.account-erasure.source':D.IMAGE_SOURCE,'io.ido.account-erasure.manifest':E.MANIFEST,'io.ido.account-erasure.tools':E.TOOL}),RootFS=dict(Layers=['parent','new']))
        C=types.SimpleNamespace(inspect=lambda kind,name:old if name==D.OLD_IMAGE else new)
        self.assertTrue(E.verify_image(C))
        new['Config']['Env'].append('UNREVIEWED=1')
        with self.assertRaises(ValueError):E.verify_image(C)

    def test_failure_transport_keeps_phase_sqlstate_cleanup_and_nonzero(self):
        events=[]
        original=lambda *a,**k:events.append('cleanup') or b'[]'
        C=types.SimpleNamespace(command=original,ENV={})
        argv=['/usr/bin/docker','--config','/run/isolated','--host','unix:///var/run/docker.sock','run','--rm',
            '--input-type=module','-e',E.SCHEMA.decode()]
        def transient(*a,**k):
            try:return C.command(argv,b'private',timeout=180,limit=8192)
            finally:C.command(['/usr/bin/docker','inspect','owned-transient'])
        C.transient=transient
        failure=dict(status='erasure-schema-install-refused',phase='lock-set',code='55P03',workerStarted=False,publicAdmissionEnabled=False)
        process=types.SimpleNamespace(returncode=1,stdout=b'',stderr=json.dumps(failure).encode())
        with patch.object(E.subprocess,'run',return_value=process):
            with self.assertRaisesRegex(ValueError,'^ERASURE_DEPLOY_INSTALL_LOCK_SET_55P03$'):
                E.run_install(C,'db','production','private','e'*64)
        self.assertIs(C.command,original);self.assertEqual(events,['cleanup'])

    def test_timeout_and_raw_errors_never_leak_or_become_success(self):
        C=types.SimpleNamespace(command=lambda *a,**k:b'',ENV={})
        original=C.command
        argv=['/usr/bin/docker','--config','/run/isolated','--host','unix:///var/run/docker.sock','run','--rm',
            '--input-type=module','-e',E.SCHEMA.decode()]
        C.transient=lambda *a,**k:C.command(argv,b'private')
        cases=[types.SimpleNamespace(returncode=1,stdout=b'',stderr=b'password=private SQL secret'),
            types.SimpleNamespace(returncode=1,stdout=b'',stderr=json.dumps(dict(status='erasure-schema-install-refused',
                phase='secret',code='55P03',workerStarted=False,publicAdmissionEnabled=False)).encode())]
        for value in cases:
            with patch.object(E.subprocess,'run',return_value=value),self.assertRaises(ValueError) as caught:E.run_install(C,'db','production','','e'*64)
            self.assertNotIn('secret',str(caught.exception));self.assertNotIn('password',str(caught.exception));self.assertIs(C.command,original)
        with patch.object(E.subprocess,'run',side_effect=subprocess.TimeoutExpired('private',180)),self.assertRaisesRegex(ValueError,'TRANSPORT_TIMEOUT'):
            E.run_install(C,'db','production','','e'*64)
        self.assertIs(C.command,original)

    def test_expected_fingerprint_only_for_production(self):
        C=types.SimpleNamespace(transient=lambda *a,**k:self.fail('operator must not start'),command=lambda *a:None)
        for scope,expected in [('production',None),('production','F'*64),('production','f'*63),('rehearsal','f'*64)]:
            with self.subTest(scope=scope,expected=expected),self.assertRaisesRegex(ValueError,'INSTALL_EXPECTATION'):
                E.run_install(C,'db',scope,'',expected)

    def test_failure_envelope_does_not_accept_extra_data_or_wrong_flags(self):
        good=dict(status='erasure-schema-install-refused',phase='install',code='40P01',workerStarted=False,publicAdmissionEnabled=False)
        self.assertEqual(E.operator_failure(json.dumps(good).encode()),good)
        for bad in [{**good,'detail':'private'}, {**good,'workerStarted':True}, {**good,'publicAdmissionEnabled':True},
                    {**good,'code':'40P01;secret'}, {**good,'status':'success'}]:
            with self.subTest(bad=bad),self.assertRaises(ValueError):E.operator_failure(json.dumps(bad).encode())

    def host(self):
        events=[];bound=('bound-db','image')
        host=types.SimpleNamespace(C=object(),reader=types.SimpleNamespace(read=lambda:{}),
            db=types.SimpleNamespace(binding=lambda state:bound),guard=lambda:events.append('guard'),
            live_database=lambda:events.append('live'),record=lambda name,value:events.append(name))
        return host,events

    def exercise(self,failure=None):
        host,events=self.host();roles=dict(roles=[role()],members=[]);scopes=[]
        original_prepare=lambda *a:None;original_upgrade=lambda *a:None
        db=types.SimpleNamespace(B=types.SimpleNamespace(PREPARE_RESTORE=original_prepare),rehearse_upgrade=original_upgrade)
        def backup(host,upgrade):
            if failure=='rehearsal':raise RuntimeError('RESTORE_FAILED')
            return db.rehearse_upgrade('ido-management-restore-'+'a'*32+'-app','postgres',E.DB_NAME,{'baseline':True})
        db.backup=backup
        def installer(C,identifier,scope,password='',expected=None):
            scopes.append(scope)
            # Production is told the rehearsed business fingerprint and checks it before any DDL.
            self.assertEqual(expected,'f'*64 if scope=='production' else None)
            if failure=='production' and scope=='production':raise RuntimeError('INSTALL_UNCONFIRMED')
            value=proof(scope)
            if failure=='fingerprint' and scope=='production':value['businessFingerprint']='a'*64
            return value
        reads=0
        def query(*a):
            nonlocal reads
            reads+=1
            return dict(roles=[],members=[]) if failure=='drift' and reads>1 else roles
        secret=bytearray(b'1'*64)
        with patch.multiple(E,DB=db,preflight=lambda h:True,query=query,container=lambda *a:dict(Id='bound-db'),
                run_install=installer,database_password=lambda C:secret,verify_closed=lambda h:True):
            if failure:
                with self.assertRaises((RuntimeError,ValueError)):E.install(host)
            else:E.install(host)
        self.assertIs(db.B.PREPARE_RESTORE,original_prepare);self.assertIs(db.rehearse_upgrade,original_upgrade)
        return events,scopes,secret

    def test_failed_restore_does_not_install_live_schema(self):
        events,scopes,_=self.exercise('rehearsal');self.assertEqual(scopes,[])
        self.assertNotIn('erasure-install-claim',events)

    def test_binding_roles_drift_after_rehearsal_prevents_live_ddl(self):
        events,scopes,_=self.exercise('drift');self.assertEqual(scopes,['rehearsal'])
        self.assertNotIn('erasure-install-claim',events)

    def test_unconfirmed_install_never_retries_and_secret_buffer_cleared(self):
        events,scopes,secret=self.exercise('production');self.assertEqual(scopes,['rehearsal','production'])
        self.assertEqual(secret,b'\0'*64);self.assertNotIn('erasure-installed-closed',events)

    def test_changed_live_data_is_not_reported_success(self):
        events,scopes,_=self.exercise('fingerprint');self.assertEqual(scopes,['rehearsal','production'])
        self.assertNotIn('erasure-installed-closed',events)

    def test_success_has_one_rehearsal_one_live_install_and_no_worker(self):
        events,scopes,secret=self.exercise();self.assertEqual(scopes,['rehearsal','production'])
        self.assertEqual(events.count('erasure-installed-closed'),1);self.assertEqual(secret,b'\0'*64)

if __name__=='__main__':unittest.main()
