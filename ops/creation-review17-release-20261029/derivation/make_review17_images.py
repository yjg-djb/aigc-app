"""Derive the creation-review-17 image tooling (API only; engine and edge unchanged) from the creation-review-16 API-only
tooling, re-pointed at the live creation-review-16 API image, with creation-review-16's in-image checks plus this
release's (store sign-in without a one-time code; money-moving store after-sale decisions need a fresh password). The
engine stays the creation-review-12 overlay, so its verifier name must not be renamed."""
import json
from pathlib import Path

ROOT = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013')
OPS = ROOT / 'ops'
R16, DST = OPS / 'creation-review16-release-20261028', OPS / 'creation-review17-release-20261029'
R15_API, R16_API = 'sha256:401f94070d01b25020d9aa0978b7f7aab1e6a6017fc617bf0f3fff9f44b3f320', 'sha256:4e433b3821ffd89daec92a523d1eb3ebfd5e8d771ed4a03c9b0e832e11131678'
R15_SRC, R16_SRC = '6739a2d968bc8355b06be4f2420efaf38a82ef4d', '18a3ccf1ebe003a36b040a995a030273dd9d3fa5'
R15_SOURCE, R16_SOURCE = '543ad52e750eca1a89752b7dec83d5e135230cf560892de7896788f384639053', '2f4b5b393273527e0fa3092ea5c09bafd025914f70143b7c7ddfb9e3011959ad'
R15_MANIFEST, R15_TEMPLATE = '9a4be167a0f319645df7def44e9e0eb4bc7c79d7bdf82527ec804b7fdd1fa844', 'c16a481d278e2e76578d49e1caed72e77729150401e983ef72064528b7e36c3f'
R16_MANIFEST, R16_TEMPLATE = '240804596a83d2cb020286b4bc54f6bda53f463764276bf30cd3a49dcfeb8d68', '508908ab70df30f23cf0c9a37788de8e2e94112904c29a8260eb1e694865df92'
RECEIPT = json.loads((R16 / 'observed-image-receipt.json').read_text(encoding='utf-8'))
LIVE = json.loads((R16 / 'observed-switch-live.json').read_text(encoding='utf-8'))
assert RECEIPT['apiImage'] == R16_API and RECEIPT['sourceCommit'] == R16_SRC and LIVE['switch']['status'] == 'creation-review16-service-live'
assert LIVE['runtime']['manifestSha256'] == R16_MANIFEST and LIVE['runtime']['templateSha256'] == R16_TEMPLATE
assert json.loads((ROOT / 'deliverables/creation-review16-release-20261028-images-v1/image-handoff.json').read_text(encoding='utf-8'))['api']['sourceManifestSha256'] == R16_SOURCE

OWN = (('creation-review16-release-20261028', 'creation-review17-release-20261029'), ('creation-review16-images-20261028', 'creation-review17-images-20261029'),
       ('creation-review-16', 'creation-review-17'), ('CREATION_REVIEW16', 'CREATION_REVIEW17'), ('review16', 'review17'), ('creation-review16', 'creation-review17'))


def renamed(name):
    t = (R16 / name).read_text(encoding='utf-8').replace('\r\n', '\n')
    for a, b in OWN: t = t.replace(a, b)
    return t


def make(name, pairs, text):
    t = text
    for a, b in pairs:
        assert t.count(a) == 1, (name, a[:120], t.count(a)); t = t.replace(a, b)
    DST.mkdir(exist_ok=True)
    (DST / name).write_text(t, encoding='utf-8', newline='\n')
    return t


def block(text, start, end):
    assert text.count(start) == 1 and text.count(end) >= 1, (start[:60], end[:60])
    i = text.index(start); j = text.index(end, i)
    return text[i:j]


OLD_KEYS = 'storeLogoUploads=True, afterSaleReasonFilter=True, platformBackOffice=True,'
NEW_KEYS = OLD_KEYS + ' storePasswordSignIn=True,'
SCOPE = ['server/candidates/designer-merchant-delivery-service.ts', 'server/context/account.ts', 'server/context/store-onboarding.ts',
         'server/engines/identity-provider.ts', 'server/integrations/keycloak-phone-registration.ts', 'server/orchestration/after-sales-service.ts']

