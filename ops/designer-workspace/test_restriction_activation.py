"""Actual sealed controller composition with synthetic read-only host I/O.

The pinned public parent snapshot and prepared parts are local acceptance inputs.
No server command, container, database connection, model or build is invoked.
"""
import ast
import copy
import hashlib
import importlib.util
import json
import types
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PREPARED = ROOT / '.tmp/restriction-activation-rehearsal/source'
PARENT = ROOT / '.tmp/saved-work-live-20261002/host-runtime'
BUILD = ROOT / '.tmp/restriction-images-a0819a1b0a06/ido-restriction-images-20261003.py'


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('.', '_'), HERE / name)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


@pytest.fixture(scope='module')
def parts():
    if not PREPARED.is_dir() or not (PARENT / 'ai-deployment-manifest.json').is_file() or not BUILD.is_file():
        pytest.skip('Pinned parent runtime and sealed image/activation preparations are required')
    values = {path.relative_to(PREPARED).as_posix(): path.read_bytes()
              for path in PREPARED.rglob('*') if path.is_file()}
    assert len(values) == 16
    # Pick up only the independently reviewed source files while wrappers remain
    # the actual legacy bytes selected by the preparer, not handwritten stand-ins.
    for name in ('activation.py', 'restriction-rollout.py', 'output-review-maintenance.py'):
        local = 'restriction-activation.py' if name == 'activation.py' else name
        values[name] = (HERE / local).read_bytes().replace(b'\r\n', b'\n')
    return values


@pytest.fixture
def composition(parts):
    activation = load('restriction-activation.py')
    activation.PROOFS = parts['expected-proofs.py']
    control, trust, derive = activation.controller(parts, None)
    actual_derive = control.module('derive', parts['runtime/derive-runtime.py'], Path('derive-runtime.py'))
    files = actual_derive.derive(lambda name: (PARENT / name).read_bytes())
    switch = control.module('switch', parts['runtime/rollout-switch.py'], Path('rollout-switch.py'))
    flow = control.module('flow', parts['runtime/legacy-flow.py'], Path('legacy-flow.py'))
    switch.configure(flow)
    staged = {'manifest': activation.sha(files['ai-deployment-manifest.json']),
              'template': activation.sha(files['runtime/linux-runtime-template.json'])}
    plan = switch.scope(actual_derive, staged['manifest'], staged['template'])
    return activation, control, trust, derive, files, switch, flow, staged, plan


def test_real_composition_preserves_trust_scope_inside_durable_flow(parts, composition):
    activation, control, trust, derive, files, switch, flow, staged, plan = composition
    activation.validate_plan(plan, derive, trust, staged, parts['output-review-maintenance.py'])
    assert control.AUTHORITY == trust.PIN
    assert flow.FOLDER == derive.OPERATION == 'restriction-switch-20261003-v1'
    assert flow.scope(derive, staged['manifest'], staged['template']) == plan
    assert plan['authorityPin'] == trust.PIN and plan['reuseBuiltImages'] is True
    assert plan['schemaActivation'] == 'after-closed-idle-backup-before-service-stop'
    assert plan['updatedRoles'] == ['api', 'agent'] and plan['images'] == derive.IMAGES
    assert len(files) == 90
    database = types.SimpleNamespace(DATABASE='ido_mobile_candidate_' + derive.ID,
        SYSTEM='7683155203019587622', OID='16384', idle=lambda _: True)
    cls = switch.host_class(types.SimpleNamespace(Switch=type('Base', (), {})), derive,
                            files, None, database, b'UNUSED')
    dictionaries = [c.__dict__ for c in cls.__mro__]
    assert sum('verify_startup_tls' in d for d in dictionaries) == 2
    assert sum('apply' in d for d in dictionaries) == 3
    assert sum('output_review_operation' in d for d in dictionaries) == 1
    assert not any('retention_claimed' in d for d in dictionaries)
    # The real inherited boundary compares the operator authorization and intent
    # against the same complete plan, including TLS and maintenance pins.
    host = cls()
    host.lease = lambda: True
    host.intent = {'scope': plan}
    host.folder = Path('/fixture')
    called = []
    host.authorize = lambda value: called.append(value) or value == plan
    host.C = types.SimpleNamespace(read=lambda *_a, **_k: json.dumps(host.intent).encode())
    host.boundary()
    assert called == [plan]


