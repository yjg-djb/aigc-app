"""Derive the creation-review-13 image tooling (API only; engine unchanged) from the API-only creation-review-10 tooling,
re-pointed at the live creation-review-12 images, with creation-review-12's in-image API checks plus this release's
(store presentation identities resolved through the system import binding; search lists them once)."""
import json
from pathlib import Path

ROOT = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013')
OPS = ROOT / 'ops'
R9, R10, R12, DST = (OPS / 'creation-review9-release-20261020', OPS / 'creation-review10-release-20261020',
                     OPS / 'creation-review12-release-20261026', OPS / 'creation-review13-release-20261027')
R9_API, R12_API = 'sha256:c17d726d56c7dd9ae7ab580df91bec147cb16769a3569b4c048871b83330fefb', 'sha256:e344c4266abe77eba527f8f9b42f96e0e43ed704e7b2edace4cbaeccd532ac13'
R9_AGENT, R12_AGENT = 'sha256:efc51913a7ef432cbbd7a867d324188237f67cbdd72c58b740b0a08384e67d49', 'sha256:78161170d217f959d7918144e1c190fe2654361a3c93f7d309080ecada944d23'
R9_SRC, R12_SRC = '72f56d825eb9724bd47c2dcf6f92e37c156c98a2', '4059b1bb8345e76f06e3f48da76cbe2968fc1dac'
R9_SOURCE, R12_SOURCE = '93b1f1ca95270501b1373a0deafaaf7c319071a055cd300d82d448f24fc4514a', '5d6651f6987e54447ce9b4f3cfb669e5f2ec0e89f328fbd999e7fefa005a7222'
R10_SOURCE = 'cdc715458571f0a1a03abed4b987bb6bcfdef95794ba20618e76a168f9b18e4d'
R9_MANIFEST, R9_TEMPLATE = '9ac885fff98106d703a1af671b3998e3335a816622f9cf75e87de4e4da56f065', '0a9288deb1461e64f12a1cfd4c455bfaab7ef7c93a4f9faa20e8f4a2376685db'
R12_MANIFEST, R12_TEMPLATE = '6934ebccc16059b9a427a2450656ea21e766bcea038196d1fd3914eb93ffdbb9', '48af703107df3741c6440731bf2355024a8685887bd236fa8ca31e9d2b4c9c49'
RECEIPT = json.loads((R12 / 'observed-image-receipt.json').read_text(encoding='utf-8'))
LIVE = json.loads((R12 / 'observed-switch-live.json').read_text(encoding='utf-8'))
assert RECEIPT['apiImage'] == R12_API and RECEIPT['agentImage'] == R12_AGENT and RECEIPT['sourceCommit'] == R12_SRC
assert LIVE['runtime']['manifestSha256'] == R12_MANIFEST and LIVE['runtime']['templateSha256'] == R12_TEMPLATE
assert json.loads((ROOT / 'deliverables/creation-review12-release-20261026-images-v1/image-handoff.json').read_text(encoding='utf-8'))['api']['sourceManifestSha256'] == R12_SOURCE


def renamed(folder, name):
    t = (folder / name).read_text(encoding='utf-8').replace('\r\n', '\n')
    if folder == R10:
        pairs = (('creation-review10-release-20261020', 'creation-review13-release-20261027'), ('creation-review10-images-20261020', 'creation-review13-images-20261027'),
                 ('creation-review10', 'creation-review13'), ('CREATION_REVIEW10', 'CREATION_REVIEW13'), ('creation-review-10', 'creation-review-13'),
                 ('review10', 'review13'), ('REVIEW10', 'REVIEW13'), ('Review10', 'Review13'),
                 ('creation-review9-release-20261020', 'creation-review12-release-20261026'), ('creation-review9-20261020-v1', 'creation-review12-20261026-v1'),
                 ('creation-review9', 'creation-review12'), ('creation-review-9', 'creation-review-12'), ('review9', 'review12'))
    else:
        pairs = (('creation-review12', 'creation-review13'), ('CREATION_REVIEW12', 'CREATION_REVIEW13'), ('creation-review-12', 'creation-review-13'),
                 ('review12', 'review13'), ('REVIEW12', 'REVIEW13'), ('Review12', 'Review13'))
    for a, b in pairs:
        t = t.replace(a, b)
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


API_KEYS = ("schemaHead='0138_designer_order_intents', manufacturingBoundary=True, designZones=True, storePhotos=True, artworkStyleByProcess=True, darkMotifOnWhite=True, aiWorkerNotGating=True,\n"
            "        passCausesLogged=True, designerPosition=True, designerSizeLimits=True, unlicensedCharactersDeclined=True, modelCards=True, designStyles=True,\n"
            "        deviationDelivery=True, userColoursKept=True, typesetText=True, designDirections=True, viewingHistory=True, multiCategoryProcesses=True, presentationStores=True,\n"
            "        smsAlertsEnabled=False, agentImageValidation='disabled', schemaChanges=0, databaseWrites=0, paymentCalled=False")

