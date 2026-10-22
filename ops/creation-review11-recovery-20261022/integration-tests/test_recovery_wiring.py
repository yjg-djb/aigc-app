"""Independent actual sealed-source integration tests; no server or business IO.

The original 6bec entry is loaded from its delivered gzip, without replacing its
payload or module loader. Systemd, private runtime files and network are explicit
recording boundaries. POSIX journal/action persistence is real on Linux.
"""
import base64
import contextlib
import copy
import gzip
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import subprocess
import tempfile
import time
import types
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
DEFAULT_RECOVERY = HERE.parent if (HERE.parent / 'recover-previous.py').is_file() else HERE.parent / 'release11-controller-recovery'
RECOVERY = Path(os.environ.get('REVIEW11_RECOVERY', str(DEFAULT_RECOVERY)))
DEFAULT_FIXTURE = RECOVERY / 'launcher-path-fix' if (RECOVERY / 'launcher-path-fix').is_dir() else HERE.parent / 'release11-controller/launcher-path-fix'
FIXTURE = Path(os.environ.get('REVIEW11_PUBLIC_FIXTURE', str(DEFAULT_FIXTURE)))
DEFAULT_REPO = next((parent for parent in HERE.parents if (parent / 'deliverables').is_dir()), Path('C:/Users/pp/Documents/Codex/ido-claude-full-20261013'))
REPO = Path(os.environ.get('REVIEW11_TEST_REPO', str(DEFAULT_REPO)))
ARCHIVE = REPO / 'deliverables/creation-review11-release-20261022-live-controller-v1/creation-review11-live-controller-v1.json.gz'


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def old_entry():
    value = json.loads(gzip.decompress(ARCHIVE.read_bytes()))
    raw = base64.b64decode(value['run.py'], validate=True)
    assert len(raw) == 1047342
    assert hashlib.sha256(raw).hexdigest() == '9d9a38c7350fc28ee378454b2e2a648f7b38bb5b89fa9898405680a287ce24ec'
    module = types.ModuleType('actual_original_entry')
    module.__file__ = '/sealed-original-entry.py'
    exec(compile(raw, module.__file__, 'exec'), module.__dict__)
    return raw, module


class EntryWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw, cls.old = old_entry()
        cls.sources = cls.old.payload()

    def test_actual_committed_payload_and_every_module_compile_load(self):
        self.assertEqual(self.old.PACK['toolCommit'], '6bec579a3f0ebb09450847bf64748338dd6d170f')
        self.assertEqual(len(self.sources), 26)
        modules = {key: self.old.load(key, self.sources[name]) for key, name in self.old.NAMES.items()
                   if key not in ('backup', 'preview')}
        self.assertEqual(set(modules), {'journal', 'actions', 'boundary', 'lifecycle', 'observation',
            'runtime', 'host', 'controller', 'v4', 'live_binding'})
        self.assertTrue(callable(modules['controller'].checked_scan))
        v4_sources, _, _ = modules['observation'].load_v4(self.sources[self.old.NAMES['v4']])
        self.assertIn('base-v2.py', v4_sources)

    def exercise_entry(self, run_exception=None):
        entry = load(RECOVERY / 'recover-entry-template.py', 'recovery_entry_test')
        events, captured = [], {}
        implementation_raw = (RECOVERY / 'recover-previous.py').read_bytes()
        entry.PACK = {'format': 'ido-review11-previous-recovery-v1', 'toolCommit': 'a' * 40,
            'files': {'previous-runtime-recovery.py': {'bytes': len(implementation_raw),
                'sha256': entry.sha(implementation_raw), 'data': base64.b64encode(implementation_raw).decode()}}}
        new_entry = b'independent-new-recovery-entry-test'
        actual_load = entry.load

        class Lease:
            def __init__(self, common):
                self.C = common
                self.progress = object()
                captured['lease'] = self
                events.append('lease-open')
            def recheck(self): return True
            def close(self): events.append('lease-close')

        def prepared(common, runtime):
            events.append('published-runtime-reader')
            self.assertIs(common, captured['lease'].C)
            self.assertEqual(runtime.PINS['before']['templateSha256'],
                'bdef42c9662ff672a778abe4946ff25aa9f1a5fe4f30012e078b40da5d8be6e6')
            public = {name: (REPO / 'ops/mobile-candidate' / name.removeprefix('runtime/')).read_bytes()
                      for name in ('runtime/linux-docker.py', 'runtime/linux-runtime.py', 'runtime/linux-runtime-template.json')}
            value = types.SimpleNamespace(parent_files=public, expected_files=public, recheck=lambda: True)
            captured['prepared'] = value
            return value

        def host_factory(base):
            self.assertTrue(hasattr(base, 'Switch'))
            def construct(common, prepared_value, libraries, lease):
                self.assertIs(lease, captured['lease'])
                self.assertIs(prepared_value, captured['prepared'])
                self.assertEqual(len(libraries), 12)
                host = types.SimpleNamespace(C=common, prepared=prepared_value, shared_lease=lease,
                    folder=Path(entry.PRIVATE) / 'creation-review11-switch-20261022-v1',
                    lease=lease.recheck)
                captured['host'] = host
                events.append('host-constructed')
                return host
            return construct

        def loader(name, raw, path):
            module = actual_load(name, raw, path)
            if name == 'review11_original_entry_for_recovery':
                actual_old_load = module.load
                def original_loader(key, data, path=None):
                    result = actual_old_load(key, data, path)
                    events.append('loaded:' + key)
                    if key == 'host':
                        result.target = lambda: events.append('fixed-host-check')
                        result.DeploymentLease = Lease
                        result.host_class = host_factory
                    if key == 'common':
                        result.read = lambda *args, **kwargs: self.sources['deployment-common.py']
                    return result
                module.load = original_loader
                module.DailyFiles = prepared
            if name == 'review11_previous_recovery':
                original = module.RecoveryOnly
                class Probe(original):
                    def __init__(this, host, modules, v4, old_raw, recovery_raw):
                        super().__init__(host, modules, v4, old_raw, recovery_raw)
                        self.assertIs(host.shared_lease, captured['lease'])
                        self.assertEqual(old_raw, self.raw)
                        self.assertEqual(recovery_raw, new_entry)
                        self.assertEqual(host.controller_entry, old_raw)
                        self.assertEqual(this.root, Path(entry.PRIVATE) / 'creation-review11-recover-previous-20261022-v1')
                        self.assertIs(host.runtime_component, modules['runtime'])
                        self.assertIs(type(host.db), modules['live_binding'].StrictDatabaseBinding)
                        captured['recovery'] = this
                        events.append('recovery-constructed')
                    def run(this):
                        events.append('recovery-run')
                        if run_exception:
                            raise run_exception
                        return {'status': 'previous-runtime-restored', 'rolloutReady': False}
                    def close(this): events.append('recovery-close')
                module.RecoveryOnly = Probe
            return module

        def read(path, limit):
            if str(path) == entry.ORIGINAL_PATH: return self.raw
            self.assertEqual(Path(path), Path(entry.__file__).absolute())
            return new_entry
        with patch.object(entry, 'read_sealed', read), patch.object(entry, 'load', loader), \
             patch.object(sys, 'argv', ['recover.py', 'recover-previous']), contextlib.redirect_stdout(io.StringIO()):
            if run_exception:
                with self.assertRaises(type(run_exception)): entry.main()
            else:
                self.assertEqual(entry.main(), 0)
        self.assertEqual(events[-2:], ['recovery-close', 'lease-close'])
        self.assertLess(events.index('lease-open'), events.index('published-runtime-reader'))
        self.assertLess(events.index('host-constructed'), events.index('recovery-constructed'))
        self.assertIn('loaded:journal', events)
        self.assertIn('loaded:controller', events)
        self.assertEqual(captured['host'].folder, Path(entry.PRIVATE) / 'creation-review11-switch-20261022-v1')
        return captured

    def test_new_entry_loads_real_original_pack_module_keys_and_constructor(self):
        self.exercise_entry()

    def test_interruption_closes_recovery_before_shared_lease(self):
        self.exercise_entry(KeyboardInterrupt('private text'))

    def test_constructor_rejects_entry_folder_v4_and_module_mismatch(self):
        R = load(RECOVERY / 'recover-previous.py', 'recovery_constructor')
        modules = {key: self.old.load(key, self.sources[name]) for key, name in self.old.NAMES.items()
                   if key not in ('backup', 'preview')}
        v4 = self.sources[self.old.NAMES['v4']]
        def host():
            return types.SimpleNamespace(C=types.SimpleNamespace(PRIVATE=Path(R.PRIVATE)), folder=R.ORIGINAL,
                controller_entry=self.raw, controller_entry_sha256=R.sha(self.raw))
        R.RecoveryOnly(host(), modules, v4, self.raw, b'new-entry')
        for key in ('controller', 'journal', 'observation'):
            with self.subTest(missing=key), self.assertRaises(R.RecoveryRefused):
                R.RecoveryOnly(host(), {k: v for k, v in modules.items() if k != key}, v4, self.raw, b'new-entry')
        changed = host(); changed.controller_entry = b'new-entry'; changed.controller_entry_sha256 = R.sha(b'new-entry')
        with self.assertRaises(R.RecoveryRefused): R.RecoveryOnly(changed, modules, v4, self.raw, b'new-entry')
        changed = host(); changed.folder = R.RECOVERY
        with self.assertRaises(R.RecoveryRefused): R.RecoveryOnly(changed, modules, v4, self.raw, b'new-entry')
        with self.assertRaises(R.RecoveryRefused): R.RecoveryOnly(host(), modules, v4 + b'\n', self.raw, b'new-entry')

    def test_recovery_runtime_uses_real_published_launcher_and_boundary(self):
        R = load(RECOVERY / 'recover-previous.py', 'recovery_boundary_wiring')
        F = load(FIXTURE / 'launcher_wiring_fixture.py', 'public_launcher_fixture')
        files, pins = F.public_files()
        B = self.old.load('boundary', self.sources[self.old.NAMES['boundary']])
        obj = R.RecoveryOnly.__new__(R.RecoveryOnly)
        obj.host = types.SimpleNamespace(prepared=types.SimpleNamespace(parent_files=files))
        obj.m = {'boundary': B}
        plan = {'parentTemplateSha256': pins['templateSha256'], 'scopeSha256': '3' * 64, 'executionId': '4' * 32}
        runtime = obj._runtime(plan)
        self.assertEqual(runtime.execution_id, plan['executionId'])
        self.assertEqual(runtime.launcher_path, R.BEFORE + '/release/' + R.ID + '/service-start.sh')
        bad = dict(files); bad['runtime-public/service-start.sh'] = bad.pop('release/' + R.ID + '/service-start.sh')
        obj.host.prepared.parent_files = bad
        with self.assertRaises((KeyError, R.RecoveryRefused)): obj._runtime(plan)

    @unittest.skipUnless(sys.platform == 'linux', 'real pipe/selectors behavior')
    def test_absent_new_retention_accepts_sparse_state_but_rejects_assets_and_active_pids(self):
        R = load(RECOVERY / 'recover-previous.py', 'recovery_sparse_retention')
        T = self.old.load('runtime', self.sources[self.old.NAMES['runtime']])
        with tempfile.TemporaryDirectory(prefix='retention-shape-', dir='/var/lib' if sys.platform == 'linux' else None) as td:
            private = Path(td); folder = private / 'original'; folder.mkdir()
            units = private / 'units'; units.mkdir(); T.UNIT_ROOT = units
            common = types.SimpleNamespace(PRIVATE=private, directory=lambda path: path.is_dir())
            obj = R.RecoveryOnly.__new__(R.RecoveryOnly)
            obj.m, obj.original_entry = {'runtime': T}, self.raw
            obj.host = types.SimpleNamespace(C=common, folder=folder, controller_entry_sha256=R.sha(self.raw))
            calls = []
            state = dict(LoadState='not-found', UnitFileState='', ActiveState='inactive', SubState='dead',
                         FragmentPath='', DropInPaths='', NeedDaemonReload='no')
            original_popen = subprocess.Popen
            def command(args, **kwargs):
                calls.append(args)
                self.assertEqual(args[:2], ['/usr/bin/systemctl', 'show'])
                raw = ('\n'.join(k + '=' + v for k, v in state.items()) + '\n').encode()
                return original_popen([sys.executable, '-c', 'import sys;sys.stdout.buffer.write(' + repr(raw) + ');sys.exit(4)'], **kwargs)
            obj.host.lease = lambda: True
            with patch.object(R.subprocess, 'Popen', command):
                self.assertTrue(obj._new_retention_absent())
                self.assertEqual(len(calls), 2)
                for path in (folder / 'maintenance.py', units / (T.RETENTION + '.service'), units / (T.RETENTION + '.timer')):
                    path.write_bytes(b'not allowed for this pre-install incident')
                    before = len(calls)
                    with self.subTest(asset=path.name), self.assertRaises(R.RecoveryRefused): obj._new_retention_absent()
                    self.assertEqual(len(calls), before)
                    path.unlink()
                for key, value in (('MainPID', '123'), ('ControlPID', '123'), ('UnknownField', 'x'), ('LoadState', 'loaded')):
                    old_value = state.get(key); state[key] = value
                    with self.subTest(field=key), self.assertRaises(R.RecoveryRefused): obj._new_retention_absent()
                    if old_value is None: del state[key]
                    else: state[key] = old_value

    @unittest.skipUnless(sys.platform == 'linux', 'real bounded subprocess pipe')
    def test_absence_probe_exit_and_output_limits_with_real_local_processes(self):
        R = load(RECOVERY / 'recover-previous.py', 'recovery_absent_exit_status')
        raw = b'LoadState=not-found\nUnitFileState=\nActiveState=inactive\nSubState=dead\nFragmentPath=\nDropInPaths=\nNeedDaemonReload=no\n'
        original_popen = subprocess.Popen
        for code, output, accepted in ((0, raw, True), (4, raw, True), (2, raw, False),
            (4, raw + b'LoadState=not-found\n', False), (4, b'x' * 16385, False)):
            processes = []
            def popen(args, **kwargs):
                self.assertEqual(args[:3], ['/usr/bin/systemctl', 'show', 'ido-creation-review11-retention-' + R.ID + '.service'])
                self.assertEqual(kwargs['stderr'], subprocess.DEVNULL)
                proc = original_popen([sys.executable, '-c', 'import sys;sys.stdout.buffer.write(' + repr(output) + ');sys.exit(' + str(code) + ')'], **kwargs)
                processes.append(proc); return proc
            with self.subTest(code=code, bytes=len(output)), patch.object(R.subprocess, 'Popen', popen):
                if accepted:
                    value = R.absent_unit_probe('ido-creation-review11-retention-' + R.ID, 'service', lambda: True)
                    self.assertNotIn('MainPID', value)
                else:
                    with self.assertRaises(R.RecoveryRefused):
                        R.absent_unit_probe('ido-creation-review11-retention-' + R.ID, 'service', lambda: True)
            self.assertEqual(len(processes), 1)
            self.assertIsNotNone(processes[0].poll())
            self.assertTrue(processes[0].stdout.closed)

    def test_original_host_command_rejects_not_found_exit_four_before_state_parser(self):
        H = self.old.load('host', self.sources[self.old.NAMES['host']])
        C = self.old.load('common', self.sources['deployment-common.py'])
        T = self.old.load('runtime', self.sources[self.old.NAMES['runtime']])
        Host = H.host_class(types.SimpleNamespace(Switch=object))
        host = Host.__new__(Host); host.C = C; host.lease = lambda: True
        args = ('show', T.RETENTION + '.service', '--all', '--no-pager', '--property=LoadState,ActiveState,SubState')
        expected = ['/usr/bin/systemctl', *args]
        raw = b'LoadState=not-found\nActiveState=inactive\nSubState=dead\n'
        def process(actual, **kwargs):
            self.assertEqual(actual, expected)
            self.assertEqual(kwargs['env'], C.ENV)
            return subprocess.CompletedProcess(actual, 4, raw)
        with patch.object(C.subprocess, 'run', process), self.assertRaisesRegex(Exception, 'AI_DEPLOY_COMMAND_FAILED'):
            host.systemctl(*args)


