"""Derive creation-review-27 tooling (images and switch) from the committed creation-review-26 tooling.

Review27 = live review26 API image + store product order and in-store search, and the market following stores and
products (62a257e90); 7 changed and 2 added server files. The runtime template only swaps the API image. Two renaming
passes (review26 -> 27, then review25 -> 26) and exact pins. The build receipt pins (IMAGE, IMAGE_SOURCE,
IMAGE_ARCHIVE_SHA) apply once observed-image-receipt.json and the image handoff exist. Run from the repository root:
  python ops/creation-review27-release-20261104/derivation/make_review27.py
"""
import ast, json, re
from pathlib import Path
ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT/'ops/creation-review26-release-20261103'; OUT = Path(__file__).resolve().parents[1]
RECEIPT = json.loads((SRC/'observed-image-receipt.json').read_bytes())
LIVE = json.loads((SRC/'observed-switch-live.json').read_bytes())
R26_IMAGE = 'sha256:4511a0fc51817fefe23ba78f6782dcdae44082c90324b8a4093e9fa7d6cfcb1f'
R25_IMAGE = 'sha256:8f963158019166299971010f49eb5d9cae1bf8218161e113ec8d3c434b483b17'
R26_SOURCE = 'f50eed42073e174e2c62504f2444d63c94b440a668a7f77b49a9932c3d982c5f'  # inputs of the built review26 archive (image-handoff.json)
R25_SOURCE = 'acf2f8c5eb444f67a5496504bf23730c0e508b297d59c976f731fcb116b9e376'
R26_COMMIT = '1216138b53174cc654d81875c83708a8b698cefd'
assert RECEIPT['apiImage'] == R26_IMAGE == LIVE['switch']['image'] and LIVE['switch']['status'] == 'creation-review26-service-live'
assert RECEIPT['apiProof']['sourceCommit'] == R26_COMMIT == LIVE['switch']['imageSourceCommit']
BUILT = OUT/'observed-image-receipt.json'
HANDOFF = ROOT.parent/'ido-claude-full-20261013/deliverables/creation-review27-release-20261104-images-v1/image-handoff.json'

def rename(s, old, new):
    for a, b in ((f'creation-review-{old}', f'creation-review-{new}'), (f'review{old}', f'review{new}'), (f'REVIEW{old}', f'REVIEW{new}'), (f'Review{old}', f'Review{new}')):
        s = s.replace(a, b)
    return s

def derive(name, reps):
    s = rename(rename((SRC/name).read_text(encoding='utf-8'), '26', '27'), '25', '26')
    # Review26 and review25 shared a date; review27's own folders, archives and runtime are dated 2026-11-04.
    s = re.sub(r'(review27[-A-Za-z0-9]*?-)20261103', r'\g<1>20261104', s)
    for old, new, count in reps:
        assert s.count(old) == count, (name, old[:90], s.count(old)); s = s.replace(old, new)
    (OUT/name).write_text(s, encoding='utf-8', newline='\n')

def pin_line(name, prefix, value):
    p = OUT/name; lines = p.read_text(encoding='utf-8').split('\n'); hits = [i for i, l in enumerate(lines) if l.startswith(prefix)]
    assert len(hits) == 1, (name, prefix); lines[hits[0]] = prefix + value
    p.write_text('\n'.join(lines), encoding='utf-8', newline='\n')

