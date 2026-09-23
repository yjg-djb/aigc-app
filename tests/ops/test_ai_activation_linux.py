"""Actual Linux Docker worker + PostgreSQL + encrypted dual backup + pipe readback.
Supplier callback, business stop observation and host-key sealing are synthetic.
"""
from datetime import datetime,timezone,timedelta
import json
from pathlib import Path
import types
import unittest
import importlib.util
import copy
import subprocess
import time

ROOT=Path(__file__).resolve().parents[2]
def load(path):
    spec=importlib.util.spec_from_file_location(path.stem,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
L=load(Path(__file__).with_name('test_designer_linux_composition.py'))
O=load(ROOT/'ops/management/ai-operations-container-owner.py')
R=load(ROOT/'ops/management/ai-operations-host-readback.py')
C=load(ROOT/'ops/management/ai-operations-activation-channel.py')
H=load(ROOT/'ops/management/ai-operations-host.py')
S=load(ROOT/'ops/management/ai-operations-snapshot.py')


class AIActivationLinuxTests(unittest.TestCase):
    new_flow=L.LinuxCompositionTests.new_flow
    node=L.LinuxCompositionTests.node
    database_source=L.LinuxCompositionTests.database_source
    def setUp(self):
        L.LinuxCompositionTests.setUp(self)
        self.ai_owner=None
    def tearDown(self):
        if getattr(self,'ai_owner',None) is not None and self.ai_owner.binding:
            try:
                cid=self.ai_owner.binding['containerId']
                if L.docker(['container','ls','-aq','--filter','id='+cid]).strip():
                    L.W.stop_verified_container(self.common,self.ai_owner.binding)
                    self.ai_owner.remove_stopped()
            except Exception:
                raise AssertionError('synthetic activation worker cleanup failed') from None
        L.LinuxCompositionTests.tearDown(self)

    def seed(self):
        self.node(L.M.IMPORTS+"""
import {applyPostgresMigrations} from '/app/server/storage/postgres/migrations.ts';
import {designerOrderIntentsMigrations} from '/app/server/candidates/designer-order-intents-migrations.ts';
try {await applyPostgresMigrations(db,designerOrderIntentsMigrations);
await db.query(`create table agent_model_allowances(id text primary key,policy_sha256 text not null,revoked boolean not null default false);
insert into agent_model_allowances(id,policy_sha256) values('old-model',repeat('a',64));
insert into ai_designer_allowances(id,maximum_calls,expires_at,daily_user_limit,used_calls) values('old-dialogue',30,'2020-01-01',30,7);
insert into ai_agent_safety_budgets(scope_hash,max_calls) values(repeat('c',64),18);`);
}finally{await db.close();}
""",image=O.IMAGE)

    def test_real_activation_worker_and_authoritative_readback(self):
        self.seed()
        S.configure_backup_owner(L.B)
        # A real held Progress lock, actual stopped application writers (none in
        # this fixture), real isolated DB identities and both encrypted restores.
        scope={**self.scope,'deliverySha256':'7'*64,'image':O.IMAGE,'stopIntentSha256':'8'*64}
        scope_sha=L.F.FLOW.B.digest({'format':'ido-designer-backup-scope-v1',**scope})
        def guard():
            self.flow.lease()
            for role in self.db: self.database_source(role)
            return True
        engine=L.F.FLOW.E.BackupEngine(self.common,L.B,scope,scope_sha,lambda observed:observed==scope and guard(),self.database_source,self.host_key)
        backup=L.F.FLOW.B.BackupEvidence(self.common,scope,lambda observed:observed==scope and guard(),engine.create_and_restore,engine.verify_restore)
        evidence=backup.ensure()
        png=ROOT/'.tmp/phone-login-runtime-20260922-v1/operations/ai-digital-model-v1.png'
        plan=dict(database={k:scope[k] for k in ('executionId','databaseIdentity','deliverySha256','image')},policyVersion='synthetic-policy',
            databaseTarget=dict(user='synthetic',database='app_test'),activation=dict(maintenanceId=H.MAINTENANCE_ID,authorizationRef='synthetic-test-only',
            deadline=(datetime.now(timezone.utc)+timedelta(minutes=10)).isoformat(timespec='milliseconds').replace('+00:00','Z'),
            dialogueScope='old-dialogue',dialogueProvider='doubao',dialogueModel='synthetic-model',modelScope='old-model',modelPolicy='a'*64,
            reviewScope='c'*64,probeId='1ed0bab1-2ae0-4c04-9310-947f697ad008',probeSha256=H.sha(png.read_bytes()),probeBytes=png.stat().st_size,limits=H.LIMITS))
        plan['database']['backupSha256']=evidence['backupSha256']
        def inspect():
            guard();backup.verify_plan(plan['database']);return True
        root=Path(self.host_root)
        mounts={'/app/ops/management':root/'ops/management','/app/ops/designer-orders':root/'ops/designer-orders',
            '/app/server/candidates/ai-operations-activation.ts':root/'server/candidates/ai-operations-activation.ts',
            '/app/server/candidates/ai-operations-review-bridge.ts':root/'server/candidates/ai-operations-review-bridge.ts',
            '/candidate/ai-digital-model-v1.png':root/png.relative_to(ROOT)}
        owner=O.Owner(self.common,L.W,C,self.common.PRIVATE,plan,self.database_source('app-db'),mounts,
            lease=self.flow.lease,guard=inspect,cleanup_guard=guard,verify_sources=lambda:True)
        self.ai_owner=owner
        def snapshot():return R.read(self.common,lambda:self.database_source('app-db'),scope['databaseIdentity'],plan['activation'],guard)
        def complete():return R.classify(snapshot(),plan['activation'],plan['policyVersion'])
        calls=[]
        def review(request):
            self.assertEqual(R.classify(snapshot(),plan['activation'],plan['policyVersion'],reserved=True),request)
            calls.append(request)
            return dict(dataId=request['dataId'],scopeHash=request['scopeHash'],sha256=request['sha256'],policyVersion=request['policyVersion'],
                decision='allow',reviewId='synthetic-provider-no-http',moderationPosts=1)
        credentials=lambda:types.SimpleNamespace(execution_id=self.common.ID,frame=lambda role:bytearray((L.M.PASSWORD+'\n').encode()),close=lambda:None)
        self.assertTrue(owner.run(credentials,review,complete));self.assertEqual(len(calls),1)
        with self.assertRaises(ValueError):owner.run(credentials,review,complete)
        self.assertTrue(owner.recover(complete));self.assertEqual(len(calls),1)
        self.assertEqual(snapshot()['operations']['settings']['version'],3)
        self.assertNotIn(L.M.PASSWORD,json.dumps(L.inspect('container',owner.binding['containerId'])['Config']))

    def test_host_apply_retirement_successor_readback_and_failed_reentry(self):
        self.exercise_host()

    def test_host_resume_after_committed_activation_without_repeat_review(self):
        self.exercise_host(crash=True)

    def exercise_host(self,crash=False):
        self.seed()
        base=load(ROOT/'ops/management/switch-management-login-runtime.py')
        Host=H.host_class(base);test=self
        # Replace only external installation/systemd/HTTP/provider observations.
        # Production apply/resume/cleanup, host lock, takeover, dual encrypted
        # restores, worker, DB readback, retirement and successor PG are real.
        before=Path(self.host_root)/'.tmp/phone-login-runtime-20260922-v1'
        after=Path(self.host_root)/'.tmp/ai-operations-runtime-20260923-v1'
        old_before,old_after=H.BEFORE,H.AFTER
        H.BEFORE,H.AFTER=str(before),str(after)
        self.addCleanup(setattr,H,'BEFORE',old_before);self.addCleanup(setattr,H,'AFTER',old_after)
        old_read=self.common.read
        def read(path,*args,**kwargs):
            if str(path).startswith(self.host_root+'/'):
                return (ROOT/Path(path).relative_to(self.host_root)).read_bytes()
            return old_read(path,*args,**kwargs)
        self.common.read=read
        template=dict(compose={'services':{}},volumes={})
        for index,(_, (role,user,database,image)) in enumerate(L.B.SOURCES.items()):
            template['compose']['services'][role]=dict(image=image,environment=dict(POSTGRES_USER=user,POSTGRES_DB=database))
            template['volumes'][role]=dict(name=self.volumes[index],labels={'io.ido.designer-test':self.run_id})
        ids={key:self.scope[key] for key in ('databaseIdentity','identityDatabaseIdentity')}
        entry=load(ROOT/'ops/designer-orders/maintenance-host-entry.py')
        def module(name,raw,path):
            if str(path).startswith(self.host_root+'/'):path=ROOT/Path(path).relative_to(self.host_root)
            return entry.module(name,raw,path)
        installed={p.relative_to(ROOT/'ops').as_posix():p.read_bytes() for p in (ROOT/'ops').rglob('*') if p.is_file() and p.suffix in ('.py','.ts','.mjs')}
        active=[True];selected=['before'];bad_health=[False];commands=[];calls=[]
        self.common.credentials=lambda:types.SimpleNamespace(execution_id=self.common.ID,
            frame=lambda role:bytearray((L.M.PASSWORD+'\n').encode()),close=lambda:None)
        root=Path(self.host_root)/'ops'
        def owner_factory(*args,**kwargs):
            # Installed bundle includes these under server/; repository stores
            # them outside ops/. Bind the exact same source bytes in this test.
            args=list(args);args[6]={target:(Path(test.host_root)/'server/candidates'/path.name if target.startswith('/app/server/candidates/') else path) for target,path in args[6].items()}
            value=O.Owner(*args,**kwargs);test.ai_owner=value;return value
        def review(C,folder,worker,worker_sha,png,request,**kwargs):
            self.assertTrue(kwargs['guard']());self.assertTrue(kwargs['reserved'](request));calls.append(request)
            return dict(dataId=request['dataId'],scopeHash=request['scopeHash'],sha256=request['sha256'],policyVersion=request['policyVersion'],
                decision='allow',reviewId='synthetic-no-http',moderationPosts=1)
        class FixtureHost(Host):
            def __init__(self):
                self.C=test.common;self.progress=test.progress;self.initial_raw=self.C.read(self.C.PRIVATE/'progress.json',mode=0o600)
                self.folder=self.C.PRIVATE/'continuous-ai-host';self.intent=None;self.authorize=None;self.cleanup_mode=False
                self.resources=None;self.owner=None;self.backup=None;self.frozen=None;self.activation=None
                self.scope={**copy.deepcopy(H.SCOPE),'maintenanceSourceSha256':'f'*64}
                self.clock=load(ROOT/'ops/mobile-candidate/session-review-proof-window.py')
                self.entry=types.SimpleNamespace(module=module,IDENTITIES=ids)
                self.runtimes={key:dict(template=template) for key in ('before','after')}
                self.loaded={'flow':L.F.FLOW,'worker':L.W,'host-key':types.SimpleNamespace(HostKey=lambda C:test.host_key)}
                self.ctx={'backup':L.B};self.derive=types.SimpleNamespace(API=O.IMAGE)
                self.verifier=types.SimpleNamespace(ROOT=root);self.sources=installed
                self.new={'snapshot':S,'readback':R,'channel':C,'owner':types.SimpleNamespace(Owner=owner_factory,plan_sha=O.plan_sha),
                    'dispatch':types.SimpleNamespace(dispatch=review)}
                self.units=types.SimpleNamespace(MAIN='synthetic-main',UNITS=('synthetic-main','synthetic-recovery'))
                self.binding=types.SimpleNamespace(verify_effective_units=lambda key:selected[0]==key)
                self.reader=types.SimpleNamespace(read=lambda:dict(status='ready' if active[0] else 'stopped',
                    resources=dict(container={r:v['containerId'] for r,v in test.db.items()},volume={r:v['name'] for r,v in template['volumes'].items()})))
                self.gates={}
                for key in ('before','after'):
                    folder=test.root/('ai-gate-'+key);folder.mkdir(mode=0o755)
                    self.gates[key]=types.SimpleNamespace(DIRECTORY=folder,RECORD=b'fixture-open',verify=lambda p=folder:(p/'open.json').exists())
                self.C.write_new(self.gates['before'].DIRECTORY/'open.json',b'fixture-open',0o444)
                self.health=types.SimpleNamespace(verify_all_stopped=lambda:not active[0],
                    verify_ready=lambda key,opened:active[0] and selected[0]==key and self.gates[key].verify()==opened and not bad_health[0])
            def lease(self):return test.flow.lease()
            def verify_delivery(self):
                test.assertEqual(installed,{p.relative_to(ROOT/'ops').as_posix():p.read_bytes() for p in (ROOT/'ops').rglob('*') if p.is_file() and p.suffix in ('.py','.ts','.mjs')})
                return True
            def check(self):self.lease();test.assertTrue(active[0] and selected[0]=='before');return {}
            def activation_plan(self):
                return dict(maintenanceId=H.MAINTENANCE_ID,authorizationRef='synthetic-test-only',deadline=self.intent['deadline'],
                    dialogueScope='old-dialogue',dialogueProvider='doubao',dialogueModel='synthetic-model',modelScope='old-model',modelPolicy='a'*64,
                    reviewScope='c'*64,probeId='1ed0bab1-2ae0-4c04-9310-947f697ad008',probeSha256=H.sha((ROOT/'.tmp/phone-login-runtime-20260922-v1/operations/ai-digital-model-v1.png').read_bytes()),
                    probeBytes=1839859,limits=H.LIMITS)
            def selected(self):return selected[0]
            def select(self,reverse=False):self.stopped();selected[0]='after';self.record('new-selected',dict(selected='after'))
            def web_health(self,key):return not bad_health[0]
            def live_database(self):
                source=test.db['app-db']
                raw=L.docker(['exec','-i',source['containerId'],'psql','-X','-qAt','-U',source['user'],'-d',source['database'],'-v','ON_ERROR_STOP=1'],
                    (L.SUCCESSOR.BASE.PREFIX+L.SUCCESSOR.SQL+'\nROLLBACK;').encode())
                test.assertEqual(L.SUCCESSOR.classify(L.SUCCESSOR.BASE.decode(raw),ids['databaseIdentity'],'app_test')['state'],'target')
            def systemctl(self,*args,**kwargs):
                if args[0]=='show':return b'inactive'
                commands.append(args[0])
                if args[0]=='stop':
                    if active[0]:
                        for value in list(test.db.values()):
                            L.docker(['stop','--time','30',value['containerId']]);L.docker(['rm',value['containerId']]);test.owned.remove(value['containerId'])
                        active[0]=False
                    return b''
                test.assertEqual(args[0],'start');test.assertFalse(active[0])
                for index,(_, (role,user,database,image)) in enumerate(L.B.SOURCES.items()):
                    cid=L.docker(['run','-d','--name','ido-ai-successor-'+test.run_id+'-'+role,'--network','none','--log-driver','none',
                        '--mount','type=volume,source='+test.volumes[index]+',target=/var/lib/postgresql/data','--label','io.ido.mobile-candidate-deployment='+self.C.ID,
                        '--label','io.ido.mobile-candidate-role='+role,'-e','POSTGRES_USER='+user,'-e','POSTGRES_DB='+database,image]).decode().strip()
                    test.owned.append(cid);test.db[role]=dict(containerId=cid,image=image,user=user,database=database)
                    for _ in range(60):
                        if subprocess.run(L.B.DOCKER+['exec',cid,'pg_isready','-U',user],capture_output=True).returncode==0:break
                        time.sleep(.2)
                    else:test.fail('SUCCESSOR_NOT_READY')
                active[0]=True;return b''
        host=FixtureHost();consent=lambda scope:scope==host.scope
        try:
            if crash:
                class HardCrash(BaseException):pass
                record,failure=host.record,host.safe_failure
                def interrupted(name,value):
                    if name=='activation-verified':raise HardCrash()
                    return record(name,value)
                def process_gone():raise HardCrash()
                host.record,host.safe_failure=interrupted,process_gone
                try:
                    with self.assertRaises(HardCrash):host.apply(consent)
                finally:host.record,host.safe_failure=record,failure
                original=(host.folder/'intent.json').read_bytes()
                self.assertEqual(len(calls),1);self.assertFalse(active[0])
                self.assertEqual(host.resume(consent)['status'],'ai-operations-live')
                self.assertEqual((host.folder/'intent.json').read_bytes(),original)
            else:self.assertEqual(host.apply(consent)['status'],'ai-operations-live')
            original=(host.folder/'intent.json').read_bytes()
            self.assertTrue((host.folder/'databases-released.json').exists());self.assertEqual(len(calls),1)
            self.assertEqual(host.resume(consent)['status'],'ai-operations-live')
            self.assertEqual(commands,['stop','start'])
            bad_health[0]=True
            with self.assertRaises(ValueError):host.resume(consent)
            self.assertFalse(active[0]);self.assertFalse(any(g.verify() for g in host.gates.values()))
            # Expiry permits only owned cleanup, never a new start or review.
            current=host.clock.clock();current['wall']+=3600;current['uptime']+=3600
            host.clock=types.SimpleNamespace(clock=lambda:current,elapsed=host.clock.elapsed)
            self.assertEqual(host.cleanup(consent)['status'],'ai-operations-stopped')
            self.assertEqual(len(calls),1);self.assertEqual(commands.count('start'),1)
            self.assertEqual((host.folder/'intent.json').read_bytes(),original)
            self.assertEqual(self.common.read(self.common.PRIVATE/'progress.json',mode=0o600),host.initial_raw)
        finally:
            self.takeover=host.resources


if __name__=='__main__':unittest.main()
