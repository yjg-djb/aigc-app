"""Derive the creation-review-15 image tooling (API only; engine and edge unchanged) from the creation-review-14 API-only
tooling, re-pointed at the live creation-review-14 API image, with creation-review-14's in-image checks plus this
release's (store back office: merchant order variant names, dashboard to-dos, product search / counts / stock, store
logo uploads, after-sale reason filter). Only explicit replacements: the engine stays the creation-review-12 overlay, so
its verifier name must not be renamed."""
import json
from pathlib import Path

ROOT = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013')
OPS = ROOT / 'ops'
R14, DST = OPS / 'creation-review14-release-20261028', OPS / 'creation-review15-release-20261028'
R13_API, R14_API = 'sha256:9c9c10052e8dbb3d2f44a3effa99448947b21ba955c8bd47be17633a8d64e9a8', 'sha256:19d4edd406b8e84090b73a4d170d851ff52e42181e24ebe3946c093d8bd8ffe0'
R13_SRC, R14_SRC = '2081f322a4f2e5c36903c58091b328d3cc77bae2', '9e1ce5af718c1de0d8ba5c3738ca79b71762e81a'
R13_SOURCE, R14_SOURCE = '047e0b73423186449b67535ebd5db6c2c407c19be40c4ac7e9d026b77c00e432', '486af7b58c0d9cf5822a4bc14f81450b13845275f00ee037c31dde4881134c00'
R13_MANIFEST, R13_TEMPLATE = 'd0c83e428a8a361495111c9eda6e50a7cbf4348ca9b200ab3edf02678e5c3cc0', 'b0d8ffc65b9290f9598238caa6d01619b2b320a44e4a2c5a7499460a3bd0a782'
R14_MANIFEST, R14_TEMPLATE = '87aa59c2680ae01378c4ebe83d8239ead8477c212d3e866d22712927cc6add1d', '9aff962376dcd5793b3bafce6dd44d89b76c52b14f0d4e1cfb1ab0f3854b675b'
RECEIPT = json.loads((R14 / 'observed-image-receipt.json').read_text(encoding='utf-8'))
LIVE = json.loads((R14 / 'observed-switch-live.json').read_text(encoding='utf-8'))
assert RECEIPT['apiImage'] == R14_API and RECEIPT['sourceCommit'] == R14_SRC and LIVE['switch']['status'] == 'creation-review14-service-live'
assert LIVE['runtime']['manifestSha256'] == R14_MANIFEST and LIVE['runtime']['templateSha256'] == R14_TEMPLATE
assert json.loads((ROOT / 'deliverables/creation-review14-release-20261028-images-v1/image-handoff.json').read_text(encoding='utf-8'))['api']['sourceManifestSha256'] == R14_SOURCE

OWN = (('creation-review14-release-20261028', 'creation-review15-release-20261028'), ('creation-review14-images-20261028', 'creation-review15-images-20261028'),
       ('creation-review-14', 'creation-review-15'), ('CREATION_REVIEW14', 'CREATION_REVIEW15'), ('review14', 'review15'), ('creation-review14', 'creation-review15'))


def renamed(name):
    t = (R14 / name).read_text(encoding='utf-8').replace('\r\n', '\n')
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


OLD_KEYS = 'orderListBuckets=True, variantNames=True, avatarMaterials=True,'
NEW_KEYS = OLD_KEYS + ' merchantOrderVariants=True, storeDashboardTodos=True, merchantProductSearch=True, storeLogoUploads=True, afterSaleReasonFilter=True,'
SCOPE = ['server/api/routes/after-sales-routes.ts', 'server/api/routes/product-governance-routes.ts', 'server/context/after-sales.ts',
         'server/context/management-dashboard.ts', 'server/context/merchant-catalog.ts', 'server/context/product-governance.ts',
         'server/orchestration/after-sales-service.ts', 'server/orchestration/product-governance-service.ts',
         'server/storage/memory/product-governance-repository.ts', 'server/storage/postgres/after-sales-repository.ts',
         'server/storage/postgres/commerce-repository.ts', 'server/storage/postgres/management-dashboard-repository.ts',
         'server/storage/postgres/product-governance-repository.ts']