@unittest.skipUnless(sys.platform == 'linux', 'real POSIX journals require Linux')
class PreviousStartIntegration(unittest.TestCase):
    def setUp(self):
        raw, old = old_entry()
        sources = old.payload()
        self.R = load(RECOVERY / 'recover-previous.py', 'recovery_previous_start')
        self.J = old.load('journal', sources[old.NAMES['journal']])
        self.A = old.load('actions', sources[old.NAMES['actions']])
        self.T = old.load('runtime', sources[old.NAMES['runtime']])
        self.H = old.load('host', sources[old.NAMES['host']])
        self.temp = tempfile.TemporaryDirectory(prefix='recovery-wiring-', dir='/var/lib')
        root = Path(self.temp.name); root.chmod(0o700)
        (root / 'journal').mkdir(mode=0o700); (root / 'journal-actions').mkdir(mode=0o700)
        self.plan = dict(executionId='a' * 32, leaseId='b' * 32, windowId='c' * 32, stopClaimId='d' * 32,
            scopeSha256='e' * 64, parentTemplateSha256=self.T.PINS['before']['templateSha256'],
            deadlineMonotonicNs=time.monotonic_ns() + 60_000_000_000)
        self.journal = self.J.ReleaseJournal(str(root / 'journal'), self.J.Binding(**self.R.plan_binding(self.plan)))
        self.journal.persist_intent(); self.journal.consume_stop_claim()
        self.actions = self.A.DurableActionLog(self.journal, self.J, lambda: True)
        self.events, self.running, self.fail_start, self.lease_held = [], False, False, True
        state = {'runtimeTemplateSha256': self.T.PINS['before']['templateSha256'],
            'resources': {'container': {'api': '1' * 64, 'agent': '2' * 64}}}
        def inspect(kind, identifier):
            if kind == 'image': return {'Id': identifier}
            image = self.T.PINS['before']['apiImage' if identifier == '1' * 64 else 'agentImage']
            return {'Id': identifier, 'Image': image, 'State': {'Running': self.running, 'Restarting': False, 'OOMKilled': False}}
        def systemctl(*args, **kwargs):
            self.events.append(args)
            if args[0] == 'show': return b'inactive\n'
            if args[:2] == ('start', self.T.MAIN):
                if self.fail_start: raise TimeoutError('private-command-output')
                self.running = True
                return b''
            self.fail('unexpected systemd command: ' + repr(args))
        # Real Host.guard and runtime.verify_artifacts; only host external IO is synthetic.
        Host = self.H.host_class(types.SimpleNamespace(Switch=object))
        self.host = Host.__new__(Host)
        def lease():
            self.H.require(self.lease_held, 'LEASE_LOST')
            return True
        self.host.lease = lease
        self.host.actions = self.host.actionlog = self.actions
        self.host.cleanup_mode = False; self.host.deadline_ns = self.plan['deadlineMonotonicNs']
        self.host._last_clock = time.monotonic_ns()
        self.host.execution_id = self.plan['executionId']
        self.host.selected = lambda: 'before'
        self.host.binding = types.SimpleNamespace(verify_effective_units=lambda key: key == 'before')
        self.host.health = types.SimpleNamespace(verify_ready=lambda key, admission: key == 'before' and not admission and self.running)
        self.host.reader = types.SimpleNamespace(read=lambda: copy.deepcopy(state))
        self.host.C = types.SimpleNamespace(inspect=inspect)
        self.host.web_health = lambda key: self.running and key == 'before'
        self.host.systemctl = systemctl
        self.host.verify_startup_tls = lambda: True
        self.host.select = lambda *a, **kw: self.fail('already-selected previous must not mutate selection')
        self.obj = self.R.RecoveryOnly.__new__(self.R.RecoveryOnly)
        self.obj.host, self.obj.m, self.obj.actions = self.host, {'runtime': self.T}, self.actions
        self.obj.plan = self.obj.active_plan = self.plan
        self.obj._guard = lambda: self.host.guard()
        self.obj._fresh_guard = lambda: self.host.guard('start') and not self.running

    def tearDown(self):
        self.actions.close(); self.journal.close(); self.temp.cleanup()

    def test_already_selected_old_starts_once_with_real_actions_and_host_guard(self):
        self.obj._start_previous()
        state = self.actions.read_state()
        self.assertEqual(state['actions'], ['recovery-select', 'recovery-start'])
        self.assertIsNone(state['pending'])
        self.assertFalse(state['uncertain'])
        self.assertEqual(sum(event[0] == 'start' for event in self.events), 1)
        self.assertTrue(self.T.verify_artifacts(self.host, 'before', False))
        with self.assertRaises(BaseException): self.obj._start_previous()
        self.assertEqual(sum(event[0] == 'start' for event in self.events), 1)

    def test_unknown_start_keeps_real_claim_pending_and_never_retries(self):
        self.fail_start = True
        with self.assertRaises(TimeoutError): self.obj._start_previous()
        self.assertEqual(self.actions.read_state()['pending'], 'recovery-start')
        with self.assertRaises(BaseException): self.obj._start_previous()
        self.assertEqual(sum(event[0] == 'start' for event in self.events), 1)

    def test_real_host_deadline_or_lost_shared_lease_blocks_before_claim(self):
        for condition in ('deadline', 'lease'):
            with self.subTest(condition=condition):
                self.host.deadline_ns = 0 if condition == 'deadline' else self.plan['deadlineMonotonicNs']
                self.lease_held = condition != 'lease'
                with self.assertRaises(self.H.HostRefused): self.obj._start_previous()
                self.assertEqual(self.actions.read_state()['actions'], [])
        self.assertFalse(self.events)


