"""Exercise the exact sealed draft-race delivery in isolated Linux, without remote services."""
import copy
import importlib.util
import json
import os
import types
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
HERE = ROOT / 'ops/designer-workspace'
FIXTURE = ROOT / '.tmp/draft-race-delivery-test-20261002'


def load(name):
    spec = importlib.util.spec_from_file_location(name, HERE / name)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


P = load('prepare-draft-race-update.py')
R = load('draft-race-update-template.py')
RAW = Path(os.environ.get('DRAFT_RACE_SEALED', FIXTURE / 'sealed.py')).read_bytes()
R = R.module(RAW, 'sealed_race')
PARTS = R.unpack()
U, C = R.inputs(PARTS)
L = load('test_draft_update.py')
U_PROXY = types.SimpleNamespace(**{name: getattr(U, name) for name in dir(U)})
U_PROXY.control = lambda parts, image: R.controller(U, parts, image)[0]
L.P, L.U, L.PARENT = P, U_PROXY, FIXTURE / 'parent'
IMAGE = L.IMAGE
# Exercise established inventory, bounded recovery, no-DDL and image checks with
# the actual successor bindings and renewed trust composition.
for name in dir(L):
    if name.startswith('test_') and name not in (
        'test_seal_matches_exact_single_file_and_verified_parent',
        'test_successful_all_uses_verified_image_scope', 'test_all_refuses_changed_scope_or_failed_cutover',
        'test_parent_change_stops_before_build_directory'):
        globals()[name] = getattr(L, name)


@pytest.fixture(scope='module')
def sealed():
    return RAW, PARTS


def composition():
    control, trust = R.controller(U, PARTS, IMAGE)
    derive = control.module('derive', PARTS['runtime/derive-runtime.py'], Path('derive-runtime.py'))
    files = derive.derive(lambda n: (L.PARENT / n).read_bytes())
    switch = control.module('switch', PARTS['runtime/rollout-switch.py'], Path('rollout-switch.py'))
    switch.configure(R.module(PARTS['runtime/legacy-flow.py'], 'flow'))
    staged = {'manifest': R.sha(files['ai-deployment-manifest.json']),
              'template': R.sha(files['runtime/linux-runtime-template.json'])}
    plan = switch.scope(derive, staged['manifest'], staged['template'])
    return control, trust, derive, files, switch, staged, plan


def test_exact_source_and_trust_composition():
    control, trust, _, files, _, staged, plan = composition()
    R.validate_plan(plan, U, trust, IMAGE, staged)
    assert control.AUTHORITY == trust.PIN and trust.PIN != trust.OLD_PIN
    assert plan['operation'] == U.OPERATION != R.PARENT_OPERATION
    assert len(files) == 90 and PARTS['runtime/schema.sql'] == U.NO_DDL
    delivery = json.loads(PARTS['build/delivery.json'])
    assert delivery['roles']['api']['productionChanges'] == 1
    assert delivery['roles']['api']['sourceCommit'] == P.SOURCE == U.SOURCE
    assert delivery['roles']['api']['baselineCommit'] == P.BASE_SOURCE == U.BASE_SOURCE
    assert R.sha(PARTS['build/api/' + P.FILE]) == '21a95bfd12611b07b7f82411c4e8736bc97cd3fa9705922f029a51c085e27799'
    prior = json.loads((ROOT / '.tmp/confirmed-api-source-rehearsal-20261001/designer-flow-source.json').read_bytes())
    current = json.loads(PARTS['build/api/designer-flow-source.json'])
    assert {k for k in current['patches'] if current['patches'][k] != prior['patches'].get(k)} == {P.FILE}
    assert {k.removeprefix('build/api/') for k in PARTS if k.startswith('build/api/server/')} == {P.FILE}
    assert R.sha(PARTS['common.py']) == P.COMMON_SHA
    assert (FIXTURE / 'command.txt').read_bytes() == b"sudo -n python3 -I -B - <<'IDO_DRAFT_RACE_UPDATE'\n" + RAW + b'IDO_DRAFT_RACE_UPDATE\n'
    assert max(map(len, (FIXTURE / 'command.txt').read_bytes().splitlines())) < 600
    assert not any(word in PARTS['build/api/Dockerfile'] for word in (b'ADD ', b'npm ', b'curl ', b'https:'))


@pytest.mark.parametrize('part', ['update.py', 'common.py', 'trust.py', 'runtime/rollout-switch.py', 'build/api/' + P.FILE])
def test_sealed_part_drift_refused(monkeypatch, part):
    changed = copy.deepcopy(R.SEALED)
    changed[part]['sha256'] = '0' * 64
    monkeypatch.setattr(R, 'SEALED', changed)
    with pytest.raises(ValueError, match='SEALED_SOURCE_CHANGED'):
        R.unpack()


@pytest.mark.parametrize('field,value', [('sourceCommit', '0'*40), ('beforeManifest', '0'*64),
    ('afterManifest', '0'*64), ('afterTemplate', '0'*64), ('operation', R.PARENT_OPERATION),
    ('schemaChanged', True), ('newStarts', 2), ('startupTlsReserveSeconds', 0),
    ('authorityPin', '0'*64), ('tlsStageReceipt', '0'*64)])
def test_scope_drift_prevents_apply(field, value):
    _, trust, _, _, _, staged, plan = composition()
    with pytest.raises(ValueError, match='DRAFT_RACE_SCOPE_CHANGED'):
        R.validate_plan({**plan, field: value}, U, trust, IMAGE, staged)