# ---- prepare-images.py ----
t = renamed('prepare-images.py')
make('prepare-images.py', [
(t[:t.index('"""', 3) + 3], '''"""Seal the creation-review-15 release image build: the live API image plus the release commit's server tree. The
engine is unchanged. Local only: never connects to the host, builds or deploys.

API parent: the live creation-review-14 image (source 9e1ce5af7, 588 server files, its own manifest 486af7b5). The payload
is every server file that differs from 9e1ce5af7 or is new; the in-image verifier then proves the whole server tree equals
the release commit. Engine: the live creation-review-12 engine image stays; sealing refuses if the release commit's engine
app tree differs from 4059b1bb8, the source of its reviewed overlay (an engine change would need its own reviewed overlay).
"""'''),
(f"API_PARENT = '{R13_API}'\nAPI_PARENT_COMMIT = '{R13_SRC}'\nAPI_PARENT_SOURCE = '{R13_SOURCE}'\nAPI_PARENT_SERVER_FILES = 588\n",
 f"API_PARENT = '{R14_API}'\nAPI_PARENT_COMMIT = '{R14_SRC}'\nAPI_PARENT_SOURCE = '{R14_SOURCE}'\nAPI_PARENT_SERVER_FILES = 588\n"),
(block(t, "               '# 本步只构建一个新镜像", "\n"),
 "               '# 本步只构建一个新镜像（服务端 API，店铺后台：订单商品显示规格名称；看板显示待办和今日数据；商品可搜索并显示各状态数量和库存；店铺标志可上传；售后可按原因筛选），并在离线容器里自检；AI 引擎和入口不变；'"),
], text=t)

# ---- build-images.py ----
t = renamed('build-images.py')
make('build-images.py', [
(f"API_PARENT = '{R13_API}'\nAPI_PARENT_SOURCE = '{R13_SOURCE}'\n", f"API_PARENT = '{R14_API}'\nAPI_PARENT_SOURCE = '{R14_SOURCE}'\n"),
("BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review13-20261027-v1')", "BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review14-20261028-v1')"),
(f"RUNTIME_MANIFEST = '{R13_MANIFEST}'\nRUNTIME_TEMPLATE = '{R13_TEMPLATE}'\n", f"RUNTIME_MANIFEST = '{R14_MANIFEST}'\nRUNTIME_TEMPLATE = '{R14_TEMPLATE}'\n"),
(block(t, "# The live API image's own proof", "# The live engine image's own proof"),
 "# The live API image's own proof (creation-review-14, 2026-10-28 build receipt).\n"
 f"API_PARENT_PROOF = {RECEIPT['apiProof']!r}\n"),
("# The live engine image's own proof (creation-review-12 overlay, unchanged by creation-review-13); re-run to prove the engine is unchanged.",
 "# The live engine image's own proof (creation-review-12 overlay, unchanged by creation-review-13 and -14); re-run to prove the engine is unchanged."),
("'/app/verify-review13-release-image.mjs'", "'/app/verify-review14-release-image.mjs'"),
(OLD_KEYS.replace('=True,', '=True,').replace(', ', ', '), NEW_KEYS),
], text=t)

# ---- launch-template.py ----
make('launch-template.py', [], text=renamed('launch-template.py'))

