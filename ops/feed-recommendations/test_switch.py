"""Linux fixture tests. Never run on the actual deployment host."""
import ast
import base64
import gzip
import inspect
import io
import tarfile
import copy
import importlib.util
import json
import os
from pathlib import Path
import pwd
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[2]
PARENT=ROOT/'.tmp/feed-switch-parent'

def load(path):
    spec=importlib.util.spec_from_file_location(path.stem.replace('-','_'),path)
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m

D=load(ROOT/'ops/feed-recommendations/derive-runtime.py')
S=load(ROOT/'ops/feed-recommendations/switch.py')
E=load(ROOT/'ops/feed-recommendations/prepare-switch.py')
RUN=load(ROOT/'ops/feed-recommendations/run-template.py')
old={n:(PARENT/n).read_bytes() for n in ['ai-deployment-manifest.json',*json.loads((PARENT/'ai-deployment-manifest.json').read_bytes())['files']]}
expected=D.derive(old.__getitem__)
sources={n:(ROOT/'ops'/n).read_bytes() for n in E.LIBRARIES}

class DeriveTests(unittest.TestCase):
    def test_new_image_and_attempt_cannot_reuse_failed_delivery(self):
        self.assertNotEqual(S.FOLDER,S.PREVIOUS)
        self.assertNotEqual(D.IMAGE,D.OLD_IMAGE)
        self.assertEqual(D.SOURCE,'18f3e40077fff96230ba8103205dc2609b50b50b')

    def test_only_api_and_owned_paths_change(self):
        before=json.loads(old['runtime/linux-runtime-template.json'])
        after=json.loads(expected['runtime/linux-runtime-template.json'].replace(D.AFTER.encode(),D.BEFORE.encode()))
        self.assertEqual(after['compose']['services']['api']['image'],D.IMAGE)
        after['compose']['services']['api']['image']=D.OLD_IMAGE
        self.assertEqual(after['compose']['services']['api']['environment'].pop('CONTENT_RECOMMENDATIONS_ENABLED'),'true')
        self.assertEqual(after,before)
        for n,b in old.items():
            if n.startswith(('management-web/','release/')):self.assertEqual(expected[n],b)
        self.assertEqual(len(expected),90)
        self.assertIn(b"'feed-recommendations-20261008-v1'",expected['runtime/linux-release.py'])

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
        S.DATABASE=types.SimpleNamespace(install=lambda *a:events.append('schema'),status=lambda h:True)
        S.RETENTION=types.SimpleNamespace(install=lambda *a:events.append('retention'),disable_if_owned=lambda *a:events.append('retention-off'),NAME='fixture-timer')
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
            if failure=='busy':raise ValueError('FEED_RECOMMENDATIONS_BUSY')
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
            if failure=='health' and k=='after':raise ValueError('FEED_RECOMMENDATIONS_CONTRACT_NOT_READY')
            events.append('open-'+k)
        h.reopen=reopen
        return h,events

    def test_success_once_and_repeat_is_refused(self):
        h,events=self.make();self.assertEqual(h.apply()['status'],'feed-recommendations-service-live')
        self.assertEqual(events.count('start-after'),1);self.assertNotIn('start-before',events)
        with self.assertRaises(FileExistsError):h.apply()
        self.assertEqual(events.count('start-after'),1)

    def test_busy_after_close_reopens_without_stop(self):
        h,events=self.make('busy');self.assertEqual(h.apply()['status'],'feed-recommendations-restored-old')
        self.assertNotIn('stop',events);self.assertNotIn('start-before',events)
        self.assertEqual(events[-1],'open-before')

    def test_failures_restore_once(self):
        for failure in ('after','health','partial-select'):
            with self.subTest(failure=failure):
                h,events=self.make(failure);self.assertEqual(h.apply()['status'],'feed-recommendations-restored-old')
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
        def fail():raise ValueError('FEED_RECOMMENDATIONS_TLS_PREFLIGHT_FAILED')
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

