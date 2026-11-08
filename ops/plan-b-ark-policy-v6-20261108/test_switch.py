"""Local tests for the plan B switch (no host). Run:
  <engine-venv python> -I ops/plan-b-ark-policy-v6-20261108/test_switch.py RECOVERY_V5_ARCHIVE LIVE_REVIEW32_COPY
1. Derivation: review33 v6 reproduces the live pins; v7 differs only in the two Agent variables; the engine (when
   importable) computes the pinned v3/v6/plan digests from the live configuration; the sealed export compiles.
2. Control flow with a fake Host and a fake database: success order; every failure branch (before the stop, before and
   after the commit, lost acknowledgement, reverse refused, window expired); preflight refusals change nothing.
"""
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import types

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
import transition as T  # noqa: E402

spec = importlib.util.spec_from_file_location('prepare_switch', HERE / 'prepare-switch.py'); P = importlib.util.module_from_spec(spec); spec.loader.exec_module(P)
failures = []


def check(name, ok):
    print(('PASS ' if ok else 'FAIL ') + name); ok or failures.append(name)


def sha(raw): return hashlib.sha256(raw).hexdigest()


def test_derivation(archive, live32):
    recovery = P.recovery_script(archive)
    X, R, U, files, D1, Dv6, Dv7, e6, e7, v7, plan, manifest = P.local_derivation((HERE / 'switch.py').read_bytes(), recovery, live32)
    check('v6 reproduces the live pins', sha(e6['ai-deployment-manifest.json']) == X.V6['manifest'] and sha(e6['runtime/linux-runtime-template.json']) == X.V6['template'])
    live6 = ROOT / '.tmp/live-runtime/live-review33-v6'
    if live6.is_dir():
        check('v6 equals the copied live v6 tree byte for byte', all((live6 / n).read_bytes() == b for n, b in e6.items()))
    t7 = json.loads(e7['runtime/linux-runtime-template.json'])['compose']['services']['agent']['environment']
    check('v7 Agent variables', {k: t7.get(k) for k in X.AGENT_V7} == X.AGENT_V7 and t7['DIRECT_ARK_IMAGE_MODEL'] == 'doubao-seedream-5-0-pro-260628')
    check('v7 pins', v7 == dict(manifest=sha(e7['ai-deployment-manifest.json']), template=sha(e7['runtime/linux-runtime-template.json'])))
    check('v7 Agent bind mounts point at v7', all(v['source'].startswith(X.V7_ROOT + '/') for v in json.loads(e7['runtime/linux-runtime-template.json'])['compose']['services']['agent']['volumes']))
    try:
        sys.path.insert(0, str(ROOT / 'ido-ai-engine' / 'backend'))
        from app.models.allowance_plan import parse_manifest, prepare_allowance
    except ImportError:
        print('SKIP engine digest cross-check (engine dependencies unavailable)')
    else:
        environment = json.loads(e6['runtime/linux-runtime-template.json'])['compose']['services']['agent']['environment']
        configuration = X.ark_configuration(environment)
        old = parse_manifest(X.canonical(X.allowance_manifest(3, X.OLD_ALLOWANCE, configuration)).encode())
        new = prepare_allowance(parse_manifest(X.canonical(X.allowance_manifest(6, X.NEW_ALLOWANCE, configuration)).encode()))
        check('engine: live configuration gives the recorded v3 digest', old.policy_sha256 == X.OLD_POLICY)
        check('engine: v6 digest and plan digest equal the pins', new['policy_sha256'] == X.NEW_POLICY and new['plan_sha256'] == plan and new['manifest'] == manifest)
        # The exact program the host runs inside the Agent image, here against the engine source instead of /app.
        import subprocess
        program = X.POLICY_PROGRAM.replace("sys.path.insert(0,'/app')", 'sys.path.insert(0,' + repr(str(ROOT / 'ido-ai-engine' / 'backend')) + ')')
        old_m = X.canonical(X.allowance_manifest(3, X.OLD_ALLOWANCE, configuration)); new_m = X.allowance_manifest(6, X.NEW_ALLOWANCE, configuration)
        out = subprocess.run([sys.executable, '-I', '-B', '-c', program, old_m, X.canonical(new_m)], capture_output=True, timeout=120)
        X.PLAN_SHA = plan
        try: verified = X.verify_policy(json.loads(out.stdout), new_m) is not None
        except (ValueError, KeyError) as error: print('  got', error, out.stderr[-400:]); verified = False
        check('the in-image policy program verifies against the pins', out.returncode == 0 and verified)
        X.PLAN_SHA = None
    test_restore_patch(X, R, files)
    return X


