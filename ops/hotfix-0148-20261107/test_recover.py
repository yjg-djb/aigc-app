"""Local tests for the review33 forward recovery (no host). Run:
python -I ops/hotfix-0148-20261107/test_recover.py CODEX_V2_ARCHIVE LIVE_REVIEW32_COPY
1. review33 v2 differs from v1 only by its directory, the API image and the release record's image fields.
2. Control flow with a fake Host: order of steps, failure path (stop + record, never restore/retry), guards, failed-attempt checks.
"""
import importlib.util
import json
from pathlib import Path
import shutil
import sys
import tempfile
import types

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('prepare_recovery', HERE/'prepare-recovery.py'); X = importlib.util.module_from_spec(spec); spec.loader.exec_module(X)
RECORD = json.loads((HERE/'observed-image-receipt.json').read_bytes())
failures = []


def check(name, ok):
    print(('PASS ' if ok else 'FAIL ') + name); ok or failures.append(name)


def test_derivation(archive, live32):
    source = (HERE/'recover.py').read_bytes()
    M, U, files, D1, D2, e1, e2, v1, v2 = X.local_derivation(source, X.codex_script(archive), RECORD['receipt'], live32)
    check('v1 template equals host state efc86215', v1['template'] == X.V1_TEMPLATE)
    check('same file set', set(e1) == set(e2))
    old, new = M.V1_ROOT, M.V2_ROOT
    moved = {n: b.replace(old.encode(), new.encode()).replace(b"'creation-review33-20261107-v1'", b"'creation-review33-20261107-v2'") for n, b in e1.items()}
    differ = sorted(n for n in e1 if moved[n] != e2[n])
    check('only template, runtime pin and manifest differ after the path move: ' + str(differ),
          differ == ['ai-deployment-manifest.json', 'runtime/linux-runtime-template.json', 'runtime/linux-runtime.py'])
    t1, t2 = json.loads(moved['runtime/linux-runtime-template.json']), json.loads(e2['runtime/linux-runtime-template.json'])
    check('template: only the API image changes', t1['compose']['services']['api']['image'] == D1.IMAGE
          and t2['compose']['services']['api']['image'] == D2.IMAGE == RECORD['receipt']['apiImage']
          and {**t1, 'compose': {**t1['compose'], 'services': {**t1['compose']['services'], 'api': {**t1['compose']['services']['api'], 'image': D2.IMAGE}}}} == t2)
    m1, m2 = json.loads(moved['ai-deployment-manifest.json']), json.loads(e2['ai-deployment-manifest.json'])
    r1, r2 = m1['creationReview33Release'], m2['creationReview33Release']
    check('manifest record: image and imageSourceCommit only', {k for k in r1 if r1[k] != r2.get(k)} == {'image', 'imageSourceCommit'}
          and r2['image'] == D2.IMAGE and r2['imageSourceCommit'] == RECORD['receipt']['sourceCommit'] and set(r1) == set(r2))
    rest = lambda m: {k: v for k, v in m.items() if k not in ('files', 'newTemplateSha256', 'creationReview33Release')}
    check('manifest: otherwise identical (schema, destination, parents)', rest(m1) == rest(m2) and m2['destination'] == new and m2['schema'] == M.SCHEMA_HEAD)
    check('agent image unchanged', t2['compose']['services']['agent']['image'] == D1.AGENT_IMAGE)
    return M


class FakeC:
    def __init__(self, root):
        self.PRIVATE = root/'private'; self.PRIVATE.mkdir(); self.log = []
    def read(self, path, limit=None, owners=(0,), mode=None): return Path(path).read_bytes()
    def write_new(self, path, raw, mode=0o644):
        assert not Path(path).exists(); Path(path).write_bytes(raw); self.log.append(('write', Path(path).name))
    def directory(self, path): assert Path(path).is_dir()
    def fsync_directory(self, path): pass
    def command(self, args, timeout=60, limit=65536): self.log.append(('command', args[0])); return b''
    def docker(self, args, raw=None, timeout=60, limit=65536): return b''
    def inspect(self, kind, name): return {'Id': name}
    def canonical(self, v): return json.dumps(v, sort_keys=True, separators=(',', ':')).encode()


