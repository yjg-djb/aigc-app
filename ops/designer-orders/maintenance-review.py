"""Bind candidate maintenance to the new immutable one-call review receipt."""
import hashlib
import importlib.util
import json
from pathlib import Path
from types import ModuleType, SimpleNamespace

ROOT = Path(__file__).parent
ACCEPTANCE = '1cb20060dda1439d3da31f4f45bf3e55fd2f334d287dfc2538f55262e5e947a8'
TEMPLATE = '2f10cc8d26e25def6d89d9a39abdb1460e82e64f8c260e54a400a0571ec38886'
MANIFEST = '44364a0d941142a455d5ad9170d1a88b6d976d11365e667fea5f58b411fa71bd'
PLAN = dict(acceptanceId=ACCEPTANCE, afterTemplate=TEMPLATE, deliverySha256=MANIFEST)


def require(ok):
    if ok is not True:
        raise ValueError('DESIGNER_REVIEW_EVIDENCE_REFUSED')


def load(name):
    spec = importlib.util.spec_from_file_location('designer_' + name, ROOT / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# The outer verifier covers renewal source and this file before import. Preserve
# the exact existing clock algorithm and limits, deriving a private new binding.
R = load('renew-review')
raw = (ROOT.parent / 'mobile-candidate/session-review-proof-window.py').read_bytes().replace(b'\r\n', b'\n')
require(hashlib.sha256(raw).hexdigest() == '72f2eb973c516f0cdba80dec67ee005e74167d7916bfa3aab313e7870b1f2144')
for old, new in [('eea063f154921f66f332061acf00c4487434d8877954fa18ba94a8949b3dd711', ACCEPTANCE),
                 ('fc57d69b9117afbd80619aa454311f470c9929302cec76158c0e63bd206ce484', TEMPLATE)]:
    require(raw.count(old.encode()) == 1)
    raw = raw.replace(old.encode(), new.encode())
W = ModuleType('designer_review_window')
exec(compile(raw, 'verified-designer-review-window', 'exec'), W.__dict__)
require(R.sha(json.dumps({'scopeHash': R.SCOPE, 'probeId': R.NEW_PROBE}, separators=(',', ':')).encode()) == ACCEPTANCE)


def database(ctx, common, state, guard):
    modules = ctx['modules']
    result = modules['database'].Database(common, ctx['runtimes'], state, guard, modules['renewal'], modules['window'])
    queries = []
    def capture(sql):
        queries.append(sql)
        return {'scope': R.SCOPE} if len(queries) == 1 else {}
    R.snapshot(SimpleNamespace(database=capture))
    require(len(queries) == 2)
    result.allowed.update({sql: 'json' for sql in [*queries, W.SQL]})
    return result


def verify_receipt(common, reader, guard):
    require(guard() is True)
    intent_raw = common.read(R.DIRECTORY / 'intent.json', mode=0o400)
    receipt_raw = common.read(R.DIRECTORY / 'receipt.json', mode=0o400)
    intent, receipt = json.loads(intent_raw), json.loads(receipt_raw)
    before = intent.get('before')
    require(type(before) is dict)
    R.validate(before)
    require(before['newState'] is None and before['used'] == 13)
    require(intent == dict(format='ido-designer-startup-review-v1', sourceSha256=R.EXPECTED_NODE_SHA,
        progressSha256=R.PROGRESS_SHA, probeId=R.NEW_PROBE, before=before, maximumAdditionalCalls=1))
    after = R.snapshot(reader)
    R.preserve(before, after)
    require(receipt == dict(format='ido-designer-startup-review-v1', status='accepted', probeId=R.NEW_PROBE,
        before=before, after=after, sourceSha256=R.EXPECTED_NODE_SHA, moderationPostsTotal=1,
        modelCalls=0, serviceSwitches=0, historicalReceiptsPreserved=True, budgetReset=False))
    require(common.read(R.DIRECTORY / 'intent.json', mode=0o400) == intent_raw
            and common.read(R.DIRECTORY / 'receipt.json', mode=0o400) == receipt_raw)
    require(guard() is True)
    return True
