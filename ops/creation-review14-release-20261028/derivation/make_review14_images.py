"""Derive the creation-review-14 image tooling (API only; engine and edge unchanged) from the creation-review-13 API-only
tooling, re-pointed at the live creation-review-13 API image, with creation-review-13's in-image checks plus this
release's (variant names, buyer order buckets / keyword / counts, album avatars). Only explicit replacements: the
engine stays the creation-review-12 overlay, so its verifier name must not be renamed."""
import json
from pathlib import Path

ROOT = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013')
OPS = ROOT / 'ops'
R13, DST = OPS / 'creation-review13-release-20261027', OPS / 'creation-review14-release-20261028'
R12_API, R13_API = 'sha256:e344c4266abe77eba527f8f9b42f96e0e43ed704e7b2edace4cbaeccd532ac13', 'sha256:9c9c10052e8dbb3d2f44a3effa99448947b21ba955c8bd47be17633a8d64e9a8'
R12_SRC, R13_SRC = '4059b1bb8345e76f06e3f48da76cbe2968fc1dac', '2081f322a4f2e5c36903c58091b328d3cc77bae2'
R12_SOURCE, R13_SOURCE = '5d6651f6987e54447ce9b4f3cfb669e5f2ec0e89f328fbd999e7fefa005a7222', '047e0b73423186449b67535ebd5db6c2c407c19be40c4ac7e9d026b77c00e432'
R12_MANIFEST, R12_TEMPLATE = '6934ebccc16059b9a427a2450656ea21e766bcea038196d1fd3914eb93ffdbb9', '48af703107df3741c6440731bf2355024a8685887bd236fa8ca31e9d2b4c9c49'
R13_MANIFEST, R13_TEMPLATE = 'd0c83e428a8a361495111c9eda6e50a7cbf4348ca9b200ab3edf02678e5c3cc0', 'b0d8ffc65b9290f9598238caa6d01619b2b320a44e4a2c5a7499460a3bd0a782'
RECEIPT = json.loads((R13 / 'observed-image-receipt.json').read_text(encoding='utf-8'))
LIVE = json.loads((R13 / 'observed-switch-live.json').read_text(encoding='utf-8'))
assert RECEIPT['apiImage'] == R13_API and RECEIPT['sourceCommit'] == R13_SRC and LIVE['switch']['status'] == 'creation-review13-service-live'
assert LIVE['runtime']['manifestSha256'] == R13_MANIFEST and LIVE['runtime']['templateSha256'] == R13_TEMPLATE
assert json.loads((ROOT / 'deliverables/creation-review13-release-20261027-images-v1/image-handoff.json').read_text(encoding='utf-8'))['api']['sourceManifestSha256'] == R13_SOURCE

OWN = (('creation-review13-release-20261027', 'creation-review14-release-20261028'), ('creation-review13-images-20261027', 'creation-review14-images-20261028'),
       ('creation-review-13', 'creation-review-14'), ('CREATION_REVIEW13', 'CREATION_REVIEW14'), ('review13', 'review14'), ('creation-review13', 'creation-review14'))


def renamed(name):
    t = (R13 / name).read_text(encoding='utf-8').replace('\r\n', '\n')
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


NEW_KEYS = 'presentationStores=True, orderListBuckets=True, variantNames=True, avatarMaterials=True,'

# ---- prepare-images.py ----
t = renamed('prepare-images.py')
make('prepare-images.py', [
(t[:t.index('"""', 3) + 3], '''"""Seal the creation-review-14 release image build: the live API image plus the release commit's server tree. The
engine is unchanged. Local only: never connects to the host, builds or deploys.

API parent: the live creation-review-13 image (source 2081f322a, 588 server files, its own manifest 047e0b73). The payload
is every server file that differs from 2081f322a or is new; the in-image verifier then proves the whole server tree equals
the release commit. Engine: the live creation-review-12 engine image stays; sealing refuses if the release commit's engine
app tree differs from 4059b1bb8, the source of its reviewed overlay (an engine change would need its own reviewed overlay).
"""'''),
(f"API_PARENT = '{R12_API}'\nAPI_PARENT_COMMIT = '{R12_SRC}'\nAPI_PARENT_SOURCE = '{R12_SOURCE}'\nAPI_PARENT_SERVER_FILES = 586\n",
 f"API_PARENT = '{R13_API}'\nAPI_PARENT_COMMIT = '{R13_SRC}'\nAPI_PARENT_SOURCE = '{R13_SOURCE}'\nAPI_PARENT_SERVER_FILES = 588\n"),
(block(t, "               '# 本步只构建一个新镜像", "\n"),
 "               '# 本步只构建一个新镜像（服务端 API：购物车和订单显示规格名称；我的订单按状态筛选、搜索并显示各状态数量；相册头像可以公开显示，只在它是本人当前头像时），并在离线容器里自检；AI 引擎和入口不变；'"),
], text=t)

# ---- build-images.py ----
t = renamed('build-images.py')
make('build-images.py', [
(f"API_PARENT = '{R12_API}'\nAPI_PARENT_SOURCE = '{R12_SOURCE}'\n", f"API_PARENT = '{R13_API}'\nAPI_PARENT_SOURCE = '{R13_SOURCE}'\n"),
("BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review12-20261026-v1')", "BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review13-20261027-v1')"),
(f"RUNTIME_MANIFEST = '{R12_MANIFEST}'\nRUNTIME_TEMPLATE = '{R12_TEMPLATE}'\n", f"RUNTIME_MANIFEST = '{R13_MANIFEST}'\nRUNTIME_TEMPLATE = '{R13_TEMPLATE}'\n"),
(block(t, "# The live API image's own proof", "# The live engine image's own proof"),
 "# The live API image's own proof (creation-review-13, 2026-10-27 build receipt).\n"
 f"API_PARENT_PROOF = {RECEIPT['apiProof']!r}\n"),
("# The live engine image's own proof (creation-review-12, 2026-10-26 build receipt); re-run to prove the engine is unchanged.",
 "# The live engine image's own proof (creation-review-12 overlay, unchanged by creation-review-13); re-run to prove the engine is unchanged."),
("'/app/verify-review12-release-image.mjs'", "'/app/verify-review13-release-image.mjs'"),
("multiCategoryProcesses=True, presentationStores=True,", "multiCategoryProcesses=True, " + NEW_KEYS),
], text=t)

