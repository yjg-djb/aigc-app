"""Exercise the exact follow-up bindings without a live server or Docker daemon."""
import copy
import importlib.util
import json
import os
import subprocess
import types
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PARENT = ROOT / '.tmp/workspace-rollout-7b842795f139/host-runtime'
IMAGE = 'sha256:' + 'a' * 64


def load(name):
    spec = importlib.util.spec_from_file_location(name, HERE / name)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


P = load('prepare-draft-update.py')
U = load('draft-update-template.py')


@pytest.fixture(scope='module')
def sealed():
    if os.environ.get('DRAFT_TEST_SEALED'):
        raw = Path(os.environ['DRAFT_TEST_SEALED']).read_bytes()
        return raw, U.module(raw, 'sealed_fixture').unpack()
    return P.assemble(lambda name: (ROOT / name).read_bytes())


def runtime(sealed):
    _, parts = sealed
    value = U.control(parts, IMAGE)
    derive = value.module('derive', parts['runtime/derive-runtime.py'], Path('derive-runtime.py'))
    files = derive.derive(lambda name: (PARENT / name).read_bytes())
    return value, derive, files


def test_seal_matches_exact_single_file_and_verified_parent(sealed):
    raw, parts = sealed
    packed = U.module(raw, 'sealed_draft')
    assert packed.unpack() == parts
    delivery = json.loads(parts['build/delivery.json'])
    assert set(delivery['roles']) == {'api'}
    assert delivery['roles']['api']['productionChanges'] == 1
    assert parts['build/api/' + P.FILE] == (ROOT / P.FILE).read_bytes().replace(b'\r\n', b'\n')
    inventory = json.loads(parts['build/api/designer-flow-source.json'])
    prior = json.loads((P.PARENT_INPUT / 'api/designer-flow-source.json').read_bytes())
    delta = [key for key in inventory['patches'] if inventory['patches'][key] != prior['patches'].get(key)]
    assert delta == [P.FILE]
    assert b'COPY' in parts['build/api/Dockerfile'] and b'RUN node /app/verify-api.mjs\n' in parts['build/api/Dockerfile']
    assert parts['runtime/schema.sql'] == U.NO_DDL
    bad = copy.deepcopy(packed.PARTS)
    bad['offline-build.py']['sha256'] = '0' * 64
    packed.PARTS = bad
    with pytest.raises(ValueError, match='SEALED_SOURCE_CHANGED'):
        packed.unpack()


def test_runtime_keeps_agent_and_changes_only_api_and_bound_paths(sealed):
    _, derive, files = runtime(sealed)
    old = json.loads((PARENT / 'runtime/linux-runtime-template.json').read_bytes())
    new = json.loads(files['runtime/linux-runtime-template.json'].replace(U.AFTER.encode(), U.BEFORE.encode()))
    assert new['compose']['services']['agent']['image'] == U.IMAGES['agent']
    assert new['compose']['services']['api']['image'] == IMAGE
    new['compose']['services']['api']['image'] = U.IMAGES['api']
    assert new == old
    for name in old['launchers']:
        key = 'release/' + U.ID + '/' + name['name']
        assert files[key] == (PARENT / key).read_bytes()
    manifest = json.loads(files['ai-deployment-manifest.json'])
    assert manifest['parentManifestSha256'] == U.MANIFEST
    assert manifest['workspaceDelivery']['schemaChanged'] is False
    assert 'additiveSchema' not in manifest['workspaceDelivery']
    for name, pin in manifest['files'].items():
        assert derive.pin(files[name]) == pin


@pytest.mark.parametrize('name', ['ai-deployment-manifest.json', 'runtime/linux-runtime-template.json', 'release/' + U.ID + '/api-start.mjs'])
def test_changed_runtime_is_refused(sealed, name):
    _, derive, _ = runtime(sealed)
    with pytest.raises(ValueError):
        derive.derive(lambda path: (PARENT / path).read_bytes() + (b'\n' if path == name else b''))


