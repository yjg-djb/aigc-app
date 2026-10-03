"""Actual sealed controller composition with synthetic read-only host I/O.

The pinned public parent snapshot and prepared parts are local acceptance inputs.
No server command, container, database connection, model or build is invoked.
"""
import copy
import importlib.util
import json
import subprocess
import sys
import types
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PARENT = ROOT / '.tmp/saved-work-live-20261002/host-runtime'



def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('.', '_'), HERE / name)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


@pytest.fixture(scope='module')
def parts():
    prepare = load('prepare-creation-repair-activation.py')
    if not prepare.PREVIOUS.is_file() or not prepare.BUILD.is_file() or not PARENT.is_dir():
        pytest.skip('Pinned prior envelope and public parent runtime are required')
    _, _, values = prepare.assemble()
    assert len(values) == 17 and values['runtime/schema.sql'] == b''
    return values


@pytest.fixture
def composition(parts):
    activation = load('creation-repair-activation.py')
    activation.PROOFS = parts['expected-proofs.py']
    control, trust, derive = activation.controller(parts, None)
    actual_derive = control.module('derive', parts['runtime/derive-runtime.py'], Path('derive-runtime.py'))
    previous = load('restriction-derive.py')
    before = previous.derive(lambda name: (PARENT / name).read_bytes())
    files = actual_derive.derive(before.__getitem__)
    switch = control.module('switch', parts['runtime/rollout-switch.py'], Path('rollout-switch.py'))
    flow = control.module('flow', parts['runtime/legacy-flow.py'], Path('legacy-flow.py'))
    switch.configure(flow)
    staged = {'status': 'workspace-staged-not-active', 'images': derive.IMAGES,
              'databaseWrites': 0, 'paidCalls': 0, 'mobileBuilds': 0,
              'manifest': activation.sha(files['ai-deployment-manifest.json']),
              'template': activation.sha(files['runtime/linux-runtime-template.json'])}
    plan = switch.scope(actual_derive, staged['manifest'], staged['template'])
    return activation, control, trust, derive, files, switch, flow, staged, plan


def test_real_composition_preserves_trust_scope_inside_durable_flow(parts, composition):
    activation, control, trust, derive, files, switch, flow, staged, plan = composition
    activation.validate_plan(plan, derive, trust, staged, parts['creation-repair-maintenance.py'])
    assert control.AUTHORITY == trust.PIN
    assert flow.FOLDER == derive.OPERATION == 'creation-repair-switch-20261004-v1'
    assert flow.scope(derive, staged['manifest'], staged['template']) == plan
    assert plan['authorityPin'] == trust.PIN and plan['reuseBuiltImages'] is True
    assert plan['schemaActivation'] == 'none'
    assert plan['schemaChanged'] is False and plan['outputReviewEnabled'] is True
    assert plan['additiveSchema'] is False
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
    ('schemaChanged', True), ('outputReviewEnabled', False), ('unreviewedExtraAction', True), ('paidCalls', False), ('additiveSchema', 1),
])
def test_actual_scope_drift_is_refused(parts, composition, field, value):
    activation, _, trust, derive, _, _, _, staged, plan = composition
    with pytest.raises(ValueError, match='CREATION_REPAIR_SCOPE_CHANGED'):
        activation.validate_plan({**plan, field: value}, derive, trust, staged, parts['creation-repair-maintenance.py'])


@pytest.fixture(scope='module')
def build_inputs():
    prepare = load('prepare-creation-repair-activation.py')
    if not prepare.BUILD.is_file():
        pytest.skip('Pinned image build envelope is required')
    return {name.removeprefix('build/'): value for name, value in
            prepare.unseal(prepare.BUILD, prepare.BUILD_SHA).items() if name.startswith('build/')}


@pytest.mark.parametrize('failure', [None, 'ready-image', 'ready-source', 'api-iid', 'agent-iid',
    'source-input', 'api-parent', 'agent-parent', 'api-proof', 'agent-proof', 'role-runtime-switched',
    'ready-types', 'role-types', 'api-proof-types', 'agent-proof-types'])
