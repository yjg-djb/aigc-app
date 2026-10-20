"""Derive the creation-review-10 image tooling (API only; engine unchanged) from the API-only creation-review-7 tooling,
re-pointed at the live creation-review-9 images, with creation-review-9's in-image API checks plus this release's."""
import json
from pathlib import Path

ROOT = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013')
OPS = ROOT/'ops'
R7, R9, DST = OPS/'creation-review7-release-20261020', OPS/'creation-review9-release-20261020', OPS/'creation-review10-release-20261020'
R6_API, R9_API = 'sha256:ccc46d72ebacf0873a21abe622c8558eb0c95b5506cdd06a0c9ca0cec85e0e69', 'sha256:c17d726d56c7dd9ae7ab580df91bec147cb16769a3569b4c048871b83330fefb'
R6_AGENT, R9_AGENT = 'sha256:68dfff9488708872e66fe300b2338ec19f7d8dc4d9fd70282ddd32ee3cddf021', 'sha256:efc51913a7ef432cbbd7a867d324188237f67cbdd72c58b740b0a08384e67d49'
R6_SRC, R9_SRC = '0f3440f5c7b509fedbe1a8ad6b26cdea4712d14c', '72f56d825eb9724bd47c2dcf6f92e37c156c98a2'
R6_SOURCE, R9_SOURCE = '2ee527dd48fcefd16caddf4b9e6ac05b1dbcf2489d7d321751292bfc36a81cfc', '93b1f1ca95270501b1373a0deafaaf7c319071a055cd300d82d448f24fc4514a'
R6_MANIFEST, R6_TEMPLATE = '35dbb4c5103b3b658a9b15658ed89cd747d63d9ae0bfcdc2b94a02219665c8b5', 'f09d51259f28ff550e4bb90514f743ed7eb8e10aa9b9e262d23116dfc91ff0d8'
R9_MANIFEST, R9_TEMPLATE = '9ac885fff98106d703a1af671b3998e3335a816622f9cf75e87de4e4da56f065', '0a9288deb1461e64f12a1cfd4c455bfaab7ef7c93a4f9faa20e8f4a2376685db'
RECEIPT = json.loads((R9/'observed-image-receipt.json').read_text(encoding='utf-8'))
assert RECEIPT['apiImage'] == R9_API and RECEIPT['agentImage'] == R9_AGENT and RECEIPT['sourceCommit'] == R9_SRC


def renamed(folder, name):
    t = (folder/name).read_text(encoding='utf-8').replace('\r\n', '\n')
    src = '7' if folder == R7 else '9'
    for a, b in ((f'creation-review{src}', 'creation-review10'), (f'CREATION_REVIEW{src}', 'CREATION_REVIEW10'), (f'creation-review-{src}', 'creation-review-10'),
                 (f'review{src}', 'review10'), (f'REVIEW{src}', 'REVIEW10'), (f'Review{src}', 'Review10')):
        t = t.replace(a, b)
    return t


def make(name, pairs, text):
    t = text
    for a, b in pairs:
        assert t.count(a) == 1, (name, a[:120], t.count(a)); t = t.replace(a, b)
    DST.mkdir(exist_ok=True)
    (DST/name).write_text(t, encoding='utf-8', newline='\n')
    return t


def block(text, start, end):
    assert text.count(start) == 1 and text.count(end) >= 1, (start[:60], end[:60])
    i = text.index(start); j = text.index(end, i)
    return text[i:j]


API_KEYS = ("schemaHead='0138_designer_order_intents', manufacturingBoundary=True, designZones=True, storePhotos=True, artworkStyleByProcess=True, darkMotifOnWhite=True, aiWorkerNotGating=True,\n"
            "        passCausesLogged=True, designerPosition=True, designerSizeLimits=True, unlicensedCharactersDeclined=True, modelCards=True, designStyles=True,\n"
            "        deviationDelivery=True, userColoursKept=True, typesetText=True, designDirections=True, viewingHistory=True,\n"
            "        smsAlertsEnabled=False, agentImageValidation='disabled', schemaChanges=0, databaseWrites=0, paymentCalled=False")

