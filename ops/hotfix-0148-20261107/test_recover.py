"""Local tests for the review33 forward recovery, attempt 2 (no host). Run:
python -I ops/hotfix-0148-20261107/test_recover.py CODEX_V2_ARCHIVE LIVE_REVIEW32_COPY
1. review33 v2 reproduces attempt 1's runtime; v3 differs from v2 only by directory, API image, the release record's image
   fields and the deployment contract, which v3 writes in the API's exact byte order (v2's sorted keys were refused).
2. Control flow with a fake Host: order of steps, failure path (stop + record, never restore/retry), guards, failed-attempt checks.
"""
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import types

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('prepare_recovery', HERE/'prepare-recovery.py'); X = importlib.util.module_from_spec(spec); spec.loader.exec_module(X)
RECORD = json.loads((HERE/'observed-image-receipt-v3.json').read_bytes())
BEFORE = json.loads((HERE/'observed-image-receipt.json').read_bytes())['receipt']
failures = []


def check(name, ok):
    print(('PASS ' if ok else 'FAIL ') + name); ok or failures.append(name)


def test_derivation(archive, live32):
    source = (HERE/'recover.py').read_bytes()
    M, U, files, D1, Db, Da, e1, e2, e3, v1, v2, v3 = X.local_derivation(source, X.codex_script(archive), RECORD['receipt'],
        dict(apiImage=BEFORE['apiImage'], sourceCommit=BEFORE['sourceCommit']), live32)
    check('v1 template equals host state at failure 1 (efc86215)', v1['template'] == X.V1_TEMPLATE)
    check('v2 reproduces attempt 1 runtime (a15e8053 / 5af2c284)', v2 == X.V2_PINS)
    check('same file set', set(e2) == set(e3))
    moved = {n: b.replace(M.V2_ROOT.encode(), M.V3_ROOT.encode()).replace(b"'creation-review33-20261107-v2'", b"'creation-review33-20261107-v3'") for n, b in e2.items()}
    differ = sorted(n for n in e2 if moved[n] != e3[n])
    check('only contract, template, runtime pin and manifest differ: ' + str(differ),
          differ == ['ai-deployment-manifest.json', M.CONTRACT, 'runtime/linux-runtime-template.json', 'runtime/linux-runtime.py'])
    contract = M.api_contract((Path(live32)/M.CONTRACT).read_bytes())
    check('v3 contract is the API byte order; v2 was not', e3[M.CONTRACT] == contract and e2[M.CONTRACT] != contract
          and json.loads(e2[M.CONTRACT]) == json.loads(contract))
    t2, t3 = json.loads(moved['runtime/linux-runtime-template.json']), json.loads(e3['runtime/linux-runtime-template.json'])
    a2, a3 = t2['compose']['services']['api'], t3['compose']['services']['api']
    check('template: API image and contract pin only', a3['image'] == Da.IMAGE == RECORD['receipt']['apiImage'] and a2['image'] == Db.IMAGE
          and a3['environment']['DESIGNER_DEPLOYMENT_CONTRACT_SHA256'] == M.sha(contract)
          and {k: v for k, v in a2['environment'].items() if k != 'DESIGNER_DEPLOYMENT_CONTRACT_SHA256'} == {k: v for k, v in a3['environment'].items() if k != 'DESIGNER_DEPLOYMENT_CONTRACT_SHA256'}
          and {k: v for k, v in t2.items() if k not in ('compose', 'launchers')} == {k: v for k, v in t3.items() if k not in ('compose', 'launchers')}
          and {k: v for k, v in t2['compose']['services'].items() if k != 'api'} == {k: v for k, v in t3['compose']['services'].items() if k != 'api'})
    m2, m3 = json.loads(moved['ai-deployment-manifest.json']), json.loads(e3['ai-deployment-manifest.json'])
    r2, r3 = m2['creationReview33Release'], m3['creationReview33Release']
    check('manifest record: image and imageSourceCommit only', {k for k in r2 if r2[k] != r3.get(k)} == {'image', 'imageSourceCommit'}
          and r3['imageSourceCommit'] == RECORD['receipt']['sourceCommit'] and set(r2) == set(r3))
    rest = lambda m: {k: v for k, v in m.items() if k not in ('files', 'newTemplateSha256', 'creationReview33Release')}
    check('manifest otherwise identical (schema, destination, parents)', rest(m2) == rest(m3) and m3['destination'] == M.V3_ROOT and m3['schema'] == M.SCHEMA_HEAD)
    return M


