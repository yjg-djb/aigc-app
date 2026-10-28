"""Derive the creation-review-16 image tooling (API only; engine and edge unchanged) from the creation-review-15 API-only
tooling, re-pointed at the live creation-review-15 API image, with creation-review-15's in-image checks plus this
release's (platform back office: IDO-number user search, platform order search / counts, generation subjects, dashboard
today and publications, product review search / store filter, store product counts). The engine stays the
creation-review-12 overlay, so its verifier name must not be renamed."""
import json
from pathlib import Path

ROOT = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013')
OPS = ROOT / 'ops'
R15, DST = OPS / 'creation-review15-release-20261028', OPS / 'creation-review16-release-20261028'
R14_API, R15_API = 'sha256:19d4edd406b8e84090b73a4d170d851ff52e42181e24ebe3946c093d8bd8ffe0', 'sha256:401f94070d01b25020d9aa0978b7f7aab1e6a6017fc617bf0f3fff9f44b3f320'
R14_SRC, R15_SRC = '9e1ce5af718c1de0d8ba5c3738ca79b71762e81a', '6739a2d968bc8355b06be4f2420efaf38a82ef4d'
R14_SOURCE, R15_SOURCE = '486af7b58c0d9cf5822a4bc14f81450b13845275f00ee037c31dde4881134c00', '543ad52e750eca1a89752b7dec83d5e135230cf560892de7896788f384639053'
R14_MANIFEST, R14_TEMPLATE = '87aa59c2680ae01378c4ebe83d8239ead8477c212d3e866d22712927cc6add1d', '9aff962376dcd5793b3bafce6dd44d89b76c52b14f0d4e1cfb1ab0f3854b675b'
R15_MANIFEST, R15_TEMPLATE = '9a4be167a0f319645df7def44e9e0eb4bc7c79d7bdf82527ec804b7fdd1fa844', 'c16a481d278e2e76578d49e1caed72e77729150401e983ef72064528b7e36c3f'
RECEIPT = json.loads((R15 / 'observed-image-receipt.json').read_text(encoding='utf-8'))
LIVE = json.loads((R15 / 'observed-switch-live.json').read_text(encoding='utf-8'))
assert RECEIPT['apiImage'] == R15_API and RECEIPT['sourceCommit'] == R15_SRC and LIVE['switch']['status'] == 'creation-review15-service-live'
assert LIVE['runtime']['manifestSha256'] == R15_MANIFEST and LIVE['runtime']['templateSha256'] == R15_TEMPLATE
assert json.loads((ROOT / 'deliverables/creation-review15-release-20261028-images-v1/image-handoff.json').read_text(encoding='utf-8'))['api']['sourceManifestSha256'] == R15_SOURCE

OWN = (('creation-review15-release-20261028', 'creation-review16-release-20261028'), ('creation-review15-images-20261028', 'creation-review16-images-20261028'),
       ('creation-review-15', 'creation-review-16'), ('CREATION_REVIEW15', 'CREATION_REVIEW16'), ('review15', 'review16'), ('creation-review15', 'creation-review16'))


def renamed(name):
    t = (R15 / name).read_text(encoding='utf-8').replace('\r\n', '\n')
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


OLD_KEYS = 'merchantOrderVariants=True, storeDashboardTodos=True, merchantProductSearch=True, storeLogoUploads=True, afterSaleReasonFilter=True,'
NEW_KEYS = OLD_KEYS + ' platformBackOffice=True,'
SCOPE = ['server/api/routes/commerce-routes.ts', 'server/api/routes/product-governance-routes.ts', 'server/context/commerce.ts',
         'server/context/merchant-catalog.ts', 'server/context/product-governance.ts', 'server/orchestration/commerce-service.ts',
         'server/orchestration/product-governance-service.ts', 'server/storage/postgres/ai-generation-repository.ts',
         'server/storage/postgres/commerce-repository.ts', 'server/storage/postgres/merchant-catalog-repository.ts',
         'server/storage/postgres/platform-governance-repository.ts', 'server/storage/postgres/platform-supervision-repository.ts',
         'server/storage/postgres/product-governance-repository.ts']