@pytest.mark.parametrize('field,value', [
    ('operation', 'other'), ('authorityPin', 'a' * 64), ('beforeTemplate', 'b' * 64),
    ('schemaChecksum', 'c' * 64), ('workspaceSchemaChecksum', 'd' * 64),
    ('savedWorkSchemaChecksum', 'e' * 64), ('generationSchemaChecksum', 'f' * 64),
    ('schemaActivation', 'after-start'), ('updatedRoles', ['api']), ('retainSchemaOnRollback', False),
    ('automaticDatabaseRestore', True), ('maintenanceSha256', '0' * 64), ('images', {}),
    ('imageSources', {}), ('savedWorkRetentionEnabled', False), ('reuseBuiltImages', False),
    ('unreviewedExtraAction', True), ('paidCalls', False), ('additiveSchema', 1),
])
def test_actual_scope_drift_is_refused(parts, composition, field, value):
    activation, _, trust, derive, _, _, _, staged, plan = composition
    with pytest.raises(ValueError, match='RESTRICTION_SCOPE_CHANGED'):
        activation.validate_plan({**plan, field: value}, derive, trust, staged, parts['output-review-maintenance.py'])


@pytest.fixture(scope='module')
def build_inputs():
    if not BUILD.is_file():
        pytest.skip('Pinned image build envelope is required')
    raw = BUILD.read_bytes()
    assert hashlib.sha256(raw).hexdigest() == '91410a231c49868e66bb71157c2f5be396307fb689e0a383dca6083d42ae90c1'
    sealed = ast.literal_eval(next(n.value for n in ast.parse(raw).body
        if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name) and n.targets[0].id == 'SEALED'))
    template = load('restriction-images-template.py')
    template.SEALED = sealed
    return {name.removeprefix('build/'): value for name, value in template.unpack().items()
            if name.startswith('build/')}


@pytest.mark.parametrize('failure', [None, 'ready-image', 'ready-source', 'api-iid', 'agent-iid',
    'source-input', 'api-parent', 'agent-parent', 'api-proof', 'agent-proof', 'role-runtime-switched',
    'ready-types', 'role-types', 'api-proof-types', 'agent-proof-types'])
def test_read_images_checks_both_exact_images_and_every_sealed_input(parts, composition, build_inputs, failure):
    activation, _, _, derive, _, _, _, _, _ = composition
    proofs = activation.module(parts['expected-proofs.py'], 'expected').EXPECTED
    ready = {'status': 'restriction-images-ready-not-deployed', 'images': derive.IMAGES,
        'sourceCommit': derive.SOURCE, 'buildRoot': str(activation.BUILD_ROOT),
        'runtimeManifest': derive.PARENT, 'serverImageBuilds': 2,
        'outputReviewSchemaChecksum': derive.OUTPUT_REVIEW_SCHEMA,
        'runtimeSwitched': False, 'schemaInstalled': False, 'outputReviewEnabled': False,
        'databaseWrites': 0, 'servicesRestarted': 0, 'paidCalls': 0, 'mobileBuilds': 0}
    if failure == 'ready-image':
        ready = {**ready, 'images': {}}
    if failure == 'ready-source':
        ready = {**ready, 'sourceCommit': 'f' * 40}
    if failure == 'ready-types':
        ready = {**ready, 'paidCalls': False}
    receipts = {role: {'status': 'workspace-image-built-not-deployed', 'role': role,
        'image': image, 'parentImage': derive.OLD_IMAGES[role], 'sourceCommit': derive.SOURCE,
        'verification': copy.deepcopy(proofs[role]), 'databaseWrites': 0,
        'paidCalls': 0, 'mobileBuilds': 0, 'runtimeSwitched': False}
        for role, image in derive.IMAGES.items()}
    for role in derive.IMAGES:
        if failure == role + '-parent':
            receipts[role]['parentImage'] = 'wrong'
        if failure == role + '-proof':
            receipts[role]['verification']['files'] -= 1
        if failure == role + '-proof-types':
            receipts[role]['verification']['restrictionSimplificationVerified'] = 1
    if failure == 'role-runtime-switched':
        receipts['agent']['runtimeSwitched'] = True
    if failure == 'role-types':
        receipts['agent']['runtimeSwitched'] = 0
    read_inputs = set()

    def read(path, **_kw):
        relative = path.relative_to(activation.BUILD_ROOT).as_posix()
        if relative == 'images-ready.json':
            return json.dumps(ready).encode()
        if relative.startswith('source/'):
            name = relative.removeprefix('source/')
            read_inputs.add(name)
            raw = build_inputs[name]
            return raw + b'changed' if failure == 'source-input' else raw
        role = relative.split('-build')[0]
        if relative.endswith('.iid'):
            return ('wrong' if failure == role + '-iid' else derive.IMAGES[role]).encode()
        return json.dumps(receipts[role]).encode()

    common = types.SimpleNamespace(read=read)
    if failure:
        with pytest.raises(ValueError, match='RESTRICTION_'):
            activation.read_images(parts, common, derive)
    else:
        assert activation.read_images(parts, common, derive) == derive.IMAGES['api']
        assert read_inputs == set(json.loads(parts['image-inputs.json'])) == set(build_inputs)


