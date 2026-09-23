import copy
import importlib.util
import json
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
spec = importlib.util.spec_from_file_location('display_derive_test', HERE / 'derive.py')
derive = importlib.util.module_from_spec(spec)
spec.loader.exec_module(derive)
PARENT = ROOT / '.tmp/managed-system-models-20260923-v3/runtime'
PATCH = ROOT / '.tmp/display-repair-20260923-v1/source/display-repair-source.json'
IMAGE = 'sha256:' + '1' * 64


def inputs():
    return json.loads(PATCH.read_bytes())


def run(read=None, image=IMAGE):
    patch = inputs()
    return derive.derive(read or (lambda name: (PARENT / name).read_bytes()),
                         image, patch['sourceCommit'], patch['patches'])


def test_successor_changes_only_paths_and_agent_image_in_runtime():
    files = run()
    old = json.loads((PARENT / 'runtime/linux-runtime-template.json').read_bytes())
    new = json.loads(files['runtime/linux-runtime-template.json'])
    normalized = json.loads(json.dumps(new).replace(derive.AFTER, derive.BEFORE))
    normalized['compose']['services']['agent']['image'] = derive.BASE
    assert normalized == old
    manifest = json.loads(files['ai-deployment-manifest.json'])
    old_manifest = json.loads((PARENT / 'ai-deployment-manifest.json').read_bytes())
    assert manifest['apiSourceCommit'] == old_manifest['apiSourceCommit']
    assert manifest['schema'] == old_manifest['schema']
    assert manifest['newTemplateSha256'] == derive.sha(files['runtime/linux-runtime-template.json'])
    assert set(files) == set(old_manifest['files']) | {'ai-deployment-manifest.json'}
    for name, pin in manifest['files'].items():
        assert derive.pin(files[name]) == pin
        if name.startswith('management-web/'):
            assert files[name] == (PARENT / name).read_bytes()
    assert derive.BEFORE.encode() not in files['runtime/linux-release.py']
    assert b"'display-stability-20260923-v1'" in files['runtime/linux-release.py']


@pytest.mark.parametrize('name', ['ai-deployment-manifest.json', 'runtime/linux-runtime-template.json',
                                 'runtime/linux-release.py'])
def test_changed_host_baseline_is_rejected(name):
    def read(path):
        raw = (PARENT / path).read_bytes()
        return raw + b'\n' if path == name else raw
    with pytest.raises(ValueError):
        run(read)


@pytest.mark.parametrize('image', ['latest', derive.BASE, 'sha256:' + 'z' * 64])
def test_unpinned_or_unchanged_agent_image_is_rejected(image):
    with pytest.raises(ValueError):
        run(image=image)


def test_patch_inventory_cannot_add_unreviewed_file():
    patch = copy.deepcopy(inputs())
    patch['patches']['app/runtime.py'] = {'bytes': 1, 'sha256': '0' * 64}
    with pytest.raises(ValueError):
        derive.derive(lambda name: (PARENT / name).read_bytes(), IMAGE,
                      patch['sourceCommit'], patch['patches'])


def test_stage_has_no_service_or_database_mutation_entrypoints():
    # These are delivery boundary assertions, supplementary to image/derivation tests.
    source = (HERE / 'stage.py').read_text(encoding='utf-8')
    assert "'--apply'" not in source
    assert "'stop'" not in source and "'start'" not in source and "'restart'" not in source
    assert "open.json" not in source