class FakeC:
    def __init__(self, root, roots):
        self.PRIVATE = root/'private'; self.PRIVATE.mkdir(); self.log = []; self.roots = roots
    def read(self, path, limit=None, owners=(0,), mode=None):
        p = str(path).replace('\\', '/')
        for prefix, data in self.roots.items():
            if p.startswith(prefix + '/'): return data
        return Path(path).read_bytes()
    def write_new(self, path, raw, mode=0o644):
        assert not Path(path).exists(); Path(path).write_bytes(raw); self.log.append(('write', Path(path).name))
    def directory(self, path): assert Path(path).is_dir()
    def fsync_directory(self, path): pass
    def command(self, args, timeout=60, limit=65536): self.log.append(('command', args[0])); return b''
    def docker(self, args, raw=None, timeout=60, limit=65536): return b''
    def inspect(self, kind, name): return {'Id': name}
    def canonical(self, v): return json.dumps(v, sort_keys=True, separators=(',', ':')).encode()


def fake_world(M, tmp, fail_at=None):
    C = FakeC(tmp, {M.V2_ROOT: b'2', M.V3_ROOT: b'3'}); root = tmp/'systemd'; root.mkdir()
    failed = C.PRIVATE/M.FAILED; failed.mkdir(); original = C.PRIVATE/'creation-review33-switch-20261107-v2'; original.mkdir()
    log = []
    R = types.SimpleNamespace(ROOT=root, NAME='ret', PREVIOUS='ret32', ENTRY=b'entry')
    def own(host, folder=None):
        folder = folder or host.folder
        return {root/'ret.service': (b'service ' + str(folder).encode(), 0o644), root/'ret.timer': (b'timer', 0o644), folder/'maintenance.py': (R.ENTRY, 0o400)}
    def verify_files(host, assets):
        if not all(Path(p).read_bytes() == v[0] for p, v in assets.items() if v[0] is not None): raise ValueError('RET_FILE')
        return True
    R.own, R.previous, R.verify_files = own, (lambda host: {}), verify_files
    R.unit_state = lambda host, name: (b'disabled', b'inactive') if name == 'ret' else (b'enabled', b'active')
    R.verify = lambda host, enabled=False: R.verify_files(host, own(host))
    R.disable_own = lambda host: log.append('disable-own')
    S = types.SimpleNamespace(RETENTION=R, NATIVE=types.SimpleNamespace(host_preflight=lambda: {'nginx': True}),
        SCHEMA=types.SimpleNamespace(live=lambda host: log.append('schema-live'), ledger=lambda C_, c: [{'id': 'x'}], INPUTS={'after': [{'id': 'x'}]}))
    for p, (raw, mode) in own(None, failed).items():
        if p.parent == root: p.write_bytes(raw)
    files = {'install.sql': b'SQL'}
    rec = lambda folder, n, v: (folder/(n + '.json')).write_bytes(json.dumps(v).encode())
    manifest = 'ai-deployment-manifest.json'
    D1 = types.SimpleNamespace(AGENT_IMAGE='agent')
    Db = types.SimpleNamespace(AFTER=M.V2_ROOT, IMAGE='img-v2', derive=lambda r, w: {manifest: b'2'})
    Da = types.SimpleNamespace(AFTER=M.V3_ROOT, IMAGE='img-v3', AGENT_IMAGE='agent', IMAGE_SOURCE='hotfix3', derive=lambda r, w: {manifest: b'3'})
    initial = b'{"revision":289}'
    (failed/'maintenance.py').write_bytes(b'attempt1')
    rec(failed, 'intent', dict(scope=dict(operation=M.FAILED, beforeManifest=M.V1['manifest'], afterManifest=M.V2['manifest'], afterImage='img-v2'), progressSha256=M.sha(initial)))
    rec(failed, 'failure', dict(phase='start-review33-v2', code='AI_DEPLOY_COMMAND_FAILED', automaticRetry=False))
    rec(failed, 'recovery-required', dict(admissionOpen=False, automaticRetry=False, volumesRemoved=False, databasesRestored=False))
    rec(failed, 'after-start-claim', dict(unit='ido-mobile-candidate-v1.service', runtime='after'))
    rec(failed, 'new-selected', dict(state=dict(runtimeTemplateSha256=M.V2['template'])))
    rec(original, 'schema-installed', dict(schema=M.SCHEMA_HEAD, migrations=9, sqlSha256=M.sha(b'SQL'), policyActivated=False, verified=True))

    class Gate:
        def verify(self): return False

    class FakeHost:
        def __init__(self):
            self.C, self.initial_raw, self.intent, self.cleanup_mode, self.schema_committed = C, initial, None, False, False
            self.progress = types.SimpleNamespace(close=lambda: None)
            self.units = types.SimpleNamespace(UNITS=('main', 'recovery'))
            self.gates = {'before': Gate(), 'after': Gate()}
            self.health = types.SimpleNamespace(verify_all_stopped=lambda: True)
            self.reader = types.SimpleNamespace(read=lambda: dict(runtimeTemplateSha256=M.V2['template'], resources=dict(volume={'app': 'v'})))
            self.binding = types.SimpleNamespace(verify_effective_units=lambda key: True)
            self.db = types.SimpleNamespace(binding=lambda state: ('db',))
            self.window = types.SimpleNamespace(clock=lambda: {'t': 0}, elapsed=lambda a, b: 10)
            self.previous_folder = C.PRIVATE/'review32'
            self.verify_delivery()
        def lease(self): return True
        def selected(self): return 'before'
        def systemctl(self, *args, timeout=30): return b'inactive' if args[0] == 'show' else b''
        def record(self, name, value): self.C.write_new(self.folder/(name + '.json'), self.C.canonical(value), 0o400)
        def verify_release_inputs(self): return True
        def verify_startup_tls(self): return True
        def close_gates(self): log.append('close-gates')
        def stop_if_needed(self): self.guard(); log.append('stop')
        def select(self, reverse=False): self.guard(); assert not reverse; log.append('select')
        def start(self, key):
            self.guard('start'); assert key == 'after'; log.append('start')
            if fail_at == 'start': raise ValueError('AI_DEPLOY_COMMAND_FAILED')
        def reopen(self, key): self.guard('finish'); assert key == 'after'; log.append('reopen')
        def close(self): pass

    Recovery = M.recovery_class(FakeHost, S, C, D1, Db, Da, {manifest: b'2'}, {manifest: b'3'}, lambda n: b'', {}, files, lambda: {'apiImage': 'img-v3'})
    return Recovery, C, log, failed, root, original


