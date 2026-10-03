"""Read-only diagnostic boundaries and exact delivered controller composition."""
import ast
import base64
import contextlib
import copy
import hashlib
import importlib.util
import json
import sys
import types
import zlib
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
FINAL = ROOT / '.tmp/restriction-activation-a4d2cb3a381e/ido-restriction-activate-20261003.py'
PARENT = ROOT / '.tmp/saved-work-live-20261002/host-runtime'


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('.', '_'), HERE / name)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def diagnostic():
    return load('restriction-diagnostic.py')


@pytest.fixture(scope='module')
def sealed_parts():
    if not FINAL.is_file() or not PARENT.is_dir():
        pytest.skip('Exact delivered a4d2cb3a381e envelope and pinned public parent runtime required')
    raw = FINAL.read_bytes()
    assert hashlib.sha256(raw).hexdigest() == '57075216bc7cf9bb0cdb20db8fb342cf908bd7b9460435ee78ee27032327bb80'
    sealed = ast.literal_eval(next(n.value for n in ast.parse(raw).body
        if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name) and n.targets[0].id == 'SEALED'))
    parts = {}
    for name, proof in sealed.items():
        value = zlib.decompress(base64.b64decode(proof['data']))
        assert len(value) == proof['bytes'] and hashlib.sha256(value).hexdigest() == proof['sha256']
        parts[name] = value
    assert len(parts) == 16
    return parts


@pytest.fixture
def state(diagnostic, tmp_path, monkeypatch):
    sha = lambda raw: hashlib.sha256(raw).hexdigest()
    canonical = lambda value: json.dumps(value, sort_keys=True, separators=(',', ':')).encode()
    derive = types.SimpleNamespace(ID='d' * 32, BEFORE=str(tmp_path / 'before'), AFTER=str(tmp_path / 'after'),
        OPERATION='fixture-operation', PARENT=sha(b'old-manifest'), OLD_TEMPLATE=sha(b'old-template'),
        OLD_IMAGES={'api': 'api-image', 'agent': 'agent-image'})
    trust = types.SimpleNamespace(PRIVATE=tmp_path / 'private', verify_trust=lambda _: None)
    raw = {Path(derive.BEFORE) / 'ai-deployment-manifest.json': b'old-manifest',
        Path(derive.BEFORE) / 'runtime/linux-runtime-template.json': b'old-template',
        Path(derive.AFTER) / 'ai-deployment-manifest.json': b'new-manifest',
        Path(derive.AFTER) / 'runtime/linux-runtime-template.json': b'new-template',
        Path(derive.BEFORE) / 'admission/open.json': canonical({'executionId': derive.ID,
            'format': 'ido-ai-admission-v1', 'open': True}) + b'\n'}
    monkeypatch.setattr(diagnostic, 'MANIFEST', sha(b'new-manifest'))
    monkeypatch.setattr(diagnostic, 'TEMPLATE', sha(b'new-template'))
    services = {}
    for index, (role, image) in enumerate({**derive.OLD_IMAGES, 'app-db': 'db-image'}.items()):
        name = 'api-start.mjs' if role == 'api' else 'agent-start.py'
        services[role] = {'Id': str(index) * 64, 'Image': image, 'State': {'Running': True,
            'OOMKilled': False, 'StartedAt': 'fixed-start'}, 'RestartCount': 0,
            'Config': {'Labels': {'io.ido.mobile-candidate-deployment': derive.ID,
                                  'io.ido.mobile-candidate-role': role}},
            'Mounts': [] if role == 'app-db' else [{'Source': str(Path(derive.BEFORE) / 'release' / derive.ID / name),
                'Destination': '/candidate-start.mjs' if role == 'api' else '/candidate/agent-start.py'}]}
    calls = []
    def read(path, **options):
        calls.append(('read', path.name, options))
        return raw[path]
    def inspect(kind, name):
        assert kind == 'container'
        prefix = 'ido-mobile-candidate-v1-' + derive.ID + '-'
        assert name.startswith(prefix)
        calls.append(('inspect', name.removeprefix(prefix)))
        return copy.deepcopy(services[name.removeprefix(prefix)])
    common = types.SimpleNamespace(read=read, inspect=inspect, sha=sha, canonical=canonical,
        POSTGRES='db-image', target=lambda: calls.append(('target',)))
    return types.SimpleNamespace(derive=derive, trust=trust, common=common, raw=raw, services=services, calls=calls)