@pytest.mark.parametrize('mutation', [None, 'receipt', 'missing', 'mode', 'symlink', 'manifest'])
def test_real_protected_parent_receipt_reads(mutation):
    # These files are synthetic, inside disposable tmpfs only.
    folder = Path('/var/lib/ido-ai-deployment-fixture-' + str(mutation))
    folder.mkdir(mode=0o700)
    operation = folder / R.PARENT_OPERATION
    operation.mkdir(mode=0o700)
    manifest = folder / 'ai-deployment-manifest.json'
    manifest.write_bytes(b'parent-fixture')
    manifest.chmod(0o444)
    update = types.SimpleNamespace(ID='fixture-' + str(mutation), BEFORE=str(folder), MANIFEST=R.sha(manifest.read_bytes()))
    receipt = operation / 'complete.json'
    receipt.write_bytes(R.canonical(R.parent_receipt(update)))
    receipt.chmod(0o400)
    if mutation == 'receipt': receipt.write_bytes(b'{}')
    if mutation == 'missing': receipt.unlink()
    if mutation == 'mode': receipt.chmod(0o664)
    if mutation == 'symlink':
        receipt.unlink()
        receipt.symlink_to(manifest)
    if mutation == 'manifest': manifest.write_bytes(b'changed')
    if mutation:
        with pytest.raises((ValueError, OSError, C.DeployError)): R.verify_parent(C, update)
    else:
        R.verify_parent(C, update)


@pytest.mark.parametrize('failure', [None, 'trust', 'parent', 'used', 'preflight', 'scope', 'restored'])
def test_single_command_order_and_stop_boundaries(monkeypatch, failure):
    _, trust, _, _, _, staged, plan = composition()
    events = []
    fake_common = types.SimpleNamespace(target=lambda: events.append('target'))
    def validate(which):
        events.append(which)
        if failure == which: raise ValueError('FIXTURE_REFUSED')
    fake_trust = types.SimpleNamespace(verify_trust=lambda _:validate('trust'), PRIVATE=Path('/unused-private'))
    original_module = R.module
    monkeypatch.setattr(R, 'module', lambda raw, name: fake_trust if name == 'race_prebuild_trust' else original_module(raw, name))
    monkeypatch.setattr(R, 'inputs', lambda _: (U, fake_common))
    monkeypatch.setattr(R, 'verify_parent', lambda *args:validate('parent'))
    monkeypatch.setattr(U, 'build', lambda _: events.append('build') or IMAGE)
    monkeypatch.setattr(R.Path, 'exists', lambda _: failure == 'used')
    monkeypatch.setattr(R.Path, 'is_symlink', lambda _:False)
    def run(step, consent):
        events.append(step)
        if step == 'stage': return staged
        if step == 'check':
            return {'restartTlsVerified': failure != 'preflight', 'cachedImagesVerified': True,
                    'scope': {**plan, 'sourceCommit': 'wrong'} if failure == 'scope' else plan}
        assert consent == R.sha(R.canonical(plan))
        return {'status': 'workspace-restored-old' if failure == 'restored' else 'workspace-live',
                'images': {**U.IMAGES, 'api': IMAGE}, 'admissionOpen': True, 'deviceAccepted': False,
                'paidCalls': 0, 'mobileBuilds': 0}
    monkeypatch.setattr(R, 'controller', lambda *args:(types.SimpleNamespace(run=run), trust))
    if failure:
        with pytest.raises(ValueError): R.run(PARTS)
    else:
        result = R.run(PARTS)
        assert result['status'] == 'workspace-draft-race-live' and result['mobileBuilds'] == 0
        assert result['sourceCommit'] == U.SOURCE and result['deviceAccepted'] is False
        assert events == ['target', 'trust', 'parent', 'build', 'stage', 'check', 'apply']
    assert ('build' in events) == (failure not in ('trust', 'parent', 'used'))
    assert ('apply' in events) == (failure in (None, 'restored'))


def test_real_uid_state_transition_and_rollback_use_renewed_trust(monkeypatch):
    legacy = load('test_confirmed_resume.py')
    control, trust, derive, files, switch, _, plan = composition()
    legacy.R, legacy.MIRROR = trust, L.PARENT
    legacy.composition = lambda:(U, PARTS, control, derive, files, switch, plan)
    legacy.test_real_uid_state_and_atomic_unit_forward_rollback(monkeypatch)


def inherited_resume():
    legacy = load('test_confirmed_resume.py')
    control, trust, derive, files, switch, _, plan = composition()
    legacy.R, legacy.MIRROR = trust, L.PARENT
    legacy.composition = lambda:(U, PARTS, control, derive, files, switch, plan)
    return legacy


@pytest.mark.parametrize('change', [None, 'cipherSha256', 'leafSha256', 'notAfterEpoch'])
def test_real_controller_matches_restart_proof_to_recovery_receipt(monkeypatch, change):
    inherited_resume().test_startup_proof_must_match_recovered_receipt(monkeypatch, change)


@pytest.mark.parametrize('bad', [None, 'image', 'layers', 'config', 'proof'])
def test_real_controller_rechecks_built_images(bad):
    inherited_resume().test_offline_image_proof_without_pull_or_build(bad)


def test_consumed_operation_stops_before_tls_and_images(tmp_path):
    inherited_resume().test_consumed_new_operation_refused_before_tls_images_or_mutation(tmp_path)
