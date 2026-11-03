"""Derive creation-review-23 tooling (images and switch) from the committed creation-review-22 tooling.

Review23 = live review22 API image + the account clients on the internal identity service (f946e6af5, 3 changed server
files) and, in the runtime template only, MOBILE_NATIVE_ACCOUNTS_URL for the API. Two renaming passes (review22 -> 23,
then review21 -> 22) and exact pins. Run from the repository root:
  python ops/creation-review23-release-20261103/derivation/make_review23.py
"""
import ast, json
from pathlib import Path
ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT/'ops/creation-review22-release-20261103'; OUT = Path(__file__).resolve().parents[1]
RECEIPT = json.loads((SRC/'observed-image-receipt.json').read_bytes())
LIVE = json.loads((SRC/'observed-switch-live.json').read_bytes())
R22_IMAGE = 'sha256:9cc701f2ca6ecadd2c38881adcd22af1a56e09c6d91143fdd50f9064b707a93a'
R21_IMAGE = 'sha256:492f91094171fd50a6f84ed5f41c496559b7d077252691000d0e393cb3c0390c'
R22_SOURCE = '008eeb0f936a6b42d046bb6441ee6f044cb8c4566b68ddb0925fd9fd8df9a34c'  # inputs.json of the built review22 archive
R21_SOURCE = '3169c4f5039cff0bd0c14a68f6b7a3c26055a161f5ebeef3cbc1f220faa9394b'
ACCOUNTS_URL = 'http://identity:8080/mobile-candidate/auth'  # edge's own identity upstream + KC_HTTP_RELATIVE_PATH
assert RECEIPT['apiImage'] == R22_IMAGE == LIVE['switch']['image'] and LIVE['switch']['status'] == 'creation-review22-service-live'

def rename(s, old, new):
    for a, b in ((f'creation-review-{old}', f'creation-review-{new}'), (f'review{old}', f'review{new}'), (f'REVIEW{old}', f'REVIEW{new}'), (f'Review{old}', f'Review{new}')):
        s = s.replace(a, b)
    return s

def derive(name, reps):
    s = rename(rename((SRC/name).read_text(encoding='utf-8'), '22', '23'), '21', '22')
    for old, new, count in reps:
        assert s.count(old) == count, (name, old[:90], s.count(old)); s = s.replace(old, new)
    (OUT/name).write_text(s, encoding='utf-8', newline='\n')

def pin_line(name, prefix, value):
    p = OUT/name; lines = p.read_text(encoding='utf-8').split('\n'); hits = [i for i, l in enumerate(lines) if l.startswith(prefix)]
    assert len(hits) == 1, (name, prefix); lines[hits[0]] = prefix + value
    p.write_text('\n'.join(lines), encoding='utf-8', newline='\n')

