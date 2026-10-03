"""One-attempt continuation with actual sealed modules and synthetic host I/O."""
import ast
import base64
import copy
import hashlib
import importlib.util
import json
import subprocess
import types
import zlib
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DELIVERED = ROOT / '.tmp/restriction-diagnostic-b5581a4ca157/ido-restriction-diagnostic-20261003.py'
PARENT = ROOT / '.tmp/saved-work-live-20261002/host-runtime'
DIGEST = '871cb1fae3ca331a48ecb3eaff6fa8e4bd57325dd01a47d40a8d657d7dcead5f'
SECRET = 'postgresql://private:NEVER_PRINT_THIS@private-host/db'


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('.', '_'), HERE / name)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


@pytest.fixture
def resume():
    return load('restriction-resume.py')


@pytest.fixture(scope='module')
def original_parts():
    if not DELIVERED.is_file() or not PARENT.is_dir():
        pytest.skip('Exact delivered diagnostic envelope and pinned public parent runtime required')
    raw = DELIVERED.read_bytes()
    assert hashlib.sha256(raw).hexdigest() == DIGEST
    rows = ast.literal_eval(next(n.value for n in ast.parse(raw).body if isinstance(n, ast.Assign)
        and isinstance(n.targets[0], ast.Name) and n.targets[0].id == 'SEALED'))
    parts = {}
    for name, proof in rows.items():
        content = zlib.decompress(base64.b64decode(proof['data'], validate=True))
        assert len(content) == proof['bytes'] and hashlib.sha256(content).hexdigest() == proof['sha256']
        parts[name] = content
    assert len(parts) == 18
    return parts


@pytest.fixture
def composition(resume, original_parts):
    parts = {**original_parts, 'output-review-maintenance.py':
        (HERE / 'output-review-maintenance.py').read_bytes().replace(b'\r\n', b'\n')}
    activation = resume.module(parts, 'activation.py')
    activation.PROOFS = parts['expected-proofs.py']
    diagnostic = resume.module(parts, 'diagnostic.py')
    tracing = resume.module(parts, 'diagnostic-trace.py')
    control, trust, derive = activation.controller(parts, None)
    files = derive.derive(lambda name: (PARENT / name).read_bytes())
    switch = control.module('switch', parts['runtime/rollout-switch.py'], Path('rollout-switch.py'))
    flow = control.module('flow', parts['runtime/legacy-flow.py'], Path('legacy-flow.py'))
    switch.configure(flow)
    staged = {'manifest': diagnostic.MANIFEST, 'template': diagnostic.TEMPLATE}
    plan = switch.scope(derive, staged['manifest'], staged['template'])
    activation.validate_plan(plan, derive, trust, staged, parts['output-review-maintenance.py'])
    return types.SimpleNamespace(parts=parts, activation=activation, diagnostic=diagnostic, tracing=tracing,
        control=control, trust=trust, derive=derive, files=files, switch=switch, flow=flow, plan=plan)


def test_resume_sealing_changes_only_maintenance_and_adds_resume(original_parts):
    prepare = load('prepare-restriction-resume.py')
    script, command, parts = prepare.assemble()
    assert len(parts) == 19 and set(parts) == {*original_parts, 'resume.py'}
    assert [k for k in original_parts if original_parts[k] != parts[k]] == ['output-review-maintenance.py']
    assert parts['resume.py'] == (HERE / 'restriction-resume.py').read_bytes().replace(b'\r\n', b'\n')
    rows = ast.literal_eval(next(n.value for n in ast.parse(script).body if isinstance(n, ast.Assign)
        and isinstance(n.targets[0], ast.Name) and n.targets[0].id == 'SEALED'))
    for name, proof in rows.items():
        content = zlib.decompress(base64.b64decode(proof['data'], validate=True))
        assert content == parts[name] and len(content) == proof['bytes']
        assert hashlib.sha256(content).hexdigest() == proof['sha256']
    main = next(n for n in ast.parse(script).body if isinstance(n, ast.FunctionDef) and n.name == 'main')
    source = ast.get_source_segment(script.decode(), main)
    assert "parts['resume.py']" in source and "parts['diagnostic.py']" not in source
    assert 'sys.platform' in source and 'prctl' in source and 'RLIMIT_CORE' in source
    assert command == b"sudo -n python3 -I -B - <<'IDO_RESTRICTION_RESUME'\n" + script + b'IDO_RESTRICTION_RESUME\n'


