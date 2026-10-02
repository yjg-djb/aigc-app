"""Isolated Linux continuation rehearsal; systemd/Docker/HTTP are explicit fixtures."""
import fcntl
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import types
from pathlib import Path
from unittest.mock import patch

import pytest

ROOT = Path(__file__).resolve().parents[2]
HERE = ROOT / 'ops/designer-workspace'
MIRROR = ROOT / '.tmp/workspace-drafts-live-20261001/host-runtime'
ORIGINAL = ROOT / '.tmp/workspace-confirmed-delivery-1a485f6af0d4/ido-workspace-confirmed-update-20261001.py'


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


P = load(HERE / 'prepare-confirmed-resume.py')
RAW, COMMAND = P.assemble((HERE / 'confirmed-resume-template.py').read_bytes(),
                          (HERE / 'rollout-switch.py').read_bytes().replace(b'\r\n', b'\n'))
R = types.ModuleType('resume')
exec(compile(RAW, '/verified-memory/resume', 'exec'), R.__dict__)  # noqa: S102 - exercise sealed local source
C = load(ROOT / '.tmp/business-release/designer-runtime-20260922-v6/operations/deployment-common.py')


def composition():
    previous, parts = R.inputs(ORIGINAL.read_bytes())
    control = R.controller(previous, parts)
    derive = control.module('derive', parts['runtime/derive-runtime.py'], Path('derive-runtime.py'))
    files = derive.derive(lambda n: (MIRROR / n).read_bytes())
    switch = control.module('switch', parts['runtime/rollout-switch.py'], Path('rollout-switch.py'))
    switch.configure(R.module(parts['runtime/legacy-flow.py'], 'flow'))
    plan = switch.scope(derive, R.sha(files['ai-deployment-manifest.json']), R.sha(files['runtime/linux-runtime-template.json']))
    return previous, parts, control, derive, files, switch, plan


def test_exact_new_scope_and_unchanged_previously_staged_files():
    u, parts, _, _, files, _, plan = composition()
    R.validate_plan(plan, u)
    assert len(files) == 90 and R.sha(files['ai-deployment-manifest.json']) == R.AFTER_MANIFEST
    assert R.sha(files['runtime/linux-runtime-template.json']) == R.AFTER_TEMPLATE
    old = u.control(u.unpack(), R.API)
    original_derive = old.module('derive', parts['runtime/derive-runtime.py'], Path('derive-runtime.py'))
    assert original_derive.derive(lambda n: (MIRROR / n).read_bytes()) == files
    assert plan['operation'] != u.OPERATION and plan['authorityPin'] == R.PIN
    assert parts['runtime/rollout-switch.py'] == (HERE / 'rollout-switch.py').read_bytes().replace(b'\r\n', b'\n')
    assert parts['runtime/schema.sql'] == u.NO_DDL
    assert COMMAND.startswith(b'sudo -n python3 -I -B -') and COMMAND.endswith(b'IDO_CONFIRMED_RESUME\n')


@pytest.mark.parametrize('field,value', [('operation', 'workspace-confirmed-switch-20261001-v1'),
    ('authorityPin', R.OLD_PIN), ('afterManifest', '0'*64), ('afterTemplate', '0'*64),
    ('sourceCommit', '0'*40), ('schemaChanged', True), ('newStarts', 2),
    ('tlsRecoveryReceipt', '0'*64), ('startupTlsReserveSeconds', 0)])
def test_scope_drift_rejected(field, value):
    u, *_, plan = composition()
    with pytest.raises(ValueError, match='RESUME_SCOPE_CHANGED'):
        R.validate_plan({**plan, field: value}, u)


def test_sealed_tampering_rejected(monkeypatch):
    with pytest.raises(ValueError, match='RESUME_SOURCE_DIGEST'):
        R.inputs(ORIGINAL.read_bytes() + b'\n')
    monkeypatch.setattr(R, 'GUARD', {**R.GUARD, 'sha256': '0'*64})
    with pytest.raises(ValueError, match='RESUME_GUARD_DIGEST'):
        R.inputs(ORIGINAL.read_bytes())


