"""Derive the creation-review-12 image tooling (API + engine; stage-2 multi-category processes) from the creation-review-9
engine-overlay tooling, re-pointed at the live creation-review-10 API and the live creation-review-9 engine, with the
creation-review-10 API checks plus this release's. Round 12 = the failed Codex round 11 redone on the proven template."""
import json
from pathlib import Path

ROOT = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013')
OPS = ROOT / 'ops'
R9, R10, DST = OPS / 'creation-review9-release-20261020', OPS / 'creation-review10-release-20261020', OPS / 'creation-review12-release-20261026'
R8_API, R10_API = 'sha256:cad089bed4c51a950ade5b29da7e58f1dade4f270436ff465be85ed681779496', 'sha256:f75c1fc8c360a8661b52e093ef82c4edba600a71affecf2d532dab037d2a2f37'
R8_AGENT, R9_AGENT = 'sha256:1974298ce10c60e920f8cf1366b0ab34c809edd919472144335d8da2f09248b9', 'sha256:efc51913a7ef432cbbd7a867d324188237f67cbdd72c58b740b0a08384e67d49'
R8_SRC, R9_SRC, R10_SRC = '87f0f23f868021d60b9fc25283985646545d7c45', '72f56d825eb9724bd47c2dcf6f92e37c156c98a2', '185e140a586dbfd07561ea8b4ee8efc74b1aa9fb'
R8_SOURCE, R10_SOURCE = 'e1ac95e473246c0d8ad8749dbaf06a77dab8c58ea7ab0871eb8fb9a45f895b24', 'cdc715458571f0a1a03abed4b987bb6bcfdef95794ba20618e76a168f9b18e4d'
R8_MANIFEST, R8_TEMPLATE = '0bb809614a568fb4f7ddc916380d20446887b7e198f6cc3a53f28f9f8a3b12f7', '4f291e4aa4bfd9fd43b6e37f2f382c03cc8e01d5d577f719354b76f3317ea43d'
R10_MANIFEST, R10_TEMPLATE = '134da01ef409aa50cb8a3861512f3b7a4c9b0996049d2c4b8cc2a050b70fa6b0', 'bdef42c9662ff672a778abe4946ff25aa9f1a5fe4f30012e078b40da5d8be6e6'
API_RECEIPT = json.loads((R10 / 'observed-image-receipt.json').read_text(encoding='utf-8'))
AGENT_RECEIPT = json.loads((R9 / 'observed-image-receipt.json').read_text(encoding='utf-8'))
assert API_RECEIPT['apiImage'] == R10_API and AGENT_RECEIPT['agentImage'] == R9_AGENT
REPLACED = ('app/agents/image.py', 'app/agents/image_composition.py', 'app/agents/visual_review.py', 'app/composition/render.py',
            'app/composition/zones.py', 'app/schemas/composition.py')
ADDED = ('app/agents/design_quality_review.py',)


def renamed(folder, name):
    t = (folder / name).read_text(encoding='utf-8').replace('\r\n', '\n')
    n = '9' if folder == R9 else '10'
    for a, b in ((f'creation-review{n}', 'creation-review12'), (f'CREATION_REVIEW{n}', 'CREATION_REVIEW12'), (f'creation-review-{n}', 'creation-review-12'),
                 (f'review{n}', 'review12'), (f'REVIEW{n}', 'REVIEW12'), (f'Review{n}', 'Review12')):
        t = t.replace(a, b)
    return t


def make(name, pairs, text):
    for a, b in pairs:
        assert text.count(a) == 1, (name, a[:140], text.count(a)); text = text.replace(a, b)
    DST.mkdir(exist_ok=True)
    (DST / name).write_text(text, encoding='utf-8', newline='\n')
    return text


def block(text, start, end):
    assert text.count(start) == 1 and text.count(end) >= 1, (start[:60], end[:60])
    i = text.index(start); j = text.index(end, i)
    return text[i:j]


NEW_AGENT_KEYS = ", 'multiCategoryProcesses': True, 'inkSeparation': True, 'designQualityContext': True}"
API_KEYS_TAIL = "deviationDelivery=True, userColoursKept=True, typesetText=True, designDirections=True, viewingHistory=True, multiCategoryProcesses=True,"

