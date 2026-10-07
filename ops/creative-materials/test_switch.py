"""Linux fixture tests. Never run on the actual deployment host."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import pwd
import shutil
import socket
import subprocess
import sys
import tempfile
import types
import unittest

ROOT=Path(__file__).resolve().parents[2]
PARENT=ROOT/'.tmp/materials-switch-parent'

def load(path):
    spec=importlib.util.spec_from_file_location(path.stem.replace('-','_'),path)
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m

D=load(ROOT/'ops/creative-materials/derive-runtime.py')
S=load(ROOT/'ops/creative-materials/switch.py')
E=load(ROOT/'ops/creative-materials/prepare-switch.py')
RUN=load(ROOT/'ops/creative-materials/run-template.py')
old={n:(PARENT/n).read_bytes() for n in ['ai-deployment-manifest.json',*json.loads((PARENT/'ai-deployment-manifest.json').read_bytes())['files']]}
derive=D.derive
D.derive=lambda read:derive(read,(ROOT/'ops/creative-materials/edge-material-response.mjs').read_bytes())
expected=D.derive(old.__getitem__)
S.DATABASE=types.SimpleNamespace(CHECKSUMS={'fixture':True},status=lambda host:False)
S.SCHEMA_SQL=b'fixture SQL'
sources={n:(ROOT/'ops'/n).read_bytes() for n in E.LIBRARIES}

class DeriveTests(unittest.TestCase):
    def test_only_api_flag_edge_and_owned_paths_change(self):
        before=json.loads(old['runtime/linux-runtime-template.json'])
        after=json.loads(expected['runtime/linux-runtime-template.json'].replace(D.AFTER.encode(),D.BEFORE.encode()))
        self.assertEqual(after['compose']['services']['api']['image'],D.IMAGE)
        self.assertEqual(after['compose']['services']['api']['environment'].pop('CREATIVE_MATERIALS_ENABLED'),'true')
        after['compose']['services']['api']['image']=D.OLD_IMAGE
        for item in after['launchers']:
            if item['name']=='remote-edge.mjs':item.update(D.pin(old['release/'+D.ID+'/remote-edge.mjs']))
        self.assertEqual(after,before)
        for n,b in old.items():
            if n.startswith(('management-web/','release/')) and not n.endswith('/remote-edge.mjs'):self.assertEqual(expected[n],b)
        self.assertEqual(len(expected),90)
        self.assertIn(b"'publication-materials-20261008-v1'",expected['runtime/linux-release.py'])
        self.assertEqual(expected['release/'+D.ID+'/remote-edge.mjs'].count(b'await streamMaterialResponse(I,o,t.method)'),1)

    def test_every_changed_parent_file_is_rejected(self):
        for name in old:
            with self.subTest(name=name), self.assertRaises(ValueError):
                D.derive(lambda n:old[n]+(b' ' if n==name else b''))

class LifecycleTests(unittest.TestCase):
    def make(self,failure=None):
        temporary=tempfile.TemporaryDirectory();self.addCleanup(temporary.cleanup)
        folder=Path(temporary.name)/'operation';events=[]
        C=types.SimpleNamespace(read=lambda p,**kw:p.read_bytes(),fsync_directory=lambda p:None,DeployError=ValueError)
        base=load(ROOT/'ops/management/switch-management-login-runtime.py')
        H=S.host_class(base,D,expected,sources,C,lambda c:None,'')
        h=H.__new__(H);h.C=C;h.folder=folder;h.initial_raw=b'progress';h.cleanup_mode=False
        h.lease=lambda:True
        h.check=lambda:events.append('check')
        h.live_review=lambda:{'unchanged':True}
        h.window=types.SimpleNamespace(clock=lambda:1,elapsed=lambda a,b:10)
        h.reader=types.SimpleNamespace(read=lambda:{'fixture':True})
        h.units=types.SimpleNamespace(UNITS=('main','recovery'))
        h.health=types.SimpleNamespace(verify_ready=lambda *a:True)
        def record(n,v):
            events.append(n)
            with (folder/(n+'.json')).open('x') as f:json.dump(v,f)
        h.record=record
        h.close_gates=lambda:events.append('close')
        h.verify_startup_tls=lambda:events.append('tls')
        def idle():
            events.append('idle')
            if failure=='busy':raise ValueError('MATERIALS_BUSY')
        h.live_database=idle
        h.systemctl=lambda *a,**kw:events.append('stop')
        h.stopped=lambda:True
        h.stop_if_needed=lambda:events.append('recovery-stop')
        def select(reverse=False):
            events.append('select-old' if reverse else 'select-new')
            if failure=='partial-select' and not reverse:raise ValueError('FIXTURE_UNIT_FAILURE')
        h.select=select
        def start(k):
            h.guard('start');events.append('start-'+k)
            if failure in (k,'both'):raise ValueError('FIXTURE_START_FAILED')
        h.start=start
        def reopen(k):
            h.guard('finish')
            if failure=='health' and k=='after':raise ValueError('MATERIALS_CONTRACT_NOT_READY')
            events.append('open-'+k)
        h.reopen=reopen
        def install(host,sql):
            events.append('backup-schema')
            if failure in ('backup','schema'):raise ValueError('MATERIALS_'+failure.upper()+'_FAILED')
        S.DATABASE.install=install
        return h,events

    def test_success_once_and_repeat_is_refused(self):
        h,events=self.make();self.assertEqual(h.apply()['status'],'materials-service-live')
        self.assertEqual(events.count('start-after'),1);self.assertNotIn('start-before',events)
        with self.assertRaises(FileExistsError):h.apply()
        self.assertEqual(events.count('start-after'),1)

    def test_busy_after_close_reopens_without_stop(self):
        h,events=self.make('busy');self.assertEqual(h.apply()['status'],'materials-restored-old')
        self.assertNotIn('stop',events);self.assertNotIn('start-before',events)
        self.assertEqual(events[-1],'open-before')

    def test_failures_restore_once(self):
        for failure in ('after','health','partial-select'):
            with self.subTest(failure=failure):
                h,events=self.make(failure);self.assertEqual(h.apply()['status'],'materials-restored-old')
                self.assertEqual(events.count('start-before'),1);self.assertEqual(events[-1],'open-before')
                self.assertLessEqual(events.count('start-after'),1)

    def test_both_start_failures_leave_closed(self):
        h,events=self.make('both')
        with self.assertRaises(ValueError):h.apply()
        self.assertEqual(events[-1],'recovery-required')
        self.assertNotIn('open-before',events);self.assertNotIn('open-after',events)
        self.assertEqual(events.count('start-before'),1);self.assertEqual(events.count('start-after'),1)

    def test_expiry_allows_only_stop_cleanup(self):
        h,events=self.make();h.apply();h.window.elapsed=lambda a,b:3601
        with self.assertRaisesRegex(ValueError,'WINDOW_EXPIRED'):h.guard()
        h.safe_stop()
        with self.assertRaisesRegex(ValueError,'CLEANUP_CANNOT_START'):h.guard('start')

    def test_preflight_failure_never_closes_or_stops(self):
        h,events=self.make()
        def fail():raise ValueError('MATERIALS_TLS_PREFLIGHT_FAILED')
        h.check=fail
        with self.assertRaises(ValueError):h.apply()
        self.assertEqual(events,[])

    def test_contract_requires_real_checkout_field_and_ready(self):
        h,events=self.make()
        release='a'*40;h.runtimes={'after':{'manifest':{'apiSourceCommit':release}}}
        def bind(body):
            class Connection:
                def __init__(self,*a,**kw):pass
                def request(self,*a,**kw):pass
                def getresponse(self):return types.SimpleNamespace(status=200,read=lambda limit:json.dumps(body).encode())
                def close(self):pass
            h.health_module=types.SimpleNamespace(LocalHTTPS=Connection)
        bind(dict(ok=True,status='ready',releaseSha=release,checkout=S.CAPABILITIES))
        self.assertTrue(h.checkout_health())
        for field in ('missing','wrong-key','not-ready'):
            body=dict(ok=True,status='ready',releaseSha=release,checkout=S.CAPABILITIES)
            if field=='missing':body.pop('checkout')
            elif field=='wrong-key':body['commerceCheckout']=body.pop('checkout')
            else:body['status']='starting'
            bind(body)
            with self.subTest(field=field),self.assertRaises(ValueError):h.checkout_health()

    def test_schema_failure_reopens_old_without_stopping_or_starting(self):
        for failure in ('backup','schema'):
            h,events=self.make(failure)
            self.assertEqual(h.apply()['status'],'materials-restored-old')
            self.assertNotIn('stop',events);self.assertNotIn('start-after',events)
            self.assertEqual(events[-1],'open-before')

    def test_backup_and_schema_precede_service_stop(self):
        h,events=self.make();h.apply()
        self.assertLess(events.index('close'),events.index('backup-schema'))
        self.assertLess(events.index('backup-schema'),events.index('stop'))

@unittest.skipUnless(sys.platform=='linux' and os.geteuid()==0,'requires disposable Linux container')
class ActualCompositionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if socket.gethostname().split('.')[0]=='ido-staging-app-01':raise RuntimeError('NEVER_RUN_ON_SERVER')
        try:cls.owner=pwd.getpwnam('ecs-user')
        except KeyError:
            subprocess.run(['useradd','-m','ecs-user'],check=True)
            cls.owner=pwd.getpwnam('ecs-user')
        if not Path('/usr/bin/python3').exists():os.symlink(sys.executable,'/usr/bin/python3')
        root=Path(D.BEFORE);root.mkdir(parents=True,mode=0o755)
        for n,b in old.items():
            p=root/n;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(b);p.chmod(0o444)
        (root/'admission').mkdir()
        cls.C=S.module('actual_checkout_common',old['operations/deployment-common.py'],root/'operations/deployment-common.py')
        cls.C.target=lambda:None  # Explicit host fixture; no Docker or systemd daemon exists in this container.
        cls.C.inspect=lambda kind,n:{'Id':n}
        RUN.stage(cls.C,D,expected)
        cls.C.PRIVATE.mkdir(mode=0o700)
        cls.progress=dict(format='ido-ai-deployment-progress-v1',executionId=D.ID,manifestSha256='a'*64,phase='opened',revision=289)
        cls.C.write_new(cls.C.PRIVATE/'progress.json',D.canonical(cls.progress),0o600)
        cls.statepath=Path('/var/lib/ido-mobile-candidate-v1/state.json')
        cls.statepath.parent.mkdir(mode=0o700);os.chown(cls.statepath.parent,cls.owner.pw_uid,cls.owner.pw_gid)

    def host(self):
        base=load(ROOT/'ops/management/switch-management-login-runtime.py')
        H=S.host_class(base,D,expected,sources,self.C,lambda c:None,'')
        h=H();self.addCleanup(h.close);return h

    def state(self):
        v=dict(format='ido-linux-supervisor-state-v1',executionId=D.ID,authoritySha256=D.AUTHORITY,
            runtimeTemplateSha256=D.OLD_TEMPLATE,revision=50,status='stopped',pending=None,
            resources=dict(container={},network={},volume={r:'ido-mobile-candidate-v1-'+D.ID+'-'+r for r in ('app-db','identity-db')}))
        self.statepath.write_bytes(D.canonical(v));self.statepath.chmod(0o600)
        os.chown(self.statepath,self.owner.pw_uid,self.owner.pw_gid)
        return v

    def test_real_old_new_release_readers_and_guarded_worker(self):
        before=self.state();h=self.host()
        self.assertTrue(h.verify_release_inputs())
        self.assertEqual(h.reader.read(),before)
        for reverse in (False,True):
            values=h.worker_sources(reverse);modules=h.worker.load_sources(values)
            self.assertEqual(modules['transition'].AUTHORITY,D.AUTHORITY)
            observed=h.reader.read();want=copy.deepcopy(observed)
            want['runtimeTemplateSha256']=modules['transition'].AFTER;want['revision']+=1
            result=modules['channel'].run_worker(h.worker.worker_command(values),self.owner.pw_uid,self.owner.pw_gid,
                h.progress.fd,observed,h.lease,lambda got:got==want and h.reader.read()==want)
            self.assertEqual(result,want)
        self.assertEqual(h.reader.read()['revision'],52)
        self.assertEqual(json.loads(self.C.read(self.C.PRIVATE/'progress.json',mode=0o600)),self.progress)

    def test_staging_repeat_and_tamper_refusal(self):
        RUN.stage(self.C,D,expected)
        p=Path(D.AFTER)/'runtime/linux-runtime.py';original=p.read_bytes()
        try:
            p.write_bytes(original+b'\n')
            with self.assertRaisesRegex(ValueError,'DESTINATION_OCCUPIED'):RUN.stage(self.C,D,expected)
        finally:p.write_bytes(original);p.chmod(0o444)

    def test_shared_lock_conflict_and_lease_change(self):
        self.state();h=self.host()
        with self.assertRaises(BlockingIOError):self.C.Progress(self.progress['manifestSha256'])
        path=self.C.PRIVATE/'progress.json';original=path.read_bytes()
        try:
            path.write_bytes(D.canonical({**self.progress,'revision':290}))
            with self.assertRaisesRegex(ValueError,'LEASE_CHANGED'):h.lease()
        finally:path.write_bytes(original);path.chmod(0o600)

    def test_parent_switch_must_be_successful_and_unchanged(self):
        self.state();h=self.host();folder=self.C.PRIVATE/S.PREVIOUS;folder.mkdir(mode=0o700,exist_ok=True)
        complete=dict(runtime='after',manifestSha256=D.PARENT,servicesHealthy=True,admissionOpen=True,databaseWrites=0,mobileBuilds=0,paymentTested=False)
        path=folder/'complete.json';self.C.write_new(path,D.canonical(complete),0o400)
        self.assertTrue(h.verify_previous_recovery())
        path.write_bytes(b'{}');path.chmod(0o400)
        with self.assertRaisesRegex(ValueError,'PARENT_SWITCH_UNCONFIRMED'):h.verify_previous_recovery()
        path.write_bytes(D.canonical(complete));path.chmod(0o400)
        fail=folder/'failure.json';self.C.write_new(fail,b'{}',0o400)
        with self.assertRaisesRegex(ValueError,'PARENT_SWITCH_CHANGED'):h.verify_previous_recovery()
        fail.unlink();self.assertTrue(h.verify_previous_recovery())

    def test_partial_unit_selection_rolls_back_both_files(self):
        # Actual CAS/filesystem algorithm, synthetic unit content and systemd responses.
        units=load(ROOT/'ops/mobile-candidate/session-review-unit-switch.py')
        folder=Path('/var/lib/checkout-unit-fixture');folder.mkdir(exist_ok=True)
        units.ROOT=folder;units.BEFORE=D.BEFORE;units.AFTER=D.AFTER;units.AUTHORITY=D.AUTHORITY
        baseline={n:{'unit':b'unit','theme':b'theme'} for n in units.UNITS}
        for n in units.UNITS:
            p=folder/(n+'.d');p.mkdir(exist_ok=True)
            self.C.write_new(folder/n,b'unit',0o644);self.C.write_new(p/units.THEME,b'theme',0o644)
            self.C.write_new(p/units.DROPIN,units.dropins(D.BEFORE)[n],0o644)
        def systemctl(*a,**kw):
            if a==('daemon-reload',):return b''
            if '--property=ActiveState' in a:return b'inactive'
            n=a[1];p=folder/(n+'.d')
            return ('FragmentPath='+str(folder/n)+'\nDropInPaths='+str(p/units.THEME)+' '+str(p/units.DROPIN)+'\nNeedDaemonReload=no').encode()
        selector=units.UnitSelection(self.C,systemctl,lambda:True,baseline)
        replace=selector.replace
        def interrupted(n,a,b):
            if n==units.RECOVERY:raise ValueError('FIXTURE_POWER_LOSS')
            replace(n,a,b)
        selector.replace=interrupted
        with self.assertRaisesRegex(ValueError,'POWER_LOSS'):selector.select_candidate()
        self.assertEqual(self.C.read(folder/(units.MAIN+'.d')/units.DROPIN),units.dropins(D.AFTER)[units.MAIN])
        units.BEFORE,units.AFTER=D.AFTER,D.BEFORE
        self.assertTrue(units.UnitSelection(self.C,systemctl,lambda:True,baseline).select_candidate())
        for n in units.UNITS:self.assertEqual(self.C.read(folder/(n+'.d')/units.DROPIN),units.dropins(D.BEFORE)[n])

if __name__=='__main__':unittest.main(verbosity=2)
