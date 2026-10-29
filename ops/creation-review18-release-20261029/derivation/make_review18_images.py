"""Derive the creation-review-18 image tooling (API only; engine unchanged) from the creation-review-17 tooling,
re-pointed at the live creation-review-17 API image, with creation-review-17's in-image checks plus this release's
(in-app sign-in: the /api/mobile-auth gateway, its fail-closed start and the consumer password rule). The engine stays
the creation-review-12 overlay, so its verifier name must not be renamed."""
import json
from pathlib import Path

ROOT = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013')
OPS = ROOT / 'ops'
R17, DST = OPS / 'creation-review17-release-20261029', OPS / 'creation-review18-release-20261029'
R16_API, R17_API = 'sha256:4e433b3821ffd89daec92a523d1eb3ebfd5e8d771ed4a03c9b0e832e11131678', 'sha256:c01444a95e1a3fe95fc3b23f73d5fbfa32282e997f85a1e034fb1be977763196'
R16_SRC, R17_SRC = '18a3ccf1ebe003a36b040a995a030273dd9d3fa5', 'a43d184f3657a0a4fcdef963b225dea3b7ae0710'
R16_SOURCE, R17_SOURCE = '2f4b5b393273527e0fa3092ea5c09bafd025914f70143b7c7ddfb9e3011959ad', 'e0467c3c5a74965aa70765b35ca4c814c05b0d97eb2f722b44e9a8c89260eb5b'
R16_MANIFEST, R16_TEMPLATE = '240804596a83d2cb020286b4bc54f6bda53f463764276bf30cd3a49dcfeb8d68', '508908ab70df30f23cf0c9a37788de8e2e94112904c29a8260eb1e694865df92'
# Pins taken from the exporter (switch-handoff.json) and the live record, never from a screenshot.
HANDOFF = json.loads((ROOT / 'deliverables/creation-review17-release-20261029-switch-v1/switch-handoff.json').read_text(encoding='utf-8'))
R17_MANIFEST, R17_TEMPLATE = HANDOFF['runtimeManifestSha256'], HANDOFF['runtimeTemplateSha256']
RECEIPT = json.loads((R17 / 'observed-image-receipt.json').read_text(encoding='utf-8'))
LIVE = json.loads((R17 / 'observed-switch-live.json').read_text(encoding='utf-8'))
assert RECEIPT['apiImage'] == R17_API and RECEIPT['sourceCommit'] == R17_SRC and LIVE['switch']['status'] == 'creation-review17-service-live'
assert LIVE['runtime']['manifestSha256'] == R17_MANIFEST and LIVE['runtime']['templateSha256'] == R17_TEMPLATE
assert json.loads((ROOT / 'deliverables/creation-review17-release-20261029-images-v1/image-handoff.json').read_text(encoding='utf-8'))['api']['sourceManifestSha256'] == R17_SOURCE

OWN = (('creation-review17-release-20261029', 'creation-review18-release-20261029'), ('creation-review17-images-20261029', 'creation-review18-images-20261029'),
       ('creation-review-17', 'creation-review-18'), ('CREATION_REVIEW17', 'CREATION_REVIEW18'), ('review17', 'review18'), ('creation-review17', 'creation-review18'))


def renamed(name):
    t = (R17 / name).read_text(encoding='utf-8').replace('\r\n', '\n')
    for a, b in OWN: t = t.replace(a, b)
    return t


def make(name, pairs, text):
    t = text
    for a, b in pairs:
        assert t.count(a) == 1, (name, a[:120], t.count(a)); t = t.replace(a, b)
    DST.mkdir(parents=True, exist_ok=True)
    (DST / name).write_text(t, encoding='utf-8', newline='\n')
    return t


def block(text, start, end):
    assert text.count(start) == 1 and text.count(end) >= 1, (start[:60], end[:60])
    i = text.index(start); j = text.index(end, i)
    return text[i:j]


