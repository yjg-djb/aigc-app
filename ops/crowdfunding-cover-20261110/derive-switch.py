"""Derive only the new API binding from the sealed, verified plan-B v7 runtime."""
import base64
import copy
import gzip
import hashlib
import importlib.util
import json
from pathlib import Path
import types

ROOT = Path(__file__).resolve().parents[2]
HERE = ROOT / 'ops/crowdfunding-cover-20261110'
AFTER = '/srv/ido-mobile-candidate-v1/crowdfunding-cover-20261110-v1'
PLAN_ARCHIVE = Path('C:/Users/pp/Documents/Codex/ido-claude-full-20261013/deliverables/plan-b-20261109-v4/review33-plan-b-20261109-v4.py.gz')
PLAN_SHA = 'f6aed0efaf4b1d4eca2db48c22660c7eb5a86bc6ba19ffd41ef3c4ad60f6d67e'


def sha(raw): return hashlib.sha256(raw).hexdigest()


def module(name, raw):
    m = types.ModuleType(name); m.__file__ = '/sealed-cover/' + name + '.py'
    exec(compile(raw, m.__file__, 'exec'), m.__dict__)
    return m


def derive_local():
    raw = gzip.decompress(PLAN_ARCHIVE.read_bytes())
    assert sha(raw) == PLAN_SHA
    X = module('plan_b', raw)
    recovery = gzip.decompress(base64.b85decode(X.RECOVERY_ENTRY))
    spec = importlib.util.spec_from_file_location('prepare_plan_b', ROOT / 'ops/plan-b-ark-policy-v6-20261108/prepare-switch.py')
    P = importlib.util.module_from_spec(spec); spec.loader.exec_module(P)
    _, R, U, files, D1, Dv6, Dv7, e6, e7, v7, _, _ = P.local_derivation(raw, recovery, ROOT / '.tmp/live-runtime/live-review32')
    assert v7 == X.V7
    receipt_raw = (HERE / 'host-receipt-v2.json').read_bytes()
    assert sha(receipt_raw) == 'aa78dfab3c0cebc00ca972c84dd4c99f81194ad64bbb1317e3d8d77fe2cdb2d4'
    receipt = json.loads(receipt_raw)
    Y = module('cover_derivation_plan', raw)
    Y.V7_ROOT = AFTER
    patched_recovery = types.SimpleNamespace(**R.__dict__)
    patched_recovery.HOTFIX_RECEIPT = receipt
    D8 = Y.derive_v7(patched_recovery, U, files, D1)
    e8 = D8.derive(lambda n: (ROOT / '.tmp/live-runtime/live-review32' / n).read_bytes(),
                   {n.removeprefix('web/'): b for n, b in files.items() if n.startswith('web/')}.__getitem__)
    assert e7.keys() == e8.keys()
    moved = {n: b.replace(X.V7_ROOT.encode(), AFTER.encode()).replace(
        repr(X.V7_ROOT.rsplit('/', 1)[1]).encode(), repr(AFTER.rsplit('/', 1)[1]).encode()) for n, b in e7.items()}
    changed = sorted(n for n in e7 if moved[n] != e8[n])
    assert changed == ['ai-deployment-manifest.json', 'runtime/linux-runtime-template.json', 'runtime/linux-runtime.py'], changed
    before = json.loads(moved['runtime/linux-runtime-template.json']); after = json.loads(e8['runtime/linux-runtime-template.json'])
    before['compose']['services']['api']['image'] = receipt['apiImage']
    assert before == after, 'API image must be the only semantic template change'
    manifest_before = json.loads(moved['ai-deployment-manifest.json']); manifest_after = json.loads(e8['ai-deployment-manifest.json'])
    manifest_diff = sorted(k for k in manifest_before if manifest_before[k] != manifest_after[k])
    assert set(manifest_diff) <= {'files', 'newTemplateSha256', 'creationReview33Release'}, manifest_diff
    record_before = copy.deepcopy(manifest_before['creationReview33Release'])
    record_before.update(image=receipt['apiImage'], imageSourceCommit=receipt['sourceCommit'])
    assert record_before == manifest_after['creationReview33Release'], (record_before, manifest_after['creationReview33Release'])
    return X, R, U, files, D1, Dv7, D8, e7, e8, receipt, raw


if __name__ == '__main__':
    X, R, U, files, D1, D7, D8, e7, e8, receipt, raw = derive_local()
    out = ROOT / '.tmp/crowdfunding-switch-20261110-v1'
    for base, values in [(out / 'runtime-v8', e8), (out / 'sealed', files)]:
        for name, value in values.items():
            path = base / name; path.parent.mkdir(parents=True, exist_ok=True)
            if path.exists(): assert path.read_bytes() == value
            else: path.write_bytes(value)
    report = dict(status='runtime-derived-not-deployed', runtime=AFTER,
                  manifest=sha(e8['ai-deployment-manifest.json']), template=sha(e8['runtime/linux-runtime-template.json']),
                  apiImage=receipt['apiImage'], agentImage=D8.AGENT_IMAGE, files=len(e8),
                  changes=['api.image', 'runtime path and dependent hashes', 'API source provenance'],
                  environmentChanged=False, databaseMigrations=0, mobileBuilds=0)
    (out / 'derived.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8', newline='\n')
    print(json.dumps(report))