def test_read_images_checks_both_exact_images_and_every_sealed_input(parts, composition, build_inputs, failure):
    activation, _, _, derive, _, _, _, _, _ = composition
    proofs = activation.module(parts['expected-proofs.py'], 'expected').EXPECTED
    ready = {'status': 'creation-repair-images-ready-not-deployed', 'images': derive.IMAGES,
        'sourceCommit': derive.SOURCE, 'buildRoot': str(activation.BUILD_ROOT),
        'runtimeManifest': derive.PARENT, 'serverImageBuilds': 2,
        'outputReviewSchemaChecksum': derive.OUTPUT_REVIEW_SCHEMA,
        'runtimeSwitched': False, 'schemaInstalled': False, 'configurationUnchanged': True,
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
        with pytest.raises(ValueError, match='CREATION_REPAIR_'):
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
        assert args == ['/usr/bin/python3', '-I', '-B', '-c', parts['creation-repair-maintenance.py'].decode(), 'check']
        assert kwargs == {'timeout': 150, 'limit': 4096}
        return json.dumps(proof).encode()

    trust.verify_trust = lambda _: None
    common = types.SimpleNamespace(read=read, inspect=inspect, command=command)
    if failure:
        with pytest.raises(ValueError, match='CREATION_REPAIR_'):
            activation.verify_live(parts, common, trust, derive, plan)
    else:
        result = activation.verify_live(parts, common, trust, derive, plan)
        assert result['status'] == 'creation-repair-live-readonly-verified'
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
        common if name == 'creation_repair_common' else original_module(raw, name))
    monkeypatch.setattr(activation.Path, 'exists', lambda _: failure == 'used')
    monkeypatch.setattr(activation.Path, 'is_symlink', lambda _: False)
    trust.verify_trust = lambda _: step('trust')
    monkeypatch.setattr(activation, 'instrument', lambda *_: None)
    monkeypatch.setattr(activation, 'read_images', lambda *_: step('read-images'))

    def run(mode, consent):
        step(mode)
        if mode == 'stage':
            assert consent is None
            return staged
        if mode == 'check':
            assert consent is None
            return {'status': 'creation-repair-preflight-passed', 'schemaPresent': True,
                'scope': {**plan, 'unreviewed': True} if failure == 'scope' else plan,
                'restartTlsVerified': True, 'cachedImagesVerified': True,
                'preservedSchemasVerified': failure != 'preflight'}
        assert mode == 'apply' and consent == activation.sha(activation.canonical(plan))
        return {'status': 'creation-repair-restored-old' if failure == 'restored' else 'creation-repair-live',
            'outputReviewEnabled': True, 'savedWorkRetentionEnabled': True, 'schemaChanged': False, 'admissionOpen': True,
            'schemaChecksum': derive.OUTPUT_REVIEW_SCHEMA, 'images': derive.IMAGES,
            'automaticDatabaseRestore': False, 'paidCalls': 0, 'mobileBuilds': 0, 'deviceAccepted': False}

    control = types.SimpleNamespace(run=run)
    monkeypatch.setattr(activation, 'controller', lambda *_: (control, trust, derive))
    monkeypatch.setattr(activation, 'verify_live', lambda *_: step('postcheck') or {'status': 'fixture-verified'})
    if failure:
        with pytest.raises(ValueError) as caught:
            activation.run(parts)
        report = activation.failure(caught.value)
        expected_phase = {'used': 'unused-operation', 'preflight': 'check', 'restored': 'apply'}.get(failure, failure)
        assert report['failedPhase'] == expected_phase
        assert report['applyAttempted'] is (failure in ('apply', 'restored', 'postcheck'))
        assert report['automaticRetry'] is False
    else:
        result = activation.run(parts)
        assert result['status'] == 'creation-repair-live'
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
    ('schemaChanged', True), ('unexpectedAction', True),
])
def test_false_apply_success_cannot_be_relabelled_as_zero_cost_delivery(parts, composition, monkeypatch, field, value):
    activation, _, trust, derive, _, _, _, staged, plan = composition
    common = types.SimpleNamespace(target=lambda: None)
    original_module = activation.module
    monkeypatch.setattr(activation, 'module', lambda raw, name:
        common if name == 'creation_repair_common' else original_module(raw, name))
    monkeypatch.setattr(activation.Path, 'exists', lambda _: False)
    monkeypatch.setattr(activation.Path, 'is_symlink', lambda _: False)
    monkeypatch.setattr(activation, 'instrument', lambda *_: None)
    monkeypatch.setattr(activation, 'read_images', lambda *_: None)
    trust.verify_trust = lambda _: None
    receipt = {'status': 'creation-repair-live', 'outputReviewEnabled': True,
        'savedWorkRetentionEnabled': True, 'schemaChanged': False, 'admissionOpen': True,
        'schemaChecksum': derive.OUTPUT_REVIEW_SCHEMA, 'images': derive.IMAGES,
        'automaticDatabaseRestore': False, 'paidCalls': 0, 'mobileBuilds': 0, 'deviceAccepted': False}
    receipt[field] = value
    events = []

    def run(mode, _consent):
        events.append(mode)
        if mode == 'stage':
            return staged
        if mode == 'check':
            return {'status': 'creation-repair-preflight-passed', 'schemaPresent': True,
                    'scope': plan, 'restartTlsVerified': True, 'cachedImagesVerified': True,
                    'preservedSchemasVerified': True}
        assert mode == 'apply'
        return receipt

    control = types.SimpleNamespace(run=run)
    monkeypatch.setattr(activation, 'controller', lambda *_: (control, trust, derive))
    monkeypatch.setattr(activation, 'verify_live', lambda *_: pytest.fail('false success must be refused first'))
    with pytest.raises(ValueError, match='CREATION_REPAIR_NOT_LIVE_PRESERVE_RECEIPTS'):
        activation.run(parts)
    assert events == ['stage', 'check', 'apply']