NEW_CHECK = """  // What review27 adds: store product order (综合/上新/价格) and in-store search; the market following stores and products.
  const entityContext = await load('server/context/public-content-entity.ts');
  const followingContext = await load('server/context/market-following.ts');
  await load('server/storage/postgres/market-following-repository.ts');
  const orderTarget = '00000000-0000-4000-8000-000000000003';
  const orderedQuery = entityContext.normalizePublicContentEntityQuery({ tab: 'product', sort: 'price_asc', q: ' 戒指 ' }, null, 'store', orderTarget);
  const followingQuery = followingContext.normalizeMarketFollowingQuery({ source: 'favorites' }, orderTarget);
  const followingRoutesSource = readFileSync(join(root, 'server/api/routes/content-community-routes.ts'), 'utf8');
  requireValue(orderedQuery.sort === 'price_asc' && orderedQuery.q === '戒指' && orderedQuery.offset === 0 && followingQuery.source === 'favorites'
    && followingRoutesSource.includes('url.pathname==="/api/market/following/stores"') && followingRoutesSource.includes('url.pathname==="/api/market/following/products"'), 'REVIEW_FOLLOWING_AND_STORE_ORDER');
"""
FLAGS = ("historyAndLinks=True,", "historyAndLinks=True, followingAndStoreOrder=True,", 1)
derive('prepare-images.py', [
    ("API_PARENT = '" + R25_IMAGE + "'", "API_PARENT = '" + R26_IMAGE + "'", 1),
    ("API_PARENT_COMMIT = 'a66076f76287a044cb6a8afbc49a3b46b00c74ad'", "API_PARENT_COMMIT = '" + R26_COMMIT + "'", 1),
    ("API_PARENT_SOURCE = '" + R25_SOURCE + "'", "API_PARENT_SOURCE = '" + R26_SOURCE + "'", 1),
    ("SERVER_TREE = '6e5defe804b508f9ee940f9d508900b3345f8658'  # git rev-parse 7e7248334:server (history and linked products).",
     "SERVER_TREE = '81b6786cac00b776b13de655b3c40e5bf863ac94'  # git rev-parse 62a257e90:server (store order and following).", 1),
    ("\"\"\"Seal the committed history-and-linked-products overlay on the observed live review26 image. No host connection.\"\"\"",
     "\"\"\"Seal the committed store-order-and-following overlay on the observed live review26 image. No host connection.\"\"\"", 1),
    ("浏览记录价格与单条删除、发布关联在售商品", "店铺商品排序与店内搜索、市场关注店铺与商品", 1),
])
derive('launch-template.py', [])
derive('verify-auth-hardening.mjs', [])
derive('verify-api-image.mjs', [
    ("const PARENT_SOURCE = '" + R25_SOURCE + "'", "const PARENT_SOURCE = '" + R26_SOURCE + "'", 1),
    ("  // What review27 adds: history items carry", "  // Kept from review26: history items carry", 1),
    ("  // Kept from review26: a timely auth_time", "  // Kept from review25: a timely auth_time", 1),
    ("  await verifyAuthHardening(root);\n", NEW_CHECK + "  await verifyAuthHardening(root);\n", 1),
    ("historyAndLinks: true,", "historyAndLinks: true, followingAndStoreOrder: true,", 1),
])
derive('build-images.py', [
    ("API_PARENT = '" + R25_IMAGE + "'", "API_PARENT = '" + R26_IMAGE + "'", 1),
    ("API_PARENT_SOURCE = '" + R25_SOURCE + "'", "API_PARENT_SOURCE = '" + R26_SOURCE + "'", 1),
    ("RUNTIME_MANIFEST = 'f8ab53a37797d532c4b8db35817e7d4788e2c39bb707b687a68cda50a39cf7af'", "RUNTIME_MANIFEST = '" + LIVE['runtime']['manifestSha256'] + "'", 1),
    ("RUNTIME_TEMPLATE = '60fff89e959da92f4af6b40ce82123a3157fb564386702645ad8e6c7ea23c4fe'", "RUNTIME_TEMPLATE = '" + LIVE['runtime']['templateSha256'] + "'", 1),
    FLAGS,
])
pin_line('build-images.py', 'API_PARENT_PROOF = ', repr(RECEIPT['apiProof']))
derive('test_images.py', [
    ("(10, 0, 596))", "(7, 2, 598))", 1),
    ("'api/payload/server/storage/postgres/viewing-history-repository.ts'", "'api/payload/server/storage/postgres/market-following-repository.ts'", 1),
    FLAGS,
])
COMPLETE = ast.literal_eval([l for l in (SRC/'switch.py').read_text(encoding='utf-8').splitlines() if l.startswith('PREVIOUS_COMPLETE = ')][0][len('PREVIOUS_COMPLETE = '):])
REVIEW26_COMPLETE = dict(COMPLETE, manifestSha256=LIVE['runtime']['manifestSha256'], creationReview26Live=True, retentionOwner='creation-review26')
derive('switch.py', [
    ("creationReview23Live=True, creationReview24Live=True, creationReview26Live=True, creationReview27Live=(key == 'after')",
     "creationReview23Live=True, creationReview24Live=True, creationReview25Live=True, creationReview26Live=True, creationReview27Live=(key == 'after')", 1),
])
pin_line('switch.py', 'PREVIOUS_COMPLETE = ', repr(REVIEW26_COMPLETE))
derive('derive-runtime.py', [FLAGS])
pin_line('derive-runtime.py', 'PARENT = ', "'" + LIVE['runtime']['manifestSha256'] + "'")
pin_line('derive-runtime.py', 'OLD_TEMPLATE = ', "'" + LIVE['runtime']['templateSha256'] + "'")
pin_line('derive-runtime.py', 'OLD_IMAGE = ', "'" + R26_IMAGE + "'")
derive('retention.py', [])
derive('run-template.py', [])
derive('prepare-switch.py', [FLAGS])
derive('test_switch.py', [])
if BUILT.exists():  # Second pass, after the operator's build: pin what was actually built.
    built = json.loads(BUILT.read_bytes()); handoff = json.loads(HANDOFF.read_bytes())
    assert built['status'] == 'creation-review27-images-built-not-deployed' and built['apiParentImage'] == R26_IMAGE and built['sourceCommit'] == handoff['sourceCommit']
    pin_line('derive-runtime.py', 'IMAGE = ', "'" + built['apiImage'] + "'  # observed creation-review-27 build receipt 2026-11-04")
    pin_line('derive-runtime.py', 'IMAGE_SOURCE = ', "'" + built['sourceCommit'] + "'")
    pin_line('prepare-switch.py', 'IMAGE_ARCHIVE_SHA = ', "'" + handoff['archiveSha256'] + "'")
for name in ('database.py', 'identity.py', 'native.py', 'nginx-real-ip.py', 'mobile-auth-catalog.json', 'mobile-auth-catalog.sql',
             'viewing-history-catalog.json', 'viewing-history-catalog.sql', 'viewing-history-install.sql'):
    (OUT/name).write_bytes((SRC/name).read_bytes())
print('derived', 'with build pins' if BUILT.exists() else '(image stage)')