def test_both_api_proofs_require_existing_workspace_schema(sealed, monkeypatch):
    value = U.builder(sealed[1])
    for new, source in [(False, U.BASE_SOURCE), (True, U.SOURCE)]:
        proof = {'status': 'offline-image-verified', 'role': 'api', 'sourceCommit': source, 'files': 522,
            'schemaChecksum': value.GENERATION, 'workspaceSchemaChecksum': value.WORKSPACE,
            'workspaceOperatorVerified': True, 'databaseWrites': 0, 'runtimeStarted': False, 'paidCalls': 0}
        monkeypatch.setattr(value, 'docker', lambda *args, proof=proof, **kwargs: subprocess.CompletedProcess([], 0, json.dumps(proof)))
        assert value.proof('api', IMAGE, source, new) == proof
        proof['files'] = 511
        with pytest.raises(ValueError, match='SOURCE_COUNT'):
            value.proof('api', IMAGE, source, new)


@pytest.mark.parametrize('present', [False, True])
def test_schema_is_required_and_never_installed(present):
    events = []
    database = types.SimpleNamespace(status=lambda host: present, BACKUP=lambda host: events.append('backup'), CHECKSUM='fixed')
    U.configure_database(database)
    host = types.SimpleNamespace(guard=lambda: events.append('guard'), live_database=lambda: events.append('idle'),
        record=lambda *args: events.append('record'))
    if not present:
        with pytest.raises(ValueError, match='EXISTING_WORKSPACE_SCHEMA_REQUIRED'):
            database.install(host, U.NO_DDL)
        assert events == ['guard']
    else:
        database.install(host, U.NO_DDL)
        assert events == ['guard', 'backup', 'idle', 'record']
    with pytest.raises(ValueError, match='DDL_NOT_PERMITTED'):
        database.install(host, b'create table bad(id int);')


def test_parent_change_stops_before_build_directory(sealed, monkeypatch):
    b = U.builder(sealed[1])
    monkeypatch.setattr(b, 'docker', lambda *args: subprocess.CompletedProcess([], 0, json.dumps({'image':'wrong'})))
    monkeypatch.setattr(U, 'builder', lambda parts: b)
    with pytest.raises(ValueError, match='LIVE_PARENT_CHANGED'):
        U.build(sealed[1])


@pytest.mark.parametrize('bad', ['source', 'agent', 'schema', 'restored'])
def test_all_refuses_changed_scope_or_failed_cutover(sealed, monkeypatch, bad):
    events = []
    plan = {'images': {**U.IMAGES, 'api': IMAGE}, 'sourceCommit': U.SOURCE, 'beforeManifest': U.MANIFEST,
            'updatedRoles': ['api'], 'schemaChanged': False, 'additiveSchema': False}
    if bad == 'source': plan['sourceCommit'] = 'wrong'
    if bad == 'agent': plan['images']['agent'] = IMAGE
    if bad == 'schema': plan['schemaChanged'] = True
    def run(step, consent):
        events.append(step)
        if step == 'apply':
            assert consent == U.sha(U.canonical(plan))
            return {'status': 'workspace-restored-old'}
        return {'scope': plan}
    monkeypatch.setattr(U, 'build', lambda parts: IMAGE)
    monkeypatch.setattr(U, 'control', lambda *args: types.SimpleNamespace(run=run))
    with pytest.raises(ValueError):
        U.run(sealed[1], 'all')
    assert ('apply' in events) == (bad == 'restored')


@pytest.mark.parametrize('case', ['test_success_backs_up_and_installs_before_single_switch',
    'test_schema_failure_reopens_original_without_restarting', 'test_new_failure_restores_old_once',
    'test_double_failure_leaves_closed_without_repeated_start', 'test_scope_refusal_precedes_mutation',
    'test_template_probe_precedes_open_and_failure_rolls_back'])
def test_inherited_lifecycle_with_actual_followup_bindings(sealed, tmp_path, case):
    legacy = load('test_rollout.py')
    value, derive, files = runtime(sealed)
    switch = value.module('switch', sealed[1]['runtime/rollout-switch.py'], Path('rollout-switch.py'))
    switch.configure(U.module(sealed[1]['runtime/legacy-flow.py'], 'flow'))
    plan = switch.scope(derive, derive.sha(files['ai-deployment-manifest.json']), derive.sha(files['runtime/linux-runtime-template.json']))
    assert plan['operation'] == U.OPERATION and plan['schemaChanged'] is False
    assert plan['images'] == {**U.IMAGES, 'api': IMAGE}
    legacy.D, legacy.S, legacy.derived = derive, switch, lambda: files
    fixture = legacy.lifecycle.__wrapped__(tmp_path)
    getattr(legacy, case)(fixture)