# ---- prepare-images.py ----
t = renamed('prepare-images.py')
make('prepare-images.py', [
(t[:t.index('"""', 3) + 3], '''"""Seal the creation-review-16 release image build: the live API image plus the release commit's server tree. The
engine is unchanged. Local only: never connects to the host, builds or deploys.

API parent: the live creation-review-15 image (source 6739a2d96, 588 server files, its own manifest 543ad52e). The payload
is every server file that differs from 6739a2d96 or is new; the in-image verifier then proves the whole server tree equals
the release commit. Engine: the live creation-review-12 engine image stays; sealing refuses if the release commit's engine
app tree differs from 4059b1bb8, the source of its reviewed overlay (an engine change would need its own reviewed overlay).
"""'''),
(f"API_PARENT = '{R14_API}'\nAPI_PARENT_COMMIT = '{R14_SRC}'\nAPI_PARENT_SOURCE = '{R14_SOURCE}'\nAPI_PARENT_SERVER_FILES = 588\n",
 f"API_PARENT = '{R15_API}'\nAPI_PARENT_COMMIT = '{R15_SRC}'\nAPI_PARENT_SOURCE = '{R15_SOURCE}'\nAPI_PARENT_SERVER_FILES = 588\n"),
(block(t, "               '# 本步只构建一个新镜像", "\n"),
 "               '# 本步只构建一个新镜像（服务端 API，平台后台：用户可按 IDO 号查询；全平台订单按订单号搜索并显示数量；生成任务显示用户和商品；看板显示今日数据和待审作品；商品审核可搜索并按店铺筛选；店铺卡片显示在售数），并在离线容器里自检；AI 引擎和入口不变；'"),
], text=t)

# ---- build-images.py ----
t = renamed('build-images.py')
make('build-images.py', [
(f"API_PARENT = '{R14_API}'\nAPI_PARENT_SOURCE = '{R14_SOURCE}'\n", f"API_PARENT = '{R15_API}'\nAPI_PARENT_SOURCE = '{R15_SOURCE}'\n"),
("BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review14-20261028-v1')", "BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review15-20261028-v1')"),
(f"RUNTIME_MANIFEST = '{R14_MANIFEST}'\nRUNTIME_TEMPLATE = '{R14_TEMPLATE}'\n", f"RUNTIME_MANIFEST = '{R15_MANIFEST}'\nRUNTIME_TEMPLATE = '{R15_TEMPLATE}'\n"),
(block(t, "# The live API image's own proof", "# The live engine image's own proof"),
 "# The live API image's own proof (creation-review-15, 2026-10-28 build receipt).\n"
 f"API_PARENT_PROOF = {RECEIPT['apiProof']!r}\n"),
("# The live engine image's own proof (creation-review-12 overlay, unchanged by creation-review-13 and -14); re-run to prove the engine is unchanged.",
 "# The live engine image's own proof (creation-review-12 overlay, unchanged by creation-review-13 to -15); re-run to prove the engine is unchanged."),
("'/app/verify-review14-release-image.mjs'", "'/app/verify-review15-release-image.mjs'"),
(OLD_KEYS, NEW_KEYS),
], text=t)

# ---- launch-template.py ----
make('launch-template.py', [], text=renamed('launch-template.py'))