def test_restore_patch(X, R, files):
    """Codex's restore() with the plan B step: roles are created in the fixture before pg_restore, nothing else changes."""
    raw = files['management/backup-rehearsal.py']
    patched = R.replace_once(raw, X.RESTORE_ANCHOR, X.RESTORE_ROLES + X.RESTORE_ANCHOR)
    check('restore patch: only the role step added', patched.replace(X.RESTORE_ROLES, b'') == raw)
    if 'cryptography' not in sys.modules:   # Only the import is needed: restore() is driven with a stubbed decrypt.
        for name in ('cryptography', 'cryptography.hazmat', 'cryptography.hazmat.primitives', 'cryptography.hazmat.primitives.ciphers',
                     'cryptography.hazmat.primitives.ciphers.aead'):
            sys.modules.setdefault(name, types.ModuleType(name))
        sys.modules['cryptography.hazmat.primitives.ciphers.aead'].AESGCM = None
    B = P.module('patched_backup', patched, '/test/backup.py')
    B.PLAN_B_ROLES = ('ido_display_source_eraser_v1',)
    calls = []
    B.command = lambda args, data=None, timeout=90, limit=0: calls.append((args[6] if args[3] == 'exec' else args[3], data)) or b''
    B.decrypt = lambda *a: b'DUMP'
    B.private_file = B.verify_fixture = lambda *a: None
    B.inspect_container = lambda name: {}
    B.subprocess = types.SimpleNamespace(run=lambda *a, **k: types.SimpleNamespace(returncode=0), DEVNULL=None)
    class Snapshot:
        def __init__(self, *a): pass
        def __enter__(self): return self
        def __exit__(self, *a): pass
    B.Snapshot, B.fingerprint = Snapshot, (lambda snapshot: {'fp': 1})
    with tempfile.TemporaryDirectory() as t:
        result = B.restore(b'x', b'k', b'a', 'app', 'a' * 32, Path(t), verify_upgrade=lambda *a: a[-1])
    steps = [c[0] for c in calls]
    check('restore patch: create, start, CREATE ROLE, pg_restore, rm ' + str(steps), steps == ['create', 'start', 'psql', 'pg_restore', 'rm']
          and calls[2][1] == b'CREATE ROLE "ido_display_source_eraser_v1" NOLOGIN;\n' and calls[3][1] == b'DUMP' and result == {'fp': 1})


def test_export(archive, live32):
    # Seal the working tree's sources exactly as the exporter seals a commit.
    blob = P.blob
    P.blob = lambda commit, name: (ROOT / name).read_bytes()
    try:
        raw, v7, plan, manifest, transition_sha = P.seal('0' * 40, P.recovery_script(archive), live32)
    finally:
        P.blob = blob
    S = P.module('sealed_switch', raw, '/export/sealed.py')
    check('sealed: pins filled', S.V7 == v7 and S.PLAN_SHA == plan and S.SOURCE_COMMIT == '0' * 40 and S.TRANSITION_SHA == transition_sha)
    check('sealed: embedded recovery and transition unpack', sha(S.unpack(S.RECOVERY_ENTRY, S.RECOVERY_SCRIPT_SHA, 'X')) == S.RECOVERY_SCRIPT_SHA
          and S.unpack(S.TRANSITION_ENTRY, S.TRANSITION_SHA, 'X') == (HERE / 'transition.py').read_bytes())


# ---------------------------------------------------------------------------------------------- fake host
class DeployError(Exception):
    pass


class World:
    """Fake service + database. committed: the policy transaction's state in the live database."""
    def __init__(self, X, provisions=True, ended=4):   # 4: the live count on 2026-11-08
        self.X, self.provisions, self.ended = X, provisions, ended
        self.committed, self.new_calls, self.selected, self.running = False, 0, 'before', True
        self.log, self.fail, self.elapsed = [], set(), 10
        self.units = {'ret': (b'enabled', b'active'), 'ret32': (b'disabled', b'inactive')}
        self.helper = None   # None | 'created' | 'running' | 'stopped'
        self.leftover = False
        self.copy = None

    def state(self, committed=None):
        value = self.X.ai_state(self.committed if committed is None else committed, self.provisions, self.ended)
        if self.new_calls: value['newAllowanceCalls'] = self.new_calls
        return value

    def maybe(self, point):
        if point in self.fail: raise ValueError('INJECTED_' + point.upper().replace('-', '_'))