# ---- prepare-images.py ----
t = renamed(R7, 'prepare-images.py')
make('prepare-images.py', [
(t[:t.index('"""', 3) + 3], '''"""Seal the creation-review-10 release image build: the live API image plus the release commit's server tree. The
engine is unchanged. Local only: never connects to the host, builds or deploys.

API parent: the live creation-review-9 image (source 72f56d825, 581 server files, its own manifest 93b1f1ca). The payload
is every server file that differs from 72f56d825 or is new; the in-image verifier then proves the whole server tree equals
the release commit. Engine: the live creation-review-9 image stays; sealing refuses if the release commit's engine app
tree differs from 72f56d825 (an engine change would need its own reviewed overlay).
"""'''),
(f"API_PARENT = '{R6_API}'\nAPI_PARENT_COMMIT = '{R6_SRC}'\nAPI_PARENT_SOURCE = '{R6_SOURCE}'\nAPI_PARENT_SERVER_FILES = 578\n"
 f"AGENT_PARENT = '{R6_AGENT}'  # Unchanged by this release; must stay live.\nAGENT_PARENT_COMMIT = '{R6_SRC}'\n",
 f"API_PARENT = '{R9_API}'\nAPI_PARENT_COMMIT = '{R9_SRC}'\nAPI_PARENT_SOURCE = '{R9_SOURCE}'\nAPI_PARENT_SERVER_FILES = 581\n"
 f"AGENT_PARENT = '{R9_AGENT}'  # Unchanged by this release; must stay live.\nAGENT_PARENT_COMMIT = '{R9_SRC}'\n"),
("FILENAME = 'creation-review10-images-20261020-v1.tar.gz'", "FILENAME = 'creation-review10-images-20261020-v1.tar.gz'"),
(block(t, "               '# 本步只构建一个新镜像", "\n"),
 "               '# 本步只构建一个新镜像（服务端 API：用户说得笼统时先给 2～3 个风格方向让用户挑，只对能显示方向卡片的新 APP 生效；账号观看历史，默认关闭，切换时建表并开启），并在离线容器里自检；AI 引擎不变；'"),
], text=t)

# ---- build-images.py ----
t = renamed(R7, 'build-images.py')
parent_proofs = block(t, "# The live API image's own proof", 'CONFIG_KEYS = ')
make('build-images.py', [
(f"API_PARENT = '{R6_API}'\nAPI_PARENT_SOURCE = '{R6_SOURCE}'\nAGENT_PARENT = '{R6_AGENT}'  # Unchanged; must stay live.\n",
 f"API_PARENT = '{R9_API}'\nAPI_PARENT_SOURCE = '{R9_SOURCE}'\nAGENT_PARENT = '{R9_AGENT}'  # Unchanged; must stay live.\n"),
(f"BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review6-20261019-v1')\nRUNTIME_MANIFEST = '{R6_MANIFEST}'\nRUNTIME_TEMPLATE = '{R6_TEMPLATE}'\n",
 f"BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review9-20261020-v1')\nRUNTIME_MANIFEST = '{R9_MANIFEST}'\nRUNTIME_TEMPLATE = '{R9_TEMPLATE}'\n"),
(parent_proofs, "# The live API image's own proof (creation-review-9, 2026-10-20 build receipt).\n"
 f"API_PARENT_PROOF = {RECEIPT['apiProof']!r}\n"
 "# The live engine image's own proof (creation-review-9, 2026-10-20 build receipt); re-run to prove the engine is unchanged.\n"
 f"AGENT_PARENT_PROOF = {RECEIPT['agentProof']!r}\n"),
("'/app/verify-review6-release-image.mjs'", "'/app/verify-review9-release-image.mjs'"),
("'/app/verify-creation-review6-agent.py'", "'/app/verify-creation-review9-agent.py'"),
(block(t, "schemaHead='0138_designer_order_intents', manufacturingBoundary=True, designZones=True,", "), 'MAINLINE_AI_API_PROOF')"), API_KEYS),
], text=t)