def test_new_maintenance_changes_only_scope_digest_not_staged_files(composition, resume, original_parts):
    c = composition
    old_activation = resume.module(original_parts, 'activation.py')
    old_control, old_trust, old_derive = old_activation.controller(original_parts, None)
    old_switch = old_control.module('old-switch', original_parts['runtime/rollout-switch.py'], Path('rollout-switch.py'))
    old_flow = old_control.module('old-flow', original_parts['runtime/legacy-flow.py'], Path('legacy-flow.py'))
    old_switch.configure(old_flow)
    old_plan = old_switch.scope(old_derive, c.diagnostic.MANIFEST, c.diagnostic.TEMPLATE)
    assert c.files == old_derive.derive(lambda name: (PARENT / name).read_bytes()) and len(c.files) == 90
    assert c.activation.sha(c.files['ai-deployment-manifest.json']) == c.diagnostic.MANIFEST
    assert c.activation.sha(c.files['runtime/linux-runtime-template.json']) == c.diagnostic.TEMPLATE
    assert c.derive.OPERATION == old_derive.OPERATION == 'restriction-switch-20261003-v1'
    assert c.derive.IMAGES == old_derive.IMAGES and c.trust.PIN == old_trust.PIN
    assert [k for k in c.plan if c.plan[k] != old_plan[k]] == ['maintenanceSha256']
    assert c.activation.sha(c.activation.canonical(c.plan)) != c.activation.sha(c.activation.canonical(old_plan))
    with pytest.raises(ValueError, match='RESTRICTION_SCOPE_CHANGED'):
        c.activation.validate_plan(old_plan, c.derive, c.trust,
            {'manifest': c.diagnostic.MANIFEST, 'template': c.diagnostic.TEMPLATE}, c.parts['output-review-maintenance.py'])
    assert c.flow.scope(c.derive, c.diagnostic.MANIFEST, c.diagnostic.TEMPLATE) == c.plan
    db = types.SimpleNamespace(DATABASE='ido_mobile_candidate_' + c.derive.ID,
        SYSTEM='7683155203019587622', OID='16384', idle=lambda _: True)
    cls = c.switch.host_class(types.SimpleNamespace(Switch=type('Base', (), {})), c.derive, c.files, None, db, b'')
    host = cls()
    host.lease = lambda: None
    host.folder = Path('/synthetic')
    host.intent = {'scope': c.plan}
    host.C = types.SimpleNamespace(read=lambda *_a, **_k: c.activation.canonical(host.intent))
    host.authorize = lambda plan: plan == c.plan
    host.boundary()
    host.authorize = lambda plan: plan == old_plan
    with pytest.raises(ValueError):
        host.boundary()


@pytest.fixture
def pipeline(resume, composition, monkeypatch):
    c = composition
    order, output = [], []
    state = {'phase': 'prepare', 'applyAttempted': False}
    live = {'status': 'restriction-live', 'outputReviewEnabled': True,
        'savedWorkRetentionEnabled': True, 'admissionOpen': True,
        'schemaChecksum': c.derive.OUTPUT_REVIEW_SCHEMA, 'images': copy.deepcopy(c.derive.IMAGES),
        'automaticDatabaseRestore': False, 'paidCalls': 0, 'mobileBuilds': 0, 'deviceAccepted': False}
    postcheck = {'status': 'restriction-live-readonly-verified', 'outputReviewEnabled': True,
        'preservedSchemasVerified': True, 'schemaChecksum': c.derive.OUTPUT_REVIEW_SCHEMA,
        'databaseWrites': 0, 'servicesRestarted': 0, 'paidCalls': 0, 'mobileBuilds': 0}
    p = types.SimpleNamespace(c=c, state=state, order=order, output=output, live=live, postcheck=postcheck,
        checked={'restartTlsVerified': True, 'cachedImagesVerified': True,
                 'preservedSchemasVerified': True, 'scope': copy.deepcopy(c.plan)},
        fault=None, snapshots=0)

    def action(name):
        order.append(name)
        if p.fault == name:
            raise ValueError('AI_DEPLOY_COMMAND_FAILED')

    def snapshot(*_):
        p.snapshots += 1
        action('snapshot-' + str(p.snapshots))
        if p.fault == 'applied':
            raise ValueError('DIAGNOSTIC_APPLY_ALREADY_ATTEMPTED')
        return {'api': ('id', 'changed' if p.fault == 'state-changed' and p.snapshots == 2 else 'start', 0)}

    def run(mode, consent):
        assert mode in ('check', 'apply'), 'Never stage, build, cleanup or retry'
        action(mode)
        if mode == 'check':
            assert consent is None
            return copy.deepcopy(p.checked)
        assert consent == c.activation.sha(c.activation.canonical(c.plan))
        return copy.deepcopy(p.live)

    common = types.SimpleNamespace(target=lambda: action('target'))
    trust = types.SimpleNamespace(PIN=c.trust.PIN, STAGE_SHA=c.trust.STAGE_SHA,
        RECOVERY=c.trust.RECOVERY, verify_trust=lambda _: action('trust'))
    control = types.SimpleNamespace(run=run)
    c.activation.module = lambda *_: common
    c.activation.controller = lambda *_: (control, trust, c.derive)
    c.activation.read_images = lambda *_: action('images')
    original_validation = c.activation.validate_plan

    def validate(*args):
        action('validate')
        return original_validation(*args)

    def verify_live(*args):
        action('verify-live')
        assert args[-1] == c.plan
        return copy.deepcopy(p.postcheck)

    c.activation.validate_plan = validate
    c.activation.verify_live = verify_live
    c.diagnostic.snapshot = snapshot
    c.diagnostic.instrument = lambda *_: action('instrument')
    modules = {'activation.py': c.activation, 'diagnostic.py': c.diagnostic, 'diagnostic-trace.py': c.tracing}
    monkeypatch.setattr(resume, 'module', lambda _parts, name: modules[name])
    monkeypatch.setattr(resume, 'emit', lambda value: output.append(copy.deepcopy(value)))
    return p