@pytest.fixture
def trust(monkeypatch):
    # Actual protected file reads, synthetic receipt/CA/cipher (no host credentials).
    with tempfile.TemporaryDirectory(dir='/resume-tests') as name:
        folder = Path(name)
        stage = folder / 'stage'
        stage.mkdir(mode=0o700)
        complete, cipher, ca = (folder / n for n in ('complete.json', 'tls.cred', 'authority.pem'))
        for key, value in [('STAGE', stage), ('COMPLETE', complete), ('CIPHER', cipher), ('CA', ca)]:
            monkeypatch.setattr(R, key, value)
        pem = '-----BEGIN CERTIFICATE-----\nZmFrZSB1bml0LXRlc3QgcHVibGljIGNh\n-----END CERTIFICATE-----\n'
        pin = R.sha(R.ssl.PEM_cert_to_DER_cert(pem))
        monkeypatch.setattr(R, 'PIN', pin)
        monkeypatch.setattr(R, 'RECOVERY', {**R.RECOVERY, 'authorityPin': pin})
        receipt = {'executionId': R.ID, 'authorityPin': pin, 'previousAuthority': R.OLD_PIN,
            'runtimeManifest': R.BEFORE_MANIFEST, 'tlsReport': {'notAfterEpoch': 1798679384, 'leafSha256': 'a'*64},
            'files': {'tls.cred': {'bytes': 6, 'sha256': R.sha(b'cipher')}}}
        raw = R.canonical(receipt)
        monkeypatch.setattr(R, 'STAGE_SHA', R.sha(raw))
        for path, data in [(complete, R.canonical(R.RECOVERY)+b'\n'), (cipher, b'cipher'), (ca, pem.encode()),
                           (stage/'receipt.json', raw), (stage/'tls.cred', b'cipher'), (stage/'authority.pem', pem.encode())]:
            path.write_bytes(data)
            path.chmod(0o400)
        yield receipt


@pytest.mark.parametrize('mutation', [None, 'complete', 'missing', 'receipt', 'cipher', 'ca', 'symlink', 'mode'])
def test_actual_protected_recovery_evidence_reads(trust, mutation):
    if mutation == 'complete': R.COMPLETE.write_bytes(R.canonical({**R.RECOVERY, 'admissionOpen': False})+b'\n')
    if mutation == 'missing': R.COMPLETE.unlink()
    if mutation == 'receipt': (R.STAGE/'receipt.json').write_bytes(b'{}')
    if mutation == 'cipher': R.CIPHER.write_bytes(b'wrong!')
    if mutation == 'ca': R.CA.write_bytes(b'wrong')
    if mutation == 'mode': R.CIPHER.chmod(0o666)
    if mutation == 'symlink':
        R.CIPHER.unlink()
        R.CIPHER.symlink_to(R.STAGE/'tls.cred')
    if mutation:
        with pytest.raises((ValueError, OSError, C.DeployError)):
            R.verify_trust(C)
    else:
        assert R.verify_trust(C) == trust


def test_entry_binds_only_active_health_units_state_and_database():
    entry = load(ROOT / 'ops/designer-orders/maintenance-host-entry.py')
    health = load(ROOT / 'ops/mobile-candidate/session-review-health.py')
    ctx = {'modules': {'health': health}}
    entry.context = lambda *a: (ctx, {}, {})
    R.configure_entry(entry)
    assert entry.context(None, None)[0]['modules']['health'].AUTHORITY == R.PIN
    for name in R.PIN_MODULES:
        raw = (ROOT / 'ops/mobile-candidate' / name).read_bytes()
        before = raw
        result = entry.module(name, raw, Path(name))
        assert result.AUTHORITY == R.PIN and raw == before
    unrelated = entry.module('unrelated', ('AUTHORITY = '+repr(R.OLD_PIN)).encode(), Path('historical.py'))
    assert unrelated.AUTHORITY == R.OLD_PIN
    with pytest.raises(ValueError, match='RESUME_ADAPTER_PIN_CHANGED'):
        entry.context(None, None)


@pytest.mark.parametrize('mode,status', [('check','workspace-live'), ('apply','workspace-live'), ('apply','workspace-restored-old')])
def test_operator_uses_only_check_apply_and_never_rebuilds(monkeypatch, mode, status):
    previous, parts, *_, plan = composition()
    events = []
    def run(step, consent):
        events.append(step)
        if step == 'check':
            assert consent is None
            return {'scope': plan, 'restartTlsVerified': True, 'cachedImagesVerified': True}
        assert consent == R.sha(R.canonical(plan))
        return {'status': status, 'admissionOpen': True}
    monkeypatch.setattr(R, 'read_original', lambda: ORIGINAL.read_bytes())
    monkeypatch.setattr(R, 'inputs', lambda _: (previous, parts))
    monkeypatch.setattr(R, 'controller', lambda *a: types.SimpleNamespace(run=run))
    if status == 'workspace-restored-old':
        with pytest.raises(ValueError, match='RESUME_NOT_LIVE_PRESERVE_RECEIPTS'): R.run(mode)
    else:
        assert R.run(mode)['status'] == ('workspace-confirmed-resume-checked' if mode == 'check' else 'workspace-confirmed-resume-live')
    assert events == (['check'] if mode == 'check' else ['check','apply'])
    for invalid in ('all', 'build', 'stage', 'cleanup'):
        with pytest.raises(ValueError, match='RESUME_MODE_INVALID'): R.run(invalid)