def fake_world(X, tmp, world):
    tmp = Path(tmp)
    systemd = tmp / 'systemd'; systemd.mkdir()
    private = tmp / 'private'; private.mkdir()
    H = types.SimpleNamespace(NAME='ido-plan-b-policy-x', LABEL='io.ido.plan-b-policy-operation', VOLUME='app-db-volume', DB_IMAGE='pg',
                              IDENTITY_SQL='identity', IDENTITY={'database': 'x'}, INPUTS={'after': ['0148']})

    def execute(C, container, raw, timeout=180):
        text = raw.decode()
        if text == 'identity': return json.dumps(H.IDENTITY).encode()
        live = container == H.NAME
        if live and world.helper != 'running': raise DeployError('not running')
        committed = world.committed if live else world.copy
        if 'read only' in text:
            return json.dumps(world.state(committed) if live else X.ai_state(committed, world.provisions, world.ended)).encode()
        if 'plan-b-policy-transition-committed' in text:
            if live: world.maybe('forward-error')
            if committed or (world.new_calls and False): raise DeployError('PLAN_B_NEW_ALLOWANCE_EXISTS')
            if live: world.committed = True; world.log.append('db-forward'); world.maybe('forward-lost-ack')
            else: world.copy = True; world.log.append('rehearse-forward')
            return json.dumps(X.forward_result(world.provisions)).encode()
        if 'plan-b-policy-transition-reverted' in text:
            if not committed: raise DeployError('PLAN_B_NEW_ALLOWANCE_CHANGED')
            if live and world.new_calls: raise DeployError('PLAN_B_NEW_ALLOWANCE_USED')
            if live: world.committed = False; world.log.append('db-reverse')
            else: world.copy = False; world.log.append('rehearse-reverse')
            return json.dumps(X.REVERSE_RESULT).encode()
        raise AssertionError('unexpected SQL')
    H.execute = execute
    H.decode = lambda raw: json.loads([l for l in raw.decode().splitlines() if l.strip()][0])
    H.ledger = lambda C, container: ['0148']

    def helper(C):
        assert world.helper is not None
        return {'Id': 'helper', 'State': {'Running': world.helper == 'running', 'OOMKilled': False}}
    H.helper = helper

    class FakeC:
        PRIVATE = private
        DeployError = DeployError

        def read(self, path, limit=None, owners=(0,), mode=None):
            p = str(path).replace('\\', '/')
            for prefix, data in ((X.V6_ROOT, b'6'), (X.V7_ROOT, b'7')):
                if p.startswith(prefix + '/'): return data
            return Path(path).read_bytes()

        def write_new(self, path, raw, mode=0o644):
            assert not Path(path).exists(), path; Path(path).write_bytes(raw)

        def directory(self, path): assert Path(path).is_dir()
        def fsync_directory(self, path): pass
        def command(self, args, timeout=60, limit=65536): return b''

        def docker(self, args, raw=None, timeout=60, limit=65536):
            if args[:2] == ['container', 'ls'] and args[-1] == 'label=io.ido.management-backup-rehearsal': return b'leftover' if world.leftover else b''
            if args[:2] == ['container', 'ls']: return b'helper' if world.helper else b''
            if args[0] == 'create': assert world.helper is None; world.helper = 'created'; return b''
            if args[0] == 'start': world.helper = 'running'; return b''
            if args[0] == 'stop': world.helper = 'stopped'; return b''
            if args[0] == 'rm': world.helper = None; return b''
            if args[0] == 'exec' and args[-2] == '-c' and args[-1] == X.CAPABILITY_PROGRAM:
                assert world.running
                return json.dumps(X.capabilities(world.selected == 'after' and world.committed), sort_keys=True).encode()
            raise AssertionError(args)

        def inspect(self, kind, name):
            if kind == 'container' and name == 'agent-id':
                env = X.AGENT_V7 if world.selected == 'after' else X.AGENT_V6
                return {'Image': 'agent', 'State': {'Running': world.running}, 'Config': {'Env': [k + '=' + v for k, v in env.items() if v is not None] + ['OTHER=1']}}
            if kind == 'volume': return {'Name': name, 'Driver': 'local'}
            return {'Id': name}

    C = FakeC()
    R = types.SimpleNamespace(ROOT=systemd, NAME='ret', PREVIOUS='ret32', ENTRY=b'plan-b-entry')

    def own(host, folder=None):
        folder = folder or host.folder
        return {systemd / 'ret.service': (b'service ' + str(folder).encode(), 0o644), systemd / 'ret.timer': (b'timer', 0o644), folder / 'maintenance.py': (R.ENTRY, 0o400)}
    def verify_files(host, assets):
        for p, (raw, mode) in assets.items():
            if raw is not None and Path(p).read_bytes() != raw: raise ValueError('RET_FILE')
        return True
    def disable_own(host):
        world.log.append('disable-own'); world.units['ret'] = (b'disabled', b'inactive')
    R.own, R.verify_files, R.unit_state, R.disable_own = own, verify_files, (lambda host, name: world.units[name]), disable_own
    R.verify = lambda host, enabled=False: verify_files(host, own(host)) and (not enabled or world.units['ret'] == (b'enabled', b'active'))

    def query(host, sql):
        assert sql in (X.AI_STATE_SQL, X.ROLES_SQL) and world.running
        return world.state() if sql == X.AI_STATE_SQL else {'roles': ['ido_display_source_eraser_v1']}

    def backup(host, upgrade=False):
        world.log.append('backup'); world.maybe('backup')
        assert S.DATABASE.B.PLAN_B_ROLES == ('ido_display_source_eraser_v1',)
        world.copy = world.committed
        assert S.DATABASE.rehearse_upgrade('restore-x', 'postgres', X.DATABASE, {'fp': 1}) == {'fp': 1}
        return {}
    S = types.SimpleNamespace(RETENTION=R, NATIVE=types.SimpleNamespace(host_preflight=lambda: {'nginx': True}),
                              SCHEMA=types.SimpleNamespace(live=lambda host: True),
                              DATABASE=types.SimpleNamespace(query=query, backup=backup, B=types.SimpleNamespace(command=None, DOCKER=[])))

    recovery = private / X.RECOVERY_FOLDER; recovery.mkdir()
    (recovery / 'maintenance.py').write_bytes(b'recovery-runner')
    X.RECOVERY_SCRIPT_SHA = sha(b'recovery-runner')
    for p, (raw, mode) in own(None, recovery).items():
        if p.parent == systemd: p.write_bytes(raw)
    complete = lambda key: dict(runtime=key, manifestSha256='v7-manifest', servicesHealthy=True)
    (recovery / 'complete.json').write_text(json.dumps({**complete('after'), 'manifestSha256': X.V6['manifest']}))
    (recovery / 'retention-taken-over.json').write_text(json.dumps(dict(previousTimer='ret32.timer', timer='ret.timer', retentionDays=30)))
    (private / 'review32').mkdir()
    earlier = private / X.EARLIER[0]; earlier.mkdir()   # attempt 1 exactly as it ended on 2026-11-09
    for name in ('intent', 'database-backup', 'recovered-v6'): (earlier / (name + '.json')).write_text('{}')
    (earlier / 'failure.json').write_text(json.dumps(dict(phase='backup-and-rehearsal', code='BrokenPipeError', automaticRetry=False)))

    class Gate:
        def __init__(self, key):
            self.DIRECTORY = tmp / ('gate-' + key); self.DIRECTORY.mkdir(); self.RECORD = b'open'
        def verify(self): return (self.DIRECTORY / 'open.json').exists()
    gates = {'before': Gate('before'), 'after': Gate('after')}
    (gates['before'].DIRECTORY / 'open.json').write_bytes(b'open')

    class FakeHost:
        def __init__(self):
            self.C, self.initial_raw, self.intent, self.cleanup_mode, self.schema_committed = C, b'{"revision":289}', None, False, False
            self.progress = types.SimpleNamespace(close=lambda: None)
            self.units = types.SimpleNamespace(UNITS=('main', 'recovery'))
            self.gates = gates
            self.health = types.SimpleNamespace(verify_ready=lambda key, open_: world.running and world.selected == key and gates[key].verify() is open_,
                                                verify_all_stopped=lambda: not world.running)
            self.reader = types.SimpleNamespace(read=lambda: dict(runtimeTemplateSha256=world.selected, resources=dict(container=dict(agent='agent-id'), volume={'app-db': H.VOLUME})))
            self.binding = types.SimpleNamespace(verify_effective_units=lambda key: world.selected == key)
            self.window = types.SimpleNamespace(clock=lambda: {'t': 0}, elapsed=lambda a, b: world.elapsed)
            self.previous_folder = private / 'review32'
            self.stale_payments = 0
            self.verify_delivery()
        def lease(self): return True
        def selected(self): return world.selected
        def systemctl(self, *args, timeout=30):
            if args[0] == 'stop': world.running = False; world.log.append('stop')
            elif args[:2] == ('disable', '--now'): world.units['ret'] = (b'disabled', b'inactive'); world.log.append('disable-ret')
            elif args[:2] == ('enable', '--now'): world.units['ret'] = (b'enabled', b'active'); world.log.append('enable-ret')
            elif args[0] == 'show': return b'inactive'
            return b''
        def record(self, name, value): self.C.write_new(self.folder / (name + '.json'), json.dumps(value).encode(), 0o400)
        def verify_release_inputs(self): return True
        def verify_startup_tls(self): return True
        def live_review(self):
            assert world.running
            return dict(database=X.DATABASE, systemIdentifier='7683155203019587622', databaseOid='16384', schemaHead=X.SCHEMA_HEAD)
        def expected_review(self): return self.live_review()
        def live_database(self): assert world.running; return True
        def complete_record(self, key): return complete(key)
        def close_gates(self):
            for g in gates.values():
                if g.verify(): (g.DIRECTORY / 'open.json').unlink()
            if not world.log or world.log[-1] != 'close-gates': world.log.append('close-gates')
        def stopped(self):
            self.guard(); assert not world.running and not any(g.verify() for g in gates.values()); return True
        def stop_if_needed(self):
            self.guard()
            if world.running: self.systemctl('stop')
        def select(self, reverse=False):
            self.stopped(); world.selected = 'before' if reverse else 'after'; world.log.append('select-' + world.selected)
        def start(self, key):
            self.guard('start'); self.stopped(); assert world.selected == key
            claim = self.folder / (key + '-start-claim.json'); assert not claim.exists(); self.record(key + '-start-claim', {})
            world.log.append('start-' + key); world.maybe('start-' + key); world.running = True
        def web_health(self, key): return True
        def checkout_health(self): return True
        def unified_route_health(self): return True
        def account_deletion_health(self): return True
        def reopen(self, key):
            self.guard('finish'); assert key == 'after' and world.selected == 'after'
            (gates['after'].DIRECTORY / 'open.json').write_bytes(b'open')
            world.log.append('reopen-after')
            if 'call-before-reopen-failure' in world.fail: world.new_calls = 1
            world.maybe('reopen')
            R.verify(self); self.systemctl('enable', '--now', 'ret.timer')
            self.record('complete', complete('after'))
        def close(self): pass

    e6, e7 = {'m': b'6'}, {'m': b'7'}
    D1 = types.SimpleNamespace(AGENT_IMAGE='agent')
    Dv6 = types.SimpleNamespace(IMAGE='api', derive=lambda r, w: e6)
    Dv7 = types.SimpleNamespace(IMAGE='api', AGENT_IMAGE='agent', IMAGE_SOURCE='dcb1043d', derive=lambda r, w: e7)
    X.PLAN_SHA = 'a' * 64
    policy = dict(manifest=dict(allowance_id=X.NEW_ALLOWANCE, version=6, image_limit=X.IMAGE_LIMIT, vision_limit=X.VISION_LIMIT, expires_at=X.EXPIRES_AT))
    PlanB = X.plan_b_class(FakeHost, S, C, D1, Dv6, Dv7, e6, e7, dict(manifest='v7-manifest', template='v7-template'), lambda n: b'', {},
                           lambda: {'apiImage': 'api'}, T, H, policy)
    return PlanB, C, systemd, recovery


