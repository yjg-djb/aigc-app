"""Derive creation-review-24 tooling (images and switch) from the committed creation-review-23 tooling.

Review24 = live review23 API image + the account center's deletion availability (984dde4d5, 4 changed server files).
The runtime template only swaps the API image: review23 already set MOBILE_NATIVE_ACCOUNTS_URL, which must stay.
Two renaming passes (review23 -> 24, then review22 -> 23) and exact pins. Run from the repository root:
  python ops/creation-review24-release-20261103/derivation/make_review24.py
"""
import ast, json
from pathlib import Path
ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT/'ops/creation-review23-release-20261103'; OUT = Path(__file__).resolve().parents[1]
RECEIPT = json.loads((SRC/'observed-image-receipt.json').read_bytes())
LIVE = json.loads((SRC/'observed-switch-live.json').read_bytes())
R23_IMAGE = 'sha256:b2852441611ab981444dfbb73e0dc3d82760399676845e2363f6b07653d41ec0'
R22_IMAGE = 'sha256:9cc701f2ca6ecadd2c38881adcd22af1a56e09c6d91143fdd50f9064b707a93a'
R23_SOURCE = 'd02023c4317e0d026a71a28174b6d76b7cd3671825915864fc4d35ebdd2d0584'  # inputs of the built review23 archive (image-handoff.json)
R22_SOURCE = '008eeb0f936a6b42d046bb6441ee6f044cb8c4566b68ddb0925fd9fd8df9a34c'
assert RECEIPT['apiImage'] == R23_IMAGE == LIVE['switch']['image'] and LIVE['switch']['status'] == 'creation-review23-service-live'
assert RECEIPT['apiProof']['sourceCommit'] == '8873c4c589f4048a5f497fd6b117ed109eba9b4c'

def rename(s, old, new):
    for a, b in ((f'creation-review-{old}', f'creation-review-{new}'), (f'review{old}', f'review{new}'), (f'REVIEW{old}', f'REVIEW{new}'), (f'Review{old}', f'Review{new}')):
        s = s.replace(a, b)
    return s

def derive(name, reps):
    s = rename(rename((SRC/name).read_text(encoding='utf-8'), '23', '24'), '22', '23')
    for old, new, count in reps:
        assert s.count(old) == count, (name, old[:90], s.count(old)); s = s.replace(old, new)
    (OUT/name).write_text(s, encoding='utf-8', newline='\n')

def pin_line(name, prefix, value):
    p = OUT/name; lines = p.read_text(encoding='utf-8').split('\n'); hits = [i for i, l in enumerate(lines) if l.startswith(prefix)]
    assert len(hits) == 1, (name, prefix); lines[hits[0]] = prefix + value
    p.write_text('\n'.join(lines), encoding='utf-8', newline='\n')