# ---- prepare-images.py ----
t = renamed('prepare-images.py')
make('prepare-images.py', [
(t[:t.index('"""', 3) + 3], '''"""Seal the creation-review-17 release image build: the live API image plus the release commit's server tree. The
engine is unchanged. Local only: never connects to the host, builds or deploys.

API parent: the live creation-review-16 image (source 18a3ccf1e, 588 server files, its own manifest 2f4b5b39). The payload
is every server file that differs from 18a3ccf1e or is new; the in-image verifier then proves the whole server tree equals
the release commit. Engine: the live creation-review-12 engine image stays; sealing refuses if the release commit's engine
app tree differs from 4059b1bb8, the source of its reviewed overlay (an engine change would need its own reviewed overlay).
"""'''),
(f"API_PARENT = '{R15_API}'\nAPI_PARENT_COMMIT = '{R15_SRC}'\nAPI_PARENT_SOURCE = '{R15_SOURCE}'\nAPI_PARENT_SERVER_FILES = 588\n",
 f"API_PARENT = '{R16_API}'\nAPI_PARENT_COMMIT = '{R16_SRC}'\nAPI_PARENT_SOURCE = '{R16_SOURCE}'\nAPI_PARENT_SERVER_FILES = 588\n"),
(block(t, "               '# 本步只构建一个新镜像", "\n"),
 "               '# 本步只构建一个新镜像（服务端 API：店铺账号用手机号和密码登录，不再要求一次性验证码；店铺同意售后、确认退货验收前须在 10 分钟内输入过密码），并在离线容器里自检；AI 引擎和入口不变；'"),
], text=t)

# ---- build-images.py ----
t = renamed('build-images.py')
make('build-images.py', [
(f"API_PARENT = '{R15_API}'\nAPI_PARENT_SOURCE = '{R15_SOURCE}'\n", f"API_PARENT = '{R16_API}'\nAPI_PARENT_SOURCE = '{R16_SOURCE}'\n"),
("BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review15-20261028-v1')", "BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review16-20261028-v1')"),
(f"RUNTIME_MANIFEST = '{R15_MANIFEST}'\nRUNTIME_TEMPLATE = '{R15_TEMPLATE}'\n", f"RUNTIME_MANIFEST = '{R16_MANIFEST}'\nRUNTIME_TEMPLATE = '{R16_TEMPLATE}'\n"),
(block(t, "# The live API image's own proof", "# The live engine image's own proof"),
 "# The live API image's own proof (creation-review-16, 2026-10-28 build receipt).\n"
 f"API_PARENT_PROOF = {RECEIPT['apiProof']!r}\n"),
("# The live engine image's own proof (creation-review-12 overlay, unchanged by creation-review-13 to -15); re-run to prove the engine is unchanged.",
 "# The live engine image's own proof (creation-review-12 overlay, unchanged by creation-review-13 to -16); re-run to prove the engine is unchanged."),
("'/app/verify-review15-release-image.mjs'", "'/app/verify-review16-release-image.mjs'"),
(OLD_KEYS, NEW_KEYS),
], text=t)

# ---- launch-template.py ----
make('launch-template.py', [], text=renamed('launch-template.py'))

# ---- verify-api-image.mjs (creation-review-16's checks plus this release's) ----
t = renamed('verify-api-image.mjs')
make('verify-api-image.mjs', [
(f"// The live creation-review-15 API image's own source manifest (its verify-review15-release-image.mjs pin).\nconst PARENT_SOURCE = '{R15_SOURCE}';",
 f"// The live creation-review-16 API image's own source manifest (its verify-review16-release-image.mjs pin).\nconst PARENT_SOURCE = '{R16_SOURCE}';"),
("  const bootstrap = verifyCheckoutBootstrap(new URL('.', import.meta.url));", '''  // What this release ships: store accounts sign in with phone and password (no aal2 for onboarding or designer delivery,
  // no one-time-code app at registration); money-moving store after-sale decisions need a password entered within 10 min.
  const accountContext = await load('server/context/account.ts');
  const onboardingContext = await load('server/context/store-onboarding.ts');
  const managementAccount = await load('server/context/management-account.ts');
  const identitySource = readFileSync(join(root, 'server/engines/identity-provider.ts'), 'utf8');
  const registrationSource = readFileSync(join(root, 'server/integrations/keycloak-phone-registration.ts'), 'utf8');
  const afterSalesServiceSource = readFileSync(join(root, 'server/orchestration/after-sales-service.ts'), 'utf8');
  const deliverySource = readFileSync(join(root, 'server/candidates/designer-merchant-delivery-service.ts'), 'utf8');
  const storeIssuer = 'https://issuer.invalid/realms/ido-store', storeSubject = '11111111-1111-4111-8111-111111111111';
  const storePrincipal = { accountDomain: 'store', accountId: managementAccount.managementAccountId('store', storeIssuer, storeSubject), subject: storeSubject, issuer: storeIssuer,
    email: null, displayName: 'store', avatarUrl: null, role: 'merchant', assuranceLevel: 'aal1', authenticationMethods: [] };
  let applicantAccepted = true, staleRefused = false;
  try { onboardingContext.assertStoreApplicant(storePrincipal); } catch { applicantAccepted = false; }
  try { accountContext.assertRecentStoreAuthentication({ ...storePrincipal, authenticatedAt: 1000 }, 1000 + 601); } catch (error) { staleRefused = error.code === 'STORE_RECENT_AUTH_REQUIRED'; }
  accountContext.assertRecentStoreAuthentication({ ...storePrincipal, authenticatedAt: 1000 }, 1000 + 600);
  requireValue(applicantAccepted && staleRefused && accountContext.STORE_RECENT_AUTH_SECONDS === 600
    && identitySource.includes('authenticatedAt:claims.auth_time') && !registrationSource.includes('CONFIGURE_TOTP')
    && afterSalesServiceSource.includes('["accept", "approve_inspection"]') && afterSalesServiceSource.includes('assertRecentStoreAuthentication(principal)')
    && !deliverySource.includes('assuranceLevel!=="aal2"'), 'REVIEW_STORE_PASSWORD_SIGN_IN');
  const bootstrap = verifyCheckoutBootstrap(new URL('.', import.meta.url));'''),
("afterSaleReasonFilter: true, platformBackOffice: true,", "afterSaleReasonFilter: true, platformBackOffice: true, storePasswordSignIn: true,"),
], text=t)