@pytest.mark.parametrize('failure', [None, 'complete', 'scope', 'schema', 'gate', 'manifest', 'template',
    'api-image', 'agent-image', 'api-label', 'agent-label', 'api-mount', 'agent-mount', 'flag', 'duplicate-flag',
    'policy', 'duplicate-policy', 'api-restart', 'agent-restart', 'maintenance-cleanup',
    'complete-types', 'complete-schema-types', 'proof-types', 'proof-counter-types', 'scope-types'])
def test_postcheck_binds_both_current_services_complete_schema_and_environment(parts, composition, failure):
    activation, _, trust, derive, files, _, _, _, plan = composition
    schema = {'present': True, 'schemaChecksum': derive.OUTPUT_REVIEW_SCHEMA,
              'preservedSchemasVerified': True, 'automaticDatabaseRestore': False}
    records = {'complete.json': {'runtime': 'after', 'manifestSha256': plan['afterManifest'],
        'servicesHealthy': True, 'admissionOpen': True, 'schema': schema,
        'paidCalls': 0, 'mobileBuilds': 0, 'deviceAccepted': False}, 'intent.json': {'scope': plan}}
    if failure == 'complete':
        records['complete.json']['admissionOpen'] = False
    if failure == 'scope':
        records['intent.json'] = {'scope': {}}
    if failure == 'complete-types':
        records['complete.json']['servicesHealthy'] = 1
    if failure == 'complete-schema-types':
        records['complete.json']['schema']['present'] = 1
    if failure == 'scope-types':
        records['intent.json'] = {'scope': {**plan, 'paidCalls': False}}
    proof = {'status': 'output-review-schema-verified', 'schemaChecksum': derive.OUTPUT_REVIEW_SCHEMA,
        'alreadyPresent': True, 'preservedSchemasVerified': True, 'maintenanceContainerRemoved': True,
        'historicalMigrationsRewritten': False, 'runtimeSwitched': False, 'paidCalls': 0, 'mobileBuilds': 0}
    if failure == 'schema':
        proof['schemaChecksum'] = 'wrong'
    if failure == 'maintenance-cleanup':
        proof['maintenanceContainerRemoved'] = False
    if failure == 'proof-types':
        proof['maintenanceContainerRemoved'] = 1
    if failure == 'proof-counter-types':
        proof['paidCalls'] = False
    policies = json.loads(files['runtime/linux-runtime-template.json'])['compose']['services']['api']['environment']['AGENT_APP_POLICIES']
    calls, counts = [], {}

    def read(path, **_kwargs):
        if path.name == 'open.json':
            return b'closed' if failure == 'gate' else activation.canonical({'executionId': derive.ID,
                'format': 'ido-ai-admission-v1', 'open': True}) + b'\n'
        if path.name in ('ai-deployment-manifest.json', 'linux-runtime-template.json'):
            key = path.name if path.name.startswith('ai-') else 'runtime/' + path.name
            corrupt = (failure == 'manifest' and key.startswith('ai-')) or (failure == 'template' and key.startswith('runtime/'))
            return files[key] + b' ' if corrupt else files[key]
        return json.dumps(records[path.name]).encode()

    def inspect(kind, name):
        assert kind == 'container'
        role = 'api' if name.endswith('-api') else 'agent'
        counts[role] = counts.get(role, 0) + 1
        source = 'api-start.mjs' if role == 'api' else 'agent-start.py'
        flag, policy = derive.FLAG + '=true', 'AGENT_APP_POLICIES=' + policies
        env = [flag, policy]
        if failure == 'flag':
            env[0] = derive.FLAG + '=false'
        if failure == 'duplicate-flag':
            env.append(flag)
        if failure == 'policy':
            env[1] = 'AGENT_APP_POLICIES={}'
        if failure == 'duplicate-policy':
            env.append(policy)
        return {'Id': ('a' if role == 'api' else 'b') * 64,
            'Image': 'wrong' if failure == role + '-image' else derive.IMAGES[role],
            'State': {'Running': True, 'OOMKilled': False, 'StartedAt': 'same'},
            'RestartCount': counts[role] if failure == role + '-restart' else 0,
            'Config': {'Env': env, 'Labels': {'io.ido.mobile-candidate-deployment': derive.ID,
                'io.ido.mobile-candidate-role': 'wrong' if failure == role + '-label' else role}},
            'Mounts': [{'Source': 'wrong' if failure == role + '-mount' else str(Path(derive.AFTER) / 'release' / derive.ID / source),
                       'Destination': '/candidate-start.mjs' if role == 'api' else '/candidate/agent-start.py'}]}

    def command(args, **kwargs):
        calls.append(args)
        assert args == ['/usr/bin/python3', '-I', '-B', '-c', parts['output-review-maintenance.py'].decode(), 'check']
        assert kwargs == {'timeout': 150, 'limit': 4096}
        return json.dumps(proof).encode()

    trust.verify_trust = lambda _: None
    common = types.SimpleNamespace(read=read, inspect=inspect, command=command)
    if failure:
        with pytest.raises(ValueError, match='RESTRICTION_'):
            activation.verify_live(parts, common, trust, derive, plan)
    else:
        result = activation.verify_live(parts, common, trust, derive, plan)
        assert result['status'] == 'restriction-live-readonly-verified'
        assert result['outputReviewEnabled'] is True and result['preservedSchemasVerified'] is True
        assert result['databaseWrites'] == result['servicesRestarted'] == result['paidCalls'] == result['mobileBuilds'] == 0
        assert counts == {'api': 2, 'agent': 2}
    assert len(calls) <= 1