# ---- prepare-images.py ----
t = renamed(R9, 'prepare-images.py')
make('prepare-images.py', [
(t[:t.index('"""', 3) + 3], '''"""Seal the creation-review-12 release image build: the live API image plus the release commit's server tree, and the
live engine image plus six reviewed engine files and one added file (stage-2 multi-category processes and design
quality context). Local only: never connects to the host, builds or deploys.

API parent: the live creation-review-10 image (source 185e140a5, 586 server files, its own manifest cdc71545). The payload
is every server file that differs from 185e140a5 or is new; the in-image verifier then proves the whole server tree equals
the release commit. Engine parent: the live creation-review-9 image (source 72f56d825; the six replaced files hold that
text, observed on the host 2026-10-21). The build first proves the parent still holds them and not the added file, and
the release commit's engine app tree must differ from 72f56d825 in exactly these files.
"""'''),
(block(t, "API_PARENT = '", "ENGINE = "), f"""API_PARENT = '{R10_API}'
API_PARENT_COMMIT = '{R10_SRC}'
API_PARENT_SOURCE = '{R10_SOURCE}'
API_PARENT_SERVER_FILES = 586
AGENT_PARENT = '{R9_AGENT}'
AGENT_PARENT_COMMIT = '{R9_SRC}'
# Stage 2 (Codex, reviewed and fixed 2026-10-26): five more area processes, ink separation for keyed artwork, design quality
# context in the review. All six replaced files hold their 72f56d825 text in the live image (engine-parent reconciliation).
REPLACED = {REPLACED!r}
ADDED = {ADDED!r}
"""),
("FILENAME = 'creation-review12-images-20261020-v1.tar.gz'", "FILENAME = 'creation-review12-images-20261026-v1.tar.gz'"),
("HERE = 'ops/creation-review12-release-20261020/'", "HERE = 'ops/creation-review12-release-20261026/'"),
(block(t, "               '# 本步构建两个新镜像", "\n"),
 "               '# 本步构建两个新镜像（服务端 API 和 AI 引擎：多品类第 2 阶段，新增 UV 打印、热升华、丝网印刷、烫金、激光雕刻图案五种工艺，单色工艺的图案边缘自动整理成一种墨色；设计审核加入质量观察），并在离线容器里自检；'"),
], text=t)

# ---- build-images.py ----
t = renamed(R9, 'build-images.py')
make('build-images.py', [
(f"API_PARENT = '{R8_API}'\nAPI_PARENT_SOURCE = '{R8_SOURCE}'\nAGENT_PARENT = '{R8_AGENT}'\n",
 f"API_PARENT = '{R10_API}'\nAPI_PARENT_SOURCE = '{R10_SOURCE}'\nAGENT_PARENT = '{R9_AGENT}'\n"),
(f"BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review8-20261020-v1')\nRUNTIME_MANIFEST = '{R8_MANIFEST}'\nRUNTIME_TEMPLATE = '{R8_TEMPLATE}'\n",
 f"BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1')\nRUNTIME_MANIFEST = '{R10_MANIFEST}'\nRUNTIME_TEMPLATE = '{R10_TEMPLATE}'\n"),
(block(t, "# The live API image's own proof", 'CONFIG_KEYS = '),
 "# The live API image's own proof (creation-review-10, 2026-10-20 build receipt).\n"
 f"API_PARENT_PROOF = {API_RECEIPT['apiProof']!r}\n"
 "# The live engine image's own proof (creation-review-9, 2026-10-20 build receipt).\n"
 f"AGENT_PARENT_PROOF = {AGENT_RECEIPT['agentProof']!r}\n"
 "AGENT_PROOF_KEYS = " + repr({**{k: v for k, v in AGENT_RECEIPT['agentProof'].items() if k != 'sourceCommit'},
                                 'status': 'creation-review12-agent-source-verified', 'files': 7})[:-1] + NEW_AGENT_KEYS + "\n"),
("'/app/verify-review8-release-image.mjs'", "'/app/verify-review10-release-image.mjs'"),
("'/app/verify-creation-review8-agent.py'", "'/app/verify-creation-review9-agent.py'"),
("        deviationDelivery=True, userColoursKept=True, typesetText=True, smsAlertsEnabled=False,", "        " + API_KEYS_TAIL + " smsAlertsEnabled=False,"),
], text=t)

make('launch-template.py', [], text=renamed(R9, 'launch-template.py'))