@unittest.skipUnless(sys.platform=='linux' and os.geteuid()==0,'requires disposable Linux container')
class ReceiptTests(unittest.TestCase):
    def setUp(self):
        if not Path('/.dockerenv').is_file() or socket.gethostname().split('.')[0]=='ido-staging-app-01':
            raise RuntimeError('REQUIRES_DISPOSABLE_CONTAINER')
        self.folder=Path('/var/tmp/ido-feed-recommendations-image-18f3e40077ff')
        self.folder.mkdir(mode=0o700)
        self.addCleanup(lambda:shutil.rmtree(self.folder))
        self.receipt=self.folder/'receipt.json'
        self.value=json.loads((ROOT/'ops/feed-recommendations/observed-image-receipt.json').read_bytes())['result']
        self.receipt.write_text(json.dumps(self.value));self.receipt.chmod(0o600)
        self.assertEqual(stat.S_IMODE(Path('/var/tmp').stat().st_mode),0o1777)

    def test_reproduces_old_failure_and_reads_exact_receipt_without_chmod(self):
        common=load(PARENT/'operations/deployment-common.py')
        with self.assertRaisesRegex(common.DeployError,'AI_DEPLOY_UNSAFE_DIRECTORY'):
            common.read(self.receipt,mode=0o600)
        before=Path('/var/tmp').stat()
        self.assertEqual(RUN.read_image_receipt(),self.value)
        self.assertEqual(Path('/var/tmp').stat().st_mode,before.st_mode)
        self.assertEqual(self.receipt.stat().st_mode,stat.S_IFREG|0o600)

    def test_shared_temp_requires_root_owner_and_sticky_bit(self):
        for uid,mode in ((0,0o777),(1000,0o1777)):
            with self.subTest(uid=uid,mode=mode):
                try:
                    os.chown('/var/tmp',uid,0);os.chmod('/var/tmp',mode)
                    with self.assertRaisesRegex(ValueError,'RECEIPT_.*UNSAFE'):RUN.read_image_receipt()
                finally:os.chown('/var/tmp',0,0);os.chmod('/var/tmp',0o1777)

    def test_receipt_and_job_owner_and_mode_are_enforced(self):
        for path,uid,mode in ((self.folder,1000,0o700),(self.folder,0,0o755),(self.receipt,1000,0o600),(self.receipt,0,0o644)):
            original=path.stat()
            with self.subTest(path=str(path),uid=uid,mode=mode):
                try:
                    os.chown(path,uid,0);path.chmod(mode)
                    with self.assertRaisesRegex(ValueError,'RECEIPT_.*UNSAFE'):RUN.read_image_receipt()
                finally:os.chown(path,original.st_uid,original.st_gid);path.chmod(stat.S_IMODE(original.st_mode))

    def test_symlink_job_and_symlink_file_are_refused(self):
        held=self.folder.with_name(self.folder.name+'-held')
        self.folder.rename(held)
        try:
            self.folder.symlink_to(held,target_is_directory=True)
            with self.assertRaises(OSError):RUN.read_image_receipt()
        finally:self.folder.unlink();held.rename(self.folder)
        target=self.folder/'held.json';self.receipt.rename(target)
        self.receipt.symlink_to(target)
        with self.assertRaises(OSError):RUN.read_image_receipt()

    def test_hardlink_fifo_empty_and_oversize_are_refused(self):
        link=self.folder/'linked.json';os.link(self.receipt,link)
        with self.assertRaisesRegex(ValueError,'RECEIPT_(LINKS|SIZE|NOT_REGULAR)'):RUN.read_image_receipt()
        link.unlink()
        for raw in (b'',b' '*16385):
            self.receipt.write_bytes(raw)
            with self.assertRaisesRegex(ValueError,'RECEIPT_(LINKS|SIZE|NOT_REGULAR)'):RUN.read_image_receipt()
        self.receipt.unlink();os.mkfifo(self.receipt,0o600)
        with self.assertRaisesRegex(ValueError,'RECEIPT_(LINKS|SIZE|NOT_REGULAR)'):RUN.read_image_receipt()

    def test_replaced_or_modified_receipt_and_replaced_parent_are_refused(self):
        original=self.receipt.read_bytes()
        for change in ('content','file','directory'):
            real_read=os.read;changed=[];held=self.folder.with_name(self.folder.name+'-held')
            def read(fd,n):
                raw=real_read(fd,n)
                if raw and not changed:
                    changed.append(True)
                    if change=='content':self.receipt.write_bytes(original+b' ')
                    elif change=='file':
                        replacement=self.folder/'replacement.json';replacement.write_bytes(original);replacement.chmod(0o600)
                        os.replace(replacement,self.receipt)
                    else:self.folder.rename(held);self.folder.mkdir(mode=0o700)
                return raw
            try:
                with self.subTest(change=change),patch.object(RUN.os,'read',read),self.assertRaisesRegex(ValueError,'RECEIPT_(PATH_)?CHANGED'):
                    RUN.read_image_receipt()
            finally:
                if held.exists():self.folder.rmdir();held.rename(self.folder)
                self.receipt.write_bytes(original)

    def test_bad_json_and_descriptor_cleanup(self):
        count=lambda:len(list(Path('/proc/self/fd').iterdir()))
        baseline=count()
        for _ in range(10):self.assertEqual(RUN.read_image_receipt(),self.value)
        self.receipt.write_bytes(b'not-json')
        for _ in range(10):
            with self.assertRaises(json.JSONDecodeError):RUN.read_image_receipt()
        self.assertEqual(count(),baseline)





    def test_changed_receipt_cannot_reach_staging(self):
        self.value['image']='sha256:'+'0'*64
        self.receipt.write_text(json.dumps(self.value))
        value=dict(imageReceipt=json.loads((ROOT/'ops/feed-recommendations/observed-image-receipt.json').read_bytes())['result'])
        files={'derive-runtime.py':(ROOT/'ops/feed-recommendations/derive-runtime.py').read_bytes(),
            'deployment-common.py':old['operations/deployment-common.py']}
        real_load=RUN.load
        def load_fixture(name,raw,path):
            m=real_load(name,raw,path)
            if name=='feed-recommendations_common':m.target=lambda:None
            return m
        with patch.object(RUN,'payload',lambda:(value,files)),patch.object(RUN,'load',load_fixture),patch.object(RUN,'stage') as stage:
            with self.assertRaisesRegex(ValueError,'BUILD_RECEIPT_CHANGED'):RUN.main('switch-feed-recommendations-service')
            stage.assert_not_called()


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
        mask=os.umask(0o077)
        try: RUN.stage(cls.C,D,expected)
        finally: os.umask(mask)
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


    def test_sealed_entry_reaches_real_verified_host_without_service_actions(self):
        entry=load(ROOT/'.tmp/feed-switch-precommit.py')
        folder=Path('/var/tmp/ido-feed-recommendations-image-18f3e40077ff');folder.mkdir(mode=0o700)
        self.addCleanup(lambda:shutil.rmtree(folder))
        receipt=json.loads((ROOT/'ops/feed-recommendations/observed-image-receipt.json').read_bytes())['result']
        path=folder/'receipt.json';path.write_text(json.dumps(receipt));path.chmod(0o600)
        script=self.C.PRIVATE/'entry-fixture.py';script.write_bytes((ROOT/'.tmp/feed-switch-precommit.py').read_bytes());script.chmod(0o400)
        entry.__file__=str(script)
        original=entry.load;reached=[]
        class VerifiedHostReached(Exception):pass
        def fixture_load(name,raw,path):
            if name=='feed-recommendations_common':return self.C
            # Cryptography is a pre-existing server dependency, absent from the minimal Python fixture.
            # Backup execution is tested at its guarded boundary; no backup runs in this composition test.
            if name=='feed_backup':return types.SimpleNamespace()
            module=original(name,raw,path)
            if name=='feed-recommendations_switch':
                factory=module.host_class
                def host_class(*args):
                    H=factory(*args)
                    def constructor():
                        h=H()
                        try:reached.append(h.verify_release_inputs())
                        finally:h.close()
                        raise VerifiedHostReached()
                    return constructor
                module.host_class=host_class
            return module
        self.state()
        with patch.object(entry,'load',fixture_load):
            with self.assertRaises(VerifiedHostReached):entry.main('switch-feed-recommendations-service')
        self.assertEqual(reached,[True]);self.assertFalse((self.C.PRIVATE/S.FOLDER).exists())
        self.assertEqual(json.loads(self.C.read(self.C.PRIVATE/'progress.json',mode=0o600)),self.progress)

    def test_public_directories_remain_traversable_under_private_umask(self):
        import stat
        for path in Path(D.AFTER).rglob('*'):
            if path.is_dir():self.assertEqual(stat.S_IMODE(path.stat().st_mode),0o755,str(path))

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