OLD_KEYS = 'afterSaleReasonFilter=True, platformBackOffice=True, storePasswordSignIn=True,'
NEW_KEYS = OLD_KEYS + ' mobileNativeAuth=True,'
CHANGED = sorted(['server/auth/mobileNativeGateway.ts', 'server/bootstrap.mjs', 'server/identity/keycloak-native/README.md',
    'server/identity/keycloak-native/src/main/java/cn/ido/identity/NativeAuthenticationProcessor.java',
    'server/identity/keycloak-native/src/main/java/cn/ido/identity/NativeFlowPolicy.java',
    'server/identity/keycloak-native/src/main/java/cn/ido/identity/NativeResource.java',
    'server/identity/keycloak-native/src/main/resources/META-INF/services/org.keycloak.authentication.AuthenticatorFactory',
    'server/identity/keycloak-native/src/test/java/cn/ido/identity/NativeBoundariesTest.java',
    'server/storage/postgres/mobile-sms-challenge-store.ts'])
ADDED = sorted(['server/candidates/mobile-native-auth-runtime.ts', 'server/identity/keycloak-native/src/main/java/cn/ido/identity/NativeSmsFactory.java',
    'server/integrations/keycloak-native-accounts.ts'])

# ---- prepare-images.py ----
t = renamed('prepare-images.py')
make('prepare-images.py', [
("API parent: the live creation-review-16 image (source 18a3ccf1e, 588 server files, its own manifest 2f4b5b39).",
 "API parent: the live creation-review-17 image (source a43d184f3, 588 server files, its own manifest e0467c3c)."),
(f"API_PARENT = '{R16_API}'\nAPI_PARENT_COMMIT = '{R16_SRC}'\nAPI_PARENT_SOURCE = '{R16_SOURCE}'\nAPI_PARENT_SERVER_FILES = 588\n",
 f"API_PARENT = '{R17_API}'\nAPI_PARENT_COMMIT = '{R17_SRC}'\nAPI_PARENT_SOURCE = '{R17_SOURCE}'\nAPI_PARENT_SERVER_FILES = 588\n"),
(block(t, "               '# 本步只构建一个新镜像", "\n"),
 "               '# 本步只构建一个新镜像（服务端 API：APP 内登录——短信验证码登录、首次验证自动注册、密码登录、短信找回密码；默认关闭，需发布时配置），并在离线容器里自检；AI 引擎和入口不变；'"),
], text=t)

# ---- build-images.py ----
t = renamed('build-images.py')
make('build-images.py', [
(f"API_PARENT = '{R16_API}'\nAPI_PARENT_SOURCE = '{R16_SOURCE}'\n", f"API_PARENT = '{R17_API}'\nAPI_PARENT_SOURCE = '{R17_SOURCE}'\n"),
("BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review16-20261028-v1')", "BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review17-20261029-v1')"),
(f"RUNTIME_MANIFEST = '{R16_MANIFEST}'\nRUNTIME_TEMPLATE = '{R16_TEMPLATE}'\n", f"RUNTIME_MANIFEST = '{R17_MANIFEST}'\nRUNTIME_TEMPLATE = '{R17_TEMPLATE}'\n"),
(block(t, "# The live API image's own proof", "# The live engine image's own proof"),
 "# The live API image's own proof (creation-review-17, 2026-10-29 build receipt).\n"
 f"API_PARENT_PROOF = {RECEIPT['apiProof']!r}\n"),
("# The live engine image's own proof (creation-review-12 overlay, unchanged by creation-review-13 to -16); re-run to prove the engine is unchanged.",
 "# The live engine image's own proof (creation-review-12 overlay, unchanged by creation-review-13 to -17); re-run to prove the engine is unchanged."),
("'/app/verify-review16-release-image.mjs'", "'/app/verify-review17-release-image.mjs'"),
(OLD_KEYS, NEW_KEYS),
], text=t)

make('launch-template.py', [], text=renamed('launch-template.py'))