@pytest.mark.parametrize('case', ['test_success_backs_up_and_installs_before_single_switch',
    'test_schema_failure_reopens_original_without_restarting', 'test_new_failure_restores_old_once',
    'test_double_failure_leaves_closed_without_repeated_start', 'test_scope_refusal_precedes_mutation',
    'test_template_probe_precedes_open_and_failure_rolls_back'])
def test_actual_inherited_lifecycle_with_resume_scope(tmp_path, case):
    _, _, _, derive, files, switch, _ = composition()
    legacy = load(HERE / 'test_rollout.py')
    legacy.D, legacy.S, legacy.derived = derive, switch, lambda: files
    # Existing failure injection replaces external host transports, not orchestration.
    getattr(legacy, case)(legacy.lifecycle.__wrapped__(tmp_path))


@pytest.mark.parametrize('bad', [None, 'image', 'layers', 'config', 'proof'])
def test_offline_image_proof_without_pull_or_build(bad):
    u, _, control, derive, _, _, _ = composition()
    commands = []
    def inspect(kind, image):
        assert kind == 'image'
        result = {'Id': image, 'RootFS': {'Layers': ['base']}, 'Config': {'Cmd': ['unchanged']}}
        if image == R.API:
            if bad == 'image': result['Id'] = 'wrong'
            if bad == 'layers': result['RootFS']['Layers'] = ['wrong']
            if bad == 'config': result['Config']['Cmd'] = ['wrong']
        return result
    def transient(args, image, **kwargs):
        commands.append(args)
        assert '--pull=never' in args and '--network=none' in args and '--read-only' in args
        assert '--cap-drop=ALL' in args and '--pids-limit=128' in args
        assert not any(arg in ('build','tag','push','pull') for arg in args)
        role = 'api' if image == R.API else 'agent'
        return json.dumps({'status':'offline-image-verified','role':role,'sourceCommit': 'wrong' if bad == 'proof' else derive.IMAGE_SOURCES[role],
            'files':522 if role == 'api' else 143,'runtimeStarted':False,'paidCalls':0, 'databaseWrites':0,
            'schemaChecksum':derive.GENERATION_SCHEMA,'workspaceSchemaChecksum':derive.SCHEMA,'workspaceOperatorVerified':True}).encode()
    common = types.SimpleNamespace(inspect=inspect, transient=transient)
    if bad:
        with pytest.raises(ValueError): R.verify_images(common, u, control, derive)
    else:
        R.verify_images(common, u, control, derive)
        assert len(commands) == 2