def test_runtime_tracing_preserves_return_and_redacts_exact_maintenance_failure(parts, monkeypatch, capsys):
    activation = load('creation-repair-activation.py')
    trace = activation.make_trace(parts)
    source = parts['creation-repair-maintenance.py'].decode()
    receipt = {'status': 'output-review-maintenance-refused', 'stage': 'database',
               'code': 'CANDIDATE_DATABASE_CHANGED', 'automaticRetry': False}
    result = subprocess.CompletedProcess([], 1, json.dumps(receipt), 'PRIVATE_PASSWORD_SENTINEL')
    calls = []
    def fake(*args, **kwargs):
        calls.append((args, kwargs))
        return result
    monkeypatch.setattr(subprocess, 'run', fake)
    argv = ['/usr/bin/python3', '-I', '-B', '-c', source, 'check']
    with trace.capture(), trace.phase('check'), trace.phase('output-review-check'):
        actual = subprocess.run(argv, check=False, input='PRIVATE_PASSWORD_SENTINEL', env={'TOKEN': 'PRIVATE_TOKEN_SENTINEL'})
        assert actual is result
    assert subprocess.run is fake and len(calls) == 1
    event = json.loads(capsys.readouterr().out)
    assert event['status'] == 'creation-repair-command-failed'
    assert event['phase'] == 'output-review-check' and event['receipt'] == receipt
    assert 'PRIVATE_' not in json.dumps(event) and source not in json.dumps(event)
    assert activation.failure(ValueError('AI_DEPLOY_COMMAND_FAILED')) == {
        'status': 'creation-repair-activation-not-completed', 'code': 'AI_DEPLOY_COMMAND_FAILED',
        'failedPhase': 'output-review-check', 'applyAttempted': False,
        'automaticRetry': False, 'preserveEvidence': True}


@pytest.mark.parametrize('variant', ['install', 'source', 'extra', 'unknown-code', 'duplicate'])
def test_trace_does_not_trust_other_programs_or_nonexact_receipts(parts, monkeypatch, capsys, variant):
    activation = load('creation-repair-activation.py')
    trace = activation.make_trace(parts)
    source = parts['creation-repair-maintenance.py'].decode()
    receipt = {'status': 'output-review-maintenance-refused', 'stage': 'database',
               'code': 'CANDIDATE_DATABASE_CHANGED', 'automaticRetry': False}
    argv = ['/usr/bin/python3', '-I', '-B', '-c', source, 'check']
    if variant == 'install':
        argv[-1] = 'install'
    if variant == 'source':
        argv[4] += '\n# different program'
    if variant == 'extra':
        receipt['secret'] = 'PRIVATE_PASSWORD_SENTINEL'
    if variant == 'unknown-code':
        receipt['code'] = 'PRIVATE_PASSWORD_SENTINEL'
    raw = json.dumps(receipt)
    if variant == 'duplicate':
        raw = raw[:-1] + ', "stage": "database"}'
    result = subprocess.CompletedProcess([], 1, raw, 'PRIVATE_PASSWORD_SENTINEL')
    monkeypatch.setattr(subprocess, 'run', lambda *_a, **_k: result)
    with trace.capture():
        assert subprocess.run(argv, check=False) is result
    event = json.loads(capsys.readouterr().out)
    assert 'receipt' not in event and 'PRIVATE_' not in json.dumps(event)