def test_live_tree(X):
    """2026-11-08 preflight refusal MAINLINE_STAGED_EXTRA_FILE: the live v6 tree holds its open gate. Reproduce that shape."""
    with tempfile.TemporaryDirectory() as t:
        root = Path(t) / 'v6'; (root / 'runtime').mkdir(parents=True); (root / 'admission').mkdir()
        (root / 'runtime/a.py').write_bytes(b'a'); (root / 'admission/open.json').write_bytes(b'{}')
        C = types.SimpleNamespace(directory=lambda p: None, read=lambda p, mode=None: Path(p).read_bytes())
        check('live tree: open gate reported, not refused', X.live_tree(C, root, {'runtime/a.py': b'a'}) == dict(count=1, names=['admission/open.json']))
        try: X.live_tree(C, root, {'runtime/a.py': b'b'}); changed = False
        except ValueError as error: changed = str(error) == 'PLAN_B_RUNTIME_CHANGED'
        check('live tree: a changed derived file is refused', changed)
    import ast
    source = (HERE / 'switch.py').read_text(encoding='utf-8')
    main = ast.get_source_segment(source, next(n for n in ast.parse(source).body if isinstance(n, ast.FunctionDef) and n.name == 'main'))
    check('main never applies verify_staged (inert-tree check) to a live runtime', '.verify_staged(' not in main)