@unittest.skipUnless(sys.platform == 'linux', 'real POSIX end-to-end orchestration')
class FullRecoveryIntegration(unittest.TestCase):
    def test_original_controller_incident_to_recovery_with_real_persistence_runtime_and_lifecycle(self):
        self.full_run()

    def test_full_chain_unknown_old_start_uses_separate_stop_claim_without_replay(self):
        self.full_run('start-unknown')

    def test_full_chain_open_gate_unknown_closes_and_stops_once(self):
        self.full_run('open-unknown')

    def test_full_chain_transient_old_timer_job_settles_without_second_enable(self):
        self.full_run('timer-transient')

    def test_full_chain_source_guard_failure_after_start_still_claims_stop_only(self):
        self.full_run('source-drift')

    def full_run(self, fault=None):
        raw, old = old_entry(); sources = old.payload()
        m = {key: old.load(key, sources[old.NAMES[key]]) for key in
             ('journal', 'actions', 'boundary', 'lifecycle', 'runtime', 'host', 'controller', 'observation')}
        R = load(RECOVERY / 'recover-previous.py', 'full_recovery')
        T, H, B, L, Ctl = (m[key] for key in ('runtime', 'host', 'boundary', 'lifecycle', 'controller'))
        F = load(FIXTURE / 'launcher_wiring_fixture.py', 'full_public_launcher')
        files, public_pins = F.public_files()
        default_support = REPO / 'ops/creation-review11-release-20261021'
        if not (default_support / 'test_review11_database_containment.py').is_file():
            default_support = HERE.parent / 'release11-host-adapter'
        support = Path(os.environ.get('REVIEW11_TEST_SUPPORT', str(default_support)))
        BF = load(support / 'test_review11_database_containment.py', 'full_boundary_fixture')
        with tempfile.TemporaryDirectory(prefix='recovery-full-', dir='/var/lib') as td:
            private = Path(td); private.chmod(0o700)
            R.PRIVATE, R.ORIGINAL, R.RECOVERY = str(private), private / 'original', private / 'recovery'
            os.mkdir(private / 'units', 0o755); T.UNIT_ROOT = private / 'units'
            C = old.load('common', sources['deployment-common.py']); C.PRIVATE = private
            Host = H.host_class(types.SimpleNamespace(Switch=object))
            h = Host.__new__(Host)
            h.C, h.folder = C, R.ORIGINAL
            h.prepared = types.SimpleNamespace(parent_files=files, expected_files={}, recheck=lambda: True)
            h.controller_entry, h.controller_entry_sha256, h.runtime_component = raw, R.sha(raw), T
            h.actions = h.actionlog = None; h.cleanup_mode = False; h.deadline_ns = None
            h._last_clock = time.monotonic_ns(); h.lease = lambda: True
            h.verify_delivery = lambda staged=True: True
            h.verify_release_inputs = h.verify_startup_tls = h.preflight_credentials = lambda: True
            current = dict(running=True, admission=True, old_timer=True, old_job_reads=0)
            events, containers, volumes, images = [], {}, {}, {}
            identities = {'app-db': {'database': 'ido_mobile_candidate_' + R.ID,
                'systemIdentifier': '7683155203019587622', 'databaseOid': '16384'},
                'identity-db': {'database': 'keycloak', 'systemIdentifier': '7683155203019587000', 'databaseOid': '16385'}}
            state = {'runtimeTemplateSha256': T.PINS['before']['templateSha256'], 'status': 'stopped', 'pending': None,
                'resources': {'container': {'api': '1' * 64, 'agent': '2' * 64,
                    'app-db': '3' * 64, 'identity-db': '4' * 64}, 'volume': {}, 'network': {}}}
            h.reader = types.SimpleNamespace(read=lambda: copy.deepcopy(state))
            h.selected = lambda: 'before'; h.select = lambda *a, **kw: self.fail('selection mutation forbidden')
            h.binding = types.SimpleNamespace(verify_effective_units=lambda key: key == 'before')
            h.health = types.SimpleNamespace(
                verify_ready=lambda key, opened: key == 'before' and current['running'] and current['admission'] == opened,
                verify_all_stopped=lambda: not current['running'] and not current['admission'])
            h.web_health = lambda key: key == 'before' and current['running']
            h.capture_database_identities = lambda: copy.deepcopy(identities)
            h.verify_retention = lambda stopped=False: current['old_timer'] is not stopped
            def closed(): current['admission'] = False; return True
            def stop_timer(): current['old_timer'] = False; return True
            def stopped():
                H.require(not current['running'] and not current['admission'] and not current['old_timer'], 'STOPPED')
                return True
            def stop_runtime(): current['running'] = False; return stopped()
            h.close_gates = h.emergency_close = closed
            h.stop_retention = stop_timer; h.stop_runtime = stop_runtime; h.stopped = stopped
            def emergency(): stop_timer(); return stop_runtime()
            h.emergency_stop = emergency
            h._emergency_runtime_binding = lambda: True
            h._emergency_retention_binding = lambda: {(name, kind): dict(ActiveState='inactive', MainPID='0', ControlPID='0')
                for name in ('old', 'new') for kind in ('timer', 'service')}
            h.gates = {key: types.SimpleNamespace(verify=lambda: current['admission'] if key == 'before' else False)
                       for key in ('before', 'after')}
            # Explicit external filesystem boundary for the gate; real Host.open_entry is used below.
            gate_root = private / 'gate'; gate_root.mkdir(mode=0o755)
            h.gates['before'] = types.SimpleNamespace(DIRECTORY=gate_root, RECORD=b'{"open":true}',
                verify=lambda: current['admission'])
            write_new = C.write_new
            def write(path, content, mode):
                write_new(path, content, mode)
                if Path(path) == gate_root / 'open.json':
                    current['admission'] = True
                    if fault == 'open-unknown': raise TimeoutError('private gate result')
            C.write_new = write
            def systemctl(*args, **kwargs):
                events.append(args)
                if args == ('disable', T.PREVIOUS_RETENTION + '.timer'):
                    current['old_timer'] = False
                    return b''
                if args == ('stop', T.PREVIOUS_RETENTION + '.timer'):
                    current['old_timer'] = False
                    return b''
                if args == ('stop', T.PREVIOUS_RETENTION + '.service'):
                    current['old_job_reads'] = 0
                    return b''
                if args == ('stop', *T.UNITS):
                    current['running'] = False
                    return b''
                if args[0] == 'start':
                    self.assertEqual(args[1], T.MAIN); self.assertFalse(containers)
                    current['running'] = True
                    if fault == 'start-unknown': raise TimeoutError('private start result')
                    if fault == 'source-drift':
                        def changed(*a, **kw): raise ValueError('private source changed')
                        h.verify_delivery = changed
                    return b''
                if args[:2] == ('enable', '--now'):
                    self.assertEqual(args[2], T.PREVIOUS_RETENTION + '.timer')
                    current['old_timer'] = True
                    if fault == 'timer-transient': current['old_job_reads'] = 2
                    return b''
                if args[0] == 'show' and '--value' in args: return b'inactive\n'
                self.assertEqual(args[0], 'show')
                unit = args[1]; wanted = next(x for x in args if x.startswith('--property=')).split('=', 1)[1].split(',')
                previous = unit.startswith(T.PREVIOUS_RETENTION + '.')
                timer = unit.endswith('.timer')
                data = dict(LoadState='loaded' if previous else 'not-found',
                    UnitFileState=('enabled' if current['old_timer'] else 'disabled') if previous and timer else '',
                    ActiveState='active' if previous and timer and current['old_timer'] else 'inactive', SubState='dead',
                    FragmentPath=str(T.UNIT_ROOT / unit) if previous else '', DropInPaths='', NeedDaemonReload='no', MainPID='0', ControlPID='0')
                if previous and not timer and current['old_job_reads']:
                    current['old_job_reads'] -= 1
                    data.update(ActiveState='activating', MainPID='123')
                # Actual unknown-unit service shape need not include service-specific PID fields.
                return ('\n'.join(k + '=' + data[k] for k in wanted
                    if previous or k not in ('MainPID', 'ControlPID')) + '\n').encode()
            h.systemctl = systemctl
            def inspect(kind, identifier):
                if kind == 'image': return {'Id': identifier}
                name = 'apiImage' if identifier == '1' * 64 else 'agentImage'
                return {'Id': identifier, 'Image': T.PINS['before'][name],
                    'State': {'Running': current['running'], 'Restarting': False, 'OOMKilled': False}}
            C.inspect = inspect
            h.db = types.SimpleNamespace(binding_role=lambda before, role: (before['resources']['container'][role], role))
            def credentials():
                return types.SimpleNamespace(execution_id=h.execution_id,
                    frame=lambda role: bytearray(b'a' * 64 + b'\n'), close=lambda: None)
            h.credentials = credentials
            def stage(host, prepared):
                T._claim(host, 'candidate-stage'); return T._record(host, 'candidate-stage', {'staged': True})
            original_stage = T.stage; T.stage = stage
            m['backup'] = types.SimpleNamespace(preflight_backup_dependencies=lambda lease: lease())
            m['v4'] = types.SimpleNamespace()
            forward = Ctl.Controller(h, m, sources[old.NAMES['v4']], raw)
            forward._live = lambda: {'public': 'live fixture, not production proof'}
            result = forward.run(); forward.close(); T.stage = original_stage
            self.assertEqual(result['failedPhase'], 'maintenance-takeover', result)
            self.assertEqual(result['recovery']['status'], 'closed-stopped-recovery-required', result)
            self.assertEqual(set(p.name for p in R.ORIGINAL.iterdir()), R.ORIGINAL_NAMES)
            evidence = R.IncidentEvidence(C, h.lease, R.sha(raw), T.PINS)
            self.assertFalse(evidence.summary['databaseMutationClaimed'])
            # Real boundary/lifecycle, with generated inspect metadata and recording Docker IO.
            template_container = copy.deepcopy(next(iter(BF.Fixture().containers.values())))
            created_templates = {}
            def runtime(plan):
                value = B.FixedRuntime.from_bytes(files['runtime/linux-runtime-template.json'], public_pins['templateSha256'],
                    files['release/' + R.ID + '/service-start.sh'], R.sha(files['release/' + R.ID + '/service-start.sh']),
                    R.BEFORE + '/release/' + R.ID + '/service-start.sh', plan['scopeSha256'], plan['executionId'])
                for role in R.ROLES:
                    spec = value.role(role); cid = ('a' if role == 'app-db' else 'b') * 64
                    point = '/var/lib/docker/volumes/' + spec.volume + '/_data'
                    volumes[spec.volume] = {'Name': spec.volume, 'Driver': 'local', 'Scope': 'local', 'Options': None,
                        'Labels': dict(spec.volume_labels), 'Mountpoint': point}
                    images[spec.image] = {'Id': spec.image, 'Os': 'linux', 'Architecture': 'amd64',
                        'Config': {'Env': ['PATH=/usr/local/bin:/usr/bin', 'PGDATA=/var/lib/postgresql/data'], 'Labels': {'image-source': 'fixed-image'}}}
                    row = copy.deepcopy(template_container)
                    row.update(Id=cid, Name='/' + value.container_name(role), Image=spec.image)
                    row['Config'].update(Labels={'image-source': 'fixed-image', 'io.ido.review11-maintenance': value.execution_id,
                        'io.ido.review11-maintenance.scope': value.scope_sha256, 'io.ido.review11-maintenance.role': role},
                        Env=['PATH=/usr/local/bin:/usr/bin', 'PGDATA=/var/lib/postgresql/data', *[k + '=' + v for k, v in spec.environment]],
                        Cmd=['/candidate-start.sh', role])
                    row['Mounts'][0]['Source'] = value.launcher_path
                    row['Mounts'][1].update(Name=spec.volume, Source=point)
                    created_templates[role] = row
                return value
            def readonly(args):
                if args[1] == 'inspect':
                    return B.canonical([copy.deepcopy({'container': containers, 'volume': volumes, 'image': images}[args[0]][args[2]])])
                self.assertEqual(args[:4], ['container', 'ls', '-aq', '--no-trunc'])
                ids = set(containers)
                if len(args) == 6:
                    volume = args[5].removeprefix('volume=')
                    ids = {cid for cid in ids if containers[cid]['Mounts'][1]['Name'] == volume}
                return '\n'.join(sorted(ids)).encode()
            class Docker:
                def __init__(this, rt): this.runtime = rt
                def create(this, role):
                    row = copy.deepcopy(created_templates[role]); row['State'].update(Status='created', Running=False)
                    containers[row['Id']] = row; return row['Id']
                def start(this, role, cid, frame): containers[cid]['State'].update(Status='running', Running=True); return True
                def ready(this, role, cid): return True
                def stop(this, role, cid): containers[cid]['State'].update(Status='exited', Running=False); return True
                def remove(this, role, cid): del containers[cid]; return True
                def close_clients(this): return True
            def identity_query(args, sql, **kwargs):
                self.assertEqual(sql, R.IDENTITY_SQL)
                role = 'app-db' if args[4] == 'a' * 64 else 'identity-db'
                return R.canonical(identities[role])
            C.docker = identity_query
            recovery = R.RecoveryOnly(h, m, sources[old.NAMES['v4']], raw, b'local-test-recovery-entry')
            recovery._runtime = runtime  # Explicit published-template fixture; no private deployed runtime accessed.
            snapshots = []
            class Snapshot:
                def __init__(this): snapshots.append(this); this.verified = False
                def __enter__(this): return this
                def __exit__(this, *args): pass
                def verify(this): this.verified = True
            class ObservationIO:
                # Only SQL/model-worker transport is synthetic. RecoveryOnly._scan,
                # real ObservationContext and original checked_scan stay active.
                def __init__(this, sealed, boundary, owned, snapshot, context, guard, stopped_template_sha256):
                    this.owned, this.context, this.guard = owned, context, guard
                    this.template = stopped_template_sha256
                    self.assertEqual(sealed, sources[old.NAMES['v4']])
                def observe(this):
                    self.assertTrue(this.owned.recheck()); self.assertTrue(this.guard(this.context))
                    value = dict(sourceCommit=R.SOURCE, blockerCodes=[], blockingCountsPresent=False, databaseWrites=0,
                        rawDatabaseRowsEmitted=False, processScan=dict(incompatibleRows=0, unknownRows=0,
                            processBlockersPresent=False, suppliedRowCountsAccounted=True),
                        transactionCounts=dict(activeClients=0, idleInTransaction=0, idleInTransactionAborted=0, preparedTransactions=0),
                        activityCounts=dict(jobs=0, pendingPayments=2), paymentCounts=dict(pending=2, matchesPriorExpiryFilter=2),
                        remainingPending=0, ledger=dict(matched=True), catalogs={k: dict(matched=True) for k in ('recommendation', 'viewingHistory')},
                        fullDatabaseIntegrityAudited=False, referenceIntegrityVerified=False, sharedDtoCompatibilityVerified=False,
                        status='creation-review11-maintenance-process-observed', maintenanceBindingVerifiedBeforeAndAfter=True,
                        collectorSha256=R.V4_SHA, executionId=this.context.execution_id, leaseId=this.context.lease_id,
                        windowId=this.context.window_id, scopeSha256=this.context.scope_sha256,
                        requestNonce=this.context.request_nonce, stoppedTemplateSha256=this.template)
                    for name in ('processDatabaseEnumerationVerified', 'processNecessaryCatalogVerified', 'processModuleSourcesVerified',
                        'allProcessStatusesIncluded', 'databaseSnapshotCoversProcessInputs', 'addedProcessScopeCompleteAtSnapshot',
                        'addedProcessRollbackCompatibleOnlyAtSnapshot', 'fileAndDatabaseBindingsRecheckedAfterClassification'):
                        value[name] = True
                    return value
            m['v4'].PACK = {}
            m['v4'].configure = lambda pack: {'Snapshot': Snapshot}
            with patch.object(B, 'DockerReadOnly', lambda: readonly), patch.object(L, 'DockerLifecycle', Docker), \
                 patch.object(T, '_verify_old_retention', lambda host: True), \
                 patch.object(m['observation'], 'MaintenanceObservation', ObservationIO), \
                 patch.object(R, 'absent_unit_probe', lambda name, kind, lease: {'LoadState': 'not-found'} if lease() is True else self.fail('lease')):
                try:
                    output = recovery.run()
                    if fault in ('start-unknown', 'open-unknown', 'source-drift'):
                        self.assertEqual(output['status'], 'recovery-required', output)
                        self.assertTrue(output['writersCurrentlyStoppedVerified'], output)
                        self.assertFalse(current['running'] or current['admission'] or current['old_timer'])
                        self.assertEqual(sum(row[0] == 'start' for row in events), 1)
                        self.assertEqual([row for row in events if row[0] in ('disable', 'stop')], [
                            ('disable', T.PREVIOUS_RETENTION + '.timer'),
                            ('stop', T.PREVIOUS_RETENTION + '.timer'),
                            ('stop', T.PREVIOUS_RETENTION + '.service'), ('stop', *T.UNITS)])
                        self.assertEqual(recovery.actions.read_state()['actions'], ['emergency-close', 'emergency-stop'])
                        self.assertFalse(containers)
                        self.assertNotIn('private', json.dumps(output))
                        return
                    self.assertEqual(output['status'], 'previous-runtime-restored', output)
                    self.assertTrue(current['running'] and current['admission'] and current['old_timer'])
                    self.assertFalse(containers)
                    self.assertEqual(len(volumes), 2)
                    self.assertEqual(sum(row[0] == 'start' for row in events), 1)
                    self.assertEqual(sum(row[:2] == ('enable', '--now') for row in events), 1)
                    self.assertEqual(len(snapshots), 1)
                    self.assertTrue(snapshots[0].verified)
                    state_log = recovery.actions.read_state()
                    self.assertEqual(len(state_log['actions']), 12)
                    self.assertIsNone(state_log['pending'])
                    self.assertTrue(evidence.recheck())
                    self.assertTrue((R.RECOVERY / 'database-returned.json').is_file())
                    self.assertTrue((R.RECOVERY / 'recovery-receipt.json').is_file())
                finally:
                    recovery.close()


if __name__ == '__main__':
    unittest.main(verbosity=2)