def test_nested_trace_preserves_exception_identity_and_deepest_fixed_phase(parts, monkeypatch, capsys):
    activation = load('creation-repair-activation.py')
    trace = activation.make_trace(parts)
    error = subprocess.TimeoutExpired('PRIVATE_COMMAND_SENTINEL', 30, stderr='PRIVATE_PASSWORD_SENTINEL')
    def failed(*_args, **_kwargs):
        raise error
    monkeypatch.setattr(subprocess, 'run', failed)
    with (pytest.raises(subprocess.TimeoutExpired) as caught, trace.capture(),
          trace.phase('apply'), trace.capture(), trace.phase('live-database')):
        subprocess.run(['untrusted-private-program'], check=False)
    assert caught.value is error and subprocess.run is failed
    event = json.loads(capsys.readouterr().out)
    assert event['command'] == 'other' and event['code'] == 'COMMAND_TIMEOUT'
    activation.APPLY_ATTEMPTED = True
    report = activation.failure(error)
    assert report['failedPhase'] == 'live-database' and report['applyAttempted'] is True
    assert 'PRIVATE_' not in json.dumps([event, report])


def test_unknown_exception_never_enters_failure_output(parts):
    activation = load('creation-repair-activation.py')
    activation.make_trace(parts)
    with pytest.raises(ValueError) as caught, activation.TRACE.phase('SECRET_PHASE_MUST_NOT_APPEAR'):
        raise ValueError('PRIVATE_VENDOR_REPLY')
    assert activation.failure(caught.value) == {
        'status': 'creation-repair-activation-not-completed', 'code': 'CREATION_REPAIR_ACTIVATION_FAILED',
        'failedPhase': 'other', 'applyAttempted': False, 'automaticRetry': False, 'preserveEvidence': True}


def test_instrumented_host_preserves_method_arguments_and_real_phase(parts):
    activation = load('creation-repair-activation.py')
    trace = activation.make_trace(parts)
    error = ValueError('CREATION_REPAIR_SCHEMA_REQUIRED')
    calls = []
    class Host:
        def __init__(self, marker):
            calls.append(('init', marker))
        def output_review_operation(self, mode):
            calls.append(('schema', mode))
            raise error
    facade = types.SimpleNamespace(host_class=lambda marker: Host)
    control = types.SimpleNamespace(module=lambda *_a: facade)
    activation.instrument(control, trace)
    cls = control.module('switch', b'', Path('rollout-switch.py')).host_class('binding')
    host = cls('original')
    with pytest.raises(ValueError) as caught, trace.phase('check'):
        host.output_review_operation('check')
    assert caught.value is error and calls == [('init', 'original'), ('schema', 'check')]
    assert activation.failure(error)['failedPhase'] == 'output-review-check'
    assert activation.failure(error)['code'] == 'CREATION_REPAIR_SCHEMA_REQUIRED'


def test_sealed_template_roundtrip_and_changed_part_refusal(parts):
    prepare = load('prepare-creation-repair-activation.py')
    raw, command, packed = prepare.assemble()
    template = types.ModuleType('sealed_creation_repair_fixture')
    exec(compile(raw, 'sealed-fixture', 'exec'), template.__dict__)  # noqa: S102 - sealed owned source
    assert template.unpack() == packed == parts
    assert b"IDO_CREATION_REPAIR_ACTIVATE" in command
    template.SEALED['activation.py']['sha256'] = '0' * 64
    with pytest.raises(ValueError, match='CREATION_REPAIR_SEALED_SOURCE_CHANGED'):
        template.unpack()


def test_sealed_entrypoint_never_leaks_raw_initialization_failure(monkeypatch, capsys):
    template = load('creation-repair-activation-template.py')
    monkeypatch.setattr(template.sys, 'platform', 'linux')
    monkeypatch.setattr(template.os, 'geteuid', lambda: 0, raising=False)
    monkeypatch.setattr(template.socket, 'gethostname', lambda: 'ido-staging-app-01')
    monkeypatch.setitem(sys.modules, 'resource', types.SimpleNamespace(RLIMIT_CORE=0, setrlimit=lambda *_: None))
    monkeypatch.setattr(template.ctypes, 'CDLL', lambda *_: types.SimpleNamespace(prctl=lambda *_: 0))
    monkeypatch.setattr(template.signal, 'signal', lambda *_: None)
    def fail():
        raise ValueError('UPPERCASE_PRIVATE_SECRET_MUST_NOT_APPEAR')
    monkeypatch.setattr(template, 'unpack', fail)
    assert template.main() == 1
    output = json.loads(capsys.readouterr().out)
    assert output == {'status': 'creation-repair-activation-not-completed',
        'code': 'CREATION_REPAIR_ACTIVATION_FAILED', 'failedPhase': 'initialization',
        'applyAttempted': False, 'automaticRetry': False, 'preserveEvidence': True}
