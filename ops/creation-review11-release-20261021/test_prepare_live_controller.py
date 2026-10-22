"""Public-source packaging and independent dispatcher failure tests.

No server commands run. The dispatcher host boundary is a memory filesystem and
fake systemd. Its test receipts are not deployment, backup or writer-stop proof.
"""
import ast
import base64
import contextlib
import gzip
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('review11_export_test', HERE / 'prepare-live-controller.py')
E = importlib.util.module_from_spec(spec); spec.loader.exec_module(E)


def test_repo():
    if os.environ.get('REVIEW11_TEST_REPO'):
        repo = Path(os.environ['REVIEW11_TEST_REPO']).resolve()
        if not (repo / 'deliverables').is_dir(): raise RuntimeError('TEST_REPOSITORY')
        return repo
    for path in HERE.parents:
        if (path / 'deliverables').is_dir() and (path / 'ops').is_dir(): return path
    raise unittest.SkipTest('Public repository is required: REVIEW11_TEST_REPO')


class Host:
    """Inject only OS boundaries; execute real launcher sequencing and receipts."""
    def __init__(self, run=b'raise SystemExit(0)\n'):
        self.run = run
        self.spec = {'toolCommit':'a'*40,'root':'/fixture/review11','run':E.pin(run),
                     'units':{'preflight':'fixture-preflight','switch':'fixture-switch'}}
        self.raw = E.LAUNCHER.replace('SPEC = None\n','SPEC = '+repr(self.spec)+'\n').encode()
        self.ns = {'__name__':'test_launcher'}
        fake_resource = types.SimpleNamespace(RLIMIT_CORE=4,setrlimit=lambda *args: None)
        with patch.dict(sys.modules, {'resource':fake_resource}):
            exec(compile(self.raw,'fixture-launcher','exec'), self.ns)
        self.files, self.dirs, self.dispatched = {}, set(), []
        self.units = {}; self.error = None
        self.ns.update(target=lambda:None,secure_directory=lambda path:None,sync=lambda path:None,
                       read=self.read,write=self.write,unit=self.unit,unit_state=self.unit_state,command=self.command,
                       os=types.SimpleNamespace(mkdir=self.mkdir),sys=types.SimpleNamespace(argv=[]))
    def path(self, name): return Path(self.spec['root']) / name
    def mkdir(self, path, mode):
        if str(path) in self.dirs: raise FileExistsError()
        self.dirs.add(str(path))
    def read(self, path, limit, mode):
        if str(path) not in self.files: raise FileNotFoundError()
        value, actual_mode = self.files[str(path)]
        if actual_mode != mode or len(value)>limit: raise RuntimeError('FIXTURE_FILE_REFUSED')
        return value
    def write(self, path, raw, mode):
        if str(path) in self.files: raise FileExistsError()
        self.files[str(path)] = (bytes(raw),mode)
    def unit_state(self, phase):
        if phase in self.units: return 0,dict(self.units[phase])
        return 4,{'LoadState':'not-found','ActiveState':'inactive','SubState':'dead','Result':'success',
                  'ExecMainStatus':'0','MainPID':'0','ControlPID':'0'}
    def unit(self, phase, absent=False):
        _, state = self.unit_state(phase)
        expected = 'not-found' if absent else 'loaded'
        self.ns['need'](state['LoadState']==expected)
        if not absent:
            self.ns['need'](state['ActiveState']=='active' and state['SubState']=='exited'
                and state['Result']=='success' and state['ExecMainStatus']=='0'
                and state['MainPID']==state['ControlPID']=='0')
        return state
    def command(self, args):
        self.dispatched.append(args)
        if self.error: raise self.error
        return 0,b''
    def start(self, phase='preflight'):
        return self.ns['start'](phase,self.run if phase=='preflight' else None,self.raw)
    def worker(self, phase='preflight'):
        result=self.ns['worker'](phase,E.sha(self.raw))
        self.units[phase]={'LoadState':'loaded','ActiveState':'active' if result==0 else 'failed',
                          'SubState':'exited' if result==0 else 'failed','Result':'success' if result==0 else 'exit-code',
                          'ExecMainStatus':str(result),'MainPID':'0','ControlPID':'0'}
        return result