# ---- verify-api-image.mjs (creation-review-14's checks plus this release's) ----
t = renamed('verify-api-image.mjs')
make('verify-api-image.mjs', [
(f"// The live creation-review-13 API image's own source manifest (its verify-review13-release-image.mjs pin).\nconst PARENT_SOURCE = '{R13_SOURCE}';",
 f"// The live creation-review-14 API image's own source manifest (its verify-review14-release-image.mjs pin).\nconst PARENT_SOURCE = '{R14_SOURCE}';"),
("  const bootstrap = verifyCheckoutBootstrap(new URL('.', import.meta.url));", '''  // What this release ships (store back office): merchant order lines name their variant; the dashboard counts its to-dos
  // and today's sales; the product list searches name/SKU (plain strpos) with per-status counts and stock; a store logo
  // counts as an in-use product photo; the after-sale queue narrows by the buyer's reason code.
  const governance = await load('server/context/product-governance.ts');
  const afterSales = await load('server/context/after-sales.ts');
  const governanceRepoSource = readFileSync(join(root, 'server/storage/postgres/product-governance-repository.ts'), 'utf8');
  const dashboardRepoSource = readFileSync(join(root, 'server/storage/postgres/management-dashboard-repository.ts'), 'utf8');
  const afterSalesRepoSource = readFileSync(join(root, 'server/storage/postgres/after-sales-repository.ts'), 'utf8');
  const storeActor = '00000000-0000-4000-8000-000000000001', storeScope = '00000000-0000-4000-8000-000000000002';
  let productQueryRefused = false, reasonRefused = false;
  try { governance.normalizeMerchantProductListQuery({ status: 'all', cursor: null, limit: null, q: 'x'.repeat(81) }, storeActor, storeScope); } catch (error) { productQueryRefused = error.code === 'MERCHANT_PRODUCT_QUERY_INVALID'; }
  try { afterSales.normalizeAfterSaleListQuery({ status: null, orderId: null, reasonCode: 'Size', cursor: null, limit: null }, storeActor, 'merchant'); } catch (error) { reasonRefused = error.code === 'AFTER_SALE_REASON_FILTER_INVALID'; }
  const productQuery = governance.normalizeMerchantProductListQuery({ status: 'all', cursor: null, limit: null, q: '  ＳＫＵ ' }, storeActor, storeScope);
  const reasonQuery = afterSales.normalizeAfterSaleListQuery({ status: null, orderId: null, reasonCode: 'size_mismatch', cursor: null, limit: null }, storeActor, 'merchant');
  requireValue(productQueryRefused && reasonRefused && productQuery.query === 'sku' && reasonQuery.reasonCode === 'size_mismatch'
    && commerceRepoSource.includes('select i.*,v.name variant_name from order_items i left join product_variants v on v.id=i.variant_id where i.fulfillment_id')
    && governanceRepoSource.includes('stock_total') && governanceRepoSource.includes("right(coalesce(s.logo_url,''),length($2))=$2")
    && dashboardRepoSource.includes('awaiting_shipment') && dashboardRepoSource.includes('today_sales')
    && afterSalesRepoSource.includes('r.reason_code=$${params.length}'), 'REVIEW_STORE_BACK_OFFICE');
  const bootstrap = verifyCheckoutBootstrap(new URL('.', import.meta.url));'''),
("orderListBuckets: true, variantNames: true, avatarMaterials: true,",
 "orderListBuckets: true, variantNames: true, avatarMaterials: true, merchantOrderVariants: true, storeDashboardTodos: true, merchantProductSearch: true, storeLogoUploads: true, afterSaleReasonFilter: true,"),
], text=t)

# ---- test_images.py ----
t = renamed('test_images.py')
make('test_images.py', [
("'/app/verify-review13-release-image.mjs'", "'/app/verify-review14-release-image.mjs'"),
("multiCategoryProcesses=True, presentationStores=True, " + OLD_KEYS, "multiCategoryProcesses=True, presentationStores=True, " + NEW_KEYS),
(block(t, '    def test_scope_is_order_lists_variant_names_and_avatars_and_no_engine_file(self):', "        self.assertEqual(self.inputs['agent']"),
 f'''    def test_scope_is_the_store_back_office_and_no_engine_file(self):
        self.assertEqual((self.api_scope['changed'], self.api_scope['added']), ({SCOPE!r}, []))
        self.assertEqual(self.api_scope['serverFiles'], 588)  # 9e1ce5af7 tree size; this release only changes files.
'''),
("    def test_runtime_pins_are_the_live_creation_review13_runtime(self):", "    def test_runtime_pins_are_the_live_creation_review14_runtime(self):"),
("        live = load('review13_derive', '../creation-review13-release-20261027/derive-runtime.py')\n        observed = json.loads((ROOT / 'ops/creation-review13-release-20261027/observed-switch-live.json').read_text(encoding='utf-8'))",
 "        live = load('review14_derive', '../creation-review14-release-20261028/derive-runtime.py')\n        observed = json.loads((ROOT / 'ops/creation-review14-release-20261028/observed-switch-live.json').read_text(encoding='utf-8'))"),
("        receipt = json.loads((ROOT / 'ops/creation-review13-release-20261027/observed-image-receipt.json').read_text(encoding='utf-8'))",
 "        receipt = json.loads((ROOT / 'ops/creation-review14-release-20261028/observed-image-receipt.json').read_text(encoding='utf-8'))"),
("        target = 'api/payload/server/context/commerce.ts'", "        target = 'api/payload/server/context/after-sales.ts'"),
], text=t)
print('ok')
