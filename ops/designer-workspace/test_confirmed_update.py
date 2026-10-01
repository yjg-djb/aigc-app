"""Reuse the delivered lifecycle tests against the exact confirmed-work successor."""
import copy
import importlib.util
import json
import os
import types
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def load(name):
    spec = importlib.util.spec_from_file_location(name, HERE / name)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


P = load('prepare-confirmed-update.py')
L = load('test_draft_update.py')
RAW = Path(os.environ['CONFIRMED_TEST_SEALED']).read_bytes() if os.environ.get('CONFIRMED_TEST_SEALED') else P.assemble()[0]
U = L.U.module(RAW, 'sealed_confirmed_update')
L.P, L.U, L.PARENT = P, U, P.PARENT_RUNTIME
# Identical failure, backup, no-DDL, image and UID checks, with this successor's bindings.
for name in dir(L):
    if name.startswith('test_') and name not in (
        'test_seal_matches_exact_single_file_and_verified_parent', 'test_successful_all_uses_verified_image_scope'):
        globals()[name] = getattr(L, name)


@pytest.fixture(scope='module')
def sealed():
    return RAW, U.unpack()


def test_seven_fixed_sources_preserve_prior_patches_and_lifecycle(sealed):
    raw, parts = sealed
    assert U.unpack() == parts and raw == RAW
    delivery = json.loads(parts['build/delivery.json'])
    assert set(delivery['roles']) == {'api'} and delivery['roles']['api']['productionChanges'] == 7
    assert delivery['roles']['api']['baselineCommit'] == P.BASE_SOURCE
    assert delivery['roles']['api']['sourceCommit'] == P.SOURCE
    inventory = json.loads(parts['build/api/designer-flow-source.json'])
    prior = json.loads((ROOT / '.tmp/draft-api-source-rehearsal-20261001/designer-flow-source.json').read_bytes())
    assert inventory['sourceCommit'] == P.SOURCE and prior['sourceCommit'] == P.BASE_SOURCE
    changed = {key for key in inventory['patches'] if inventory['patches'][key] != prior['patches'].get(key)}
    assert changed == set(P.FILES)
    for name in P.FILES:
        content = parts['build/api/' + name]
        assert content == (ROOT / name).read_bytes().replace(b'\r\n', b'\n')
        assert inventory['patches'][name] == {'bytes': len(content), 'sha256': U.sha(content)}
    for name, pin in prior['patches'].items():
        if name not in P.FILES:
            assert inventory['patches'][name] == pin
    assert {key.removeprefix('build/api/') for key in parts if key.startswith('build/api/server/')} == set(P.FILES)
    assert parts['runtime/schema.sql'] == U.NO_DDL
    assert U.BEFORE == P.BINDINGS['BEFORE'] and U.IMAGES == P.BINDINGS['IMAGES']
    assert U.MANIFEST == P.BINDINGS['MANIFEST'] and U.TEMPLATE == P.BINDINGS['TEMPLATE']
    assert U.AGENT_SOURCE == '10905c01259115560bdbbef504c2ee669dee1717'
    packed = U.module(raw, 'tampered_confirmed')
    packed.PARTS = copy.deepcopy(packed.PARTS)
    packed.PARTS['offline-build.py']['sha256'] = '0' * 64
    with pytest.raises(ValueError, match='SEALED_SOURCE_CHANGED'):
        packed.unpack()


@pytest.mark.parametrize('name', P.FILES)
def test_each_production_file_is_checked_before_build(sealed, tmp_path, name):
    for key, raw in sealed[1].items():
        if key.startswith('build/'):
            target = tmp_path / key.removeprefix('build/')
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(raw)
    (tmp_path / 'api' / name).write_bytes(b'changed')
    with pytest.raises(ValueError, match='DELIVERY_FILE_DIGEST'):
        U.builder(sealed[1]).verify_delivery(tmp_path, U.DELIVERY_SHA)


def test_success_keeps_exact_source_scope_and_distinct_receipt(sealed, monkeypatch):
    value, derive, files = L.runtime(sealed)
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
    monkeypatch.setattr(U, 'build', lambda parts: L.IMAGE)
    monkeypatch.setattr(U, 'control', lambda *args: types.SimpleNamespace(run=run))
    result = U.run(sealed[1], 'all')
    assert result['status'] == P.LIVE_STATUS and result['sourceCommit'] == P.SOURCE
    assert events == ['stage', 'check', 'apply']
