"""Derive creation-review-25 tooling (images and switch) from the committed creation-review-24 tooling.

Review25 = live review24 API image + recent sign-in evidence from auth_time (3aa98514f, 1 changed server file).
The runtime template only swaps the API image. Two renaming passes (review24 -> 25, then review23 -> 24) and exact
pins. Run from the repository root:
  python ops/creation-review25-release-20261103/derivation/make_review25.py
"""
import ast, json
from pathlib import Path
ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT/'ops/creation-review24-release-20261103'; OUT = Path(__file__).resolve().parents[1]
RECEIPT = json.loads((SRC/'observed-image-receipt.json').read_bytes())
LIVE = json.loads((SRC/'observed-switch-live.json').read_bytes())
R24_IMAGE = 'sha256:550084b8171f2e0f1d4e12f1bc76649696512a60ec9be196a8d64ef7a57cf264'
R23_IMAGE = 'sha256:b2852441611ab981444dfbb73e0dc3d82760399676845e2363f6b07653d41ec0'
R24_SOURCE = 'c5e07eca8403c1c1b2da1cde47482315b90e11e788629ed5ed269d47069a90b0'  # inputs of the built review24 archive (image-handoff.json)
R23_SOURCE = 'd02023c4317e0d026a71a28174b6d76b7cd3671825915864fc4d35ebdd2d0584'
assert RECEIPT['apiImage'] == R24_IMAGE == LIVE['switch']['image'] and LIVE['switch']['status'] == 'creation-review24-service-live'
assert RECEIPT['apiProof']['sourceCommit'] == '5f849f4c666ad64f42005f363eb79d18a1edf724'

def rename(s, old, new):
    for a, b in ((f'creation-review-{old}', f'creation-review-{new}'), (f'review{old}', f'review{new}'), (f'REVIEW{old}', f'REVIEW{new}'), (f'Review{old}', f'Review{new}')):
        s = s.replace(a, b)
    return s

def derive(name, reps):
    s = rename(rename((SRC/name).read_text(encoding='utf-8'), '24', '25'), '23', '24')
    for old, new, count in reps:
        assert s.count(old) == count, (name, old[:90], s.count(old)); s = s.replace(old, new)
    (OUT/name).write_text(s, encoding='utf-8', newline='\n')

def pin_line(name, prefix, value):
    p = OUT/name; lines = p.read_text(encoding='utf-8').split('\n'); hits = [i for i, l in enumerate(lines) if l.startswith(prefix)]
    assert len(hits) == 1, (name, prefix); lines[hits[0]] = prefix + value
    p.write_text('\n'.join(lines), encoding='utf-8', newline='\n')