# ---- verify-api-image.mjs (creation-review-17's checks plus this release's) ----
t = renamed('verify-api-image.mjs')
make('verify-api-image.mjs', [
(f"// The live creation-review-16 API image's own source manifest (its verify-review16-release-image.mjs pin).\nconst PARENT_SOURCE = '{R16_SOURCE}';",
 f"// The live creation-review-17 API image's own source manifest (its verify-review17-release-image.mjs pin).\nconst PARENT_SOURCE = '{R17_SOURCE}';"),
("    && !deliverySource.includes('assuranceLevel!==\"aal2\"'), 'REVIEW_STORE_PASSWORD_SIGN_IN');\n",
 """    && !deliverySource.includes('assuranceLevel!=="aal2"'), 'REVIEW_STORE_PASSWORD_SIGN_IN');
  // What this release ships: the in-app sign-in gateway, off unless configured; it refuses to start without the real
  // client address and is mounted at /api/mobile-auth; the consumer password rule is 8-64 with a letter and a digit.
  const nativeRuntime = await load('server/candidates/mobile-native-auth-runtime.ts');
  const nativeGateway = await load('server/auth/mobileNativeGateway.ts');
  const bootstrapSource = readFileSync(join(root, 'server/bootstrap.mjs'), 'utf8');
  let addressRefused = false;
  try {
    await nativeRuntime.createMobileNativeAuthRuntime({ configuration: { sms: null }, database: { query: async () => ({ rows: [] }) },
      issuer: 'https://issuer.invalid/realms/ido-candidate-x', trustedProxyHops: 0, send: () => undefined });
  } catch (error) { addressRefused = error.code === 'MOBILE_NATIVE_AUTH_CLIENT_ADDRESS_REQUIRED'; }
  requireValue(nativeRuntime.loadMobileNativeAuthConfiguration({}) === null && addressRefused && nativeRuntime.MOBILE_AUTH_BASE === '/api/mobile-auth'
    && nativeGateway.consumerPasswordAcceptable('newpass2026') && !nativeGateway.consumerPasswordAcceptable('onlyletters') && !nativeGateway.consumerPasswordAcceptable('short1')
    && bootstrapSource.includes('loadMobileNativeAuthConfiguration(process.env)') && bootstrapSource.includes('if (mobileNativeAuthReady) mobileNativeAuth = await mobileNativeAuthReady;')
    && !bootstrapSource.includes('wechatpay'), 'REVIEW_MOBILE_NATIVE_AUTH');
"""),
("afterSaleReasonFilter: true, platformBackOffice: true, storePasswordSignIn: true,", "afterSaleReasonFilter: true, platformBackOffice: true, storePasswordSignIn: true, mobileNativeAuth: true,"),
], text=t)

# ---- test_images.py ----
t = renamed('test_images.py')
make('test_images.py', [
("'/app/verify-review16-release-image.mjs'", "'/app/verify-review17-release-image.mjs'"),
(OLD_KEYS, NEW_KEYS),
(block(t, '    def test_scope_is_store_password_sign_in_and_no_engine_file(self):', "        self.assertEqual(self.inputs['agent']"),
 f'''    def test_scope_is_in_app_sign_in_and_no_engine_file(self):
        self.assertEqual((self.api_scope['changed'], self.api_scope['added']), ({CHANGED!r}, {ADDED!r}))
        self.assertEqual(self.api_scope['serverFiles'], 591)  # a43d184f3's 588 plus the three added files.
'''),
("    def test_runtime_pins_are_the_live_creation_review16_runtime(self):", "    def test_runtime_pins_are_the_live_creation_review17_runtime(self):"),
("        live = load('review16_derive', '../creation-review16-release-20261028/derive-runtime.py')\n        observed = json.loads((ROOT / 'ops/creation-review16-release-20261028/observed-switch-live.json').read_text(encoding='utf-8'))",
 "        live = load('review17_derive', '../creation-review17-release-20261029/derive-runtime.py')\n        observed = json.loads((ROOT / 'ops/creation-review17-release-20261029/observed-switch-live.json').read_text(encoding='utf-8'))"),
("        receipt = json.loads((ROOT / 'ops/creation-review16-release-20261028/observed-image-receipt.json').read_text(encoding='utf-8'))",
 "        receipt = json.loads((ROOT / 'ops/creation-review17-release-20261029/observed-image-receipt.json').read_text(encoding='utf-8'))"),
("        copy = Path(os.environ.get('LIVE_RUNTIME', ROOT / '.claude-tmp/live-runtime-review16'))\n        if not (copy / 'ai-deployment-manifest.json').is_file(): self.skipTest('no local copy of the live creation-review-16 runtime')",
 "        copy = Path(os.environ.get('LIVE_RUNTIME', ROOT / '.claude-tmp/live-runtime-review17'))\n        if not (copy / 'ai-deployment-manifest.json').is_file(): self.skipTest('no local copy of the live creation-review-17 runtime')"),
("        target = 'api/payload/server/context/account.ts'", "        target = 'api/payload/server/candidates/mobile-native-auth-runtime.ts'"),
], text=t)
print('ok')