# ---- verify-api-image.mjs (creation-review-15's checks plus this release's) ----
t = renamed('verify-api-image.mjs')
make('verify-api-image.mjs', [
(f"// The live creation-review-14 API image's own source manifest (its verify-review14-release-image.mjs pin).\nconst PARENT_SOURCE = '{R14_SOURCE}';",
 f"// The live creation-review-15 API image's own source manifest (its verify-review15-release-image.mjs pin).\nconst PARENT_SOURCE = '{R15_SOURCE}';"),
("  const bootstrap = verifyCheckoutBootstrap(new URL('.', import.meta.url));", '''  // What this release ships (platform back office): users are found by the APP's IDO number (a hex prefix of the id) and
  // list their month's AI use; platform orders search the order number with per-status counts; generation rows name the
  // user and product; the overview reports today and pending publications; the review queue searches and filters by store.
  const supervisionRepoSource = readFileSync(join(root, 'server/storage/postgres/platform-supervision-repository.ts'), 'utf8');
  const overviewRepoSource = readFileSync(join(root, 'server/storage/postgres/platform-governance-repository.ts'), 'utf8');
  const generationRepoSource = readFileSync(join(root, 'server/storage/postgres/ai-generation-repository.ts'), 'utf8');
  const storeQueueSource = readFileSync(join(root, 'server/storage/postgres/merchant-catalog-repository.ts'), 'utf8');
  let adminOrderQueryRefused = false, reviewQueryRefused = false;
  try { commerceContext.normalizeAdminOrderQueueQuery({ status: 'all', q: 'x'.repeat(81) }, storeActor); } catch (error) { adminOrderQueryRefused = error.code === 'ADMIN_ORDER_QUERY_INVALID'; }
  try { governance.normalizeProductReviewQueueQuery({ status: 'pending_review', cursor: null, limit: null, q: 'x'.repeat(81) }, storeActor); } catch (error) { reviewQueryRefused = error.code === 'PRODUCT_REVIEW_QUERY_INVALID'; }
  const adminOrderQuery = commerceContext.normalizeAdminOrderQueueQuery({ status: 'all', q: '  OD2026 ' }, storeActor);
  const reviewQuery = governance.normalizeProductReviewQueueQuery({ status: 'pending_review', cursor: null, limit: null, q: ' ＳＫＵ ', storeId: storeScope }, storeActor);
  requireValue(adminOrderQueryRefused && reviewQueryRefused && adminOrderQuery.query === 'od2026' && reviewQuery.query === 'sku' && reviewQuery.storeId === storeScope
    && supervisionRepoSource.includes("strpos(replace(id::text,'-',''),lower(replace($1,'-','')))=1") && supervisionRepoSource.includes(') ai_month,')
    && overviewRepoSource.includes('as pending_publications') && overviewRepoSource.includes('as today_generation_failures')
    && generationRepoSource.includes("input->>'title' subject_title") && commerceRepoSource.includes(') first_item_name,')
    && commerceRepoSource.includes('strpos(lower(o.order_no),$${parameters.length})>0') && storeQueueSource.includes(')::integer active_products'), 'REVIEW_PLATFORM_BACK_OFFICE');
  const bootstrap = verifyCheckoutBootstrap(new URL('.', import.meta.url));'''),
("storeLogoUploads: true, afterSaleReasonFilter: true,", "storeLogoUploads: true, afterSaleReasonFilter: true, platformBackOffice: true,"),
], text=t)

# ---- test_images.py ----
t = renamed('test_images.py')
make('test_images.py', [
("'/app/verify-review14-release-image.mjs'", "'/app/verify-review15-release-image.mjs'"),
(OLD_KEYS, NEW_KEYS),
(block(t, '    def test_scope_is_the_store_back_office_and_no_engine_file(self):', "        self.assertEqual(self.inputs['agent']"),
 f'''    def test_scope_is_the_platform_back_office_and_no_engine_file(self):
        self.assertEqual((self.api_scope['changed'], self.api_scope['added']), ({SCOPE!r}, []))
        self.assertEqual(self.api_scope['serverFiles'], 588)  # 6739a2d96 tree size; this release only changes files.
'''),
("    def test_runtime_pins_are_the_live_creation_review14_runtime(self):", "    def test_runtime_pins_are_the_live_creation_review15_runtime(self):"),
("        live = load('review14_derive', '../creation-review14-release-20261028/derive-runtime.py')\n        observed = json.loads((ROOT / 'ops/creation-review14-release-20261028/observed-switch-live.json').read_text(encoding='utf-8'))",
 "        live = load('review15_derive', '../creation-review15-release-20261028/derive-runtime.py')\n        observed = json.loads((ROOT / 'ops/creation-review15-release-20261028/observed-switch-live.json').read_text(encoding='utf-8'))"),
("        receipt = json.loads((ROOT / 'ops/creation-review14-release-20261028/observed-image-receipt.json').read_text(encoding='utf-8'))",
 "        receipt = json.loads((ROOT / 'ops/creation-review15-release-20261028/observed-image-receipt.json').read_text(encoding='utf-8'))"),
("        target = 'api/payload/server/context/after-sales.ts'", "        target = 'api/payload/server/context/commerce.ts'"),
], text=t)
print('ok')