def refuses(fn, code):
    try: fn()
    except ValueError as e: return str(e) == code or print('  got', e) or False
    return False


def test_flow(M):
    M.V1, M.V2, M.V3 = dict(manifest='m1', template='t1'), dict(manifest='m2', template='t2'), dict(manifest='m3', template='t3')
    M.FAILED_RUNNER_SHA, M.HOTFIX_RECEIPT_SHA = M.sha(b'attempt1'), 'r'
    with tempfile.TemporaryDirectory() as t:
        Recovery, C, log, failed, root, original = fake_world(M, Path(t))
        host = Recovery(); result = host.recover()
        check('success: live result', result['status'] == 'creation-review33-service-live' and result['migrationsExecuted'] == 0 and result['contractKeyOrderFixed'] is True)
        check('success: order ' + str(log), log == ['close-gates', 'select', 'start', 'schema-live', 'reopen'])
        names = sorted(p.name for p in host.folder.iterdir())
        check('success: records', names == sorted(['intent.json', 'failed-attempt-verified.json', 'retention-leftover-replaced.json',
              'maintenance.py', 'retention-installed.json', 'schema-verified.json']))
        check('success: retention units now ours', (root/'ret.service').read_bytes() == b'service ' + str(host.folder).encode())
        check('attempt 1 and original switch untouched', sorted(p.name for p in failed.iterdir()) == sorted(['maintenance.py', 'intent.json', 'failure.json',
              'recovery-required.json', 'after-start-claim.json', 'new-selected.json']) and [p.name for p in original.iterdir()] == ['schema-installed.json'])
    with tempfile.TemporaryDirectory() as t:
        Recovery, C, log, failed, root, original = fake_world(M, Path(t), fail_at='start')
        host = Recovery(); result = host.recover()
        check('failure: recovery-required result', result['status'] == 'review33-recovery-required' and result['failure']['phase'] == 'start-review33-v3'
              and result['failure']['code'] == 'AI_DEPLOY_COMMAND_FAILED' and result['automaticRetry'] is False)
        check('failure: stop path, no reopen/restore ' + str(log), log == ['close-gates', 'select', 'start', 'close-gates', 'disable-own', 'close-gates', 'stop'])
        check('failure: records', (host.folder/'failure.json').exists() and json.loads((host.folder/'recovery-required.json').read_bytes())['databasesRestored'] is False)
        check('failure: second recover refused (folder claimed)', refuses(lambda: Recovery().recover(), 'REVIEW33_RECOVERY_ALREADY_CLAIMED'))
    for name, mutate, code in (
            ('other failure phase', lambda f, o: (f/'failure.json').write_text('{"phase":"select-review33-v2","code":"AI_DEPLOY_COMMAND_FAILED","automaticRetry":false}'), 'REVIEW33_RECOVERY_FAILURE_CHANGED'),
            ('attempt 1 completed', lambda f, o: (f/'complete.json').write_text('{}'), 'REVIEW33_RECOVERY_FAILED_ATTEMPT_CHANGED'),
            ('attempt 1 reached schema check', lambda f, o: (f/'schema-verified.json').write_text('{}'), 'REVIEW33_RECOVERY_FAILED_ATTEMPT_CHANGED'),
            ('other runner', lambda f, o: (f/'maintenance.py').write_bytes(b'x'), 'REVIEW33_RECOVERY_FAILED_RUNNER_CHANGED'),
            ('original schema record', lambda f, o: (o/'schema-installed.json').write_text('{"migrations":8}'), 'REVIEW33_RECOVERY_SCHEMA_RECORD_CHANGED'),
            ('original switch completed', lambda f, o: (o/'complete.json').write_text('{}'), 'REVIEW33_RECOVERY_SCHEMA_RECORD_CHANGED')):
        with tempfile.TemporaryDirectory() as t:
            Recovery, C, log, failed, root, original = fake_world(M, Path(t)); mutate(failed, original)
            host = Recovery()
            check('refuses ' + name, refuses(host.recover, code) and not host.folder.exists() and log == [])
    with tempfile.TemporaryDirectory() as t:
        Recovery, C, log, failed, root, original = fake_world(M, Path(t)); host = Recovery()
        host.window.elapsed = lambda a, b: 2800
        result = host.recover()
        check('window: start refused after 2700s, stopped', result['status'] == 'review33-recovery-required' and result['failure']['code'] == 'REVIEW33_RECOVERY_WINDOW_EXPIRED')


if __name__ == '__main__':
    M = test_derivation(sys.argv[1], sys.argv[2])
    test_flow(M)
    print('FAILED' if failures else 'ALL PASSED', len(failures)); sys.exit(1 if failures else 0)