@pytest.mark.parametrize('change', ['none', 'file', 'extra', 'digest'])
def test_exact_build_inventory(sealed, tmp_path, change):
    b = U.builder(sealed[1])
    for name, raw in sealed[1].items():
        if name.startswith('build/'):
            path = tmp_path / name.removeprefix('build/')
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(raw)
    digest = U.sha(sealed[1]['build/delivery.json'])
    if change == 'file': (tmp_path / 'api' / P.FILE).write_bytes(b'changed')
    if change == 'extra': (tmp_path / 'unexpected').write_bytes(b'changed')
    if change == 'digest': digest = '0' * 64
    if change == 'none':
        assert set(b.verify_delivery(tmp_path, digest)['roles']) == {'api'}
    else:
        with pytest.raises(ValueError): b.verify_delivery(tmp_path, digest)


@pytest.mark.parametrize('mutation', [None, 'layers', 'config'])
def test_inherited_builder_checks_with_new_parent(sealed, tmp_path, mutation):
    legacy = load('test_image_delivery.py')
    legacy.B = U.builder(sealed[1])
    case = legacy.DeliveryTests()
    case.path, case.source = tmp_path, tmp_path / 'source'
    case.delivery = json.loads(sealed[1]['build/delivery.json'])
    if mutation:
        with pytest.raises(ValueError): case.run_build(mutation)
        assert not (tmp_path / 'api-build-receipt.json').exists()
    else:
        result = case.run_build()
        assert result['sourceCommit'] == U.SOURCE and result['parentImage'] == U.IMAGES['api']


def test_successful_all_uses_verified_image_scope(sealed, monkeypatch):
    value, derive, files = runtime(sealed)
    switch = value.module('switch', sealed[1]['runtime/rollout-switch.py'], Path('rollout-switch.py'))
    switch.configure(U.module(sealed[1]['runtime/legacy-flow.py'], 'flow'))
    plan = switch.scope(derive, derive.sha(files['ai-deployment-manifest.json']), derive.sha(files['runtime/linux-runtime-template.json']))
    events = []
    def run(step, consent):
        events.append(step)
        if step == 'apply':
            assert consent == U.sha(U.canonical(plan))
            return {'status': 'workspace-live', 'images': derive.IMAGES, 'admissionOpen': True}
        assert consent is None
        return {'scope': plan}
    monkeypatch.setattr(U, 'build', lambda parts: IMAGE)
    monkeypatch.setattr(U, 'control', lambda *args: types.SimpleNamespace(run=run))
    assert U.run(sealed[1], 'all')['status'] == 'workspace-drafts-live'
    assert events == ['stage', 'check', 'apply']


def test_linux_release_validator_under_service_uid(sealed):
    assert os.geteuid() == 0
    assert any(line.split()[1:3] == ['/srv', 'tmpfs'] for line in Path('/proc/mounts').read_text().splitlines())
    control, derive, files = runtime(sealed)
    root = Path(derive.AFTER)
    assert not root.exists()
    for name, raw in files.items():
        path = root / name
        path.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
        path.write_bytes(raw)
        path.chmod(0o444)
    program = ('import importlib.util,json;from pathlib import Path;'
        'p=Path(' + repr(derive.AFTER) + ')/"runtime/linux-release.py";'
        's=importlib.util.spec_from_file_location("release",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);'
        'r=m.verify_release_inputs(' + repr(derive.ID) + ',' + repr(control.AUTHORITY) + ');print(json.dumps(r.recheck()));r.close()')
    def service_uid():
        os.setgid(1000)
        os.setuid(1000)
    result = subprocess.run(['/usr/local/bin/python', '-I', '-B', '-c', program],
        capture_output=True, text=True, timeout=30, check=True, preexec_fn=service_uid)
    proof = json.loads(result.stdout)
    assert proof['status'] == 'public-release-inputs-verified'
    assert proof['credentialsRead'] is False and proof['dockerActionsExecuted'] is False
    assert len(files) == 90
