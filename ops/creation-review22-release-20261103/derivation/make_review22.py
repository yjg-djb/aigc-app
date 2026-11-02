"""Derive creation-review-22 tooling (images and switch) from the committed creation-review-21 tooling.

Review22 = live review21 API image + the legacy phone binding and account_conflict answer (f9dd6e214, 2 changed
server files). Two renaming passes (review21 -> review22, then review20 -> review21) followed by exact pins; every
replacement must match the stated count. Run from the repository root:
  python ops/creation-review22-release-20261103/derivation/make_review22.py
"""
import ast, json, re
from pathlib import Path
ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT/'ops/creation-review21-release-20261102'; OUT = Path(__file__).resolve().parents[1]
RECEIPT = json.loads((SRC/'observed-image-receipt.json').read_bytes())
LIVE = json.loads((SRC/'observed-switch-live.json').read_bytes())
R21_IMAGE = 'sha256:492f91094171fd50a6f84ed5f41c496559b7d077252691000d0e393cb3c0390c'
R20_IMAGE = 'sha256:4cc7ca22631edc7346cebe6213fcaeaa435e5e14bb421f1606b2fe2a803942fe'
R21_SOURCE = '3169c4f5039cff0bd0c14a68f6b7a3c26055a161f5ebeef3cbc1f220faa9394b'  # inputs.json of the built review21 archive
R20_SOURCE = 'de516af8a547407e7ab7ee0ba1cc3266ae97a467f25312b9271077741b87ab57'
assert RECEIPT['apiImage'] == R21_IMAGE == LIVE['switch']['image'] and LIVE['switch']['status'] == 'creation-review21-service-live'

def rename(s, old, new):
    for a, b in ((f'creation-review-{old}', f'creation-review-{new}'), (f'review{old}', f'review{new}'), (f'REVIEW{old}', f'REVIEW{new}'), (f'Review{old}', f'Review{new}')):
        s = s.replace(a, b)
    return s

def derive(name, reps):
    s = rename(rename((SRC/name).read_text(encoding='utf-8'), '21', '22'), '20', '21')
    for old, new, count in reps:
        assert s.count(old) == count, (name, old[:90], s.count(old)); s = s.replace(old, new)
    (OUT/name).write_text(s, encoding='utf-8', newline='\n')

def pin_line(name, prefix, value):
    p = OUT/name; lines = p.read_text(encoding='utf-8').split('\n'); hits = [i for i, l in enumerate(lines) if l.startswith(prefix)]
    assert len(hits) == 1, (name, prefix); lines[hits[0]] = prefix + value
    p.write_text('\n'.join(lines), encoding='utf-8', newline='\n')