# ---- verify-api-image.mjs (creation-review-10's checks plus stage 2) ----
t = renamed(R10, 'verify-api-image.mjs')
make('verify-api-image.mjs', [
("// The live creation-review-9 API image's own source manifest (its verify-review9-release-image.mjs pin).\nconst PARENT_SOURCE = '93b1f1ca95270501b1373a0deafaaf7c319071a055cd300d82d448f24fc4514a';",
 f"// The live creation-review-10 API image's own source manifest (its verify-review10-release-image.mjs pin).\nconst PARENT_SOURCE = '{R10_SOURCE}';"),
("  const bootstrap = verifyCheckoutBootstrap(new URL('.', import.meta.url));", '''  // What this release ships (stage 2): five more area processes. A process names its own finish, one-colour processes
  // allow one colour, a process the store no longer offers never becomes another one, and an unknown process is refused.
  const surface = { ...chest, processes: ['UV 打印', '烫金', '丝网印刷'] };
  const place = (process, brief) => zones.chooseComposition({ zones: zones.designZones([surface]), allowedProcesses: ['UV 打印', '烫金', '丝网印刷'],
    editableAttributes: [{ label: '图案位置', options: ['左胸'] }], attributes: { '定制·图案位置': '左胸', '定制·工艺': process }, brief, generationPrompt: '', productType: '手机壳' });
  const uv = place('UV 打印', { designElements: ['图案：山峰线条'] });
  const foil = place('烫金', { designElements: ['图案：山峰线条'], colors: ['金色'] });
  const foilTwo = place('烫金', { designElements: ['图案：山峰线条'], colors: ['金色', '红色'] });
  requireValue(uv.command?.process === 'UV 打印' && uv.command.artwork?.prompt.includes('UV') !== undefined && foil.command?.process === '烫金'
    && foilTwo.fallback === 'COLORS_EXCEED_PROCESS_LIMIT' && place('电脑刺绣', { designElements: ['图案：山峰线条'] }).fallback === 'PROCESS_NOT_ALLOWED'
    && zones.zoneGeometryIssue({ ...chest, processes: ['不存在的工艺'] }) === 'processes' && zones.zoneGeometryIssue(surface) === null
    && !styles.DESIGN_QUALITY_NEGATIVE.includes('彩虹渐变'), 'REVIEW_MULTICATEGORY_PROCESSES');
  const bootstrap = verifyCheckoutBootstrap(new URL('.', import.meta.url));'''),
("designDirections: true, viewingHistory: true,", "designDirections: true, viewingHistory: true, multiCategoryProcesses: true,"),
], text=t)

# ---- verify-agent-overlay.py ----
t = renamed(R9, 'verify-agent-overlay.py')
make('verify-agent-overlay.py', [
(t[:t.index('"""', 3) + 3], '''"""Build-time check of the creation-review-12 engine overlay. Runs inside the image, no network, no services.

`parent` proves the image is the live creation-review-9 engine before any file is replaced: each replaced file holds its
reviewed 72f56d825 text (LF or CRLF) and the added file does not exist yet. `successor` proves the shipped bytes, that the
engine modules import, every creation-review-9 behaviour still holds, and stage 2 (2026-10-26): five more area
processes, a keyed one-colour drawing is placed for foil and engraving with its rim snapped to one ink and its negative
space kept open, a second colour is still refused, and the review carries the design quality context. No model is called.
"""'''),
("    return True\n\n\ndef main(mode):", '''    # Stage 2 (2026-10-26).
    import types
    from app.agents.design_quality_review import design_quality_context
    from app.composition.render import artwork_palette, snap_to_palette
    from app.composition.zones import AREA_PROCESSES, SINGLE_COLOR_PROCESSES
    require({'UV 打印', '热升华', '丝网印刷', '烫金', '激光雕刻图案'} <= set(AREA_PROCESSES)
            and SINGLE_COLOR_PROCESSES == frozenset({'烫金', '激光雕刻图案'}), 'CREATION_REVIEW12_AREA_PROCESSES')
    def drawing(first, second):
        big = Image.new('RGB', (1600, 1600), 'white')
        ImageDraw.Draw(big).ellipse((160, 160, 1440, 1440), outline=first, width=120)
        ImageDraw.Draw(big).polygon([(800, 400), (1200, 1150), (400, 1150)], fill=second)
        return key_out(big.resize((400, 400), Image.LANCZOS), 'white')
    limits, white = types.SimpleNamespace(max_colors=2), (255, 255, 255)
    one = drawing((30, 30, 30), (30, 30, 30))
    palette = artwork_palette(one, limits, '烫金', ground=white)
    snapped = snap_to_palette(one, palette, white)
    require(len(palette) == 1 and len({p[:3] for p in snapped.getdata() if p[3]}) == 1
            and snapped.getpixel((round(snapped.width * 0.25), round(snapped.height * 0.3)))[3] == 0, 'CREATION_REVIEW12_INK_SEPARATION')
    try:
        artwork_palette(drawing((20, 40, 190), (190, 30, 30)), limits, '烫金', ground=white)
        second_refused = False
    except CompositionError as error:
        second_refused = error.code == 'ARTWORK_REQUIRES_SINGLE_COLOR'
    require(second_refused and len(artwork_palette(drawing((20, 40, 190), (190, 30, 30)), limits, '丝网印刷', ground=white)) == 2,
            'CREATION_REVIEW12_SECOND_COLOUR')
    require(callable(design_quality_context) and 'design_quality_context(brief, composition, composition_receipt)' in agent_source
            and 'snap_to_palette(art, palette, ground)' in inspect.getsource(image_composition._place_artwork), 'CREATION_REVIEW12_WIRING')
    return True


def main(mode):'''),
("    require(isinstance(FILES, dict) and len(FILES) == 13 and isinstance(SOURCE_COMMIT, str), 'CREATION_REVIEW12_AGENT_UNSEALED')",
 "    require(isinstance(FILES, dict) and len(FILES) == 7 and isinstance(SOURCE_COMMIT, str), 'CREATION_REVIEW12_AGENT_UNSEALED')"),
("reviewBeforeRender=True, cardThumbnails=True, deviationDelivery=True, typesetText=True, paidCalls=0, databaseWrites=0)))",
 "reviewBeforeRender=True, cardThumbnails=True, deviationDelivery=True, typesetText=True,\n"
 "                          multiCategoryProcesses=True, inkSeparation=True, designQualityContext=True, paidCalls=0, databaseWrites=0)))"),
], text=t)