class DispatcherFailures(unittest.TestCase):
    def test_systemd_missing_unit_and_duplicate_fields(self):
        host=Host();original={}
        fake_resource=types.SimpleNamespace(RLIMIT_CORE=4,setrlimit=lambda *args:None)
        with patch.dict(sys.modules,{'resource':fake_resource}):
            exec(compile(host.raw,'fixture','exec'),original)
        original['command']=lambda args:(4,b'LoadState=not-found\nActiveState=inactive\n')
        self.assertEqual(original['unit']('preflight',True)['LoadState'],'not-found')
        with self.assertRaises(Exception):original['unit']('preflight')
        original['command']=lambda args:(4,b'LoadState=not-found\nLoadState=not-found\n')
        with self.assertRaises(Exception):original['unit']('preflight',True)

    def test_happy_order_and_exact_sealed_entry(self):
        host=Host();self.assertEqual(host.start()['status'],'controller-preflight-launched')
        self.assertEqual(host.read(host.path('run.py'),1024,0o400),host.run)
        self.assertEqual(host.read(host.path('preflight.log'),1024,0o600),b'')
        self.assertEqual(host.worker(),0);host.start('switch');self.assertEqual(host.worker('switch'),0)
        self.assertEqual(len(host.dispatched),2)
        for command in host.dispatched:
            self.assertIn('--no-block',command)
            self.assertIn('--property=Restart=no',command)
            self.assertIn('--property=TimeoutStartSec=90min',command)
            self.assertIn('--property=KillMode=control-group',command)
            self.assertEqual(command[-2].split('-')[0],'worker')
        self.assertEqual(host.ns['status'](host.raw)['actions']['switch']['receipt']['returnCode'],0)

    def test_preflight_directory_or_existing_unit_refuses(self):
        for resource in ('directory','job'):
            with self.subTest(resource=resource):
                host=Host()
                if resource=='directory': host.dirs.add(str(Path(host.spec['root'])))
                else: host.units['switch']={'LoadState':'loaded'}
                with self.assertRaises(Exception): host.start()
                self.assertEqual(host.dispatched,[])

    def test_upload_mismatch_never_seals_or_dispatches(self):
        host=Host()
        with self.assertRaises(Exception): host.ns['start']('preflight',b'bad',host.raw)
        self.assertEqual((host.files,host.dispatched),({},[]))

    def test_unknown_dispatch_outcome_is_not_retried(self):
        for error in (KeyboardInterrupt('PRIVATE'),SystemExit('PRIVATE'),subprocess.TimeoutExpired('fixture',30)):
            with self.subTest(kind=type(error).__name__):
                host=Host();host.error=error
                with self.assertRaises(BaseException): host.start()
                self.assertIn(str(host.path('preflight-claim.json')),host.files)
                host.error=None
                with self.assertRaises(Exception):host.start()
                self.assertEqual(len(host.dispatched),1)
                with self.assertRaises(Exception):host.start('switch')
                self.assertEqual(len(host.dispatched),1)

    def test_switch_requires_completed_matching_preflight_and_finished_unit(self):
        for mutation in ('no-receipt','running','failed','wrong-entry','wrong-launcher','wrong-tool'):
            with self.subTest(mutation=mutation):
                host=Host();host.start()
                if mutation!='no-receipt':host.worker()
                if mutation=='running':host.units['preflight']['MainPID']='123'
                if mutation=='failed':host.units['preflight']['Result']='exit-code'
                if mutation.startswith('wrong-'):
                    raw,mode=host.files[str(host.path('preflight-receipt.json'))];value=json.loads(raw)
                    key={'wrong-entry':'entrySha256','wrong-launcher':'launcherSha256','wrong-tool':'toolCommit'}[mutation]
                    value[key]='b'*len(value[key]);host.files[str(host.path('preflight-receipt.json'))]=(E.canonical(value),mode)
                with self.assertRaises(Exception):host.start('switch')
                self.assertEqual(len(host.dispatched),1)
                self.assertNotIn(str(host.path('switch-claim.json')),host.files)

    def test_duplicate_switch_and_worker_refuse_even_after_success(self):
        host=Host();host.start();host.worker();host.start('switch');host.worker('switch')
        with self.assertRaises(Exception):host.start('switch')
        with self.assertRaises(Exception):host.worker('switch')
        self.assertEqual(len(host.dispatched),2)

    def test_changed_run_or_launcher_or_permissions_cannot_execute(self):
        for name,mode in (('run.py',0o400),('launcher.py',0o400),('run.py',0o600)):
            with self.subTest(name=name,mode=mode):
                host=Host();host.start()
                original,_=host.files[str(host.path(name))]
                host.files[str(host.path(name))]=(original if mode==0o600 else b'bad',mode)
                with self.assertRaises(Exception):host.worker()
                self.assertNotIn(str(host.path('preflight-receipt.json')),host.files)

    def test_worker_exit_text_and_interrupts_are_closed_and_do_not_unlock_switch(self):
        for kind in ('SystemExit','KeyboardInterrupt','RuntimeError'):
            with self.subTest(kind=kind):
                host=Host(('raise '+kind+'("PRIVATE_SENTINEL")\n').encode());host.start()
                captured=io.StringIO()
                with contextlib.redirect_stdout(captured):self.assertEqual(host.worker(),1)
                self.assertNotIn('PRIVATE_SENTINEL',captured.getvalue())
                self.assertNotIn('PRIVATE_SENTINEL',repr({name:value for name,value in host.files.items() if not name.endswith('.py')}))
                with self.assertRaises(Exception):host.start('switch')
                self.assertEqual(len(host.dispatched),1)

    def test_status_only_reads_and_does_not_emit_unstructured_log(self):
        host=Host();host.start()
        host.files[str(host.path('preflight.log'))]=(b'PRIVATE_SENTINEL\n{"status":"PRIVATE_SENTINEL"}\n'+
            b'{"status":"creation-review11-controller-preflight-passed","private":"PRIVATE_SENTINEL"}\n',0o600)
        before=dict(host.files);result=host.ns['status'](host.raw)
        self.assertEqual(before,host.files);self.assertEqual(len(host.dispatched),1)
        self.assertNotIn('PRIVATE_SENTINEL',json.dumps(result))
        self.assertEqual(len(result['actions']['preflight']['publicLogTail']),1)

    def test_status_retains_closed_failure_phase_and_recovery_state(self):
        host=Host();host.start()
        value={'status':'recovery-required','failedPhase':'fresh-scan','code':'REVIEW11_CONTROLLER_REFUSED',
               'writersCurrentlyStoppedVerified':None,'private':'PRIVATE_SENTINEL',
               'recovery':{'status':'closed-stopped-recovery-required','oldRuntimeReopened':False,
                           'writersCurrentlyStoppedVerified':True,'private':'PRIVATE_SENTINEL'}}
        host.files[str(host.path('preflight.log'))]=(E.canonical(value)+b'\n',0o600)
        tail=host.ns['status'](host.raw)['actions']['preflight']['publicLogTail'][0]
        self.assertEqual(tail['failedPhase'],'fresh-scan')
        self.assertTrue(tail['recovery']['writersCurrentlyStoppedVerified'])
        self.assertIsNone(tail['writersCurrentlyStoppedVerified'])
        self.assertNotIn('PRIVATE_SENTINEL',json.dumps(tail))