def test_pipeline_checks_existing_stage_then_applies_once_and_verifies(resume, pipeline):
    p = pipeline
    result = resume.run(p.c.parts, p.state)
    assert p.order == ['target', 'instrument', 'snapshot-1', 'trust', 'images', 'check',
                       'validate', 'snapshot-2', 'apply', 'verify-live']
    assert p.order.count('apply') == 1 and p.state == {'phase': 'verify-live', 'applyAttempted': True}
    preflight = p.output[0]
    assert preflight['scopeSha256'] == p.c.activation.sha(p.c.activation.canonical(p.c.plan))
    assert preflight['maintenanceSha256'] == hashlib.sha256(p.c.parts['output-review-maintenance.py']).hexdigest()
    assert result['status'] == 'restriction-simplification-live' and result['postcheck'] == p.postcheck
    assert result['maintenanceSha256'] == preflight['maintenanceSha256']
    assert result['serverImageBuilds'] == result['mobileBuilds'] == result['historicalTasksRecovered'] == 0


@pytest.mark.parametrize('fault', ['applied', 'snapshot-1', 'trust', 'images', 'check',
                                 'validate', 'snapshot-2', 'state-changed'])
def test_every_preapply_failure_preserves_unconsumed_operation(resume, pipeline, fault):
    p = pipeline
    p.fault = fault
    with pytest.raises(ValueError):
        resume.run(p.c.parts, p.state)
    assert p.state['applyAttempted'] is False and 'apply' not in p.order and 'verify-live' not in p.order
    assert not any(v['status'] == 'restriction-resume-preflight-passed' for v in p.output)


@pytest.mark.parametrize('field', ['restartTlsVerified', 'cachedImagesVerified', 'preservedSchemasVerified'])
@pytest.mark.parametrize('value', [False, 1, None])
def test_preflight_requires_all_three_explicit_booleans(resume, pipeline, field, value):
    p = pipeline
    p.checked[field] = value
    with pytest.raises(ValueError, match='RESTRICTION_RESUME_PREFLIGHT_INCOMPLETE'):
        resume.run(p.c.parts, p.state)
    assert 'apply' not in p.order and p.state['applyAttempted'] is False


@pytest.mark.parametrize('field', ['maintenanceSha256', 'operation', 'images', 'afterManifest'])
def test_changed_scope_cannot_authorize_apply(resume, pipeline, field):
    p = pipeline
    p.checked['scope'][field] = 'changed'
    with pytest.raises(ValueError, match='RESTRICTION_SCOPE_CHANGED'):
        resume.run(p.c.parts, p.state)
    assert 'apply' not in p.order and p.state['applyAttempted'] is False


@pytest.mark.parametrize('field,value', [('status', 'workspace-restored-old'), ('images', {}),
    ('schemaChecksum', 'other'), ('admissionOpen', 1), ('paidCalls', False), ('paidCalls', 1),
    ('outputReviewEnabled', False), ('unexpected', True)])
def test_bad_apply_result_never_retries_or_reaches_postcheck(resume, pipeline, field, value):
    p = pipeline
    p.live[field] = value
    with pytest.raises(ValueError, match='RESTRICTION_RESUME_NOT_LIVE'):
        resume.run(p.c.parts, p.state)
    assert p.order.count('apply') == 1 and 'verify-live' not in p.order and p.state['applyAttempted'] is True


@pytest.mark.parametrize('field,value', [('status', 'unknown'), ('schemaChecksum', 'other'),
    ('outputReviewEnabled', 1), ('databaseWrites', False), ('servicesRestarted', 1),
    ('preservedSchemasVerified', False), ('unexpected', True)])