def fake_world(M, tmp, fail_at=None):
    C = FakeC(tmp); root = tmp/'systemd'; root.mkdir()
    failed = C.PRIVATE/M.FAILED; failed.mkdir()
    log = []
    R = types.SimpleNamespace(ROOT=root, NAME='ret', PREVIOUS='ret32', ENTRY=b'entry')
    def own(host, folder=None):
        folder = folder or host.folder
        return {root/'ret.service': (b'service ' + str(folder).encode(), 0o644), root/'ret.timer': (b'timer', 0o644), folder/'maintenance.py': (R.ENTRY, 0o400)}
    R.own = own; R.previous = lambda host: {}; R.verify_files = lambda host, assets: all(Path(p).read_bytes() == v[0] for p, v in assets.items() if v[0] is not None) or (_ for _ in ()).throw(ValueError('RET_FILE'))
    R.unit_state = lambda host, name: (b'disabled', b'inactive') if name == 'ret' else (b'enabled', b'active')
    R.verify = lambda host, enabled=False: R.verify_files(host, own(host))
    R.disable_own = lambda host: log.append('disable-own')
    S = types.SimpleNamespace(RETENTION=R, NATIVE=types.SimpleNamespace(host_preflight=lambda: {'nginx': True}),
        SCHEMA=types.SimpleNamespace(live=lambda host: log.append('schema-live'), ledger=lambda C_, c: [{'id': 'x'}], INPUTS={'after': [{'id': 'x'}]}))
    for p, (raw, mode) in own(None, failed).items():
        if p.parent == root: p.write_bytes(raw)
    files = {'install.sql': b'SQL'}
    rec = lambda n, v: (failed/(n + '.json')).write_bytes(json.dumps(v).encode())
    D1 = types.SimpleNamespace(AFTER=M.V1_ROOT, IMAGE='img-v1', AGENT_IMAGE='agent', OLD_IMAGE='img32', derive=lambda r, w: {'ai-deployment-manifest.json': b'1'})
    D2 = types.SimpleNamespace(AFTER=M.V2_ROOT, IMAGE='img-v2', AGENT_IMAGE='agent', IMAGE_SOURCE='hotfix', derive=lambda r, w: {'ai-deployment-manifest.json': b'2'})
    initial = b'{"revision":289}'
    (failed/'maintenance.py').write_bytes(b'codex')
    rec('intent', dict(scope=dict(operation=M.FAILED, afterManifest=M.V1['manifest'], afterImage='img-v1'), progressSha256=M.sha(initial)))
    rec('failure', dict(phase='start-new', code='AI_DEPLOY_COMMAND_FAILED', automaticRetry=False))
    rec('recovery-required', dict(admissionOpen=False, automaticRetry=False, volumesRemoved=False, databasesRestored=False))
    rec('schema-installed', dict(schema=M.SCHEMA_HEAD, migrations=9, sqlSha256=M.sha(b'SQL'), policyActivated=False, verified=True))
    rec('after-start-claim', dict(unit='ido-mobile-candidate-v1.service', runtime='after'))
    rec('new-selected', dict(state=dict(runtimeTemplateSha256=M.V1['template'])))
    for folder in (M.V1_ROOT, M.V2_ROOT): pass

    class Gate:
        def verify(self): return False

    class FakeHost:
        def __init__(self):
            self.C, self.initial_raw, self.intent, self.cleanup_mode, self.schema_committed = C, initial, None, False, False
            self.progress = types.SimpleNamespace(close=lambda: None)
            self.units = types.SimpleNamespace(UNITS=('main', 'recovery'))
            self.gates = {'before': Gate(), 'after': Gate()}
            self.health = types.SimpleNamespace(verify_all_stopped=lambda: True)
            self.reader = types.SimpleNamespace(read=lambda: dict(runtimeTemplateSha256=M.V1['template'], resources=dict(volume={'app': 'v'})))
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

    M.verify_hotfix_calls = []
    Recovery = M.recovery_class(FakeHost, S, C, D1, D2, {'ai-deployment-manifest.json': b'1'}, {'ai-deployment-manifest.json': b'2'}, lambda n: b'', {}, files, lambda: {'apiImage': 'img-v2'})
    for folder, data in ((M.V1_ROOT, b'1'), (M.V2_ROOT, b'2')): pass
    return Recovery, C, log, failed, root