@unittest.skipUnless(sys.platform=='linux' and os.geteuid()==0,'Requires isolated local Linux root fixture')
class PosixDispatcherFiles(unittest.TestCase):
    def setUp(self):
        # /fixture is a new tmpfs inside the local test container, never a host
        # runtime directory. The parent directories must satisfy real policy.
        self.temp=tempfile.TemporaryDirectory(prefix='review11-',dir='/fixture')
        self.root=Path(self.temp.name)/'entry';self.run=b'raise SystemExit(0)\n'
        spec={'toolCommit':'a'*40,'root':str(self.root),'run':E.pin(self.run),
              'units':{'preflight':'fixture-preflight','switch':'fixture-switch'}}
        self.raw=E.LAUNCHER.replace('SPEC = None\n','SPEC = '+repr(spec)+'\n').encode()
        self.ns={'__name__':'test_launcher'};exec(compile(self.raw,'fixture','exec'),self.ns)
        self.dispatch=[]
        self.ns.update(target=lambda:os.umask(0o077),unit=lambda *args:None,
            command=lambda args:(self.dispatch.append(args) or (0,b'')))
    def tearDown(self):self.temp.cleanup()
    def start(self):return self.ns['start']('preflight',self.run,self.raw)
    def test_real_exclusive_seal_and_replay(self):
        self.start()
        self.assertEqual(self.root.stat().st_mode&0o777,0o700)
        for name in ('run.py','launcher.py','preflight-claim.json'):
            self.assertEqual((self.root/name).stat().st_mode&0o777,0o400)
        self.assertEqual((self.root/'preflight.log').stat().st_mode&0o777,0o600)
        self.assertEqual(self.ns['worker']('preflight',E.sha(self.raw)),0)
        with self.assertRaises(Exception):self.ns['worker']('preflight',E.sha(self.raw))
        with self.assertRaises(Exception):self.start()
        self.assertEqual(len(self.dispatch),1)
    def test_real_symlink_hardlink_and_group_write_refused(self):
        self.start();raw=self.root/'run.py'
        raw.rename(self.root/'original.py');raw.symlink_to(self.root/'original.py')
        with self.assertRaises(Exception):self.ns['verified_run'](self.root)
        raw.unlink();os.link(self.root/'original.py',raw)
        with self.assertRaises(Exception):self.ns['verified_run'](self.root)
        (self.root/'original.py').unlink();raw.chmod(0o440)
        with self.assertRaises(Exception):self.ns['verified_run'](self.root)
        raw.chmod(0o400);self.root.chmod(0o770)
        with self.assertRaises(Exception):self.ns['verified_run'](self.root)


