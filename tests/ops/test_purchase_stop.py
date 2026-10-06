"""Current 90-file derived runtime; disposable Linux journal, simulated systemd.

No live host/other-writer proof. Runtime and state validators are real. Unit-file
fixtures replace only base unit hashes; runtime drop-ins and effective argv are
checked by the production algorithm.
"""
import copy
import importlib.util
import json
import os
from pathlib import Path
import types
import unittest
from unittest.mock import patch

ROOT = Path(__file__).parents[2]


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


S = load(ROOT / 'ops/designer-orders/purchase-stop.py')
F = load(ROOT / 'ops/designer-orders/purchase-flow.py')
FIX = load(Path(__file__).with_name('test_purchase_maintenance_journal.py'))


class StopTests(unittest.TestCase):
    tearDown = FIX.JournalTests.tearDown

    @classmethod
    def setUpClass(cls):
        source = ROOT / '.tmp/saved-work-live-20261002/host-runtime'
        first = load(ROOT / 'ops/designer-workspace/restriction-derive.py').derive(lambda n: (source / n).read_bytes())
        cls.files = load(ROOT / 'ops/designer-workspace/creation-repair-derive.py').derive(first.__getitem__)

    def setUp(self):
        FIX.JournalTests.setUp(self)
        self.common.ID = S.R.ID
        self.current_files = self.files.copy()
        original_read = self.common.read
        def read(path, mode=None):
            if path.is_relative_to(S.R.ROOT):
                return self.current_files[path.relative_to(S.R.ROOT).as_posix()]
            if mode is None:
                return path.read_bytes()
            return original_read(path, mode)
        self.common.read = read
        def write(path, raw, mode):
            with path.open('xb') as stream:
                os.fchmod(stream.fileno(), mode)
                stream.write(raw); stream.flush(); os.fsync(stream.fileno())
        self.common.write_new = write
        self.runtime = S.R.CurrentRuntime(self.common)
        self.real_gate_verify = self.runtime.gate.verify
        self.current = dict(format='ido-linux-supervisor-state-v1', executionId=S.R.ID,
            authoritySha256=S.R.AUTHORITY, runtimeTemplateSha256=S.R.TEMPLATE,
            revision=9, status='ready', pending=None,
            resources=dict(container={r: str(i)*64 for i,r in enumerate(('edge','api','agent','identity','app-db','identity-db'),1)},
                network={r: str(i)*64 for i,r in enumerate(('edge','backend','app-data','identity-data','ai-egress'),1)},
                volume={r:'ido-mobile-candidate-v1-'+S.R.ID+'-'+r for r in ('app-db','identity-db')}))
        state_module = self.runtime.reader.states['before']
        self.runtime.reader.read = lambda: copy.deepcopy(state_module.validate(self.current,S.R.ID,S.R.AUTHORITY))
        self.runtime.health.read_state = self.runtime.reader.read
        self.opened = True
        self.runtime.gate.verify = lambda: self.opened
        self.runtime.health.admission = self.runtime.gate.verify
        def close():
            self.runtime.configuration()
            self.opened = False
            return True
        self.runtime.close_admission = close
        # Composition tests simulate DB activity; dedicated tests below exercise
        # the real pinned query/container/state algorithm with a Docker fixture.
        self.runtime.idle = lambda guard: guard()
        self.units_root = self.root / 'systemd'
        self.units_root.mkdir()
        self.runtime.B.ROOT = self.units_root
        self.runtime.B.BASELINE = copy.deepcopy(self.runtime.B.BASELINE)
        for unit in self.runtime.U.UNITS:
            folder = self.units_root / (unit+'.d'); folder.mkdir()
            for kind,path in [('unit',self.units_root/unit),('theme',folder/self.runtime.U.THEME)]:
                raw = (unit+kind).encode()
                path.write_bytes(raw)
                self.runtime.B.BASELINE[unit][kind] = S.R.sha(raw)
            (folder/self.runtime.U.DROPIN).write_bytes(self.runtime.U.dropins(str(S.R.ROOT))[unit])
        self.stops = 0
        self.running = True
        self.job = ''
        self.pid = '0'
        self.restart = 'no'
        self.residual = False
        self.argv_drift = False
        self.timeout_after_stop = False
        self.dispatch_failure = False
        self.allowed = self.writers_clear = True
        self.now = dict(bootId='12345678-1234-1234-1234-123456789abc',uptime=100,wall=1000)
        self.common.command = self.command
        self.common.docker = lambda args: b'1234\n' if self.residual else b''
        self.scope = dict(executionId=S.R.ID,databaseIdentity='b'*64,identityDatabaseIdentity='c'*64,
                          deliverySha256='d'*64,image='sha256:'+'e'*64)
        self.stop = self.new()

    def new(self):
        result = S.PurchaseStop(self.runtime,self.scope,lease=self.journal.assert_lease,
            authorize=lambda scope:self.allowed and scope==self.scope,
            other_writers=lambda scope:self.writers_clear)
        result.clock.clock = lambda: self.now.copy()
        return result

    def command(self, args, **kwargs):
        if args[1] == 'stop':
            self.stops += 1
            self.assertEqual(args[2:], list(self.runtime.U.UNITS))
            self.assertTrue(self.stop.dispatch.exists())
            self.assertFalse(self.opened)
            if self.dispatch_failure:
                raise TimeoutError('SIMULATED_BEFORE_STOP')
            self.running = False
            self.current['status'] = 'stopped'
            self.current['resources'].update(container={},network={})
            if self.timeout_after_stop:
                raise TimeoutError('SIMULATED_LOST_STOP_REPLY')
            return b''
        unit = args[2]
        if '--property=ActiveState' in args:
            return b'active\n' if self.running else b'inactive\n'
        if any('LoadState' in arg for arg in args):
            return ('LoadState=loaded\nActiveState=inactive\nSubState=dead\nJob='+self.job+
                '\nMainPID='+self.pid+'\nControlPID=0\nRestart='+self.restart+'\n').encode()
        folder = self.units_root / (unit+'.d')
        runner = '/usr/bin/python3 -I -B '+str(S.R.ROOT)+'/runtime/linux-runner.py'
        suffix = ' '+S.R.ID+' '+S.R.AUTHORITY
        def command(flag):
            return '{ path=/usr/bin/python3 ; argv[]='+runner+' '+flag+suffix+' ; ignore_errors=no ; }'
        start = command('--run' if unit==self.runtime.U.MAIN else '--recover')
        if self.argv_drift:start=start.replace(S.R.AUTHORITY,'0'*64)
        return ('FragmentPath='+str(self.units_root/unit)+'\nDropInPaths='+str(folder/self.runtime.U.THEME)+' '+str(folder/self.runtime.U.DROPIN)+
            '\nNeedDaemonReload=no\nExecStart='+start+'\nExecStopPost='+
            (command('--recover') if unit==self.runtime.U.MAIN else '')+'\n').encode()

    def test_full_runtime_and_single_stop_with_resume(self):
        self.assertEqual(len(self.current_files),90)
        record = self.stop.prepare()
        scope = self.stop.stop()
        resumed = self.new()
        self.assertEqual(resumed.prepare(),record)
        self.assertEqual(resumed.stop(),scope)
        self.assertEqual(self.stops,1)
        self.assertEqual(self.progress.value,self.initial)

    def test_busy_database_before_or_after_gate_closure_never_stops(self):
        self.stop.prepare()
        observations=[]
        def busy(guard):
            self.assertTrue(guard()); observations.append(self.opened)
            raise ValueError('BUSY_DATABASE')
        self.runtime.idle=busy
        with self.assertRaises(ValueError):self.stop.stop()
        self.assertTrue(self.opened)
        self.assertFalse(self.stop.dispatch.exists())
        def raced(guard):
            self.assertTrue(guard()); observations.append(self.opened)
            if not self.opened:raise ValueError('BUSY_DATABASE')
            return True
        self.runtime.idle=raced
        with self.assertRaises(ValueError):self.stop.stop()
        self.assertFalse(self.opened)
        self.assertFalse(self.stop.dispatch.exists())
        self.assertEqual(self.stops,0)
        self.assertEqual(observations,[True,True,False])

    def test_idle_read_failure_or_gate_reopening_never_dispatches(self):
        self.stop.prepare()
        def unreadable(guard):raise TimeoutError('DATABASE_TIMEOUT')
        self.runtime.idle=unreadable
        with self.assertRaises(TimeoutError):self.stop.stop()
        self.assertTrue(self.opened)
        def reopened(guard):
            self.assertTrue(guard());self.opened=True;return True
        self.runtime.idle=reopened
        with self.assertRaises(ValueError):self.stop.stop()
        self.assertEqual(self.stops,0)
        self.assertFalse(self.stop.dispatch.exists())

    def test_real_idle_query_rejects_activity_bad_counts_and_changed_container(self):
        database=S.R.algorithm('database')
        identifier=self.current['resources']['container']['app-db']
        runtime,_=self.runtime.public_files()
        container=dict(Id=identifier,Image=runtime['template']['compose']['services']['app-db']['image'],
            State=dict(Running=True,OOMKilled=False,StartedAt='fixed-start'),RestartCount=0,
            Config=dict(Labels={'io.ido.mobile-candidate-deployment':S.R.ID,'io.ido.mobile-candidate-role':'app-db'}))
        self.common.inspect=lambda kind,value:copy.deepcopy(container)
        self.result=json.dumps({key:0 for key in database.IDLE_KEYS}).encode()
        self.drift=False
        def docker(args,payload,**options):
            self.assertEqual(args,['exec','-i','--user','postgres',identifier,'psql','-X','--no-password',
                '-h','/var/run/postgresql','-p','5432','-U','postgres','-d','ido_mobile_candidate_'+S.R.ID,
                '-qAt','-v','ON_ERROR_STOP=1'])
            self.assertEqual(payload,(database.PREFIX+database.IDLE_SQL+'\nROLLBACK;\n').encode())
            if self.drift:container['RestartCount']+=1
            return self.result
        self.common.docker=docker
        check=lambda:S.R.CurrentRuntime.idle(self.runtime,lambda:True)
        self.assertTrue(check())
        for key in database.IDLE_KEYS:
            for count in (1,-1,False,'0',0.0):
                with self.subTest(key=key,count=count):
                    self.result=json.dumps({name:count if name==key else 0 for name in database.IDLE_KEYS}).encode()
                    with self.assertRaises(ValueError):check()
        for raw in (b'{}',b'{"jobs":0,"jobs":0}',b'{"jobs":NaN}',b'not-json'):
            self.result=raw
            with self.assertRaises(ValueError):check()
        self.result=json.dumps({key:0 for key in database.IDLE_KEYS}).encode()
        self.drift=True
        with self.assertRaises(ValueError):check()
        self.drift=False;container['Image']='sha256:'+'0'*64
        with self.assertRaises(ValueError):check()

    def test_damaged_public_file_refuses_before_intent(self):
        self.current_files['operations/api-start.mjs'] += b'\n'
        with self.assertRaises(ValueError):self.stop.prepare()
        self.assertFalse(self.stop.intent.exists())
        self.assertEqual(self.stops,0)

    def test_changed_effective_command_or_extra_dropin_refused(self):
        self.argv_drift=True
        with self.assertRaises(ValueError):self.stop.prepare()
        self.argv_drift=False
        folder=self.units_root/(self.runtime.U.MAIN+'.d')
        (folder/'99-other.conf').write_text('[Service]')
        with self.assertRaises(ValueError):self.stop.prepare()
        self.assertEqual(self.stops,0)

    def test_changed_base_unit_refused(self):
        (self.units_root/self.runtime.U.MAIN).write_text('changed')
        with self.assertRaises(ValueError):self.stop.prepare()

    def test_close_gate_removes_only_valid_open_record(self):
        # Only this disposable no-network container's tmpfs; gate algorithm
        # correctly rejects writable ancestors, so protect it for this test.
        temporary_root=Path('/tmp');old_mode=temporary_root.stat().st_mode & 0o7777
        temporary_root.chmod(0o755)
        self.addCleanup(temporary_root.chmod,old_mode)
        folder=self.root/'admission';folder.mkdir()
        opened=folder/'open.json';opened.write_bytes(self.runtime.gate.RECORD);opened.chmod(0o444)
        self.runtime.gate.verify=lambda:self.real_gate_verify(folder)
        synced=[]
        self.common.fsync_directory=lambda path:synced.append(path)
        with patch.object(S.R,'ROOT',self.root),patch.object(self.runtime,'configuration',return_value='a'*64):
            self.assertTrue(S.R.CurrentRuntime.close_admission(self.runtime))
            self.assertEqual(synced,[folder]);self.assertFalse(opened.exists())
            opened.write_bytes(b'wrong');opened.chmod(0o444)
            with self.assertRaises(ValueError):S.R.CurrentRuntime.close_admission(self.runtime)
            self.assertTrue(opened.exists())

    def test_lost_stop_reply_is_observed_without_redispatch(self):
        self.stop.prepare(); self.timeout_after_stop=True
        with self.assertRaises(TimeoutError):self.stop.stop()
        scope=self.new().stop()
        self.assertTrue(self.stop.verify(scope));self.assertEqual(self.stops,1)

    def test_unknown_dispatch_is_not_retried(self):
        self.stop.prepare();self.dispatch_failure=True
        with self.assertRaises(TimeoutError):self.stop.stop()
        self.dispatch_failure=False
        with self.assertRaises(ValueError):self.new().stop()
        self.assertEqual(self.stops,1)

    def test_original_window_cannot_reset_or_survive_reboot(self):
        self.stop.prepare(30)
        self.now.update(uptime=131,wall=1031)
        with self.assertRaises(ValueError):self.new().prepare(30)
        self.now.update(uptime=101,wall=1001,bootId='87654321-1234-1234-1234-123456789abc')
        with self.assertRaises(ValueError):self.new().stop()
        self.assertEqual(self.stops,0)

    def test_runtime_residuals_jobs_pids_and_restart_refused(self):
        self.stop.prepare();scope=self.stop.stop()
        for key,value,reset in [('residual',True,False),('job','34 start',''),('pid','123','0'),('restart','always','no'),('opened',True,False)]:
            with self.subTest(key=key):
                setattr(self,key,value)
                with self.assertRaises(ValueError):self.stop.verify(scope)
                setattr(self,key,reset)

    def test_scope_changes_and_other_writers_refused(self):
        self.stop.prepare();scope=self.stop.stop()
        with self.assertRaises(ValueError):self.stop.verify({**scope,'stopIntentSha256':'0'*64})
        self.writers_clear=False
        with self.assertRaises(ValueError):self.stop.verify(scope)
        self.allowed=False
        with self.assertRaises(ValueError):self.new().prepare()

    def test_purchase_flow_uses_current_stop_checks_before_any_backup(self):
        self.stop.prepare();scope=self.stop.stop()
        options={k:v for k,v in self.options.items() if k!='plan_sha256'}
        flow=F.PurchaseFlow(self.common,self.progress,scope,**options,
            configuration_sha256=self.runtime.configuration(),stopped=self.stop.verify,
            environment=lambda *args:True,previous_worker=lambda scope:True)
        self.assertTrue(flow.boundary())
        for key,value,reset in [('writers_clear',False,True),('residual',True,False),('job','34 start','')]:
            setattr(self,key,value)
            with self.assertRaises(ValueError):flow.prepare(None,None,None)
            setattr(self,key,reset)
        self.assertIsNone(flow.backup)

    def test_changed_lease_refuses_before_stop(self):
        self.stop.prepare()
        self.lock.rename(self.root/'old-lock')
        self.lock.write_bytes(b'');self.lock.chmod(0o600)
        with self.assertRaises(ValueError):self.stop.stop()
        self.assertEqual(self.stops,0)


if __name__=='__main__':unittest.main()
