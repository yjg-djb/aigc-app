"""Isolated Linux state/unit round trip; explicit external service fixtures.

Run in a disposable networkless container with repo mounted read-only at /repo.
Never mount the Docker socket, a live state directory or host systemd directories.
"""
import copy
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

ROOT = Path('/repo')
assert os.geteuid() == 0 and not Path('/var/run/docker.sock').exists()


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


S = load(ROOT/'ops/management/switch-management-login-runtime.py')
C = load(ROOT/'.tmp/business-release/designer-runtime-20260922-v6/operations/deployment-common.py')
BEFORE_SOURCE='.tmp/store-onboarding-runtime-20260922-v2'
AFTER_SOURCE='.tmp/management-login-runtime-20260922-v2'
if '--phone-delivery' in sys.argv:
    sys.argv.remove('--phone-delivery')
    delivery=load(ROOT/'ops/management/phone-login-delivery.py')
    stage=load(ROOT/'ops/management/stage-management-login-runtime.py')
    derive=load(ROOT/'ops/management/derive-phone-login-runtime.py')
    delivery.configure(stage,S,derive)
    BEFORE_SOURCE,AFTER_SOURCE=AFTER_SOURCE,'.tmp/phone-login-runtime-20260922-v1'
    # Same fixed archive and pure derivation that the real host installer uses.
    package=stage.unpack((ROOT/'.tmp/phone-login-runtime-20260922-v1.tar.gz').read_bytes())
    expected=derive.derive(lambda n:(ROOT/BEFORE_SOURCE/n).read_bytes(),
        lambda n:package['management-web/'+n],
        lambda n:package['release/34bcd68236c945dcaa6c181b1d505867/'+stage.THEME[n]])
    assert package==expected

    class ArtifactInstallation(unittest.TestCase):
        def test_installs_then_rechecks_exact_successor_directory(self):
            source=ROOT/BEFORE_SOURCE
            for file in source.rglob('*'):
                if file.is_file():
                    target=Path(S.BEFORE)/file.relative_to(source)
                    target.parent.mkdir(parents=True,exist_ok=True)
                    target.write_bytes(file.read_bytes());target.chmod(0o444)
            common=types.SimpleNamespace(**{name:getattr(C,name) for name in ('directory','read','write_new','fsync_directory')},
                target=lambda:None) # Only hostname fixture; real root file operations below.
            raw=(ROOT/'.tmp/phone-login-runtime-20260922-v1.tar.gz').read_bytes()
            result=stage.stage(common,raw,derive)
            self.assertEqual(result['manifestSha256'],S.NEW_MANIFEST)
            self.assertEqual(stage.stage(common,raw,derive),result)
            self.assertEqual(common.read(Path(S.BEFORE)/'ai-deployment-manifest.json'),(source/'ai-deployment-manifest.json').read_bytes())


