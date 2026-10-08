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
PARENT=ROOT/'.tmp/studio-photo-switch-parent'

def load(path):
    spec=importlib.util.spec_from_file_location(path.stem.replace('-','_'),path)
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m

D=load(ROOT/'ops/studio-personal-photo/derive-runtime.py')
S=load(ROOT/'ops/studio-personal-photo/switch.py')
E=load(ROOT/'ops/studio-personal-photo/prepare-switch.py')
RUN=load(ROOT/'ops/studio-personal-photo/run-template.py')
old={n:(PARENT/n).read_bytes() for n in ['ai-deployment-manifest.json',*json.loads((PARENT/'ai-deployment-manifest.json').read_bytes())['files']]}
expected=D.derive(old.__getitem__)
sources={n:(ROOT/'ops'/n).read_bytes() for n in E.LIBRARIES}

class DeriveTests(unittest.TestCase):
    def test_new_image_and_attempt_cannot_reuse_failed_delivery(self):
        self.assertNotEqual(S.FOLDER,S.PREVIOUS)
        self.assertNotEqual(D.IMAGE,D.OLD_IMAGE)
        self.assertEqual(D.SOURCE,'3504cb7ebf0417153da4daab386bfe8977ac20a6')

    def test_only_api_and_owned_paths_change(self):
        before=json.loads(old['runtime/linux-runtime-template.json'])
        after=json.loads(expected['runtime/linux-runtime-template.json'].replace(D.AFTER.encode(),D.BEFORE.encode()))
        self.assertEqual(after['compose']['services']['api']['image'],D.IMAGE)
        after['compose']['services']['api']['image']=D.OLD_IMAGE
        self.assertEqual(after,before)
        for n,b in old.items():
            if n.startswith(('management-web/','release/')):self.assertEqual(expected[n],b)
        self.assertEqual(len(expected),90)
        self.assertIn(b"'studio-personal-photo-20261008-v1'",expected['runtime/linux-release.py'])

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
            if failure=='busy':raise ValueError('PHOTO_COMPAT_BUSY')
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
            if failure=='health' and k=='after':raise ValueError('PHOTO_COMPAT_CONTRACT_NOT_READY')
            events.append('open-'+k)
        h.reopen=reopen
        return h,events

    def test_success_once_and_repeat_is_refused(self):
        h,events=self.make();self.assertEqual(h.apply()['status'],'photo-compat-service-live')
        self.assertEqual(events.count('start-after'),1);self.assertNotIn('start-before',events)
        with self.assertRaises(FileExistsError):h.apply()
        self.assertEqual(events.count('start-after'),1)

    def test_busy_after_close_reopens_without_stop(self):
        h,events=self.make('busy');self.assertEqual(h.apply()['status'],'photo-compat-restored-old')
        self.assertNotIn('stop',events);self.assertNotIn('start-before',events)
        self.assertEqual(events[-1],'open-before')

    def test_failures_restore_once(self):
        for failure in ('after','health','partial-select'):
            with self.subTest(failure=failure):
                h,events=self.make(failure);self.assertEqual(h.apply()['status'],'photo-compat-restored-old')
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
        def fail():raise ValueError('PHOTO_COMPAT_TLS_PREFLIGHT_FAILED')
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
        self.folder=Path('/var/tmp/ido-photo-compat-image-3504cb7ebf04')
        self.folder.mkdir(mode=0o700)
        self.addCleanup(lambda:shutil.rmtree(self.folder))
        self.receipt=self.folder/'receipt.json'
        self.value=json.loads((ROOT/'ops/studio-personal-photo/observed-image-receipt.json').read_bytes())['result']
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

    def test_only_exact_known_receipt_can_be_narrowed_to_private_mode(self):
        self.receipt.chmod(0o644);before=self.receipt.read_bytes()
        with self.assertRaisesRegex(ValueError,'RECEIPT_MODE_UNSAFE'):RUN.read_image_receipt()
        self.assertEqual(RUN.read_image_receipt(repair_expected=self.value),self.value)
        self.assertEqual(self.receipt.read_bytes(),before)
        self.assertEqual(stat.S_IMODE(self.receipt.stat().st_mode),0o600)
        self.assertEqual(RUN.read_image_receipt(),self.value)
        self.assertEqual(RUN.read_image_receipt(repair_expected=self.value),self.value)

    def test_normalization_refuses_unexpected_content_or_permissions_without_changes(self):
        before=self.receipt.read_bytes()
        self.receipt.chmod(0o644)
        with self.assertRaisesRegex(ValueError,'BUILD_RECEIPT_CHANGED'):
            RUN.read_image_receipt(repair_expected={**self.value,'image':'wrong'})
        self.assertEqual(stat.S_IMODE(self.receipt.stat().st_mode),0o644)
        for mode in (0o666,0o640,0o400,0o4600):
            self.receipt.chmod(mode)
            with self.assertRaisesRegex(ValueError,'RECEIPT_MODE_UNSAFE'):
                RUN.read_image_receipt(repair_expected=self.value)
            self.assertEqual(stat.S_IMODE(self.receipt.stat().st_mode),mode)
        self.assertEqual(self.receipt.read_bytes(),before)

    def test_real_receipt_writer_under_system_manager_and_private_umasks(self):
        archive=ROOT/'deliverables/studio-personal-photo-20261008-v1/studio-personal-photo-server-20261008-v1.tar.gz'
        with tarfile.open(fileobj=io.BytesIO(archive.read_bytes()),mode='r:gz') as tar:
            original=tar.extractfile('build-image.py').read().decode()
        fixed=(ROOT/'ops/studio-personal-photo/build-image.py').read_text()
        for source,mask,wanted in ((original,0o022,0o644),(original,0o077,0o600),(fixed,0o022,0o600),(fixed,0o077,0o600)):
            tree=ast.parse(source)
            build=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='build')
            writer=next(n for n in build.body if isinstance(n,ast.With) and ast.unparse(n.items[0].context_expr).startswith('receipt.open('))
            receipt=self.folder/'writer.json'
            previous=os.umask(mask)
            try:exec(compile(ast.Module(body=[writer],type_ignores=[]),'<actual build receipt writer>','exec'),dict(receipt=receipt,result=self.value,os=os,json=json))
            finally:os.umask(previous)
            self.assertEqual(stat.S_IMODE(receipt.stat().st_mode),wanted)
            self.assertEqual(json.loads(receipt.read_bytes()),self.value)
            receipt.unlink()

    def test_no_upload_repair_reuses_exact_v2_script_once(self):
        repair=load(ROOT/'ops/studio-personal-photo/repair-receipt-template.py')
        repair.SOURCE_COMMIT='c'*40
        repair.READ_RECEIPT_SOURCE=inspect.getsource(RUN.read_image_receipt)
        upload=Path('/home/ecs-user/studio-personal-photo-switch-20261008-v2.py.gz')
        upload.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(ROOT/'deliverables/studio-personal-photo-20261008-v1'/upload.name,upload)
        private=Path('/var/lib/ido-ai-deployment-'+D.ID);private.mkdir(mode=0o700,exist_ok=True)
        folder=private/('ido-photo-compat-resume-'+'c'*12)
        self.addCleanup(lambda:shutil.rmtree(folder) if folder.exists() else None)
        self.receipt.chmod(0o644);calls=[]
        def run(args,**kw):
            calls.append(args)
            if args[0]=='/usr/bin/systemctl':return types.SimpleNamespace(returncode=0,stdout=b'Result=exit-code\nExecMainStatus=1\nActiveState=failed\nSubState=failed\n')
            self.assertEqual(args[0],'/usr/bin/systemd-run')
            self.assertIn('--property=UMask=0077',args)
            self.assertEqual((folder/'run.py').read_bytes(),gzip.decompress(upload.read_bytes()))
            self.assertEqual(stat.S_IMODE(self.receipt.stat().st_mode),0o600)
            return types.SimpleNamespace(returncode=0,stdout=b'')
        with patch.object(repair.socket,'gethostname',lambda:'ido-staging-app-01'),patch.object(repair.subprocess,'run',run):
            repair.main()
            with self.assertRaises(FileExistsError):repair.main()
        self.assertEqual(sum(a[0]=='/usr/bin/systemd-run' for a in calls),1)
        self.assertEqual(stat.S_IMODE((folder/'run.py').stat().st_mode),0o400)

    def test_changed_receipt_cannot_reach_staging(self):
        self.value['image']='sha256:'+'0'*64
        self.receipt.write_text(json.dumps(self.value))
        value=dict(imageReceipt=json.loads((ROOT/'ops/studio-personal-photo/observed-image-receipt.json').read_bytes())['result'])
        files={'derive-runtime.py':(ROOT/'ops/studio-personal-photo/derive-runtime.py').read_bytes(),
            'deployment-common.py':old['operations/deployment-common.py']}
        real_load=RUN.load
        def load_fixture(name,raw,path):
            m=real_load(name,raw,path)
            if name=='photo-compat_common':m.target=lambda:None
            return m
        with patch.object(RUN,'payload',lambda:(value,files)),patch.object(RUN,'load',load_fixture),patch.object(RUN,'stage') as stage:
            with self.assertRaisesRegex(ValueError,'BUILD_RECEIPT_CHANGED'):RUN.main('switch-photo-compat-service')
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

    def test_entry_reads_real_temp_receipt_before_staging_and_host(self):
        folder=Path('/var/tmp/ido-photo-compat-image-3504cb7ebf04');folder.mkdir(mode=0o700)
        self.addCleanup(lambda:shutil.rmtree(folder))
        receipt=json.loads((ROOT/'ops/studio-personal-photo/observed-image-receipt.json').read_bytes())['result']
        p=folder/'receipt.json';p.write_text(json.dumps(receipt));p.chmod(0o600)
        value=dict(imageReceipt=receipt,runtimeManifestSha256=D.sha(expected['ai-deployment-manifest.json']))
        files={**sources,'derive-runtime.py':(ROOT/'ops/studio-personal-photo/derive-runtime.py').read_bytes(),
            'deployment-common.py':old['operations/deployment-common.py'],
            'switch.py':(ROOT/'ops/studio-personal-photo/switch.py').read_bytes(),
            'build-image.py':(ROOT/'ops/studio-personal-photo/build-image.py').read_bytes()}
        real_load=RUN.load;reached=[]
        class ReachedVerifiedHost(Exception):pass
        def load_fixture(name,raw,path):
            if name=='photo-compat_common':return self.C
            m=real_load(name,raw,path)
            if name=='photo-compat_switch':
                def host_class(*args):
                    H=S.host_class(*args)
                    def constructor():
                        h=H()
                        try:reached.append(h.verify_release_inputs())
                        finally:h.close()
                        raise ReachedVerifiedHost()
                    return constructor
                m.host_class=host_class
            return m
        self.state()
        with patch.object(RUN,'payload',lambda:(value,files)),patch.object(RUN,'load',load_fixture):
            with self.assertRaises(ReachedVerifiedHost):RUN.main('switch-photo-compat-service')
        self.assertEqual(reached,[True])
        self.assertFalse((self.C.PRIVATE/S.FOLDER).exists())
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
        complete=dict(runtime='after',manifestSha256=D.PARENT,servicesHealthy=True,admissionOpen=True,schemaPresent=True,automaticDatabaseRestore=False,mobileBuilds=0,paymentTested=False)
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