@pytest.mark.parametrize('failure', [None, 'target', 'trust', 'read-images', 'used', 'stage', 'check',
    'preflight', 'scope', 'apply', 'restored', 'postcheck'])
def test_activation_runs_once_in_order_and_never_reports_partial_success(parts, composition, monkeypatch, failure):
    activation, _, trust, derive, _, _, _, staged, plan = composition
    events = []

    def step(name):
        events.append(name)
        if failure == name:
            raise ValueError('FIXTURE_REFUSED')

    common = types.SimpleNamespace(target=lambda: step('target'))
    original_module = activation.module
    monkeypatch.setattr(activation, 'module', lambda raw, name:
        common if name == 'restriction_common' else original_module(raw, name))
    monkeypatch.setattr(activation.Path, 'exists', lambda _: failure == 'used')
    monkeypatch.setattr(activation.Path, 'is_symlink', lambda _: False)
    trust.verify_trust = lambda _: step('trust')
    monkeypatch.setattr(activation, 'read_images', lambda *_: step('read-images'))

    def run(mode, consent):
        step(mode)
        if mode == 'stage':
            assert consent is None
            return staged
        if mode == 'check':
            assert consent is None
            return {'scope': {**plan, 'unreviewed': True} if failure == 'scope' else plan,
                'restartTlsVerified': True, 'cachedImagesVerified': True,
                'preservedSchemasVerified': failure != 'preflight'}
        assert mode == 'apply' and consent == activation.sha(activation.canonical(plan))
        return {'status': 'restriction-restored-old' if failure == 'restored' else 'restriction-live',
            'outputReviewEnabled': True, 'savedWorkRetentionEnabled': True, 'admissionOpen': True,
            'schemaChecksum': derive.OUTPUT_REVIEW_SCHEMA, 'images': derive.IMAGES,
            'automaticDatabaseRestore': False, 'paidCalls': 0, 'mobileBuilds': 0, 'deviceAccepted': False}

    control = types.SimpleNamespace(run=run)
    monkeypatch.setattr(activation, 'controller', lambda *_: (control, trust, derive))
    monkeypatch.setattr(activation, 'verify_live', lambda *_: step('postcheck') or {'status': 'fixture-verified'})
    if failure:
        with pytest.raises(ValueError):
            activation.run(parts)
    else:
        result = activation.run(parts)
        assert result['status'] == 'restriction-simplification-live'
        assert result['postcheck']['status'] == 'fixture-verified'
        assert result['historicalTasksRecovered'] == result['serverImageBuilds'] == result['mobileBuilds'] == 0
        assert events == ['target', 'trust', 'read-images', 'stage', 'check', 'apply', 'postcheck']
    assert events.count('stage') <= 1 and events.count('apply') <= 1
    if failure not in (None, 'apply', 'restored', 'postcheck'):
        assert 'apply' not in events