# ---- test_images.py ----
t = renamed(R9, 'test_images.py')
make('test_images.py', [
("SEALED = [f'ops/creation-review12-release-20261020/{name}' for name in", "SEALED = [f'ops/creation-review12-release-20261026/{name}' for name in"),
("DELIVERABLE = ROOT / 'deliverables/creation-review12-release-20261020-images-v1'", "DELIVERABLE = ROOT / 'deliverables/creation-review12-release-20261026-images-v1'"),
("'/app/verify-review8-release-image.mjs'", "'/app/verify-review10-release-image.mjs'"),
("'/app/verify-creation-review8-agent.py'", "'/app/verify-creation-review9-agent.py'"),
("                    designStyles=True, deviationDelivery=True, userColoursKept=True, typesetText=True, smsAlertsEnabled=False,",
 "                    designStyles=True, " + API_KEYS_TAIL + " smsAlertsEnabled=False,"),
("""        self.assertEqual((self.api_scope['changed'], self.api_scope['added']),
                         (['server/context/design-zones.ts', 'server/engines/designer-guide-prompt.ts'], ['server/context/design-text.ts']))
        self.assertEqual(self.api_scope['serverFiles'], 581)  # 87f0f23f8 tree size plus the text typesetting rules.""",
 """        self.assertEqual((self.api_scope['changed'], self.api_scope['added']), (['server/context/design-styles.ts', 'server/context/design-zones.ts'], []))
        self.assertEqual(self.api_scope['serverFiles'], 586)  # Unchanged tree size: stage 2 only edits two server files."""),
("    def test_runtime_pins_are_the_live_creation_review8_runtime(self):", "    def test_runtime_pins_are_the_live_creation_review10_runtime(self):"),
("""        live = load('review8_derive', '../creation-review8-release-20261020/derive-runtime.py')
        observed = json.loads((ROOT / 'ops/creation-review8-release-20261020/observed-switch-live.json').read_text(encoding='utf-8'))['runtime']""",
 """        live = load('review10_derive', '../creation-review10-release-20261020/derive-runtime.py')
        observed = json.loads((ROOT / 'ops/creation-review10-release-20261020/observed-switch-live.json').read_text(encoding='utf-8'))['runtime']"""),
("""    \"\"\"Runs the sealed in-image verifier against the live engine source (87f0f23f8) and against the successor tree.\"\"\"""",
 """    \"\"\"Runs the sealed in-image verifier against the live engine source (72f56d825) and against the successor tree.\"\"\""""),
("""    \"\"\"The live engine source (87f0f23f8), or it plus the overlay.\"\"\"""", """    \"\"\"The live engine source (72f56d825), or it plus the overlay.\"\"\""""),
], text=t)
print('ok')