def run(X, fail=(), provisions=True, elapsed=10, mutate=None):
    tmp = tempfile.mkdtemp()
    world = World(X, provisions); world.fail = set(fail); world.elapsed = elapsed
    PlanB, C, systemd, recovery = fake_world(X, tmp, world)
    if mutate: mutate(world, recovery, systemd)
    host = PlanB()
    try: result = host.switch()
    except ValueError as error: result = dict(status='refused', code=str(error))
    return result, world, host, systemd, recovery


def units_owner(systemd, recovery):
    return 'recovery' if (systemd / 'ret.service').read_bytes() == b'service ' + str(recovery).encode() else 'plan-b'


def test_flow(X):
    result, w, host, systemd, recovery = run(X)
    check('success: live', result['status'] == 'creation-review33-plan-b-live' and result['agentArkPolicy'] == 6 and result['wearableAndVehicleAvailable'] is True
          and result['provisionRecorded'] is True)
    check('success: order ' + str(w.log), w.log == ['close-gates', 'backup', 'rehearse-forward', 'rehearse-reverse', 'stop', 'db-forward', 'select-after',
                                                     'start-after', 'disable-ret', 'reopen-after', 'enable-ret'])
    check('success: database committed, helper removed', w.committed is True and w.helper is None)
    check('success: retention units now plan B runner, enabled', units_owner(systemd, recovery) == 'plan-b' and w.units['ret'] == (b'enabled', b'active')
          and (host.folder / 'maintenance.py').read_bytes() == b'plan-b-entry')
    names = sorted(p.name for p in host.folder.iterdir())
    check('success: records', names == sorted(['intent.json', 'policy-rehearsal.json', 'stop-claim.json', 'forward-transaction-claim.json',
          'forward-transaction-committed.json', 'after-start-claim.json', 'restore-roles.json', 'retention-handover-claim.json', 'retention-installed.json',
          'maintenance.py', 'complete.json']))
    check('success: recovery-v5 folder untouched', sorted(p.name for p in recovery.iterdir()) == ['complete.json', 'maintenance.py', 'retention-taken-over.json'])

    result, w, host, systemd, recovery = run(X, mutate=lambda w, r, s: setattr(w, 'ended', 0))
    check('success with no ended unresolved calls', result['status'] == 'creation-review33-plan-b-live')
    result, w, host, systemd, recovery = run(X, provisions=False)
    check('success without the provisions table', result['status'] == 'creation-review33-plan-b-live' and result['provisionRecorded'] is False)

    result, w, host, systemd, recovery = run(X, fail={'backup'})
    check('backup fails: v6 reopened without a restart ' + str(w.log), result['status'] == 'plan-b-restored-v6' and result['policyReverted'] is False
          and w.log == ['close-gates', 'backup', 'close-gates'] and w.running and host.gates['before'].verify() and (host.folder / 'recovered-v6.json').exists())

    result, w, host, systemd, recovery = run(X, fail={'forward-error'})
    check('transaction fails before commit: no reverse, v6 restarted ' + str(w.log), result['status'] == 'plan-b-restored-v6' and result['policyReverted'] is False
          and w.log[-3:] == ['stop', 'close-gates', 'start-before'] and 'db-forward' not in w.log and 'db-reverse' not in w.log
          and 'select-before' not in w.log and w.selected == 'before' and w.running and not w.committed
          and (host.folder / 'forward-transaction-rolled-back.json').exists())

    result, w, host, systemd, recovery = run(X, fail={'forward-lost-ack'})
    check('lost acknowledgement after commit: reverse, then v6 ' + str(w.log), result['status'] == 'plan-b-restored-v6' and result['policyReverted'] is True
          and 'db-reverse' in w.log and not w.committed and w.selected == 'before' and w.running)

    result, w, host, systemd, recovery = run(X, fail={'start-after'})
    check('v7 start fails: reverse, select v6, start v6 ' + str(w.log), result['status'] == 'plan-b-restored-v6' and result['policyReverted'] is True
          and w.log[-3:] == ['db-reverse', 'select-before', 'start-before'] and not w.committed and w.running
          and units_owner(systemd, recovery) == 'recovery' and w.units['ret'] == (b'enabled', b'active'))

    result, w, host, systemd, recovery = run(X, fail={'reopen'})
    check('post-open check fails after the retention handover: units back to recovery-v5, reverse, v6 ' + str(w.log),
          result['status'] == 'plan-b-restored-v6' and result['policyReverted'] is True and units_owner(systemd, recovery) == 'recovery'
          and w.units['ret'] == (b'enabled', b'active') and not (systemd / 'ret.service').read_bytes().endswith(str(host.folder).encode())
          and w.selected == 'before' and w.running and (host.folder / 'retention-restored.json').exists())

    result, w, host, systemd, recovery = run(X, fail={'reopen', 'call-before-reopen-failure'})
    check('a model call used the new allowance: no reverse, stopped, recovery-required ' + str(w.log),
          result['status'] == 'plan-b-recovery-required' and result['policyCommittedOrUncertain'] is True and result['restoreFailure'] == 'PLAN_B_AI_STATE_CHANGED' and 'db-reverse' not in w.log
          and w.committed and not w.running and not any(g.verify() for g in host.gates.values()) and (host.folder / 'recovery-required.json').exists())

    result, w, host, systemd, recovery = run(X, fail={'start-after'}, elapsed=2800)
    check('window expired: no start at all, stopped, recovery-required', result['status'] == 'plan-b-recovery-required' and 'start-after' not in w.log
          and 'start-before' not in w.log and not w.running)

    for name, mutate, code in (
            ('recovery not complete', lambda w, r, s: (r / 'complete.json').unlink(), 'FileNotFoundError'),
            ('recovery failed record', lambda w, r, s: (r / 'failure.json').write_text('{}'), 'PLAN_B_RECOVERY_NOT_COMPLETE'),
            ('other recovery runner', lambda w, r, s: (r / 'maintenance.py').write_bytes(b'x'), 'PLAN_B_RECOVERY_RUNNER_CHANGED'),
            ('retention timer disabled', lambda w, r, s: w.units.update(ret=(b'disabled', b'inactive')), 'PLAN_B_RETENTION_STATE'),
            ('a binding changed', lambda w, r, s: setattr(w, 'committed', True), 'PLAN_B_AI_STATE_CHANGED'),
            ('new allowance already used', lambda w, r, s: setattr(w, 'new_calls', 1), 'PLAN_B_AI_STATE_CHANGED'),
            ('v7 selected already', lambda w, r, s: setattr(w, 'selected', 'after'), 'PLAN_B_V6_NOT_LIVE'),
            ('a restore container left over', lambda w, r, s: setattr(w, 'leftover', True), 'PLAN_B_RESTORE_LEFTOVER'),
            ('attempt 1 claimed the transaction', lambda w, r, s: (r.parent / X.EARLIER[0] / 'forward-transaction-claim.json').write_text('{}'), 'PLAN_B_EARLIER_ATTEMPT_CHANGED'),
            ('attempt 1 did not reopen v6', lambda w, r, s: (r.parent / X.EARLIER[0] / 'recovered-v6.json').unlink(), 'PLAN_B_EARLIER_ATTEMPT_CHANGED')):
        tmp = tempfile.mkdtemp(); world = World(X)
        PlanB, C, systemd, recovery = fake_world(X, tmp, world); mutate(world, recovery, systemd)
        host = PlanB()
        try: host.switch(); got = 'none'
        except (ValueError, OSError) as error: got = str(error) if isinstance(error, ValueError) else type(error).__name__
        check('preflight refuses ' + name + ' (' + got + ')', got == code and not host.folder.exists() and world.log == [] and world.helper is None)


if __name__ == '__main__':
    X = test_derivation(sys.argv[1], sys.argv[2])
    test_export(sys.argv[1], sys.argv[2])
    X = P.module('plan_b_flow', (HERE / 'switch.py').read_bytes(), '/test/switch.py')
    test_flow(X)
    test_live_tree(X)
    print('FAILED' if failures else 'ALL PASSED', len(failures)); sys.exit(1 if failures else 0)