LEGACY_CHECK = """  // What review22 adds: an SMS-verified phone binds the 2026-09 phone-as-username account, and a phone that cannot be
  // bound answers account_conflict instead of a generic outage.
  const accountsSource = readFileSync(join(root, 'server/integrations/keycloak-native-accounts.ts'), 'utf8');
  const gatewaySource = readFileSync(join(root, 'server/auth/mobileNativeGateway.ts'), 'utf8');
  requireValue(accountsSource.includes('async function bindLegacy(') && accountsSource.includes('q: `phone_number:${phone}`')
    && gatewaySource.includes('response(409, "account_conflict")'), 'REVIEW_LEGACY_PHONE_BINDING');
"""
# Image tools.
derive('prepare-images.py', [
    ("API_PARENT = '" + R20_IMAGE + "'", "API_PARENT = '" + R21_IMAGE + "'", 1),
    ("API_PARENT_COMMIT = 'bbab3e4ee295290f2bc84965ce304dd3ecf48ac9'", "API_PARENT_COMMIT = '75c4358d6545373648a671724ef5fcf913c5c564'", 1),
    ("API_PARENT_SOURCE = '" + R20_SOURCE + "'", "API_PARENT_SOURCE = '" + R21_SOURCE + "'", 1),
    ("API_PARENT_SERVER_FILES = 594", "API_PARENT_SERVER_FILES = 596", 1),  # review21 overlay: 594 + 2 added
    ("SERVER_TREE = '5b99978c7bb6b649b91c796e56d89b1ff95372e6'  # git rev-parse c95e55633:server (account-deletion executor).",
     "SERVER_TREE = '89101b0e8c0744c69ac12427209c96d85dc605e5'  # git rev-parse f9dd6e214:server (legacy phone binding).", 1),
    ("FILENAME = 'creation-review22-images-20261102-v1.tar.gz'", "FILENAME = 'creation-review22-images-20261103-v1.tar.gz'", 1),
    ("HERE = 'ops/creation-review22-release-20261102/'", "HERE = 'ops/creation-review22-release-20261103/'", 1),
    ("\"\"\"Seal the committed account-deletion executor overlay on the observed live review21 image. No host connection.\"\"\"",
     "\"\"\"Seal the committed legacy-phone sign-in overlay on the observed live review21 image. No host connection.\"\"\"", 1),
    ("冷静期满后执行账号注销、清理任务不再无限重复检查", "旧手机号账号短信验证后可直接登录、账号冲突给出明确提示", 1),
])
derive('launch-template.py', [])
derive('verify-auth-hardening.mjs', [])
derive('verify-api-image.mjs', [
    ("const PARENT_SOURCE = '" + R20_SOURCE + "'", "const PARENT_SOURCE = '" + R21_SOURCE + "'", 1),
    ("  await verifyAuthHardening(root);\n", LEGACY_CHECK + "  await verifyAuthHardening(root);\n", 1),
    ("accountDeletion: true, cleanupSettles: true,", "accountDeletion: true, cleanupSettles: true, legacyPhoneBinding: true,", 1),
])
derive('build-images.py', [
    ("API_PARENT = '" + R20_IMAGE + "'", "API_PARENT = '" + R21_IMAGE + "'", 1),
    ("API_PARENT_SOURCE = '" + R20_SOURCE + "'", "API_PARENT_SOURCE = '" + R21_SOURCE + "'", 1),
    ("BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review21-20261030-v1')", "BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review21-20261102-v1')", 1),
    ("RUNTIME_MANIFEST = '1f4234cd7dfbed0987f946dcc45891077c5e228799d946dc1d7cc0d9c5baee69'", "RUNTIME_MANIFEST = '" + LIVE['runtime']['manifestSha256'] + "'", 1),
    ("RUNTIME_TEMPLATE = '9c8ed6874118a83712286bc6e8128f7c697e72d0f4608f2b650f10b80f4b8c8c'", "RUNTIME_TEMPLATE = '" + LIVE['runtime']['templateSha256'] + "'", 1),
    ("# The live API image's own proof (creation-review-21, 2026-10-30 build receipt, observed-image-receipt.json).",
     "# The live API image's own proof (creation-review-21, 2026-11-02 build receipt, observed-image-receipt.json).", 1),
    ("accountDeletion=True, cleanupSettles=True,", "accountDeletion=True, cleanupSettles=True, legacyPhoneBinding=True,", 1),
])
pin_line('build-images.py', 'API_PARENT_PROOF = ', repr(RECEIPT['apiProof']))
derive('test_images.py', [
    ("ops/creation-review22-release-20261102/{name}", "ops/creation-review22-release-20261103/{name}", 1),
    ("deliverables/creation-review22-release-20261102-images-v1", "deliverables/creation-review22-release-20261103-images-v1", 1),
    ("(10, 2, 596))", "(2, 0, 596))", 1),
    ("ops/creation-review21-release-20261030/observed-image-receipt.json", "ops/creation-review21-release-20261102/observed-image-receipt.json", 1),
    ("ops/creation-review21-release-20261030/observed-switch-live.json", "ops/creation-review21-release-20261102/observed-switch-live.json", 1),
    ("'api/payload/server/storage/postgres/account-deletion-execution.ts'", "'api/payload/server/integrations/keycloak-native-accounts.ts'", 1),
    ("accountDeletion=True, cleanupSettles=True,", "accountDeletion=True, cleanupSettles=True, legacyPhoneBinding=True,", 1),
])
# Switch tools.
COMPLETE = ast.literal_eval([l for l in (SRC/'switch.py').read_text(encoding='utf-8').splitlines() if l.startswith('PREVIOUS_COMPLETE = ')][0][len('PREVIOUS_COMPLETE = '):])
# What the review21 switch wrote as complete.json: its complete record for 'after' (same function, one release later).
REVIEW21_COMPLETE = dict(COMPLETE, manifestSha256=LIVE['runtime']['manifestSha256'], creationReview21Live=True, retentionOwner='creation-review21')
derive('switch.py', [
    ("FOLDER = 'creation-review22-switch-20261102-v1'", "FOLDER = 'creation-review22-switch-20261103-v1'", 1),
    ("PREVIOUS = 'creation-review21-switch-20261030-v1'", "PREVIOUS = 'creation-review21-switch-20261102-v1'", 1),
    ("creationReview20Live=True, creationReview21Live=True, creationReview22Live=(key == 'after')",
     "creationReview20Live=True, creationReview21Live=True, creationReview22Live=(key == 'after')", 0),
    ("creationReview19Live=True, creationReview21Live=True, creationReview22Live=(key == 'after')",
     "creationReview19Live=True, creationReview20Live=True, creationReview21Live=True, creationReview22Live=(key == 'after')", 1),
])
pin_line('switch.py', 'PREVIOUS_COMPLETE = ', repr(REVIEW21_COMPLETE))
derive('derive-runtime.py', [
    ("BEFORE = '/srv/ido-mobile-candidate-v1/creation-review21-20261030-v1'", "BEFORE = '/srv/ido-mobile-candidate-v1/creation-review21-20261102-v1'", 1),
    ("AFTER = '/srv/ido-mobile-candidate-v1/creation-review22-20261102-v1'", "AFTER = '/srv/ido-mobile-candidate-v1/creation-review22-20261103-v1'", 1),
])
pin_line('derive-runtime.py', 'PARENT = ', "'" + LIVE['runtime']['manifestSha256'] + "'")
pin_line('derive-runtime.py', 'OLD_TEMPLATE = ', "'" + LIVE['runtime']['templateSha256'] + "'")
pin_line('derive-runtime.py', 'OLD_IMAGE = ', "'" + R21_IMAGE + "'")
pin_line('derive-runtime.py', 'IMAGE = ', "'sha256:9cc701f2ca6ecadd2c38881adcd22af1a56e09c6d91143fdd50f9064b707a93a'  # observed creation-review-22 build receipt 2026-11-03")
pin_line('derive-runtime.py', 'IMAGE_SOURCE = ', "'5d6c480a2b69122adfd59dedcf4e484e90a8275e'")
derive('retention.py', [
    ("(ops/creation-review21-release-20261030/retention.py own())", "(ops/creation-review21-release-20261102/retention.py own())", 1),
])
derive('run-template.py', [])
derive('prepare-switch.py', [
    ("HERE = 'ops/creation-review22-release-20261102/'", "HERE = 'ops/creation-review22-release-20261103/'", 1),
    ("IMAGE_ARCHIVE = 'deliverables/creation-review22-release-20261102-images-v1/creation-review22-images-20261102-v1.tar.gz'",
     "IMAGE_ARCHIVE = 'deliverables/creation-review22-release-20261103-images-v1/creation-review22-images-20261103-v1.tar.gz'", 1),
    ("FILENAME = 'creation-review22-switch-20261102-v1.py.gz'", "FILENAME = 'creation-review22-switch-20261103-v1.py.gz'", 1),
    ("accountDeletion=True, cleanupSettles=True,", "accountDeletion=True, cleanupSettles=True, legacyPhoneBinding=True,", 1),
])
pin_line('prepare-switch.py', 'IMAGE_ARCHIVE_SHA = ', "'81eadfcf4b45299d0e8f2b95b3a89c2e567ea20754bc27194ecc44635df74f6c'")
derive('test_switch.py', [("V2 = ROOT/'ops/creation-review21-release-20261030'", "V2 = ROOT/'ops/creation-review21-release-20261102'", 1)])
for name in ('database.py', 'identity.py', 'native.py', 'nginx-real-ip.py', 'mobile-auth-catalog.json', 'mobile-auth-catalog.sql',
             'viewing-history-catalog.json', 'viewing-history-catalog.sql', 'viewing-history-install.sql'):
    (OUT/name).write_bytes((SRC/name).read_bytes())
leftover = {n: len(re.findall(r'2026103[0-9]', (OUT/n).read_text(encoding='utf-8'))) for n in ('prepare-images.py', 'build-images.py', 'switch.py', 'derive-runtime.py', 'prepare-switch.py', 'test_images.py')}
print('derived; 2026-10-3x mentions left (review only):', leftover)