def test_flow(M):
    orig_read = FakeC.read
    def read(self, path, limit=None, owners=(0,), mode=None):
        p = str(path).replace('\\', '/')
        if p.startswith(M.V1_ROOT): return b'1'
        if p.startswith(M.V2_ROOT): return b'2'
        return orig_read(self, path)
    FakeC.read = read
    M.V1, M.V2, M.CODEX_ENTRY_SHA = dict(manifest='m1', template='t1'), dict(manifest='m2', template='t2'), M.sha(b'codex')
    M.HOTFIX_RECEIPT_SHA = 'r'
    with tempfile.TemporaryDirectory() as t:
        Recovery, C, log, failed, root = fake_world(M, Path(t))
        host = Recovery()
        result = host.recover()
        check('success: live result', result['status'] == 'creation-review33-service-live' and result['migrationsExecuted'] == 0)
        check('success: order', log == ['close-gates', 'select', 'start', 'schema-live', 'reopen'])
        names = sorted(p.name for p in host.folder.iterdir())
        check('success: records ' + str(names), names == sorted(['intent.json', 'failed-attempt-verified.json', 'retention-leftover-replaced.json',
              'maintenance.py', 'retention-installed.json', 'schema-verified.json']))
        check('success: retention units now ours', (root/'ret.service').read_bytes() == b'service ' + str(host.folder).encode())
        check('failed attempt untouched', sorted(p.name for p in failed.iterdir()) == sorted(['maintenance.py', 'intent.json', 'failure.json',
              'recovery-required.json', 'schema-installed.json', 'after-start-claim.json', 'new-selected.json']))
    with tempfile.TemporaryDirectory() as t:
        Recovery, C, log, failed, root = fake_world(M, Path(t), fail_at='start')
        host = Recovery(); result = host.recover()
        check('failure: recovery-required result', result['status'] == 'review33-recovery-required' and result['failure']['phase'] == 'start-review33-v2'
              and result['failure']['code'] == 'AI_DEPLOY_COMMAND_FAILED' and result['automaticRetry'] is False)
        check('failure: stop path, no reopen/restore ' + str(log), log == ['close-gates', 'select', 'start', 'close-gates', 'disable-own', 'close-gates', 'stop'])
        check('failure: records', (host.folder/'failure.json').exists() and json.loads((host.folder/'recovery-required.json').read_bytes())['databasesRestored'] is False)
        check('failure: second recover refused (folder claimed)', refuses(lambda: Recovery().recover(), 'REVIEW33_RECOVERY_ALREADY_CLAIMED'))
    for name, mutate, code in (
            ('tampered failure', lambda f: (f/'failure.json').write_text('{"phase":"migrate"}'), 'REVIEW33_RECOVERY_FAILURE_CHANGED'),
            ('complete present', lambda f: (f/'complete.json').write_text('{}'), 'REVIEW33_RECOVERY_FAILED_ATTEMPT_CHANGED'),
            ('other runner', lambda f: (f/'maintenance.py').write_bytes(b'x'), 'REVIEW33_RECOVERY_FAILED_RUNNER_CHANGED'),
            ('schema record', lambda f: (f/'schema-installed.json').write_text('{"migrations":8}'), 'REVIEW33_RECOVERY_SCHEMA_RECORD_CHANGED')):
        with tempfile.TemporaryDirectory() as t:
            Recovery, C, log, failed, root = fake_world(M, Path(t)); mutate(failed)
            host = Recovery()
            check('refuses ' + name, refuses(host.recover, code) and not host.folder.exists() and log == [])
    with tempfile.TemporaryDirectory() as t:
        Recovery, C, log, failed, root = fake_world(M, Path(t)); host = Recovery()
        host.window.elapsed = lambda a, b: 2800
        result = host.recover()
        check('window: start refused after 2700s, stopped', result['status'] == 'review33-recovery-required' and result['failure']['code'] == 'REVIEW33_RECOVERY_WINDOW_EXPIRED')
    FakeC.read = orig_read


def refuses(fn, code):
    try: fn()
    except ValueError as e: return str(e) == code or print('  got', e) or False
    return False


if __name__ == '__main__':
    M = test_derivation(sys.argv[1], sys.argv[2])
    test_flow(M)
    print('FAILED' if failures else 'ALL PASSED', len(failures)); sys.exit(1 if failures else 0)