AVAILABILITY_CHECK = """  // What review24 adds: the account center reports whether the deletion executor accepts requests, and refuses otherwise.
  const accountService = readFileSync(join(root, 'server/orchestration/account-service.ts'), 'utf8');
  const workerSource = readFileSync(join(root, 'server/orchestration/account-deletion-worker.ts'), 'utf8');
  requireValue(accountService.includes('capabilities: { deletion_request_available: deletionAvailable() }')
    && accountService.includes('"ACCOUNT_DELETION_UNAVAILABLE"') && workerSource.includes('available: () => started && !stopped && lastResult !== "failed"')
    && runtimeSource.includes('deletionAvailable: () => deletion.available()') && bootstrapSource.includes('deletionAvailable: () => mobileNativeAuth?.deletionAvailable() === true'), 'REVIEW_DELETION_AVAILABILITY');
"""
FLAGS = ("legacyPhoneBinding=True, internalAccountsUrl=True,", "legacyPhoneBinding=True, internalAccountsUrl=True, deletionAvailability=True,", 1)
derive('prepare-images.py', [
    ("API_PARENT = '" + R22_IMAGE + "'", "API_PARENT = '" + R23_IMAGE + "'", 1),
    ("API_PARENT_COMMIT = '5d6c480a2b69122adfd59dedcf4e484e90a8275e'", "API_PARENT_COMMIT = '8873c4c589f4048a5f497fd6b117ed109eba9b4c'", 1),
    ("API_PARENT_SOURCE = '" + R22_SOURCE + "'", "API_PARENT_SOURCE = '" + R23_SOURCE + "'", 1),
    ("SERVER_TREE = '21e174bbd5bf59b948ba419159c1b68cbde38965'  # git rev-parse f946e6af5:server (internal account clients).",
     "SERVER_TREE = '36286aec42e309fc14fa303ee7999bb8f083be2e'  # git rev-parse 984dde4d5:server (deletion availability).", 1),
    ("\"\"\"Seal the committed internal-account-client overlay on the observed live review23 image. No host connection.\"\"\"",
     "\"\"\"Seal the committed deletion-availability overlay on the observed live review23 image. No host connection.\"\"\"", 1),
    ("APP 短信注册/旧账号绑定/注销删除登录账号改走内部地址", "账号中心告知 APP 注销是否可以申请", 1),
])
derive('launch-template.py', [])
derive('verify-auth-hardening.mjs', [])
derive('verify-api-image.mjs', [
    ("const PARENT_SOURCE = '" + R22_SOURCE + "'", "const PARENT_SOURCE = '" + R23_SOURCE + "'", 1),
    ("  // What review24 adds: an SMS-verified phone", "  // Kept from review22: an SMS-verified phone", 1),
    ("  // What review24 adds: the account clients reach", "  // Kept from review23: the account clients reach", 1),
    ("  await verifyAuthHardening(root);\n", AVAILABILITY_CHECK + "  await verifyAuthHardening(root);\n", 1),
    ("legacyPhoneBinding: true, internalAccountsUrl: true,", "legacyPhoneBinding: true, internalAccountsUrl: true, deletionAvailability: true,", 1),
])
derive('build-images.py', [
    ("API_PARENT = '" + R22_IMAGE + "'", "API_PARENT = '" + R23_IMAGE + "'", 1),
    ("API_PARENT_SOURCE = '" + R22_SOURCE + "'", "API_PARENT_SOURCE = '" + R23_SOURCE + "'", 1),
    ("RUNTIME_MANIFEST = '44e5a1df6fbce7205ce8711ee296aed428d0af0eb96b4b72df3014bceb1071ec'", "RUNTIME_MANIFEST = '" + LIVE['runtime']['manifestSha256'] + "'", 1),
    ("RUNTIME_TEMPLATE = '648b58d370d07934e780d36aaad58ca8a580514c31e879cea9b3e3586059cb14'", "RUNTIME_TEMPLATE = '" + LIVE['runtime']['templateSha256'] + "'", 1),
    FLAGS,
])
pin_line('build-images.py', 'API_PARENT_PROOF = ', repr(RECEIPT['apiProof']))
derive('test_images.py', [
    ("(3, 0, 596))", "(4, 0, 596))", 1),
    ("'api/payload/server/candidates/mobile-native-auth-runtime.ts'", "'api/payload/server/orchestration/account-service.ts'", 1),
    FLAGS,
])
COMPLETE = ast.literal_eval([l for l in (SRC/'switch.py').read_text(encoding='utf-8').splitlines() if l.startswith('PREVIOUS_COMPLETE = ')][0][len('PREVIOUS_COMPLETE = '):])
REVIEW23_COMPLETE = dict(COMPLETE, manifestSha256=LIVE['runtime']['manifestSha256'], creationReview23Live=True, retentionOwner='creation-review23')
derive('switch.py', [
    ("creationReview21Live=True, creationReview23Live=True, creationReview24Live=(key == 'after')",
     "creationReview21Live=True, creationReview22Live=True, creationReview23Live=True, creationReview24Live=(key == 'after')", 1),
])
pin_line('switch.py', 'PREVIOUS_COMPLETE = ', repr(REVIEW23_COMPLETE))
derive('derive-runtime.py', [
    ("    # The account clients reach the identity admin API on the backend network (the public edge never routes /admin).\n"
     "    require('MOBILE_NATIVE_ACCOUNTS_URL' not in services['api']['environment'], 'REVIEW_ACCOUNTS_URL_PRESENT')\n"
     "    services['api']['environment']['MOBILE_NATIVE_ACCOUNTS_URL'] = ACCOUNTS_URL\n",
     "    # Set by review23 and kept: the account clients reach the identity admin API on the backend network.\n"
     "    require(services['api']['environment'].get('MOBILE_NATIVE_ACCOUNTS_URL') == ACCOUNTS_URL, 'REVIEW_ACCOUNTS_URL_CHANGED')\n", 1),
    ("    del restored['compose']['services']['api']['environment']['MOBILE_NATIVE_ACCOUNTS_URL']\n", "", 1),
    ("pluginChanged=False, internalAccountsUrl=ACCOUNTS_URL,", "pluginChanged=False, internalAccountsUrl=ACCOUNTS_URL, deletionAvailability=True,", 1),
])
pin_line('derive-runtime.py', 'PARENT = ', "'" + LIVE['runtime']['manifestSha256'] + "'")
pin_line('derive-runtime.py', 'OLD_TEMPLATE = ', "'" + LIVE['runtime']['templateSha256'] + "'")
pin_line('derive-runtime.py', 'OLD_IMAGE = ', "'" + R23_IMAGE + "'")
pin_line('derive-runtime.py', 'IMAGE = ', "'sha256:550084b8171f2e0f1d4e12f1bc76649696512a60ec9be196a8d64ef7a57cf264'  # observed creation-review-24 build receipt 2026-11-03")
pin_line('derive-runtime.py', 'IMAGE_SOURCE = ', "'5f849f4c666ad64f42005f363eb79d18a1edf724'")
derive('retention.py', [])
derive('run-template.py', [])
derive('prepare-switch.py', [FLAGS])
pin_line('prepare-switch.py', 'IMAGE_ARCHIVE_SHA = ', "'3e30ecf1c229e7afe91d4a4a2588d4853e4fd28a96b579078df3ca7829426ceb'")
derive('test_switch.py', [
    ("        # The one setting review24 adds: the API's account clients use the identity service on the shared backend network.\n"
     "        services = after['compose']['services']\n"
     "        self.assertEqual(services['api']['environment'].pop('MOBILE_NATIVE_ACCOUNTS_URL'), 'http://identity:8080' + services['identity']['environment']['KC_HTTP_RELATIVE_PATH'])\n"
     "        self.assertTrue(set(services['api']['networks']) & set(services['identity']['networks']))\n", "", 1),
])
for name in ('database.py', 'identity.py', 'native.py', 'nginx-real-ip.py', 'mobile-auth-catalog.json', 'mobile-auth-catalog.sql',
             'viewing-history-catalog.json', 'viewing-history-catalog.sql', 'viewing-history-install.sql'):
    (OUT/name).write_bytes((SRC/name).read_bytes())
print('derived')