# ---- prepare-images.py ----
t = renamed(R10, 'prepare-images.py')
make('prepare-images.py', [
(t[:t.index('"""', 3) + 3], '''"""Seal the creation-review-13 release image build: the live API image plus the release commit's server tree. The
engine is unchanged. Local only: never connects to the host, builds or deploys.

API parent: the live creation-review-12 image (source 4059b1bb8, 586 server files, its own manifest 5d6651f6). The payload
is every server file that differs from 4059b1bb8 or is new; the in-image verifier then proves the whole server tree equals
the release commit. Engine: the live creation-review-12 image stays; sealing refuses if the release commit's engine app
tree differs from 4059b1bb8, the source of its reviewed overlay (an engine change would need its own reviewed overlay).
"""'''),
(f"API_PARENT = '{R9_API}'\nAPI_PARENT_COMMIT = '{R9_SRC}'\nAPI_PARENT_SOURCE = '{R9_SOURCE}'\nAPI_PARENT_SERVER_FILES = 581\n"
 f"AGENT_PARENT = '{R9_AGENT}'  # Unchanged by this release; must stay live.\nAGENT_PARENT_COMMIT = '{R9_SRC}'\n",
 f"API_PARENT = '{R12_API}'\nAPI_PARENT_COMMIT = '{R12_SRC}'\nAPI_PARENT_SOURCE = '{R12_SOURCE}'\nAPI_PARENT_SERVER_FILES = 586\n"
 f"AGENT_PARENT = '{R12_AGENT}'  # Unchanged by this release; must stay live.\nAGENT_PARENT_COMMIT = '{R12_SRC}'\n"),
(block(t, "               '# 本步只构建一个新镜像", "\n"),
 "               '# 本步只构建一个新镜像（服务端 API：首页点店铺展示身份的头像进入店铺页，店铺身份只按系统导入记录认定；搜索里同一家店只出现一次，不再多出一个“创作者”），并在离线容器里自检；AI 引擎不变；'"),
], text=t)

# ---- build-images.py ----
t = renamed(R10, 'build-images.py')
parent_proofs = block(t, "# The live API image's own proof", 'CONFIG_KEYS = ')
make('build-images.py', [
(f"API_PARENT = '{R9_API}'\nAPI_PARENT_SOURCE = '{R9_SOURCE}'\nAGENT_PARENT = '{R9_AGENT}'  # Unchanged; must stay live.\n",
 f"API_PARENT = '{R12_API}'\nAPI_PARENT_SOURCE = '{R12_SOURCE}'\nAGENT_PARENT = '{R12_AGENT}'  # Unchanged; must stay live.\n"),
(f"RUNTIME_MANIFEST = '{R9_MANIFEST}'\nRUNTIME_TEMPLATE = '{R9_TEMPLATE}'\n", f"RUNTIME_MANIFEST = '{R12_MANIFEST}'\nRUNTIME_TEMPLATE = '{R12_TEMPLATE}'\n"),
(parent_proofs, "# The live API image's own proof (creation-review-12, 2026-10-26 build receipt).\n"
 f"API_PARENT_PROOF = {RECEIPT['apiProof']!r}\n"
 "# The live engine image's own proof (creation-review-12, 2026-10-26 build receipt); re-run to prove the engine is unchanged.\n"
 f"AGENT_PARENT_PROOF = {RECEIPT['agentProof']!r}\n"),
(block(t, "schemaHead='0138_designer_order_intents', manufacturingBoundary=True, designZones=True,", "), 'MAINLINE_AI_API_PROOF')"), API_KEYS),
], text=t)

# ---- launch-template.py ----
make('launch-template.py', [], text=renamed(R10, 'launch-template.py'))