# ---- launch-template.py ----
make('launch-template.py', [], text=renamed(R7, 'launch-template.py'))

# ---- verify-api-image.mjs (creation-review-9's checks plus this release's) ----
t = renamed(R9, 'verify-api-image.mjs')
make('verify-api-image.mjs', [
("// The live creation-review-8 API image's own source manifest (its verify-review8-release-image.mjs pin).\nconst PARENT_SOURCE = 'e1ac95e473246c0d8ad8749dbaf06a77dab8c58ea7ab0871eb8fb9a45f895b24';",
 f"// The live creation-review-9 API image's own source manifest (its verify-review9-release-image.mjs pin).\nconst PARENT_SOURCE = '{R9_SOURCE}';"),
("  const bootstrap = verifyCheckoutBootstrap(new URL('.', import.meta.url));", '''  // What this release ships: a vague request offers 2-3 directions in different library styles and waits for the user's
  // pick, only for an APP that says it shows direction cards; the picked direction's style draws the artwork.
  const sessionSource = readFileSync(join(root, 'server/context/designer-session.ts'), 'utf8');
  const picked = zones.conceptBrief({ brief: { designElements: ['图案：山峰线条', '风格：极简线描'], colors: ['墨蓝'] },
    concepts: [{ id: 'direction-1', designMoves: ['风格：极简线描'] }, { id: 'direction-2', designMoves: ['风格：复古徽章'] }] }, 'direction-2');
  const unpicked = zones.conceptBrief({ brief: { designElements: ['图案：山峰线条'] }, concepts: [] }, undefined);
  requireValue(JSON.stringify(picked.designElements) === JSON.stringify(['图案：山峰线条', '风格：复古徽章']) && picked.style === '复古徽章'
    && JSON.stringify(unpicked.designElements) === JSON.stringify(['图案：山峰线条'])
    && designerSource.includes('turn.input?.directionChoice===true') && designerSource.includes('brief:conceptBrief(current.design,input.conceptId)')
    && designerSource.includes('...(input.generation?.directions?{directionChoice:true}:{})')
    && sessionSource.includes('agentAppObject(body.generation, ["expectedPriceVersion", "directions"])'), 'REVIEW_DESIGN_DIRECTIONS');
  // What this release ships: account viewing history, served only when VIEWING_HISTORY_ENABLED=true and its side table
  // (installed by the switch, outside the migration ledger) is verified at startup.
  const history = await load('server/context/viewing-history.ts');
  const historySchema = await load('server/storage/postgres/viewing-history-schema.ts');
  const historyService = await load('server/orchestration/viewing-history-service.ts');
  const historyRoutes = await load('server/api/routes/viewing-history-routes.ts');
  await load('server/storage/postgres/viewing-history-repository.ts');
  const viewer = '00000000-0000-4000-8000-000000000001';
  const historyCursor = history.encodeViewingHistoryCursor({ at: '2026-10-20T01:02:03.123456Z', type: 'product', id: viewer }, viewer, null);
  let foreignCursorRefused = false;
  try { history.decodeViewingHistoryCursor(historyCursor, '00000000-0000-4000-8000-000000000002', null); } catch (error) { foreignCursorRefused = error.code === 'VIEWING_HISTORY_CURSOR_INVALID'; }
  requireValue(foreignCursorRefused && history.decodeViewingHistoryCursor(historyCursor, viewer, null).id === viewer
    && historySchema.VIEWING_HISTORY_RETENTION_DAYS === 90 && historySchema.VIEWING_HISTORY_MAX_ROWS === 200
    && historySchema.viewingHistorySchema.includes('alter table public.viewing_history enable row level security;')
    && typeof historyService.createViewingHistoryService === 'function' && typeof historyRoutes.createViewingHistoryRoutes === 'function'
    && bootSource.includes('const viewingHistoryEnabled = process.env.VIEWING_HISTORY_ENABLED === "true";')
    && bootSource.includes('if (viewingHistoryEnabled) await verifyViewingHistorySchema(postgresRuntime.database);'), 'REVIEW_VIEWING_HISTORY');
  const bootstrap = verifyCheckoutBootstrap(new URL('.', import.meta.url));'''),
("deviationDelivery: true, userColoursKept: true, typesetText: true,", "deviationDelivery: true, userColoursKept: true, typesetText: true, designDirections: true, viewingHistory: true,"),
], text=t)