class RecommendationActivationTests(unittest.TestCase):
    make=LifecycleTests.make
    # Reuse the host fixture, without duplicating inherited scenario tests.
    def test_schema_and_timer_prepare_precede_stop(self):
        h,events=self.make();h.apply()
        self.assertLess(events.index('schema'),events.index('retention'))
        self.assertLess(events.index('retention'),events.index('stop'))

    def test_schema_or_retention_failure_reopens_old_without_stopping(self):
        for phase in ('schema','retention'):
            h,events=self.make()
            def fail(*a):raise ValueError('FIXTURE_'+phase.upper())
            if phase=='schema':S.DATABASE.install=fail
            else:S.RETENTION.install=fail
            self.assertEqual(h.apply()['status'],'feed-recommendations-restored-old')
            self.assertNotIn('stop',events);self.assertEqual(events[-1],'open-before')

    def test_feed_accepts_rules_v1_and_rejects_legacy_or_tracking(self):
        h,events=self.make()
        def check(value):
            conn=types.SimpleNamespace(request=lambda *a,**kw:None,close=lambda:None,
                getresponse=lambda:types.SimpleNamespace(status=200,read=lambda n:json.dumps(value).encode()))
            h.health_module=types.SimpleNamespace(LocalHTTPS=lambda *a,**kw:conn)
            return h.recommendation_health(edge=True)
        self.assertTrue(check(dict(items=[],strategy='rules-v1',next_cursor=None)))
        item=dict(recommendation=dict(session_id='10000000-0000-4000-8000-000000000001',tracking=False))
        self.assertTrue(check(dict(items=[item],strategy='rules-v1')))
        with self.assertRaisesRegex(ValueError,'NOT_ENABLED'):check(dict(items=[]))
        item['recommendation']['tracking']=True
        with self.assertRaisesRegex(ValueError,'TRACKING_INVALID'):check(dict(items=[item],strategy='rules-v1'))

    def test_backup_is_mandatory_before_install_and_claim(self):
        db=load(ROOT/'ops/feed-recommendations/rollout-database.py');events=[]
        host=types.SimpleNamespace(guard=lambda:events.append('guard'),live_database=lambda:events.append('idle'),
            reader=types.SimpleNamespace(read=lambda:{}),db=types.SimpleNamespace(binding=lambda s:('db','image',0,'start')),
            record=lambda n,v:events.append(n),C=object())
        db.INSTALL_SQL=b'SELECT 1;'
        with (patch.object(db,'status',side_effect=[False,True]),patch.object(db,'backup',side_effect=lambda h:events.append('backup')),
            patch.object(db,'execute',side_effect=lambda *a:events.append('install') or b'feed-recommendations-installed')):
            db.install(host,db.INSTALL_SQL)
        self.assertLess(events.index('backup'),events.index('schema-install-claim'))
        self.assertLess(events.index('schema-install-claim'),events.index('install'))
        with patch.object(db,'status',return_value=False),patch.object(db,'backup',side_effect=ValueError('BACKUP_FAILED')),patch.object(db,'execute') as execute:
            with self.assertRaisesRegex(ValueError,'BACKUP_FAILED'):db.install(host,db.INSTALL_SQL)
            execute.assert_not_called()

    def test_retention_refuses_wrong_runtime_or_failed_switch_before_pruning(self):
        h,events=self.make();h.folder.mkdir();h.verify_delivery=lambda:True;h.selected=lambda:'before'
        S.DATABASE.prune=lambda h:events.append('prune') or {'pruned':0}
        S.RETENTION.verify=lambda *a,**kw:True
        with self.assertRaisesRegex(ValueError,'RUNTIME_NOT_LIVE'):h.maintain()
        h.selected=lambda:'after'
        complete=dict(runtime='after',manifestSha256=D.sha(expected['ai-deployment-manifest.json']),servicesHealthy=True,admissionOpen=True,
            schemaPresent=True,retentionEnabled=True,automaticDatabaseRestore=False,mobileBuilds=0,paymentTested=False)
        (h.folder/'complete.json').write_text(json.dumps(complete));(h.folder/'failure.json').write_text('{}')
        with self.assertRaisesRegex(ValueError,'SWITCH_FAILED'):h.maintain()
        self.assertNotIn('prune',events)
        (h.folder/'failure.json').unlink();self.assertEqual(h.maintain()['pruned'],0)
        self.assertEqual(events.count('prune'),1)

