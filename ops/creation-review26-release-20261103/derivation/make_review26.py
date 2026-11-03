"""Derive creation-review-26 tooling (images and switch) from the committed creation-review-25 tooling.

Review26 = live review25 API image + viewing-history price/author and single delete (b7c791117), up to six on-sale
linked products per post (4f22fb10c) and the caller's linkable products (7e7248334); 10 changed server files.
The runtime template only swaps the API image. Two renaming passes (review25 -> 26, then review24 -> 25) and exact
pins. Run from the repository root:
  python ops/creation-review26-release-20261103/derivation/make_review26.py
"""
import ast, json
from pathlib import Path
ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT/'ops/creation-review25-release-20261103'; OUT = Path(__file__).resolve().parents[1]
RECEIPT = json.loads((SRC/'observed-image-receipt.json').read_bytes())
LIVE = json.loads((SRC/'observed-switch-live.json').read_bytes())
R25_IMAGE = 'sha256:8f963158019166299971010f49eb5d9cae1bf8218161e113ec8d3c434b483b17'
R24_IMAGE = 'sha256:550084b8171f2e0f1d4e12f1bc76649696512a60ec9be196a8d64ef7a57cf264'
R25_SOURCE = 'acf2f8c5eb444f67a5496504bf23730c0e508b297d59c976f731fcb116b9e376'  # inputs of the built review25 archive (image-handoff.json)
R24_SOURCE = 'c5e07eca8403c1c1b2da1cde47482315b90e11e788629ed5ed269d47069a90b0'
assert RECEIPT['apiImage'] == R25_IMAGE == LIVE['switch']['image'] and LIVE['switch']['status'] == 'creation-review25-service-live'
assert RECEIPT['apiProof']['sourceCommit'] == 'a66076f76287a044cb6a8afbc49a3b46b00c74ad'

def rename(s, old, new):
    for a, b in ((f'creation-review-{old}', f'creation-review-{new}'), (f'review{old}', f'review{new}'), (f'REVIEW{old}', f'REVIEW{new}'), (f'Review{old}', f'Review{new}')):
        s = s.replace(a, b)
    return s

def derive(name, reps):
    s = rename(rename((SRC/name).read_text(encoding='utf-8'), '25', '26'), '24', '25')
    for old, new, count in reps:
        assert s.count(old) == count, (name, old[:90], s.count(old)); s = s.replace(old, new)
    (OUT/name).write_text(s, encoding='utf-8', newline='\n')

def pin_line(name, prefix, value):
    p = OUT/name; lines = p.read_text(encoding='utf-8').split('\n'); hits = [i for i, l in enumerate(lines) if l.startswith(prefix)]
    assert len(hits) == 1, (name, prefix); lines[hits[0]] = prefix + value
    p.write_text('\n'.join(lines), encoding='utf-8', newline='\n')