# ---- verify-api-image.mjs (creation-review-12's checks plus this release's) ----
t = renamed(R12, 'verify-api-image.mjs')
make('verify-api-image.mjs', [
(f"// The live creation-review-10 API image's own source manifest (its verify-review10-release-image.mjs pin).\nconst PARENT_SOURCE = '{R10_SOURCE}';",
 f"// The live creation-review-12 API image's own source manifest (its verify-review12-release-image.mjs pin).\nconst PARENT_SOURCE = '{R12_SOURCE}';"),
("  const bootstrap = verifyCheckoutBootstrap(new URL('.', import.meta.url));", '''  // What this release ships: a store presentation identity's store comes only from the exact system-authored import
  // binding (never the editable creation payload); feed, detail and recommendations name it; search lists it once.
  const presenter = await load('server/storage/postgres/presentation-store-sql.ts');
  const authorStore = await load('server/context/content-author-store.ts');
  const communitySource = readFileSync(join(root, 'server/storage/postgres/content-community-repository.ts'), 'utf8');
  const recommendationSource = readFileSync(join(root, 'server/storage/postgres/content-recommendation-repository.ts'), 'utf8');
  const bound = presenter.presentationStoreSql('p');
  let aliasRefused = false;
  try { presenter.presentationStoreSql('p;drop'); } catch (error) { aliasRefused = error.message === 'PRESENTATION_STORE_ALIAS_INVALID'; }
  const storeId = '2ac59846-e789-51cd-bbae-6a472829aacf';
  requireValue(aliasRefused && !bound.includes('payload') && bound.includes("to_jsonb(p)->>'account_domain'='store'") && bound.includes('p.identity_issuer is null')
    && bound.includes("event.actor_role='system' and event.actor_id is null") && bound.includes('bound_store.owner_id is null')
    && authorStore.authorStore(storeId) === storeId && authorStore.authorStore('store-A') === null && authorStore.authorStore(null) === null
    && communitySource.includes('store_id:authorStore(row.author_store_id)') && !communitySource.includes('publisherStore(')
    && communitySource.split('${presentationStoreSql("p")} author_store_id').length === 3
    && recommendationSource.includes('${presentationStoreSql("p")} author_store_id')
    && catalogSource.includes('and ${presentationStoreSql("profile")} is null'), 'REVIEW_PRESENTATION_STORES');
  const bootstrap = verifyCheckoutBootstrap(new URL('.', import.meta.url));'''),
("viewingHistory: true, multiCategoryProcesses: true,", "viewingHistory: true, multiCategoryProcesses: true, presentationStores: true,"),
], text=t)

# ---- test_images.py ----
t = renamed(R10, 'test_images.py')
make('test_images.py', [
(block(t, "schemaHead='0138_designer_order_intents', manufacturingBoundary=True, designZones=True, storePhotos=True, artworkStyleByProcess=True,", ")).encode()"),
 "schemaHead='0138_designer_order_intents', manufacturingBoundary=True, designZones=True, storePhotos=True, artworkStyleByProcess=True,\n"
 "                    darkMotifOnWhite=True, aiWorkerNotGating=True, passCausesLogged=True, designerPosition=True, designerSizeLimits=True, unlicensedCharactersDeclined=True,\n"
 "                    modelCards=True, designStyles=True, deviationDelivery=True, userColoursKept=True, typesetText=True, designDirections=True, viewingHistory=True,\n"
 "                    multiCategoryProcesses=True, presentationStores=True,\n"
 "                    smsAlertsEnabled=False, agentImageValidation='disabled', schemaChanges=0, databaseWrites=0, paymentCalled=False"),
(block(t, '    def test_scope_is_directions_and_viewing_history_and_no_engine_file(self):', "        self.assertEqual(self.inputs['agent']"),
 '''    def test_scope_is_presentation_stores_and_no_engine_file(self):
        self.assertEqual((self.api_scope['changed'], self.api_scope['added']),
                         (['server/context/content-author-store.ts', 'server/storage/postgres/catalog-read-repository.ts',
                           'server/storage/postgres/content-community-repository.ts', 'server/storage/postgres/content-recommendation-repository.ts'],
                          ['server/storage/postgres/presentation-store-sql.ts']))
        self.assertEqual(self.api_scope['serverFiles'], 588)  # 4059b1bb8 tree size plus content-author-store and presentation-store-sql.
'''),
("        target = 'api/payload/server/context/viewing-history.ts'", "        target = 'api/payload/server/storage/postgres/presentation-store-sql.ts'"),
("(FakeDocker(self.inputs, agent_parent_proof={**B.AGENT_PARENT_PROOF, 'typesetText': False}), 'MAINLINE_AI_AGENT_PARENT_PROOF')",
 "(FakeDocker(self.inputs, agent_parent_proof={**B.AGENT_PARENT_PROOF, 'designQualityContext': False}), 'MAINLINE_AI_AGENT_PARENT_PROOF')"),
(" (FakeDocker(self.inputs, api_parent_proof={**B.API_PARENT_PROOF, 'serverFiles': 577}), 'MAINLINE_AI_API_PARENT_PROOF'),",
 " (FakeDocker(self.inputs, api_parent_proof={**B.API_PARENT_PROOF, 'multiCategoryProcesses': False}), 'MAINLINE_AI_API_PARENT_PROOF'),"),
], text=t)
print('ok')