class RetentionUnitTests(unittest.TestCase):
    def test_owned_files_and_partial_disable_refuse_foreign_content(self):
        R=load(ROOT/'ops/feed-recommendations/retention.py');R.ENTRY=b'sealed script'
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);R.ROOT=root/'units';R.ROOT.mkdir();folder=root/'operation';folder.mkdir();calls=[]
            def write(p,b,m):
                with p.open('xb') as f:f.write(b)
                p.chmod(m)
            C=types.SimpleNamespace(PRIVATE=root,read=lambda p,**kw:p.read_bytes(),write_new=write,command=lambda *a,**kw:b'')
            h=types.SimpleNamespace(C=C,folder=folder,lease=lambda:True,guard=lambda:True,record=lambda *a:None)
            def systemctl(*a,**kw):
                calls.append(a)
                if a[0]=='show':return ('FragmentPath='+str(R.ROOT/a[1])+'\nDropInPaths=\nNeedDaemonReload=no\n').encode()
                if a[0]=='is-enabled':return b'enabled'
                if a[0]=='is-active':return b'active'
                return b''
            h.systemctl=systemctl
            R.install(h);self.assertTrue(R.verify(h));R.enable(h)
            self.assertIn(('enable','--now',R.NAME+'.timer'),calls)
            with self.assertRaisesRegex(ValueError,'ALREADY_INSTALLED'):R.install(h)
            R.disable_if_owned(h);self.assertIn(('disable','--now',R.NAME+'.timer'),calls)
            timer=R.ROOT/(R.NAME+'.timer');timer.write_bytes(b'foreign');calls.clear()
            with self.assertRaisesRegex(ValueError,'FOREIGN_UNIT'):R.disable_if_owned(h)
            self.assertEqual(calls,[])

    def test_schedule_is_daily_and_only_calls_bound_prune_action(self):
        R=load(ROOT/'ops/feed-recommendations/retention.py');R.ENTRY=b'sealed script'
        h=types.SimpleNamespace(folder=Path('/var/lib/owned/operation'),C=types.SimpleNamespace(PRIVATE='/var/lib/owned'))
        assets=R.assets(h);unit=assets[R.ROOT/(R.NAME+'.service')][0];timer=assets[R.ROOT/(R.NAME+'.timer')][0]
        self.assertIn(b'prune-feed-recommendations',unit);self.assertIn(b'Restart=no',unit)
        self.assertIn(b'OnCalendar=*-*-* 04:20:00 Asia/Shanghai',timer)
        self.assertNotIn(b'install',unit);self.assertIn(b'ProtectSystem=strict',unit)

if __name__=='__main__':unittest.main(verbosity=2)