NEW_CHECK = """  // What review26 adds: history items carry price/author and one entry can be deleted; posts link up to six on-sale products.
  const historySource = readFileSync(join(root, 'server/storage/postgres/viewing-history-repository.ts'), 'utf8');
  const linkSource = readFileSync(join(root, 'server/storage/postgres/content-community-repository.ts'), 'utf8');
  requireValue(historySource.includes('async remove(userId, type, resourceId)') && historySource.includes('content.author_name author_name')
    && linkSource.includes('export const MAX_RELATED_PRODUCTS = 6;') && linkSource.includes('listLinkableProducts(userId,source,limit)')
    && linkSource.includes('export async function withOnSaleRelatedProducts'), 'REVIEW_HISTORY_AND_LINKS');
"""
FLAGS = ("deletionAvailability=True, recentSignIn=True,", "deletionAvailability=True, recentSignIn=True, historyAndLinks=True,", 1)
derive('prepare-images.py', [
    ("API_PARENT = '" + R24_IMAGE + "'", "API_PARENT = '" + R25_IMAGE + "'", 1),
    ("API_PARENT_COMMIT = '5f849f4c666ad64f42005f363eb79d18a1edf724'", "API_PARENT_COMMIT = 'a66076f76287a044cb6a8afbc49a3b46b00c74ad'", 1),
    ("API_PARENT_SOURCE = '" + R24_SOURCE + "'", "API_PARENT_SOURCE = '" + R25_SOURCE + "'", 1),
    ("SERVER_TREE = '383480938f3805fa0d0533788359f9db59b34852'  # git rev-parse 3aa98514f:server (recent sign-in from auth_time).",
     "SERVER_TREE = '6e5defe804b508f9ee940f9d508900b3345f8658'  # git rev-parse 7e7248334:server (history and linked products).", 1),
    ("\"\"\"Seal the committed recent-sign-in overlay on the observed live review25 image. No host connection.\"\"\"",
     "\"\"\"Seal the committed history-and-linked-products overlay on the observed live review25 image. No host connection.\"\"\"", 1),
    ("APP 登录后 10 分钟内可申请资料副本和注销", "浏览记录价格与单条删除、发布关联在售商品", 1),
])
derive('launch-template.py', [])
derive('verify-auth-hardening.mjs', [])
derive('verify-api-image.mjs', [
    ("const PARENT_SOURCE = '" + R24_SOURCE + "'", "const PARENT_SOURCE = '" + R25_SOURCE + "'", 1),
    ("  // What review26 adds: a timely auth_time", "  // Kept from review25: a timely auth_time", 1),
    ("  // Kept from review25: the account clients reach", "  // Kept from review23: the account clients reach", 1),
    ("  // Kept from review25: the account center reports", "  // Kept from review24: the account center reports", 1),
    ("  await verifyAuthHardening(root);\n", NEW_CHECK + "  await verifyAuthHardening(root);\n", 1),
    ("deletionAvailability: true, recentSignIn: true,", "deletionAvailability: true, recentSignIn: true, historyAndLinks: true,", 1),
])
derive('build-images.py', [
    ("API_PARENT = '" + R24_IMAGE + "'", "API_PARENT = '" + R25_IMAGE + "'", 1),
    ("API_PARENT_SOURCE = '" + R24_SOURCE + "'", "API_PARENT_SOURCE = '" + R25_SOURCE + "'", 1),
    ("RUNTIME_MANIFEST = '57521d3bac612069ce7fd08b893933e17029d3608d51f68367401a5e1161ccf2'", "RUNTIME_MANIFEST = '" + LIVE['runtime']['manifestSha256'] + "'", 1),
    ("RUNTIME_TEMPLATE = '24deb2f72183aa79ca5b87daca27b1697d8a42e8bf7465212f3832cfb8dbde3c'", "RUNTIME_TEMPLATE = '" + LIVE['runtime']['templateSha256'] + "'", 1),
    FLAGS,
])
pin_line('build-images.py', 'API_PARENT_PROOF = ', repr(RECEIPT['apiProof']))
derive('test_images.py', [
    ("(1, 0, 596))", "(10, 0, 596))", 1),
    ("'api/payload/server/context/account.ts'", "'api/payload/server/storage/postgres/viewing-history-repository.ts'", 1),
    FLAGS,
])
COMPLETE = ast.literal_eval([l for l in (SRC/'switch.py').read_text(encoding='utf-8').splitlines() if l.startswith('PREVIOUS_COMPLETE = ')][0][len('PREVIOUS_COMPLETE = '):])
REVIEW25_COMPLETE = dict(COMPLETE, manifestSha256=LIVE['runtime']['manifestSha256'], creationReview25Live=True, retentionOwner='creation-review25')
derive('switch.py', [
    ("creationReview23Live=True, creationReview25Live=True, creationReview26Live=(key == 'after')",
     "creationReview23Live=True, creationReview24Live=True, creationReview25Live=True, creationReview26Live=(key == 'after')", 1),
])
pin_line('switch.py', 'PREVIOUS_COMPLETE = ', repr(REVIEW25_COMPLETE))
derive('derive-runtime.py', [
    ("deletionAvailability=True, recentSignIn=True,", "deletionAvailability=True, recentSignIn=True, historyAndLinks=True,", 1),
])
pin_line('derive-runtime.py', 'PARENT = ', "'" + LIVE['runtime']['manifestSha256'] + "'")
pin_line('derive-runtime.py', 'OLD_TEMPLATE = ', "'" + LIVE['runtime']['templateSha256'] + "'")
pin_line('derive-runtime.py', 'OLD_IMAGE = ', "'" + R25_IMAGE + "'")
pin_line('derive-runtime.py', 'IMAGE = ', "'sha256:4511a0fc51817fefe23ba78f6782dcdae44082c90324b8a4093e9fa7d6cfcb1f'  # observed creation-review-26 build receipt 2026-11-03")
pin_line('derive-runtime.py', 'IMAGE_SOURCE = ', "'1216138b53174cc654d81875c83708a8b698cefd'")
derive('retention.py', [])
derive('run-template.py', [])
derive('prepare-switch.py', [FLAGS])
pin_line('prepare-switch.py', 'IMAGE_ARCHIVE_SHA = ', "'f766227821a560e89aa68bee10d47c58d7af4b83bb3688554a5a49e7d30bdc71'")
derive('test_switch.py', [])
for name in ('database.py', 'identity.py', 'native.py', 'nginx-real-ip.py', 'mobile-auth-catalog.json', 'mobile-auth-catalog.sql',
             'viewing-history-catalog.json', 'viewing-history-catalog.sql', 'viewing-history-install.sql'):
    (OUT/name).write_bytes((SRC/name).read_bytes())
print('derived')