# ---- test_images.py ----
t = renamed('test_images.py')
make('test_images.py', [
("import copy\nimport importlib.util\nimport io\nimport json\nfrom pathlib import Path\n",
 "import copy\nimport hashlib\nimport importlib.util\nimport io\nimport json\nimport os\nfrom pathlib import Path\n"),
("'/app/verify-review15-release-image.mjs'", "'/app/verify-review16-release-image.mjs'"),
(OLD_KEYS, NEW_KEYS),
(block(t, '    def test_scope_is_the_platform_back_office_and_no_engine_file(self):', "        self.assertEqual(self.inputs['agent']"),
 f'''    def test_scope_is_store_password_sign_in_and_no_engine_file(self):
        self.assertEqual((self.api_scope['changed'], self.api_scope['added']), ({SCOPE!r}, []))
        self.assertEqual(self.api_scope['serverFiles'], 588)  # 18a3ccf1e tree size; this release only changes files.
'''),
("    def test_runtime_pins_are_the_live_creation_review15_runtime(self):", "    def test_runtime_pins_are_the_live_creation_review16_runtime(self):"),
("        live = load('review15_derive', '../creation-review15-release-20261028/derive-runtime.py')\n        observed = json.loads((ROOT / 'ops/creation-review15-release-20261028/observed-switch-live.json').read_text(encoding='utf-8'))",
 "        live = load('review16_derive', '../creation-review16-release-20261028/derive-runtime.py')\n        observed = json.loads((ROOT / 'ops/creation-review16-release-20261028/observed-switch-live.json').read_text(encoding='utf-8'))"),
("        receipt = json.loads((ROOT / 'ops/creation-review15-release-20261028/observed-image-receipt.json').read_text(encoding='utf-8'))",
 "        receipt = json.loads((ROOT / 'ops/creation-review16-release-20261028/observed-image-receipt.json').read_text(encoding='utf-8'))"),
("        target = 'api/payload/server/context/commerce.ts'", "        target = 'api/payload/server/context/account.ts'"),
# The observed record is a transcription of screenshots; the build refuses unless the pin is the real runtime's digest,
# so check it against the byte-for-byte local copy of the live runtime as well (a transcription typo once got through).
("        self.assertEqual(B.BEFORE.as_posix(), live.AFTER)\n",
 """        self.assertEqual(B.BEFORE.as_posix(), live.AFTER)
        self.assertRegex(B.RUNTIME_MANIFEST, '^[a-f0-9]{64}$'); self.assertRegex(B.RUNTIME_TEMPLATE, '^[a-f0-9]{64}$')
        copy = Path(os.environ.get('LIVE_RUNTIME', ROOT / '.claude-tmp/live-runtime-review16'))
        if not (copy / 'ai-deployment-manifest.json').is_file(): self.skipTest('no local copy of the live creation-review-16 runtime')
        self.assertEqual(hashlib.sha256((copy / 'ai-deployment-manifest.json').read_bytes()).hexdigest(), B.RUNTIME_MANIFEST)
        self.assertEqual(hashlib.sha256((copy / 'runtime/linux-runtime-template.json').read_bytes()).hexdigest(), B.RUNTIME_TEMPLATE)
"""),
], text=t)
print('ok')