INTERNAL_CHECK = """  // What review23 adds: the account clients reach the identity admin API on the internal service, set by the runtime.
  const runtimeSource = readFileSync(join(root, 'server/candidates/mobile-native-auth-runtime.ts'), 'utf8');
  const accountsClient = readFileSync(join(root, 'server/integrations/keycloak-native-accounts.ts'), 'utf8');
  requireValue(bootstrapSource.includes('process.env.MOBILE_NATIVE_ACCOUNTS_URL ? { accountsBaseUrl: process.env.MOBILE_NATIVE_ACCOUNTS_URL }')
    && runtimeSource.includes('const accountsBase = options.accountsBaseUrl ??') && accountsClient.includes('function accountsBaseAllowed('), 'REVIEW_INTERNAL_ACCOUNTS_URL');
"""
derive('prepare-images.py', [
    ("API_PARENT = '" + R21_IMAGE + "'", "API_PARENT = '" + R22_IMAGE + "'", 1),
    ("API_PARENT_COMMIT = '75c4358d6545373648a671724ef5fcf913c5c564'", "API_PARENT_COMMIT = '5d6c480a2b69122adfd59dedcf4e484e90a8275e'", 1),
    ("API_PARENT_SOURCE = '" + R21_SOURCE + "'", "API_PARENT_SOURCE = '" + R22_SOURCE + "'", 1),
    ("SERVER_TREE = '89101b0e8c0744c69ac12427209c96d85dc605e5'  # git rev-parse f9dd6e214:server (legacy phone binding).",
     "SERVER_TREE = '21e174bbd5bf59b948ba419159c1b68cbde38965'  # git rev-parse f946e6af5:server (internal account clients).", 1),
    ("\"\"\"Seal the committed legacy-phone sign-in overlay on the observed live review22 image. No host connection.\"\"\"",
     "\"\"\"Seal the committed internal-account-client overlay on the observed live review22 image. No host connection.\"\"\"", 1),
    ("旧手机号账号短信验证后可直接登录、账号冲突给出明确提示", "APP 短信注册/旧账号绑定/注销删除登录账号改走内部地址", 1),
])
derive('launch-template.py', [])
derive('verify-auth-hardening.mjs', [])
derive('verify-api-image.mjs', [
    ("const PARENT_SOURCE = '" + R21_SOURCE + "'", "const PARENT_SOURCE = '" + R22_SOURCE + "'", 1),
    ("  await verifyAuthHardening(root);\n", INTERNAL_CHECK + "  await verifyAuthHardening(root);\n", 1),
    ("cleanupSettles: true, legacyPhoneBinding: true,", "cleanupSettles: true, legacyPhoneBinding: true, internalAccountsUrl: true,", 1),
])
derive('build-images.py', [
    ("API_PARENT = '" + R21_IMAGE + "'", "API_PARENT = '" + R22_IMAGE + "'", 1),
    ("API_PARENT_SOURCE = '" + R21_SOURCE + "'", "API_PARENT_SOURCE = '" + R22_SOURCE + "'", 1),
    ("BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review22-20261102-v1')", "BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review22-20261103-v1')", 1),
    ("RUNTIME_MANIFEST = 'f71a50106bcc5a2e297ffb5004f0067c7e60a0343e684be4919d7d90a76ecfc2'", "RUNTIME_MANIFEST = '" + LIVE['runtime']['manifestSha256'] + "'", 1),
    ("RUNTIME_TEMPLATE = '08a4caf3dd0e25c51f56e271e79fc2070881aa2c637ab3316b113dce9470939f'", "RUNTIME_TEMPLATE = '" + LIVE['runtime']['templateSha256'] + "'", 1),
    ("# The live API image's own proof (creation-review-22, 2026-11-02 build receipt, observed-image-receipt.json).",
     "# The live API image's own proof (creation-review-22, 2026-11-03 build receipt, observed-image-receipt.json).", 1),
    ("cleanupSettles=True, legacyPhoneBinding=True,", "cleanupSettles=True, legacyPhoneBinding=True, internalAccountsUrl=True,", 1),
])
pin_line('build-images.py', 'API_PARENT_PROOF = ', repr(RECEIPT['apiProof']))
derive('test_images.py', [
    ("(2, 0, 596))", "(3, 0, 596))", 1),
    ("ops/creation-review22-release-20261102/observed-image-receipt.json", "ops/creation-review22-release-20261103/observed-image-receipt.json", 1),
    ("ops/creation-review22-release-20261102/observed-switch-live.json", "ops/creation-review22-release-20261103/observed-switch-live.json", 1),
    ("'api/payload/server/integrations/keycloak-native-accounts.ts'", "'api/payload/server/candidates/mobile-native-auth-runtime.ts'", 1),
    ("cleanupSettles=True, legacyPhoneBinding=True,", "cleanupSettles=True, legacyPhoneBinding=True, internalAccountsUrl=True,", 1),
])
COMPLETE = ast.literal_eval([l for l in (SRC/'switch.py').read_text(encoding='utf-8').splitlines() if l.startswith('PREVIOUS_COMPLETE = ')][0][len('PREVIOUS_COMPLETE = '):])
REVIEW22_COMPLETE = dict(COMPLETE, manifestSha256=LIVE['runtime']['manifestSha256'], creationReview22Live=True, retentionOwner='creation-review22')
derive('switch.py', [
    ("FOLDER = 'creation-review23-switch-20261103-v1'", "FOLDER = 'creation-review23-switch-20261103-v1'", 1),
    ("PREVIOUS = 'creation-review22-switch-20261102-v1'", "PREVIOUS = 'creation-review22-switch-20261103-v1'", 1),
    ("creationReview20Live=True, creationReview22Live=True, creationReview23Live=(key == 'after')",
     "creationReview20Live=True, creationReview21Live=True, creationReview22Live=True, creationReview23Live=(key == 'after')", 1),
])
pin_line('switch.py', 'PREVIOUS_COMPLETE = ', repr(REVIEW22_COMPLETE))
derive('derive-runtime.py', [
    ("BEFORE = '/srv/ido-mobile-candidate-v1/creation-review22-20261102-v1'", "BEFORE = '/srv/ido-mobile-candidate-v1/creation-review22-20261103-v1'", 1),
    ("    services['api']['image'] = IMAGE\n",
     "    services['api']['image'] = IMAGE\n"
     "    # The account clients reach the identity admin API on the backend network (the public edge never routes /admin).\n"
     "    require('MOBILE_NATIVE_ACCOUNTS_URL' not in services['api']['environment'], 'REVIEW_ACCOUNTS_URL_PRESENT')\n"
     "    services['api']['environment']['MOBILE_NATIVE_ACCOUNTS_URL'] = ACCOUNTS_URL\n", 1),
    ("    restored['compose']['services']['api']['image'] = OLD_IMAGE\n",
     "    restored['compose']['services']['api']['image'] = OLD_IMAGE\n    del restored['compose']['services']['api']['environment']['MOBILE_NATIVE_ACCOUNTS_URL']\n", 1),
    ("nativeAuthConfigurationChanged=False, pluginChanged=False,", "nativeAuthConfigurationChanged=False, pluginChanged=False, internalAccountsUrl=ACCOUNTS_URL,", 1),
    ("ID = '34bcd68236c945dcaa6c181b1d505867'\n", "ID = '34bcd68236c945dcaa6c181b1d505867'\nACCOUNTS_URL = " + repr(ACCOUNTS_URL) + "\n", 1),
])
pin_line('derive-runtime.py', 'PARENT = ', "'" + LIVE['runtime']['manifestSha256'] + "'")
pin_line('derive-runtime.py', 'OLD_TEMPLATE = ', "'" + LIVE['runtime']['templateSha256'] + "'")
pin_line('derive-runtime.py', 'OLD_IMAGE = ', "'" + R22_IMAGE + "'")
pin_line('derive-runtime.py', 'IMAGE = ', "'sha256:b2852441611ab981444dfbb73e0dc3d82760399676845e2363f6b07653d41ec0'  # observed creation-review-23 build receipt 2026-11-03")
pin_line('derive-runtime.py', 'IMAGE_SOURCE = ', "'8873c4c589f4048a5f497fd6b117ed109eba9b4c'")
derive('retention.py', [
    ("(ops/creation-review22-release-20261102/retention.py own())", "(ops/creation-review22-release-20261103/retention.py own())", 1),
])
derive('run-template.py', [])
derive('prepare-switch.py', [
    ("cleanupSettles=True, legacyPhoneBinding=True,", "cleanupSettles=True, legacyPhoneBinding=True, internalAccountsUrl=True,", 1),
])
pin_line('prepare-switch.py', 'IMAGE_ARCHIVE_SHA = ', "'0aeb59fb20e1df3631a323dea09ea1c45c3673c7f3293c039faf99c97a1f08a4'")
ACCOUNTS_TEST = """        after['compose']['services']['api']['image'] = D.OLD_IMAGE
        # The one setting review23 adds: the API's account clients use the identity service on the shared backend network.
        services = after['compose']['services']
        self.assertEqual(services['api']['environment'].pop('MOBILE_NATIVE_ACCOUNTS_URL'), 'http://identity:8080' + services['identity']['environment']['KC_HTTP_RELATIVE_PATH'])
        self.assertTrue(set(services['api']['networks']) & set(services['identity']['networks']))
"""
derive('test_switch.py', [("V2 = ROOT/'ops/creation-review22-release-20261102'", "V2 = ROOT/'ops/creation-review22-release-20261103'", 1),
                          ("        after['compose']['services']['api']['image'] = D.OLD_IMAGE\n", ACCOUNTS_TEST, 1)])
for name in ('database.py', 'identity.py', 'native.py', 'nginx-real-ip.py', 'mobile-auth-catalog.json', 'mobile-auth-catalog.sql',
             'viewing-history-catalog.json', 'viewing-history-catalog.sql', 'viewing-history-install.sql'):
    (OUT/name).write_bytes((SRC/name).read_bytes())
print('derived')