# ---- test_images.py ----
t = renamed(R7, 'test_images.py')
make('test_images.py', [
("'/app/verify-review6-release-image.mjs'", "'/app/verify-review9-release-image.mjs'"),
("'/app/verify-creation-review6-agent.py'", "'/app/verify-creation-review9-agent.py'"),
(block(t, "schemaHead='0138_designer_order_intents', manufacturingBoundary=True, designZones=True, storePhotos=True, artworkStyleByProcess=True,", ")).encode()"),
 "schemaHead='0138_designer_order_intents', manufacturingBoundary=True, designZones=True, storePhotos=True, artworkStyleByProcess=True,\n"
 "                    darkMotifOnWhite=True, aiWorkerNotGating=True, passCausesLogged=True, designerPosition=True, designerSizeLimits=True, unlicensedCharactersDeclined=True,\n"
 "                    modelCards=True, designStyles=True, deviationDelivery=True, userColoursKept=True, typesetText=True, designDirections=True, viewingHistory=True,\n"
 "                    smsAlertsEnabled=False, agentImageValidation='disabled', schemaChanges=0, databaseWrites=0, paymentCalled=False"),
(block(t, '    def test_scope_is_the_style_library_and_no_engine_file(self):', "        self.assertEqual(self.inputs['agent']"),
 '''    def test_scope_is_directions_and_viewing_history_and_no_engine_file(self):
        self.assertEqual((self.api_scope['changed'], self.api_scope['added']),
                         (['server/api/contracts.ts', 'server/bootstrap.mjs', 'server/context/design-zones.ts', 'server/context/designer-session.ts',
                           'server/engines/designer-guide-prompt.ts', 'server/storage/postgres/designer-session-repository.ts'],
                          ['server/api/routes/viewing-history-routes.ts', 'server/context/viewing-history.ts', 'server/orchestration/viewing-history-service.ts',
                           'server/storage/postgres/viewing-history-repository.ts', 'server/storage/postgres/viewing-history-schema.ts']))
        self.assertEqual(self.api_scope['serverFiles'], 586)  # 72f56d825 tree size plus the viewing-history modules.
'''),
("    def test_runtime_pins_are_the_live_creation_review6_runtime(self):", "    def test_runtime_pins_are_the_live_creation_review9_runtime(self):"),
("        live = load('review6_derive', '../creation-review6-release-20261019/derive-runtime.py')\n        observed = json.loads((ROOT / 'ops/creation-review6-release-20261019/observed-switch-live.json').read_text(encoding='utf-8'))",
 "        live = load('review9_derive', '../creation-review9-release-20261020/derive-runtime.py')\n        observed = json.loads((ROOT / 'ops/creation-review9-release-20261020/observed-switch-live.json').read_text(encoding='utf-8'))"),
("        receipt = json.loads((ROOT / 'ops/creation-review6-release-20261019/observed-image-receipt.json').read_text(encoding='utf-8'))",
 "        receipt = json.loads((ROOT / 'ops/creation-review9-release-20261020/observed-image-receipt.json').read_text(encoding='utf-8'))"),
("        target = 'api/payload/server/context/design-styles.ts'", "        target = 'api/payload/server/context/viewing-history.ts'"),
("(FakeDocker(self.inputs, agent_parent_proof={**B.AGENT_PARENT_PROOF, 'cardThumbnails': False}), 'MAINLINE_AI_AGENT_PARENT_PROOF')",
 "(FakeDocker(self.inputs, agent_parent_proof={**B.AGENT_PARENT_PROOF, 'typesetText': False}), 'MAINLINE_AI_AGENT_PARENT_PROOF')"),
], text=t)
print('ok')