def test_incomplete_postcheck_never_claims_final_live(resume, pipeline, field, value):
    p = pipeline
    p.postcheck[field] = value
    assert resume.main(p.c.parts) == 1
    assert p.order.count('apply') == 1 and p.output[-1]['status'] == 'restriction-resume-not-completed'
    assert p.output[-1]['applyAttempted'] is True and p.output[-1]['automaticRetry'] is False
    assert p.output[-1]['code'] == 'RESTRICTION_RESUME_POSTCHECK_INCOMPLETE'


@pytest.mark.parametrize('fault', ['apply', 'verify-live'])
def test_apply_or_postcheck_exception_remains_single_attempt(resume, pipeline, fault):
    p = pipeline
    p.fault = fault
    assert resume.main(p.c.parts) == 1
    assert p.order.count('apply') == 1 and p.output[-1]['applyAttempted'] is True
    assert p.output[-1]['status'] == 'restriction-resume-not-completed'
    assert p.output[-1]['code'] == 'AI_DEPLOY_COMMAND_FAILED'
    assert p.output[-1]['automaticRetry'] is False and p.output[-1]['preserveEvidence'] is True


@pytest.fixture
def trace_case(resume):
    tracing = load('restriction-diagnostic-trace.py')
    source = (HERE / 'output-review-maintenance.py').read_bytes().replace(b'\r\n', b'\n')
    events = []
    trace = resume.make_trace(tracing, source, events.append)
    argv = ['/usr/bin/python3', '-I', '-B', '-c', source.decode(), 'install']
    proof = {'status': 'output-review-maintenance-refused', 'stage': 'database',
             'code': 'CANDIDATE_DATABASE_CHANGED', 'automaticRetry': False}
    return trace, argv, proof, events


@pytest.mark.parametrize('mode', ['check', 'install'])
@pytest.mark.parametrize('raises', [False, True])
def test_exact_maintenance_receipt_preserves_result_and_exception(trace_case, monkeypatch, mode, raises):
    trace, argv, proof, events = trace_case
    argv[-1] = mode
    value = subprocess.CompletedProcess(argv, 1, json.dumps(proof).encode(), SECRET.encode())
    error = subprocess.CalledProcessError(1, argv, value.stdout, value.stderr)
    calls = []

    def fake(*args, **kwargs):
        calls.append((args, kwargs))
        if raises:
            raise error
        return value

    monkeypatch.setattr(subprocess, 'run', fake)
    options = {'input': SECRET.encode(), 'env': {'password': SECRET}, 'check': raises}
    if raises:
        with pytest.raises(subprocess.CalledProcessError) as caught, trace.capture():
            subprocess.run(argv, **options)  # noqa: PLW1510 - deliberately test original keyword forwarding
        assert caught.value is error
    else:
        with trace.capture():
            assert subprocess.run(argv, **options) is value  # noqa: PLW1510 - original kwargs required
    assert calls == [((argv,), options)] and subprocess.run is fake
    assert events[0]['receipt'] == proof and events[0]['command'] == 'output-review-' + mode
    assert SECRET not in json.dumps(events) and argv[4] not in json.dumps(events)


@pytest.mark.parametrize('fault', ['source', 'interpreter', 'flag', 'extra', 'operation', 'short', 'digest'])
def test_install_variants_do_not_receive_privileged_receipt_parsing(trace_case, monkeypatch, fault):
    trace, argv, proof, events = trace_case
    if fault == 'source':
        argv[4] += '\n'
    elif fault == 'interpreter':
        argv[0] = 'python3'
    elif fault == 'flag':
        argv[1] = '-E'
    elif fault == 'extra':
        argv.append('extra')
    elif fault == 'operation':
        argv[-1] = 'install-other'
    elif fault == 'short':
        argv = ['install']
    elif fault == 'digest':
        trace._digest = b'changed'
    value = subprocess.CompletedProcess(argv, 1, json.dumps(proof).encode(), SECRET.encode())
    monkeypatch.setattr(subprocess, 'run', lambda *_a, **_k: value)
    with trace.capture():
        assert subprocess.run(argv, check=False) is value
    assert 'receipt' not in events[0] and events[0]['command'] != 'output-review-install'
    assert SECRET not in json.dumps(events)


@pytest.mark.parametrize('change', [{'automaticRetry': 0}, {'code': SECRET}, {'stage': SECRET},
    {'secret': SECRET}, {'status': 'output-review-schema-installed'}])
def test_install_extension_keeps_original_strict_receipt_validation(trace_case, monkeypatch, change):
    trace, argv, proof, events = trace_case
    value = subprocess.CompletedProcess(argv, 1, json.dumps({**proof, **change}).encode(), SECRET.encode())
    monkeypatch.setattr(subprocess, 'run', lambda *_a, **_k: value)
    with trace.capture():
        assert subprocess.run(argv, check=False) is value
    assert 'receipt' not in events[0] and SECRET not in json.dumps(events)