@pytest.mark.parametrize('field,value', [
    ('paidCalls', 1), ('paidCalls', False), ('mobileBuilds', 1), ('deviceAccepted', True),
    ('outputReviewEnabled', 1), ('admissionOpen', False), ('automaticDatabaseRestore', True),
    ('savedWorkRetentionEnabled', False), ('schemaChecksum', 'wrong'), ('images', {}),
    ('unexpectedAction', True),
])
def test_false_apply_success_cannot_be_relabelled_as_zero_cost_delivery(parts, composition, monkeypatch, field, value):
    activation, _, trust, derive, _, _, _, staged, plan = composition
    common = types.SimpleNamespace(target=lambda: None)
    original_module = activation.module
    monkeypatch.setattr(activation, 'module', lambda raw, name:
        common if name == 'restriction_common' else original_module(raw, name))
    monkeypatch.setattr(activation.Path, 'exists', lambda _: False)
    monkeypatch.setattr(activation.Path, 'is_symlink', lambda _: False)
    monkeypatch.setattr(activation, 'read_images', lambda *_: None)
    trust.verify_trust = lambda _: None
    receipt = {'status': 'restriction-live', 'outputReviewEnabled': True,
        'savedWorkRetentionEnabled': True, 'admissionOpen': True,
        'schemaChecksum': derive.OUTPUT_REVIEW_SCHEMA, 'images': derive.IMAGES,
        'automaticDatabaseRestore': False, 'paidCalls': 0, 'mobileBuilds': 0, 'deviceAccepted': False}
    receipt[field] = value
    events = []

    def run(mode, _consent):
        events.append(mode)
        if mode == 'stage':
            return staged
        if mode == 'check':
            return {'scope': plan, 'restartTlsVerified': True, 'cachedImagesVerified': True,
                    'preservedSchemasVerified': True}
        assert mode == 'apply'
        return receipt

    control = types.SimpleNamespace(run=run)
    monkeypatch.setattr(activation, 'controller', lambda *_: (control, trust, derive))
    monkeypatch.setattr(activation, 'verify_live', lambda *_: pytest.fail('false success must be refused first'))
    with pytest.raises(ValueError, match='RESTRICTION_NOT_LIVE_PRESERVE_RECEIPTS'):
        activation.run(parts)
    assert events == ['stage', 'check', 'apply']