def test_real_uid_state_and_atomic_unit_forward_rollback(monkeypatch):
    assert os.geteuid() == 0 and not Path('/var/run/docker.sock').exists()
    _, _, control, derive, files, switch, _ = composition()
    base = control.module('base', (ROOT/'ops/management/switch-management-login-runtime.py').read_bytes(), Path('switch-management-login-runtime.py'))
    # This constructs the real inherited bindings, while this test exercises select(), not service start.
    switch.host_class(base, derive, files, None, None, b'')
    op = base.Switch.__new__(base.Switch)
    names = ['mobile-candidate/session-review-transition-worker.py','mobile-candidate/session-review-transition-channel.py',
             'mobile-candidate/session-review-unit-switch.py',R.TRANSITION]
    op.sources = {n:(ROOT/'ops'/n).read_bytes().replace(b'\r\n',b'\n') for n in names}
    originals = op.sources.copy()
    entry = load(ROOT/'ops/designer-orders/maintenance-host-entry.py')
    R.configure_entry(entry)
    op.module = lambda n: entry.module(n, op.sources[n], Path(n))
    op.worker = op.module(names[0])
    def read(path, *args, **kwargs):
        name = str(path)
        if name.startswith(derive.BEFORE+'/'): return (MIRROR/name.removeprefix(derive.BEFORE+'/')).read_bytes()
        if name.startswith(derive.AFTER+'/'): return files[name.removeprefix(derive.AFTER+'/')]
        return C.read(path, *args, **kwargs)
    op.C = types.SimpleNamespace(read=read, directory=C.directory, fsync_directory=C.fsync_directory)
    bundle = op.worker_sources(False)
    modules = op.worker.load_sources(bundle)
    assert modules['transition'].AUTHORITY == R.PIN and op.sources == originals
    H = entry.module('reader', (ROOT/'ops/mobile-candidate/session-review-host.py').read_bytes(), Path('session-review-host.py'))
    H.TEMPLATES = {'before':base.OLD_TEMPLATE,'after':base.NEW_TEMPLATE}
    owner = types.SimpleNamespace(pw_name='ecs-user',pw_uid=1000,pw_gid=1000,pw_dir='/home/ecs-user')
    state_dir = Path('/var/lib/ido-mobile-candidate-v1')
    state_dir.mkdir(mode=0o700)
    os.chown(state_dir,1000,1000)
    state = {'format':'ido-linux-supervisor-state-v1','executionId':R.ID,'authoritySha256':R.PIN,
        'runtimeTemplateSha256':base.OLD_TEMPLATE,'revision':1960,'status':'stopped','pending':None,
        'resources':{'container':{},'network':{},'volume':{r:'ido-mobile-candidate-v1-'+R.ID+'-'+r for r in ('app-db','identity-db')}}}
    path = state_dir/'state.json'
    path.write_bytes(R.canonical(state))
    path.chmod(0o600)
    os.chown(path,1000,1000)
    reader = H.StateReader({'before':modules['old-state'],'after':modules['new-state']})
    op.reader = reader
    op.progress = types.SimpleNamespace(fd=os.open('/resume-tests/lock',os.O_CREAT|os.O_EXCL|os.O_RDWR,0o600))
    fcntl.flock(op.progress.fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
    unit = op.module(names[2])
    unit.BEFORE, unit.AFTER = derive.BEFORE, derive.AFTER
    baseline = {u:{'unit':b'[Service]\n# fixture\n','theme':b'[Service]\n# theme\n'} for u in unit.UNITS}
    for u,row in baseline.items():
        folder = unit.ROOT/(u+'.d')
        folder.mkdir(parents=True,exist_ok=True)
        for file,raw in [(unit.ROOT/u,row['unit']),(folder/unit.THEME,row['theme']),(folder/unit.DROPIN,unit.dropins(derive.BEFORE)[u])]:
            file.write_bytes(raw)
            file.chmod(0o644)
    def effective(key):
        expected = unit.dropins(derive.BEFORE if key == 'before' else derive.AFTER)
        assert {u:read(unit.ROOT/(u+'.d')/unit.DROPIN) for u in baseline} == expected
        assert all(R.PIN.encode() in raw and R.OLD_PIN.encode() not in raw for raw in expected.values())
        return True
    op.binding = types.SimpleNamespace(baseline_units=lambda:baseline,verify_effective_units=effective)
    op.stopped = lambda: reader.read()['status'] == 'stopped'
    op.verify_delivery = lambda: True  # Full 90-file derivation checked above, service transports remain fixtures.
    op.record = lambda name,value: None
    def systemctl(*args):
        if args == ('daemon-reload',): return b''
        if args[0] == 'show' and args[-1] == '--value': return b'inactive\n'
        u = args[1]
        folder = unit.ROOT/(u+'.d')
        return f'FragmentPath={unit.ROOT/u}\nDropInPaths={folder/unit.THEME} {folder/unit.DROPIN}\nNeedDaemonReload=no\n'.encode()
    op.systemctl = systemctl
    original_command = op.worker.worker_command
    def command(values):
        result = original_command(values)
        assert result[0] == '/usr/bin/python3'
        result[0] = sys.executable
        return result
    try:
        with patch.object(base.pwd,'getpwnam',return_value=owner), patch.object(H,'account',return_value=owner), patch.object(op.worker,'worker_command',side_effect=command):
            op.select()
            assert reader.read()['runtimeTemplateSha256'] == base.NEW_TEMPLATE and reader.read()['revision'] == 1961
            op.select(reverse=True)
            assert reader.read()['runtimeTemplateSha256'] == base.OLD_TEMPLATE and reader.read()['revision'] == 1962
            assert reader.read()['authoritySha256'] == R.PIN and path.stat().st_uid == 1000
            assert op.sources == originals
            effective('before')
            old = H.AUTHORITY
            H.AUTHORITY = R.OLD_PIN
            with pytest.raises(modules['old-state'].StateError, match='STATE_BINDING_MISMATCH'): reader.read()
            H.AUTHORITY = old
            with patch.object(op.worker, 'load_sources', side_effect=ValueError('fixture')), pytest.raises(ValueError, match='fixture'):
                op.worker_sources(False)
            assert op.sources == originals
    finally:
        os.close(op.progress.fd)


def test_real_public_release_validation_with_new_authority():
    _, _, _, derive, files, _, _ = composition()
    assert any(row.split()[1:3] == ['/srv','tmpfs'] for row in Path('/proc/mounts').read_text().splitlines())
    for name,raw in files.items():
        path = Path(derive.AFTER)/name
        path.parent.mkdir(parents=True,exist_ok=True)
        path.write_bytes(raw)
        path.chmod(0o444)
    program = ('import importlib.util,json;from pathlib import Path;'
        'p=Path('+repr(derive.AFTER)+')/"runtime/linux-release.py";'
        's=importlib.util.spec_from_file_location("release",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);'
        'r=m.verify_release_inputs('+repr(R.ID)+','+repr(R.PIN)+');print(json.dumps(r.recheck()));r.close()')
    def uid():
        os.setgid(1000)
        os.setuid(1000)
    proof = json.loads(subprocess.run([sys.executable,'-I','-B','-c',program],capture_output=True,
                      timeout=30,check=True,preexec_fn=uid).stdout)
    assert proof['status'] == 'public-release-inputs-verified' and proof['credentialsRead'] is False


@pytest.mark.parametrize('change', [None, 'cipherSha256', 'leafSha256', 'notAfterEpoch'])
def test_startup_proof_must_match_recovered_receipt(monkeypatch, change):
    _, _, _, derive, files, switch, _ = composition()
    cls = switch.host_class(types.SimpleNamespace(Switch=object), derive, files, None, None, b'')
    host = cls.__new__(cls)
    proof = {'status':'startup-tls-verified','cipherSha256':'a'*64,'leafSha256':'b'*64,
        'authoritySha256':R.PIN,'notAfterEpoch':1798679384,'runtimes':[derive.BEFORE,derive.AFTER],
        'minimumRemainingSeconds':604800,'operationReserveSeconds':1800}
    receipt = {'files':{'tls.cred':{'sha256':'a'*64}}, 'tlsReport':{'leafSha256':'b'*64,'notAfterEpoch':1798679384}}
    if change:
        proof[change] = 1798679385 if change == 'notAfterEpoch' else 'c'*64
    host.lease = host.verify_delivery = lambda: True
    host.units = types.SimpleNamespace(AUTHORITY=R.PIN)
    host.reader = types.SimpleNamespace(read=lambda:{'authoritySha256':R.PIN})
    host.C = types.SimpleNamespace(command=lambda *a, **k: json.dumps(proof).encode())
    monkeypatch.setattr(R, 'verify_trust', lambda _: receipt)
    if change:
        with pytest.raises(ValueError, match='RESUME_STARTUP_TLS_CHANGED'): host.verify_startup_tls()
    else:
        assert host.verify_startup_tls() == proof


def test_consumed_new_operation_refused_before_tls_images_or_mutation(tmp_path):
    _, _, _, derive, files, switch, _ = composition()
    cls = switch.host_class(types.SimpleNamespace(Switch=object), derive, files, None,
                            types.SimpleNamespace(status=lambda h: True), b'')
    host = cls.__new__(cls)
    host.lease = host.verify_delivery = host.verify_release_inputs = lambda: True
    host.selected = lambda: 'before'
    host.health = types.SimpleNamespace(verify_ready=lambda *a: True)
    host.gates = {'after':types.SimpleNamespace(verify=lambda:False)}
    host.live_database = host.live_review = host.theme_health = lambda: True
    host.binding = types.SimpleNamespace(baseline_units=dict)
    host.folder = tmp_path/R.OPERATION
    host.folder.mkdir()
    with pytest.raises(ValueError, match='FLOW_OPERATION_ALREADY_EXISTS'): host.check()


@pytest.mark.parametrize('change', [None, 'digest', 'symlink', 'mode'])
def test_original_file_is_read_without_execution_or_modification(monkeypatch, change):
    with tempfile.TemporaryDirectory(dir='/resume-tests') as name:
        file = Path(name)/'original.py'
        raw = ORIGINAL.read_bytes()
        file.write_bytes(raw if change != 'digest' else raw.replace(b'import base64', b'import random', 1))
        file.chmod(0o644)
        monkeypatch.setattr(R, 'ORIGINAL', file)
        monkeypatch.setattr(R.pwd, 'getpwnam', lambda _:types.SimpleNamespace(pw_uid=1000,pw_dir='/home/ecs-user'))
        if change == 'symlink':
            target = file.with_name('linked.py')
            target.write_bytes(raw)
            file.unlink()
            file.symlink_to(target)
        if change == 'mode': file.chmod(0o666)
        if change:
            with pytest.raises((ValueError,OSError)): R.read_original()
        else:
            assert R.read_original() == raw and file.read_bytes() == raw
