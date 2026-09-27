import importlib.util
import json
import types
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PARENT = ROOT / '.tmp/creation-display-rollout-704fb00535be/host-runtime'


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem.replace('-', '_'), path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


D = load(HERE / 'derive.py')
S = load(ROOT / 'ops/creation-display-repair/switch.py')
C = load(ROOT / 'ops/creation-display-repair/control-template.py')


def derived():
    return D.derive(lambda name: (PARENT / name).read_bytes())


def test_only_api_image_changes_and_runtime_paths_relocate():
    files = derived()
    old = json.loads((PARENT / 'runtime/linux-runtime-template.json').read_bytes())
    new = json.loads(files['runtime/linux-runtime-template.json'].replace(D.AFTER.encode(), D.BEFORE.encode()))
    assert D.IMAGES['agent'] == D.OLD_IMAGES['agent']
    assert D.IMAGE_SOURCES['agent'] == '8b4cbee5a2d26c857f93b6a7360f417f3f8f3a0d'
    assert D.IMAGE_SOURCES['api'] == D.SOURCE
    assert new['compose']['services']['api']['image'] == D.IMAGES['api']
    new['compose']['services']['api']['image'] = D.OLD_IMAGES['api']
    assert new == old
    assert len(D.IMAGES['api']) == 71
    assert D.OLD_IMAGES['api'].encode() not in files['runtime/linux-runtime-template.json']
    manifest = json.loads(files['ai-deployment-manifest.json'])
    original_manifest = json.loads((PARENT / 'ai-deployment-manifest.json').read_bytes())
    assert manifest['creationDisplayRepair'] == original_manifest['creationDisplayRepair']
    assert manifest['nativeAdmissionRepair']['imageSources'] == D.IMAGE_SOURCES
    assert manifest['nativeAdmissionRepair']['schemaChanges'] == 0
    for name, pin in manifest['files'].items():
        assert D.pin(files[name]) == pin
        if name.startswith(('management-web/', 'release/')):
            assert files[name] == (PARENT / name).read_bytes()
    assert D.BEFORE.encode() not in files['runtime/linux-release.py']
    assert b"'native-admission-20260927-v1'" in files['runtime/linux-release.py']


@pytest.mark.parametrize('name', ['ai-deployment-manifest.json', 'runtime/linux-runtime-template.json',
    'runtime/linux-runner.py', 'release/' + D.ID + '/remote-edge.mjs'])
def test_parent_drift_is_refused(name):
    with pytest.raises(ValueError):
        D.derive(lambda key: (PARENT / key).read_bytes() + (b'\n' if key == name else b''))


def test_distinct_operation_pins_both_rollback_and_successor():
    expected = derived()
    manifest = D.sha(expected['ai-deployment-manifest.json'])
    template = D.sha(expected['runtime/linux-runtime-template.json'])
    plan = S.scope(D, manifest, template)
    assert plan['operation'] == 'native-admission-switch-20260927-v1'
    assert plan['beforeManifest'] == D.PARENT and plan['previousImages'] == D.OLD_IMAGES
    assert plan['afterManifest'] == manifest and plan['images'] == D.IMAGES
    assert plan['newStarts'] == plan['recoveryStarts'] == 1
    assert plan['databaseWrites'] == plan['schemaChanges'] == plan['paidCalls'] == plan['mobileBuilds'] == 0
    base = load(ROOT / 'ops/management/switch-management-login-runtime.py')
    S.host_class(base, D, expected, None, None)
    assert base.OPERATION_FOLDER == plan['operation']
    assert base.BEFORE == D.BEFORE and base.AFTER == D.AFTER


@pytest.mark.parametrize('role', ['api', 'agent'])
def test_each_image_must_match_its_own_verified_source(role):
    proof = {'status': 'offline-image-verified', 'sourceCommit': D.IMAGE_SOURCES[role], 'schemaChecksum': D.SCHEMA}
    C.verify_image_proof(D, role, proof)
    other = 'agent' if role == 'api' else 'api'
    with pytest.raises(ValueError, match='IMAGE_SOURCE_PROOF_MISMATCH'):
        C.verify_image_proof(D, role, {**proof, 'sourceCommit': D.IMAGE_SOURCES[other]})
    with pytest.raises(ValueError, match='IMAGE_SOURCE_PROOF_MISMATCH'):
        C.verify_image_proof(D, role, {**proof, 'status': 'not-verified'})


def test_unexpected_schema_or_role_set_is_refused():
    proof = {'status': 'offline-image-verified', 'sourceCommit': D.SOURCE, 'schemaChecksum': 'changed'}
    with pytest.raises(ValueError):
        C.verify_image_proof(D, 'api', proof)
    bad = types.SimpleNamespace(SOURCE=D.SOURCE, IMAGES=D.IMAGES, IMAGE_SOURCES={'api': D.SOURCE})
    with pytest.raises(ValueError, match='IMAGE_SOURCE_ROLES_MISMATCH'):
        C.verify_image_proof(bad, 'api', proof)


def test_legacy_two_image_rollout_keeps_source_validation():
    old = load(ROOT / 'ops/creation-display-repair/derive.py')
    for role in old.IMAGES:
        proof = {'status': 'offline-image-verified', 'sourceCommit': old.SOURCE, 'schemaChecksum': old.SCHEMA}
        C.verify_image_proof(old, role, proof)
        with pytest.raises(ValueError):
            C.verify_image_proof(old, role, {**proof, 'sourceCommit': D.SOURCE})