@pytest.mark.parametrize('fault,code', [
    ('applied', 'DIAGNOSTIC_APPLY_ALREADY_ATTEMPTED'), ('api-image', 'DIAGNOSTIC_OLD_RUNTIME_NOT_READY'),
    ('agent-stopped', 'DIAGNOSTIC_OLD_RUNTIME_NOT_READY'), ('db-label', 'DIAGNOSTIC_OLD_RUNTIME_NOT_READY'),
    ('mount', 'DIAGNOSTIC_OLD_RUNTIME_MOUNT_CHANGED'), ('staged-manifest', 'DIAGNOSTIC_RUNTIME_FILES_CHANGED'),
    ('staged-template', 'DIAGNOSTIC_RUNTIME_FILES_CHANGED'), ('admission', 'DIAGNOSTIC_OLD_ADMISSION_NOT_OPEN'),
])
def test_snapshot_refuses_applied_drift_or_closed_admission(diagnostic, state, fault, code):
    derive = state.derive
    if fault == 'applied':
        (state.trust.PRIVATE / derive.OPERATION).mkdir(parents=True)
    elif fault == 'api-image':
        state.services['api']['Image'] = 'different-image'
    elif fault == 'agent-stopped':
        state.services['agent']['State']['Running'] = False
    elif fault == 'db-label':
        state.services['app-db']['Config']['Labels']['io.ido.mobile-candidate-role'] = 'api'
    elif fault == 'mount':
        state.services['api']['Mounts'][0]['Source'] = '/different-release/api-start.mjs'
    else:
        name = 'ai-deployment-manifest.json' if fault == 'staged-manifest' else 'runtime/linux-runtime-template.json'
        path = Path(derive.BEFORE) / 'admission/open.json' if fault == 'admission' else Path(derive.AFTER) / name
        state.raw[path] += b'changed'
    with pytest.raises(ValueError, match=code):
        diagnostic.snapshot(state.common, state.trust, derive)
    if fault == 'applied':
        assert not state.calls


def test_snapshot_returns_only_stable_public_identity_tuples(diagnostic, state):
    result = diagnostic.snapshot(state.common, state.trust, state.derive)
    assert result == {role: (row['Id'], 'fixed-start', 0) for role, row in state.services.items()}
    assert state.calls[-3:] == [('inspect', 'api'), ('inspect', 'agent'), ('inspect', 'app-db')]
    assert ('read', 'open.json', {'mode': 0o444}) in state.calls


class RecordingTrace:
    def __init__(self):
        self.events, self.stack = [], []
    @contextlib.contextmanager
    def phase(self, name):
        self.events.append(('enter', name))
        self.stack.append(name)
        try:
            yield
        finally:
            assert self.stack.pop() == name
            self.events.append(('exit', name))