RECENT_CHECK = """  // What review25 adds: a timely auth_time (the App's own sign-in carries no amr) counts as a recent sign-in.
  const recentSignInSource = readFileSync(join(root, 'server/context/account.ts'), 'utf8');
  requireValue(recentSignInSource.includes('|| timely(principal.authenticatedAt));') && recentSignInSource.includes('&& timestamp <= nowSeconds && nowSeconds-timestamp <= 600;'), 'REVIEW_RECENT_SIGN_IN');
"""
FLAGS = ("internalAccountsUrl=True, deletionAvailability=True,", "internalAccountsUrl=True, deletionAvailability=True, recentSignIn=True,", 1)
derive('prepare-images.py', [
    ("API_PARENT = '" + R23_IMAGE + "'", "API_PARENT = '" + R24_IMAGE + "'", 1),
    ("API_PARENT_COMMIT = '8873c4c589f4048a5f497fd6b117ed109eba9b4c'", "API_PARENT_COMMIT = '5f849f4c666ad64f42005f363eb79d18a1edf724'", 1),
    ("API_PARENT_SOURCE = '" + R23_SOURCE + "'", "API_PARENT_SOURCE = '" + R24_SOURCE + "'", 1),
    ("SERVER_TREE = '36286aec42e309fc14fa303ee7999bb8f083be2e'  # git rev-parse 984dde4d5:server (deletion availability).",
     "SERVER_TREE = '383480938f3805fa0d0533788359f9db59b34852'  # git rev-parse 3aa98514f:server (recent sign-in from auth_time).", 1),
    ("\"\"\"Seal the committed deletion-availability overlay on the observed live review24 image. No host connection.\"\"\"",
     "\"\"\"Seal the committed recent-sign-in overlay on the observed live review24 image. No host connection.\"\"\"", 1),
    ("账号中心告知 APP 注销是否可以申请", "APP 登录后 10 分钟内可申请资料副本和注销", 1),
])
derive('launch-template.py', [])
derive('verify-auth-hardening.mjs', [])
derive('verify-api-image.mjs', [
    ("const PARENT_SOURCE = '" + R23_SOURCE + "'", "const PARENT_SOURCE = '" + R24_SOURCE + "'", 1),
    ("  // What review25 adds: the account center reports", "  // Kept from review24: the account center reports", 1),
    ("  await verifyAuthHardening(root);\n", RECENT_CHECK + "  await verifyAuthHardening(root);\n", 1),
    ("internalAccountsUrl: true, deletionAvailability: true,", "internalAccountsUrl: true, deletionAvailability: true, recentSignIn: true,", 1),
])
derive('build-images.py', [
    ("API_PARENT = '" + R23_IMAGE + "'", "API_PARENT = '" + R24_IMAGE + "'", 1),
    ("API_PARENT_SOURCE = '" + R23_SOURCE + "'", "API_PARENT_SOURCE = '" + R24_SOURCE + "'", 1),
    ("RUNTIME_MANIFEST = '9eade72c410d282503ae5ea08a1f5c4149bd30a2adc028d6c1c20e4d6e959f6a'", "RUNTIME_MANIFEST = '" + LIVE['runtime']['manifestSha256'] + "'", 1),
    ("RUNTIME_TEMPLATE = '8e1119f63fdc54864d615f1cd75b74b65e66b92ec4220402b9f08ee984487ae9'", "RUNTIME_TEMPLATE = '" + LIVE['runtime']['templateSha256'] + "'", 1),
    FLAGS,
])
pin_line('build-images.py', 'API_PARENT_PROOF = ', repr(RECEIPT['apiProof']))
derive('test_images.py', [
    ("(4, 0, 596))", "(1, 0, 596))", 1),
    ("'api/payload/server/orchestration/account-service.ts'", "'api/payload/server/context/account.ts'", 1),
    FLAGS,
])
COMPLETE = ast.literal_eval([l for l in (SRC/'switch.py').read_text(encoding='utf-8').splitlines() if l.startswith('PREVIOUS_COMPLETE = ')][0][len('PREVIOUS_COMPLETE = '):])
REVIEW24_COMPLETE = dict(COMPLETE, manifestSha256=LIVE['runtime']['manifestSha256'], creationReview24Live=True, retentionOwner='creation-review24')
derive('switch.py', [
    ("creationReview22Live=True, creationReview24Live=True, creationReview25Live=(key == 'after')",
     "creationReview22Live=True, creationReview23Live=True, creationReview24Live=True, creationReview25Live=(key == 'after')", 1),
])
pin_line('switch.py', 'PREVIOUS_COMPLETE = ', repr(REVIEW24_COMPLETE))
derive('derive-runtime.py', [
    ("internalAccountsUrl=ACCOUNTS_URL, deletionAvailability=True,", "internalAccountsUrl=ACCOUNTS_URL, deletionAvailability=True, recentSignIn=True,", 1),
])
pin_line('derive-runtime.py', 'PARENT = ', "'" + LIVE['runtime']['manifestSha256'] + "'")
pin_line('derive-runtime.py', 'OLD_TEMPLATE = ', "'" + LIVE['runtime']['templateSha256'] + "'")
pin_line('derive-runtime.py', 'OLD_IMAGE = ', "'" + R24_IMAGE + "'")
pin_line('derive-runtime.py', 'IMAGE = ', "'sha256:8f963158019166299971010f49eb5d9cae1bf8218161e113ec8d3c434b483b17'  # observed creation-review-25 build receipt 2026-11-03")
pin_line('derive-runtime.py', 'IMAGE_SOURCE = ', "'a66076f76287a044cb6a8afbc49a3b46b00c74ad'")
derive('retention.py', [])
derive('run-template.py', [])
derive('prepare-switch.py', [FLAGS])
pin_line('prepare-switch.py', 'IMAGE_ARCHIVE_SHA = ', "'2af964bf1c88359b16b0cf290a1922f7e10002a9464f7a32d0d38ec0141b9f82'")
derive('test_switch.py', [])
for name in ('database.py', 'identity.py', 'native.py', 'nginx-real-ip.py', 'mobile-auth-catalog.json', 'mobile-auth-catalog.sql',
             'viewing-history-catalog.json', 'viewing-history-catalog.sql', 'viewing-history-install.sql'):
    (OUT/name).write_bytes((SRC/name).read_bytes())
print('derived')