class PublicPackaging(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.repo=test_repo()
        cls.head=subprocess.check_output(['git','rev-parse','HEAD'],cwd=cls.repo).decode().strip()
        cls.cache={};cls.reads=[]
        git=E.git_reader(cls.repo)
        def reader(commit,path):
            cls.reads.append((commit,path))
            key=(commit,path)
            if key not in cls.cache:
                local=HERE / path.removeprefix(E.HERE)
                if commit==cls.head and path.startswith(E.HERE) and local.is_file():
                    # Explicit fixture overlay for not-yet-committed new modules.
                    # Actual export() cannot use this test-only reader.
                    cls.cache[key]=local.read_bytes()
                else:cls.cache[key]=git(commit,path)
            return cls.cache[key]
        cls.reader=staticmethod(reader)
        cls.output,cls.manifest,cls.pack=E.assemble(cls.head,reader)

    def test_exact_public_source_closure_and_common_extraction(self):
        self.assertEqual(len(self.pack['files']),26)
        self.assertEqual(len(self.pack['libraryNames']),12)
        for name in E.LIBRARIES:self.assertIn((E.HISTORICAL,'ops/'+name),self.reads)
        for name in E.MODULES.values():self.assertIn(name,self.pack['files'])
        common=self.pack['files']['deployment-common.py']
        self.assertEqual(common['sha256'],E.COMMON_SHA)
        self.assertIn('#BUNDLE/deployment-common.py',common['source'])
        self.assertEqual(self.manifest['sourceCommit'],E.SOURCE)
        self.assertFalse(self.manifest['serverExecuted'])

    def test_deterministic_gzip_and_member_pins_roundtrip(self):
        other,_,_=E.assemble(self.head,self.reader)
        self.assertEqual(other,self.output)
        archive=json.loads(E.gunzip(self.output[E.FILENAME],E.PACKAGE_LIMIT))
        self.assertEqual(set(archive),{'format','run.py','launcher.py'})
        run=base64.b64decode(archive['run.py'],validate=True)
        launcher=base64.b64decode(archive['launcher.py'],validate=True)
        self.assertEqual(E.pin(run),self.manifest['entry']);self.assertEqual(E.pin(launcher),self.manifest['launcher'])
        self.assertEqual(E.literal(run,'PACK'),self.pack)
        self.assertEqual(E.literal(launcher,'SPEC')['run'],self.manifest['entry'])
        self.assertLess(len(run),E.RUN_LIMIT)

    def test_commands_are_fixed_and_switch_does_not_read_upload(self):
        for name in ('01-preflight.txt','02-switch.txt','03-status.txt'):
            command=self.output[name].decode();lines=command.splitlines()
            compile('\n'.join(lines[1:-1]),name,'exec')
            self.assertIn('sudo -n /usr/bin/python3 -I -B -',lines[0])
        self.assertIn('/home/ecs-user/'+E.FILENAME,self.output['01-preflight.txt'].decode())
        self.assertNotIn('/home/ecs-user/',self.output['02-switch.txt'].decode())
        self.assertNotIn('/home/ecs-user/',self.output['03-status.txt'].decode())
        self.assertIn(self.manifest['launcher']['sha256'],self.output['02-switch.txt'].decode())

    def test_bootstrap_errors_are_closed_json(self):
        command=E.shell_command("raise SystemExit('PRIVATE_SENTINEL')\n",'FIXTURE')
        program='\n'.join(command.decode().splitlines()[1:-1])
        captured=io.StringIO()
        with contextlib.redirect_stdout(captured),self.assertRaises(SystemExit) as error:
            exec(compile(program,'fixture','exec'),{})
        self.assertEqual(error.exception.code,1)
        result=json.loads(captured.getvalue())
        self.assertEqual(result['code'],'REVIEW11_LAUNCH_COMMAND_FAILED')
        self.assertNotIn('PRIVATE_SENTINEL',captured.getvalue())

    def test_pinned_common_v4_derivation_changes_are_rejected(self):
        for path in (E.OLD_ARCHIVE,E.V4_PATH,E.HERE+'derive-runtime.py'):
            with self.subTest(path=path):
                def reader(commit,name):
                    raw=self.reader(commit,name)
                    return raw+b'\n' if name==path else raw
                with self.assertRaises(Exception):E.assemble(self.head,reader)

    def test_unknown_template_module_is_not_silently_packaged(self):
        def reader(commit,path):
            raw=self.reader(commit,path)
            if path==E.HERE+'run-controller-template.py':raw=raw.replace(b"'journal':",b"'unknown':'private.py','journal':",1)
            return raw
        with self.assertRaises(Exception):E.assemble(self.head,reader)

    def test_bounded_decompression_and_duplicate_literals(self):
        with self.assertRaises(Exception):E.gunzip(gzip.compress(b'x'*4097),4096)
        with self.assertRaises(Exception):E.literal(b'PACK=None\nPACK={}\n','PACK')
        with self.assertRaises(Exception):E.literal(b'PACK:dict={}\n','PACK')
        with self.assertRaises(Exception):E.literal(b'PACK=print("MUST_NOT_EXECUTE")\n','PACK')

    def test_export_requires_its_own_committed_source(self):
        # This head contains older sources, so a workspace preparer may not
        # present itself as an export from that commit.
        if HERE != self.repo / E.HERE:
            with self.assertRaises(Exception):E.export(self.repo,self.head,HERE/'must-not-be-created')
            self.assertFalse((HERE/'must-not-be-created').exists())


if __name__=='__main__':
    unittest.main(verbosity=2)