@pytest.mark.parametrize('failure', [None, 'host-init', 'host-context', 'trust'])
def test_instrument_real_sealed_composition_preserves_trust_returns_and_exceptions(
        diagnostic, sealed_parts, tmp_path, failure):
    parts = sealed_parts
    activation = types.ModuleType('actual_sealed_activation')
    exec(compile(parts['activation.py'], '/sealed/activation.py', 'exec'), activation.__dict__)  # noqa: S102 - exact pinned owned delivery source  # noqa: S102 - exact digest-verified delivered activation source
    activation.PROOFS = parts['expected-proofs.py']
    control, trust, derive = activation.controller(parts, None)
    trace = RecordingTrace()
    diagnostic.instrument(control, trace)
    entry_source = b"""import types
AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
failure = None
def module(name,raw,path):
 return types.SimpleNamespace(AUTHORITY=AUTHORITY)
def context(*args):
 if failure is not None: raise failure
 return {'modules':{'health':types.SimpleNamespace(AUTHORITY=AUTHORITY)}}, args, {}
"""
    entry = control.module('fixture_entry', entry_source, Path('maintenance-host-entry.py'))
    refused = ValueError('AI_DEPLOY_COMMAND_FAILED')
    if failure == 'host-context':
        entry.failure = refused
    calls = []
    files = derive.derive(lambda name: (PARENT / name).read_bytes())
    switch = control.module('switch', parts['runtime/rollout-switch.py'], Path('rollout-switch.py'))
    flow = control.module('flow', parts['runtime/legacy-flow.py'], Path('legacy-flow.py'))
    switch.configure(flow)
    plan = switch.scope(derive, activation.sha(files['ai-deployment-manifest.json']),
                         activation.sha(files['runtime/linux-runtime-template.json']))
    activation.validate_plan(plan, derive, trust, {'manifest': diagnostic.MANIFEST,
        'template': diagnostic.TEMPLATE}, parts['output-review-maintenance.py'])
    current = {'authoritySha256': trust.PIN}
    tls = {'status': 'startup-tls-verified', 'cipherSha256': 'a' * 64,
        'leafSha256': 'b' * 64, 'authoritySha256': trust.PIN, 'notAfterEpoch': 1798679384,
        'runtimes': [derive.BEFORE, derive.AFTER], 'minimumRemainingSeconds': 604800,
        'operationReserveSeconds': 1800}
    def trusted(_):
        calls.append('trust')
        if failure == 'trust':
            raise refused
        return {'files': {'tls.cred': {'sha256': tls['cipherSha256']}}, 'tlsReport': tls}
    trust.verify_trust = trusted
    trust.verify_images = lambda *_: calls.append('verify-images')
    activation.read_images = lambda *_: calls.append('read-images') or derive.IMAGES['api']
    def read(path, **_kw):
        if path == Path(derive.BEFORE) / 'ai-deployment-manifest.json':
            return (PARENT / 'ai-deployment-manifest.json').read_bytes()
        return files[path.relative_to(Path(derive.AFTER)).as_posix()]
    def command(args, **_kw):
        if args[-1] == 'check':
            assert args == ['/usr/bin/python3', '-I', '-B', '-c', parts['output-review-maintenance.py'].decode(), 'check']
            calls.append('maintenance-check')
            return json.dumps({'status': 'output-review-schema-not-installed',
                'schemaChecksum': derive.OUTPUT_REVIEW_SCHEMA, 'alreadyPresent': False,
                'preservedSchemasVerified': True, 'maintenanceContainerRemoved': True,
                'historicalMigrationsRewritten': False, 'runtimeSwitched': False, 'paidCalls': 0, 'mobileBuilds': 0}).encode()
        calls.append('startup-tls')
        return json.dumps(tls).encode()
    token = object()
    class Base:
        def __init__(self, supplied):
            assert supplied is token
            if failure == 'host-init':
                raise refused
            ctx, _, _ = entry.context(token)
            assert ctx['modules']['health'].AUTHORITY == trust.PIN
            self.C = types.SimpleNamespace(read=read, inspect=lambda _kind, image: {'Id': image}, command=command)
            self.sources, self.installed_sha = {}, 'synthetic-installed'
            self.verifier = types.SimpleNamespace(verify=lambda _: {})
            self.intent = None
            self.folder = tmp_path / 'unused-operation'
            self.health = types.SimpleNamespace(verify_ready=lambda *_: True)
            self.gates = {'after': types.SimpleNamespace(verify=lambda: False)}
            self.binding = types.SimpleNamespace(baseline_units=dict)
            self.db = types.SimpleNamespace(allowed={}, database=lambda _: {}, binding=lambda _: token)
            self.reader = types.SimpleNamespace(read=lambda: copy.deepcopy(current))
            self.units = types.SimpleNamespace(AUTHORITY=trust.PIN)
        def lease(self):
            calls.append('lease')
        def verify_release_inputs(self):
            return token
        def selected(self):
            return 'before'
        def live_database(self):
            return token
        def theme_health(self):
            return True
        def close(self):
            return token
    database = types.SimpleNamespace(DATABASE='ido_mobile_candidate_' + derive.ID, SYSTEM='7683155203019587622',
        OID='16384', idle=lambda _: True, identity=lambda _: None, status=lambda _: True)
    operations = types.SimpleNamespace(OPERATIONS_SQL='fixed-public-sql', operations_fingerprint=lambda _: {})
    cls = switch.host_class(types.SimpleNamespace(Switch=Base), derive, files, operations, database, b'UNUSED')
    if failure:
        with pytest.raises(ValueError) as caught:
            host = cls(token)
            host.check()
        assert caught.value is refused
        assert ('enter', 'host-init') in trace.events
        if failure == 'trust':
            assert calls == ['lease', 'trust']
            assert ('enter', 'check') in trace.events and ('enter', 'verify-delivery') in trace.events
        elif failure == 'host-context':
            assert ('enter', 'host-context') in trace.events
    else:
        host = cls(token)
        assert host.verify_release_inputs() is token
        result = host.check()
        assert result['status'] == 'restriction-preflight-passed'
        assert result['restartTlsVerified'] is result['cachedImagesVerified'] is result['preservedSchemasVerified'] is True
        assert result['scope'] == plan and plan['authorityPin'] == trust.PIN
        assert host.close() is token
        assert calls.count('trust') >= 4 and calls.count('maintenance-check') == 1
        assert calls.count('read-images') == calls.count('verify-images') == 1
        for phase in ('host-init', 'host-context', 'check', 'verify-delivery', 'output-review-check', 'startup-tls', 'close'):
            assert ('enter', phase) in trace.events and ('exit', phase) in trace.events
    assert trace.stack == []