class RoundTrip(unittest.TestCase):
    def test_actual_public_release_reader_detects_stale_segmented_root(self):
        for destination,source in [(S.BEFORE,BEFORE_SOURCE), (S.AFTER,AFTER_SOURCE)]:
            tree=ROOT/source
            for parent in ('runtime','release'):
                for file in (tree/parent).rglob('*'):
                    if file.is_file():
                        target=Path(destination)/file.relative_to(tree)
                        target.parent.mkdir(parents=True,exist_ok=True)
                        target.write_bytes(file.read_bytes());target.chmod(0o444)
        release=load(Path(S.AFTER)/'runtime/linux-release.py')
        verified=release.verify_release_inputs('34bcd68236c945dcaa6c181b1d505867',
            '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6')
        self.assertEqual(verified.recheck()['status'],'public-release-inputs-verified');verified.close()
        release.ROOT_PARTS=('srv','ido-mobile-candidate-v1',Path(S.BEFORE).name,'release')
        with self.assertRaises(release.ReleaseError):release.verify_release_inputs('34bcd68236c945dcaa6c181b1d505867',
            '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6')

    def test_actual_owner_state_and_atomic_units_round_trip(self):
        op = S.Switch.__new__(S.Switch)
        names = ['mobile-candidate/session-review-transition-worker.py','mobile-candidate/session-review-transition-channel.py',
                 'mobile-candidate/session-review-unit-switch.py','designer-orders/maintenance-state-transition.py']
        op.sources = {n:(ROOT/'ops'/n).read_bytes().replace(b'\r\n',b'\n') for n in names}
        op.module = lambda n:load(ROOT/'ops'/n)
        op.worker = op.module(names[0])
        original_read = C.read
        def read(path, *args, **kwargs):
            for before, source in [(S.BEFORE,BEFORE_SOURCE), (S.AFTER,AFTER_SOURCE)]:
                if str(path).startswith(before+'/'):
                    return (ROOT/source/str(path).removeprefix(before+'/')).read_bytes()
            return original_read(path,*args,**kwargs)
        op.C = types.SimpleNamespace(read=read, directory=C.directory, fsync_directory=C.fsync_directory)
        bundle = op.worker_sources(False)
        modules = op.worker.load_sources(bundle)
        H = load(ROOT/'ops/mobile-candidate/session-review-host.py')
        H.TEMPLATES = {'before':S.OLD_TEMPLATE,'after':S.NEW_TEMPLATE}
        account = types.SimpleNamespace(pw_name='ecs-user',pw_uid=1000,pw_gid=1000,pw_dir='/home/ecs-user')
        state_dir=Path('/var/lib/ido-mobile-candidate-v1');state_dir.mkdir(mode=0o700);os.chown(state_dir,1000,1000)
        state={'format':'ido-linux-supervisor-state-v1','executionId':modules['transition'].ID,
               'authoritySha256':modules['transition'].AUTHORITY,'runtimeTemplateSha256':S.OLD_TEMPLATE,
               'revision':1960,'status':'stopped','pending':None,
               'resources':{'container':{},'network':{},'volume':{r:'ido-mobile-candidate-v1-'+modules['transition'].ID+'-'+r for r in ('app-db','identity-db')}}}
        state_path=state_dir/'state.json';state_path.write_text(json.dumps(state));state_path.chmod(0o600);os.chown(state_path,1000,1000)
        reader=H.StateReader({'before':modules['old-state'],'after':modules['new-state']})
        op.reader=reader
        op.progress=types.SimpleNamespace(fd=os.open('/tmp/web-switch-lock',os.O_CREAT|os.O_EXCL|os.O_RDWR,0o600))
        fcntl.flock(op.progress.fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        unit_algorithm=op.module(names[2]);unit_algorithm.BEFORE,unit_algorithm.AFTER=S.BEFORE,S.AFTER
        base={unit:{'unit':b'[Service]\n# isolated fixture\n','theme':b'[Service]\n# isolated theme\n'} for unit in unit_algorithm.UNITS}
        for unit,row in base.items():
            folder=unit_algorithm.ROOT/(unit+'.d');folder.mkdir(parents=True,exist_ok=True)
            for path,raw in [(unit_algorithm.ROOT/unit,row['unit']),(folder/unit_algorithm.THEME,row['theme']),
                             (folder/unit_algorithm.DROPIN,unit_algorithm.dropins(S.BEFORE)[unit])]:path.write_bytes(raw);path.chmod(0o644)
        def effective(key):
            folder=S.BEFORE if key=='before' else S.AFTER
            self.assertEqual({u:read(unit_algorithm.ROOT/(u+'.d')/unit_algorithm.DROPIN) for u in base},unit_algorithm.dropins(folder))
            return True
        op.binding=types.SimpleNamespace(baseline_units=lambda:base,verify_effective_units=effective)
        op.stopped=lambda: reader.read()['status']=='stopped'
        op.verify_delivery=lambda:True # Artifact derivation independently tested and host read-only verified.
        op.record=lambda name,value:None # External operation ledger is a fixture in this round trip.
        def systemctl(*args):
            if args==('daemon-reload',):return b''
            if args[0]=='show' and args[-1]=='--value':return b'inactive\n'
            unit=args[1];folder=unit_algorithm.ROOT/(unit+'.d')
            return f'FragmentPath={unit_algorithm.ROOT/unit}\nDropInPaths={folder/unit_algorithm.THEME} {folder/unit_algorithm.DROPIN}\nNeedDaemonReload=no\n'.encode()
        op.systemctl=systemctl
        original_command=op.worker.worker_command
        def command(bundle):
            value=original_command(bundle);self.assertEqual(value[0],'/usr/bin/python3');value[0]=sys.executable;return value
        try:
            with patch.object(S.pwd,'getpwnam',return_value=account),patch.object(H,'account',return_value=account),patch.object(op.worker,'worker_command',side_effect=command):
                op.select();self.assertEqual(reader.read()['runtimeTemplateSha256'],S.NEW_TEMPLATE)
                self.assertEqual(reader.read()['revision'],1961)
                op.select();self.assertEqual(reader.read()['revision'],1961)
                op.select(reverse=True);self.assertEqual(reader.read()['runtimeTemplateSha256'],S.OLD_TEMPLATE)
                self.assertEqual(reader.read()['revision'],1962)
                self.assertEqual(state_path.stat().st_uid,1000)
                damaged=dict(op.worker_sources(False));damaged['new-runtime']+=b'\n'
                with self.assertRaises(ValueError):op.worker.load_sources(damaged)
                op.stopped=lambda:False
                with self.assertRaises(ValueError):op.select()
                effective('before')
        finally:os.close(op.progress.fd)


class Lifecycle(unittest.TestCase):
    def test_review_binding_keeps_actual_proof_and_rejects_expiry(self):
        window=load(ROOT/'ops/mobile-candidate/session-review-proof-window.py')
        review_source=(ROOT/'ops/designer-orders/maintenance-review.py').read_text()
        self.assertIn("ACCEPTANCE = "+repr(S.PLAN['acceptanceId']),review_source)
        self.assertNotEqual(S.PLAN['operationId'],S.PLAN['acceptanceId'])
        window.ACCEPTANCE=S.PLAN['acceptanceId'];window.TEMPLATE=S.NEW_TEMPLATE
        before={'bootId':'11111111-1111-1111-1111-111111111111','uptime':100,'wall':200000}
        after={**before,'uptime':100.01,'wall':200000.01}
        proof={'databaseNow':200000.005,'acceptanceId':S.PLAN['acceptanceId'],'scopeHash':window.SCOPE,
               'state':'completed','purpose':'probe','decision':'allow','completedAt':199000}
        evidence=window.build(proof,before,after,S.PLAN)
        self.assertTrue(window.check(evidence,S.PLAN,'prepare',after))
        for invalid in [{**proof,'acceptanceId':S.PLAN['operationId']},
                        {**proof,'completedAt':200000-window.DAY-1}]:
            with self.assertRaises(ValueError):window.build(invalid,before,after,S.PLAN)

    def test_theme_checks_both_realms_and_exact_versioned_resources(self):
        op=S.Switch.__new__(S.Switch);requests=[]
        files={'ido-login.css':b'fixed css','ido-login.js':b'fixed js'}
        op.C=types.SimpleNamespace(read=lambda path:files[path.name])
        override={}
        class Connection:
            def __init__(self,*args,**kwargs):pass
            def request(self,method,path,**kwargs):
                self.path=path;requests.append(path)
            def getresponse(self):
                if '/protocol/openid-connect/auth?' in self.path:
                    title='登录商家中心' if '/ido-store/' in self.path else '登录平台管理'
                    host=override.get('host','')
                    raw=(title+f'<link href="{host}/mobile-candidate/auth/resources/test/login/ido-consumer/css/ido-login.css?v={S.THEME_VERSION}">'
                         +f'<script src="{host}/mobile-candidate/auth/resources/test/login/ido-consumer/js/ido-login.js?v={S.THEME_VERSION}"></script>').encode()
                else:raw=override.get('bytes',files[self.path.rsplit('/',1)[1].split('?')[0]])
                return types.SimpleNamespace(status=200,read=lambda limit:raw)
            def close(self):pass
        op.health_module=types.SimpleNamespace(LocalHTTPS=Connection)
        self.assertTrue(op.theme_health())
        self.assertEqual(sum('/protocol/openid-connect/auth?' in p for p in requests),2)
        override['host']='https://untrusted.example'
        with self.assertRaisesRegex(ValueError,'LOGIN_THEME_ORIGIN_INVALID'):op.theme_health()
        override.clear();override['bytes']=b'old cached resource'
        with self.assertRaisesRegex(ValueError,'LOGIN_THEME_RESOURCE_MISMATCH'):op.theme_health()

    def test_internal_manifest_stays_private_but_public_assets_must_match(self):
        op=S.Switch.__new__(S.Switch)
        manifest={'basePath':'/manage/','files':[{'path':'.vite/manifest.json'},{'path':'index.html'},{'path':'assets/page.js'}]}
        files={'management-web-manifest.json':json.dumps(manifest).encode(),'index.html':b'<html>fixed</html>','assets/page.js':b'fixed js'}
        op.C=types.SimpleNamespace(read=lambda path:files[str(path).split('/management-web/',1)[1]])
        responses={'/manage/store':(200,files['index.html']),'/manage/platform':(200,files['index.html']),
                   '/manage/index.html':(200,files['index.html']),'/manage/assets/page.js':(200,files['assets/page.js']),
                   '/manage/.vite/manifest.json':(404,b'')}
        class Connection:
            def __init__(self,*args,**kwargs):pass
            def request(self,method,path,**kwargs):self.path=path
            def getresponse(self):
                status,raw=responses[self.path];return types.SimpleNamespace(status=status,read=lambda limit:raw)
            def close(self):pass
        op.health_module=types.SimpleNamespace(LocalHTTPS=Connection)
        self.assertTrue(op.web_health('before'))
        responses['/manage/assets/page.js']=(200,b'wrong')
        with self.assertRaises(ValueError):op.web_health('before')
        responses['/manage/assets/page.js']=(200,files['assets/page.js'])
        responses['/manage/.vite/manifest.json']=(200,b'internal metadata')
        with self.assertRaises(ValueError):op.web_health('before')

    def fixture(self):
        op=S.Switch.__new__(S.Switch);events=[];folder=Path(tempfile.mkdtemp(prefix='web-flow-'))
        op.folder=folder/'operation';op.initial_raw=b'original-progress';op.lease=lambda:True
        op.C=types.SimpleNamespace(PRIVATE=folder,fsync_directory=lambda p:None)
        op.check=lambda:events.append('check')
        op.window=types.SimpleNamespace(capture=lambda *a:{'originalDeadline':123})
        op.db=types.SimpleNamespace(database=lambda q:None)
        op.live_review=lambda:{'unchanged':True};op.reader=types.SimpleNamespace(read=lambda:{'old':True})
        op.binding=types.SimpleNamespace(baseline_units=lambda:{})
        op.units=types.SimpleNamespace(UNITS=('main','recovery'),dropins=lambda d:{})
        op.record=lambda name,value:events.append(name)
        op.guard=lambda action='select':True;op.close_gates=lambda:events.append('close')
        op.health=types.SimpleNamespace(verify_ready=lambda *a:True)
        op.live_database=lambda:True;op.systemctl=lambda *a,**k:events.append('stop')
        op.stopped=lambda:True;op.select=lambda reverse=False:events.append('select-old' if reverse else 'select-new')
        op.start=lambda key:events.append('start-'+key);op.reopen=lambda key:events.append('open-'+key)
        return op,events

    def test_no_permission_no_mutation(self):
        op,events=self.fixture()
        with self.assertRaises(ValueError):op.apply(lambda p:False)
        self.assertEqual(events,[])

    def test_success_order(self):
        op,e=self.fixture();self.assertEqual(op.apply(lambda p:p==S.PLAN)['status'],'onboarding-web-live')
        self.assertEqual(e,['check','intent','close','stop-claim','stop','select-new','start-after','open-after'])

    def test_new_health_failure_recovers_old_and_preserves_failure(self):
        op,e=self.fixture()
        def start(key):
            e.append('start-'+key)
            if key=='after':raise ValueError('synthetic new health failure')
        op.start=start
        with self.assertRaises(ValueError):op.apply(lambda p:True)
        self.assertIn('failure',e);self.assertNotIn('open-after',e)
        self.assertEqual(e[-4:],['stop','select-old','start-before','open-before'])

    def test_expiry_in_recovery_keeps_closed_and_stops(self):
        op,e=self.fixture()
        op.start=lambda key:(_ for _ in ()).throw(ValueError('synthetic expired window'))
        with self.assertRaises(ValueError):op.apply(lambda p:True)
        self.assertNotIn('open-after',e);self.assertNotIn('open-before',e)
        self.assertEqual(e[-3:],['close','stop','recovery-required'])


if __name__=='__main__':unittest.main()