# ---- launch-template.py ----
make('launch-template.py', [], text=renamed('launch-template.py'))

# ---- verify-api-image.mjs (creation-review-13's checks plus this release's) ----
t = renamed('verify-api-image.mjs')
make('verify-api-image.mjs', [
(f"// The live creation-review-12 API image's own source manifest (its verify-review12-release-image.mjs pin).\nconst PARENT_SOURCE = '{R12_SOURCE}';",
 f"// The live creation-review-13 API image's own source manifest (its verify-review13-release-image.mjs pin).\nconst PARENT_SOURCE = '{R13_SOURCE}';"),
("  const bootstrap = verifyCheckoutBootstrap(new URL('.', import.meta.url));", '''  // What this release ships: cart and order lines name their variant; the buyer order list filters by bucket and keyword
  // (plain strpos, never a LIKE wildcard) with account-wide counts; an image material is public while it is its owner's avatar.
  const commerceContext = await load('server/context/commerce.ts');
  const commerceRepoSource = readFileSync(join(root, 'server/storage/postgres/commerce-repository.ts'), 'utf8');
  const materialRepoSource = readFileSync(join(root, 'server/storage/postgres/creative-material-repository.ts'), 'utf8');
  let bucketRefused = false, queryRefused = false;
  try { commerceContext.normalizeOrderListFilter({ status: 'shipped' }); } catch (error) { bucketRefused = error.code === 'ORDER_FILTER_INVALID'; }
  try { commerceContext.normalizeOrderListFilter({ q: 'x'.repeat(81) }); } catch (error) { queryRefused = error.code === 'ORDER_QUERY_INVALID'; }
  const orderFilter = commerceContext.normalizeOrderListFilter({ status: 'pending_shipment', q: '  ＯＤ ' });
  requireValue(bucketRefused && queryRefused && orderFilter.bucket === 'pending_shipment' && orderFilter.query === 'od'
    && JSON.stringify(commerceContext.ORDER_BUCKET_STATUSES.pending_shipment) === JSON.stringify(['paid', 'processing'])
    && commerceRepoSource.includes("'variant_name',v.name") && commerceRepoSource.includes('select i.*,v.name variant_name from order_items i')
    && commerceRepoSource.includes('strpos(lower(o.order_no),') && !commerceRepoSource.includes("like '%'||$")
    && commerceRepoSource.includes("count(*) filter(where status in('paid','processing'))")
    && materialRepoSource.includes("m.content_type like 'image/%' and exists(select 1 from profiles owner where owner.id=m.owner_id and owner.avatar_url=$2"), 'REVIEW_ORDER_LISTS_AND_AVATARS');
  const bootstrap = verifyCheckoutBootstrap(new URL('.', import.meta.url));'''),
("presentationStores: true,", "presentationStores: true, orderListBuckets: true, variantNames: true, avatarMaterials: true,"),
], text=t)

# ---- test_images.py ----
t = renamed('test_images.py')
make('test_images.py', [
("'/app/verify-review12-release-image.mjs'", "'/app/verify-review13-release-image.mjs'"),
("multiCategoryProcesses=True, presentationStores=True,", "multiCategoryProcesses=True, " + NEW_KEYS),
(block(t, '    def test_scope_is_presentation_stores_and_no_engine_file(self):', "        self.assertEqual(self.inputs['agent']"),
 '''    def test_scope_is_order_lists_variant_names_and_avatars_and_no_engine_file(self):
        self.assertEqual((self.api_scope['changed'], self.api_scope['added']),
                         (['server/api/routes/commerce-routes.ts', 'server/context/commerce.ts', 'server/orchestration/commerce-service.ts',
                           'server/storage/memory/commerce-repository.ts', 'server/storage/postgres/commerce-repository.ts',
                           'server/storage/postgres/creative-material-repository.ts'], []))
        self.assertEqual(self.api_scope['serverFiles'], 588)  # 2081f322a tree size; this release only changes files.
'''),
("    def test_runtime_pins_are_the_live_creation_review12_runtime(self):", "    def test_runtime_pins_are_the_live_creation_review13_runtime(self):"),
("        live = load('review12_derive', '../creation-review12-release-20261026/derive-runtime.py')\n        observed = json.loads((ROOT / 'ops/creation-review12-release-20261026/observed-switch-live.json').read_text(encoding='utf-8'))",
 "        live = load('review13_derive', '../creation-review13-release-20261027/derive-runtime.py')\n        observed = json.loads((ROOT / 'ops/creation-review13-release-20261027/observed-switch-live.json').read_text(encoding='utf-8'))"),
("        receipt = json.loads((ROOT / 'ops/creation-review12-release-20261026/observed-image-receipt.json').read_text(encoding='utf-8'))",
 "        receipt = json.loads((ROOT / 'ops/creation-review13-release-20261027/observed-image-receipt.json').read_text(encoding='utf-8'))"),
("        target = 'api/payload/server/storage/postgres/presentation-store-sql.ts'", "        target = 'api/payload/server/context/commerce.ts'"),
], text=t)
print('ok')