@pytest.mark.parametrize('failure', [None, 'check', 'incomplete', 'runtime-changed', 'admission-closed'])
def test_runner_calls_only_check_and_never_claims_unchanged_after_drift(
        diagnostic, state, sealed_parts, monkeypatch, failure):
    events = []
    module_name = 'restriction_diagnostic_test_boundary'
    boundary = types.ModuleType(module_name)
    def run(mode, consent):
        events.append((mode, consent))
        assert mode == 'check' and consent is None
        if failure in ('runtime-changed', 'admission-closed'):
            if failure == 'runtime-changed':
                state.services['api']['RestartCount'] = 1
            else:
                state.raw[Path(state.derive.BEFORE) / 'admission/open.json'] = b'closed'
            raise ValueError('AI_DEPLOY_COMMAND_FAILED')
        if failure == 'check':
            raise ValueError('AI_DEPLOY_COMMAND_FAILED')
        return {'restartTlsVerified': True, 'cachedImagesVerified': True,
                'preservedSchemasVerified': failure != 'incomplete', 'scope': {'synthetic': True}}
    boundary.module = lambda _raw, _name: state.common
    boundary.controller = lambda *_: (types.SimpleNamespace(run=run, module=lambda *_: None), state.trust, state.derive)
    boundary.read_images = lambda *_: events.append(('read-images',))
    boundary.validate_plan = lambda *_: events.append(('validate-plan',))
    boundary.run = lambda *_: pytest.fail('activation entrypoint must never run')
    monkeypatch.setitem(sys.modules, module_name, boundary)
    parts = {'activation.py': ('from ' + module_name + ' import module,controller,read_images,validate_plan,run\n').encode(),
        'diagnostic-trace.py': (HERE / 'restriction-diagnostic-trace.py').read_bytes(),
        'expected-proofs.py': b'EXPECTED={}\n', 'common.py': b'synthetic-boundary-only',
        'output-review-maintenance.py': sealed_parts['output-review-maintenance.py']}
    result = diagnostic.diagnose(parts)
    assert events.count(('check', None)) == 1
    assert all(event[0] not in ('stage', 'apply', 'cleanup') for event in events)
    assert result['preflightPassed'] is (failure is None)
    changed = failure in ('runtime-changed', 'admission-closed')
    assert result['oldRuntimeUnchanged'] is (not changed)
    assert result['admissionOpenVerified'] is (not changed)
    if changed:
        assert result['stateCheckCode'] in ('DIAGNOSTIC_RUNTIME_CHANGED_DURING_CHECK', 'DIAGNOSTIC_OLD_ADMISSION_NOT_OPEN')
    if failure:
        assert result['code'] in ('AI_DEPLOY_COMMAND_FAILED', 'DIAGNOSTIC_PREFLIGHT_INCOMPLETE')
    assert result['databaseWrites'] == result['serverImageBuilds'] == result['mobileBuilds'] == result['paidCalls'] == 0
    assert result['runtimeSwitched'] is False and result['automaticRetry'] is False
