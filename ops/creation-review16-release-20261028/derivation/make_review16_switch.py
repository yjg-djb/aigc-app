"""Derive the creation-review-16 switch, its tests and its runtime derivation from creation-review-15: the same shape
(new API image and a rebuilt management web; engine and edge routes kept), re-pointed at the live creation-review-15
runtime. Only explicit replacements; nothing is renamed blindly except this release's own names."""
from pathlib import Path
import shutil

OPS = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013\ops')
R15, DST = OPS / 'creation-review15-release-20261028', OPS / 'creation-review16-release-20261028'
R15_MANIFEST, R15_TEMPLATE = '9a4be167a0f319645df7def44e9e0eb4bc7c79d7bdf82527ec804b7fdd1fa844', 'c16a481d278e2e76578d49e1caed72e77729150401e983ef72064528b7e36c3f'
R14_MANIFEST, R14_TEMPLATE = '87aa59c2680ae01378c4ebe83d8239ead8477c212d3e866d22712927cc6add1d', '9aff962376dcd5793b3bafce6dd44d89b76c52b14f0d4e1cfb1ab0f3854b675b'
R14_API, R15_API = 'sha256:19d4edd406b8e84090b73a4d170d851ff52e42181e24ebe3946c093d8bd8ffe0', 'sha256:401f94070d01b25020d9aa0978b7f7aab1e6a6017fc617bf0f3fff9f44b3f320'
R14_WEB, R15_WEB = 'dac72909c0ba8c0ef02ab10b6d7c67766144ead53dfe7e972d06caf483d6398d', '5c6b892c5a44f1ad20c48487d56bc3b8ae6443f33345e6b56f1a732c9cbf95f6'
R15_ARCHIVE, R16_ARCHIVE = '4cff17d74a6ce3684c1eb91457447d336bedc5978631f70bf7ce1996f71de7d2', '3675acfb38e976941ec3cf751ef2d59716f28a35f4e1c123557d3760820e0f20'
R15_IMAGE_SOURCE, R16_IMAGE_SOURCE = '6739a2d968bc8355b06be4f2420efaf38a82ef4d', '18a3ccf1ebe003a36b040a995a030273dd9d3fa5'


def renamed(name):
    t = (R15 / name).read_text(encoding='utf-8').replace('\r\n', '\n')
    for a, b in (('creation-review15-release-20261028', 'creation-review16-release-20261028'), ('creation-review15-images-20261028', 'creation-review16-images-20261028'),
                 ('creation-review15-switch-20261028', 'creation-review16-switch-20261028'),
                 ('creation-review15', 'creation-review16'), ('CREATION_REVIEW15', 'CREATION_REVIEW16'), ('creation-review-15', 'creation-review-16'),
                 ('review15', 'review16'), ('REVIEW15', 'REVIEW16')):
        t = t.replace(a, b)
    return t


def make(name, pairs, text=None):
    t = renamed(name) if text is None else text
    for a, b in pairs:
        assert t.count(a) == 1, (name, a[:140], t.count(a)); t = t.replace(a, b)
    (DST / name).write_text(t, encoding='utf-8', newline='\n')
    return t


def block(text, start, end):
    assert text.count(start) == 1 and text.count(end) >= 1, (start[:60], end[:60])
    i = text.index(start); j = text.index(end, i)
    return text[i:j]


# ---------------- derive-runtime.py ----------------
t = renamed('derive-runtime.py')
make('derive-runtime.py', [
(t[:t.index('"""', 3) + 3], '''"""Pure creation-review-16 runtime derivation from the live creation-review-15 runtime.

Changes exactly: the API image in the template (the engine image stays), the management web bundle (served contract,
built from one committed source: the platform back office), the edge's pinned web manifest and the template's edge
launcher pin, the start validator's mounted web pins, the release root, the template binding and the relocation of
runtime paths. The edge's routes (including creation-review-13's model-card policy), the migration ledger, credentials,
the API environment (including VIEWING_HISTORY_ENABLED) and every other service are unchanged.
"""'''),
("BEFORE = '/srv/ido-mobile-candidate-v1/creation-review14-20261028-v1'\nAFTER = '/srv/ido-mobile-candidate-v1/creation-review16-20261028-v1'",
 "BEFORE = '/srv/ido-mobile-candidate-v1/creation-review15-20261028-v1'\nAFTER = '/srv/ido-mobile-candidate-v1/creation-review16-20261028-v1'"),
(f"PARENT = '{R14_MANIFEST}'\nOLD_TEMPLATE = '{R14_TEMPLATE}'\nOLD_IMAGE = '{R14_API}'", f"PARENT = '{R15_MANIFEST}'\nOLD_TEMPLATE = '{R15_TEMPLATE}'\nOLD_IMAGE = '{R15_API}'"),
(f"IMAGE = '{R15_API}'  # observed creation-review-16 build receipt 2026-10-28", "IMAGE = None  # The observed creation-review-16 build receipt's API image; set once the image is built."),
(f"IMAGE_SOURCE = '{R15_IMAGE_SOURCE}'", f"IMAGE_SOURCE = '{R16_IMAGE_SOURCE}'"),
(f"OLD_WEB = '{R14_WEB}'  # Live served web (creation-review-12, kept by 13 and 14).", f"OLD_WEB = '{R15_WEB}'  # Live served web (creation-review-15)."),
("    require(parent['creationReview14Release']['image'] == OLD_IMAGE and parent['creationReview14Release']['agentImage'] == OLD_AGENT_IMAGE\n            and parent['creationReview14Release']['servedWebManifestSha256'] == OLD_WEB, 'REVIEW_PARENT_IMAGE_CHANGED')\n    manifest['creationReview15Release']",
 "    require(parent['creationReview15Release']['image'] == OLD_IMAGE and parent['creationReview15Release']['agentImage'] == OLD_AGENT_IMAGE\n            and parent['creationReview15Release']['servedWebManifestSha256'] == OLD_WEB, 'REVIEW_PARENT_IMAGE_CHANGED')\n    manifest['creationReview16Release']"),
("storeBackOffice=True, afterSaleReasonFilter=True, schemaChanges=0", "platformBackOffice=True, schemaChanges=0"),
])

REVIEW15_COMPLETE = f"""# Exactly creation-review-15 switch.py complete_record('after'), as written on the host 2026-10-28.
PREVIOUS_COMPLETE = dict(runtime='after', manifestSha256='{R15_MANIFEST}',
    servicesHealthy=True, admissionOpen=True, managementDomainFixLive=True, managementConsoleUxLive=True, mainlineLive=True,
    mainlineWebLive=True, mainlineAiLive=True, compositionLive=True, photosFixLive=True, creationReviewLive=True,
    creationReview3Live=True, creationReview4Live=True, creationReview5Live=True, creationReview6Live=True,
    creationReview7Live=True, creationReview8Live=True, creationReview9Live=True, creationReview10Live=True,
    creationReview12Live=True, creationReview13Live=True, creationReview14Live=True, creationReview15Live=True,
    viewingHistoryLive=True, retentionOwner='creation-review15', schemaChanges=0, automaticDatabaseRestore=False,
    mobileBuilds=0, paymentTested=False)"""

# ---------------- switch.py ----------------
t = renamed('switch.py')
make('switch.py', [
(block(t, '"""One service switch:', 'import json'), '''"""One service switch: live creation-review-15 runtime -> creation-review-16 runtime (new API image and the rebuilt
management web: the platform back office; engine and edge routes unchanged, the edge only pins the new web).

Uses the pinned owner/unit/state-transition algorithms of the 2026-10-08 feed switch, as the 2026-10-14
management-link, management-ux and mainline switches did.
No schema or migration-ledger change, database restore, payment or mobile build; the image was built and proven beforehand.
The viewing-history side table installed by creation-review-10 must be present with its exact catalog. Encrypted
backup with isolated restore rehearsal precedes any stop. Failure restores the old runtime once.
"""
'''),
("PREVIOUS = 'creation-review14-switch-20261028-v1'", "PREVIOUS = 'creation-review15-switch-20261028-v1'"),
(block(t, "# Exactly creation-review-14 switch.py complete_record('after')", "\n\n\ndef require("), REVIEW15_COMPLETE),
("                creationReview12Live=True, creationReview13Live=True, creationReview14Live=True, creationReview15Live=(key == 'after'),\n"
 "                viewingHistoryLive=True, retentionOwner='creation-review16' if key == 'after' else 'creation-review14',",
 "                creationReview12Live=True, creationReview13Live=True, creationReview14Live=True, creationReview15Live=True,\n"
 "                creationReview16Live=(key == 'after'), viewingHistoryLive=True,\n"
 "                retentionOwner='creation-review16' if key == 'after' else 'creation-review15',"),
("storeBackOffice=True, afterSaleReasonFilter=True,\n", "storeBackOffice=True, afterSaleReasonFilter=True, platformBackOffice=True,\n"),
])

# ---------------- database.py, retention.py, viewing-history files ----------------
make('database.py', [])
for name in ('viewing-history-install.sql', 'viewing-history-catalog.sql', 'viewing-history-catalog.json'):
    shutil.copyfile(R15 / name, DST / name)
make('retention.py', [
('''"""Hand the daily retention (recommendation sessions 30 days, viewing history 90 days) from the creation-review-14
runtime to this runtime.

The creation-review-14 timer only prunes while that runtime is live, so after a switch it must be replaced,
never left silently failing. Rollback disables ours and re-enables the verified creation-review-14 timer.''',
 '''"""Hand the daily retention (recommendation sessions 30 days, viewing history 90 days) from the creation-review-15
runtime to this runtime.

The creation-review-15 timer only prunes while that runtime is live, so after a switch it must be replaced,
never left silently failing. Rollback disables ours and re-enables the verified creation-review-15 timer.'''),
("PREVIOUS = 'ido-creation-review14-retention-' + ID", "PREVIOUS = 'ido-creation-review15-retention-' + ID"),
("""    # Exactly the units the 2026-10-28 creation-review-14 switch installed (ops/creation-review14-release-20261028/retention.py own()).
    # Its maintenance.py (that switch's sealed run.py) is checked by mode only, as for the earlier timers.
    runner = host.previous_folder/'maintenance.py'
    service, timer = units(PREVIOUS, 'IDO recommendation session and viewing history retention (creation-review-14 runtime)', runner, 'prune-creation-review14', host.C.PRIVATE)""",
 """    # Exactly the units the 2026-10-28 creation-review-15 switch installed (ops/creation-review15-release-20261028/retention.py own()).
    # Its maintenance.py (that switch's sealed run.py) is checked by mode only, as for the earlier timers.
    runner = host.previous_folder/'maintenance.py'
    service, timer = units(PREVIOUS, 'IDO recommendation session and viewing history retention (creation-review-15 runtime)', runner, 'prune-creation-review15', host.C.PRIVATE)"""),
])

# ---------------- run-template.py ----------------
t = renamed('run-template.py')
make('run-template.py', [
("            (B.API_PARENT, 'node', ['/app/verify-review14-release-image.mjs', B.API_PARENT_SOURCE], B.API_PARENT_PROOF),",
 "            (B.API_PARENT, 'node', ['/app/verify-review15-release-image.mjs', B.API_PARENT_SOURCE], B.API_PARENT_PROOF),"),
], text=t)

# ---------------- prepare-switch.py ----------------
t = renamed('prepare-switch.py')
make('prepare-switch.py', [
(t[:t.index('"""', 3) + 3], '''"""Export the sealed creation-review-16 switch from committed tools, the digest-pinned live creation-review-15 runtime,
the observed creation-review-16 image build receipt and a management web built from one committed source.

Shared algorithms come byte-for-byte from the 2026-10-08 feed switch controller commit, which ran on this host
(feed 2026-10-08 through creation-review-15 2026-10-28). The new API image is proven by its build receipt and the sealed
image archive inputs; the engine image is unchanged and re-proven by its own creation-review-12 proof; the web by its
built manifest, whose source must hold the image's server and engine code.
"""'''),
(f"IMAGE_ARCHIVE_SHA = '{R15_ARCHIVE}'", f"IMAGE_ARCHIVE_SHA = '{R16_ARCHIVE}'"),
("storeLogoUploads=True, afterSaleReasonFilter=True, smsAlertsEnabled=False,", "storeLogoUploads=True, afterSaleReasonFilter=True, platformBackOffice=True, smsAlertsEnabled=False,"),
(block(t, "            '只读预检：", "'),\n"), "            '只读预检：核对新的 API 镜像、新管理网页、构建回执、运行目录、进度锁和上一次（10-28 creation-review-15）切换记录；不写文件、不停服务、不改数据库。"),
(block(t, "            '会关闭入口", "'),\n"), "            '会关闭入口、加密备份并在隔离容器验证恢复，再切换到新的 API 和管理后台网页（平台后台：看板今日数据和待办、按 IDO 号查用户、订单号搜索、任务显示用户和商品、作品审核、举报筛选、品牌与 IP 授权、商品缩略图）；AI 引擎和入口路由不变；失败自动恢复旧服务；不改数据库结构，不调用付费模型，不构建 APP。"),
], text=t)

# ---------------- test_switch.py ----------------
t = renamed('test_switch.py')
make('test_switch.py', [
(t[:t.index('"""', 3) + 3], '''"""Fixture tests for the creation-review-16 switch (new API image and rebuilt management web; engine and edge routes
unchanged). Never run on the deployment host.

LIVE_RUNTIME points at a verified local copy of the live creation-review-15 runtime (sensitive; never committed), rebuilt
byte-for-byte from the creation-review-14 runtime copy (PREVIOUS_RUNTIME) and the creation-review-15 web (PREVIOUS_WEB)
with the creation-review-15 derivation. BUILT_WEB is the management web built locally from the committed web source.
Root/Linux tests require a disposable container.
"""'''),
("""LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.claude-tmp/live-runtime-review14'))
FEED = Path(os.environ.get('PREVIOUS_RUNTIME', ROOT/'.claude-tmp/live-runtime-review13'))
BUILT_WEB = Path(os.environ.get('BUILT_WEB', ROOT/'.claude-tmp/review16-web-built'))
V2 = ROOT/'ops/creation-review14-release-20261028'  # The previous (creation-review-14) switch tools.""",
 """LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.claude-tmp/live-runtime-review15'))
FEED = Path(os.environ.get('PREVIOUS_RUNTIME', ROOT/'.claude-tmp/live-runtime-review14'))
PREVIOUS_WEB = Path(os.environ.get('PREVIOUS_WEB', ROOT/'.claude-tmp/review15-web-built'))
BUILT_WEB = Path(os.environ.get('BUILT_WEB', ROOT/'.claude-tmp/review16-web-built'))
V2 = ROOT/'ops/creation-review15-release-20261028'  # The previous (creation-review-15) switch tools."""),
("keep = ('mainline', 'mainlineWeb', 'mainlineAi', 'compositionRelease', 'photosFixRelease', 'creationReviewRelease', 'creationReview3Release', 'creationReview4Release', 'creationReview5Release', 'creationReview6Release', 'creationReview7Release', 'creationReview8Release', 'creationReview9Release', 'creationReview10Release', 'creationReview12Release', 'creationReview13Release', 'creationReview14Release', 'apiSourceCommit')",
 "keep = ('mainline', 'mainlineWeb', 'mainlineAi', 'compositionRelease', 'photosFixRelease', 'creationReviewRelease', 'creationReview3Release', 'creationReview4Release', 'creationReview5Release', 'creationReview6Release', 'creationReview7Release', 'creationReview8Release', 'creationReview9Release', 'creationReview10Release', 'creationReview12Release', 'creationReview13Release', 'creationReview14Release', 'creationReview15Release', 'apiSourceCommit')"),
(block(t, "    def test_previous_complete_record_is_exactly_what_the_creation_review14_switch_wrote(self):", "        observed = json.loads((V2/'observed-switch-live.json')"),
 """    def test_previous_complete_record_is_exactly_what_the_creation_review15_switch_wrote(self):
        LD = load(V2/'derive-runtime.py', 'review_derive_fixture')
        LS = load(V2/'switch.py', 'review_switch_fixture')
        feed = {n: (FEED/n).read_bytes() for n in ['ai-deployment-manifest.json', *json.loads((FEED/'ai-deployment-manifest.json').read_bytes())['files']]}
        built = json.loads((PREVIOUS_WEB/'management-web-manifest.json').read_bytes())
        previous_web = {n: (PREVIOUS_WEB/n).read_bytes() for n in ['management-web-manifest.json', *[row['path'] for row in built['files']]]}
        LD.WEB, LD.WEB_SOURCE, LD.WEB_FILES, LD.SOURCE = LD.sha(previous_web['management-web-manifest.json']), built['sourceManifestSha256'], len(built['files']), built['sourceCommits']['baseline']
        link_expected = LD.derive(feed.__getitem__, previous_web.__getitem__)
        self.assertEqual(link_expected, old)  # The local copy is exactly the live creation-review-15 runtime.
"""),
("""        # Install the previous timer exactly as the 2026-10-28 creation-review-14 switch did.
        F = load(V2/'retention.py', 'review14_retention_fixture'); F.ROOT = R.ROOT; F.ENTRY = b'creation-review14 run.py'""",
 """        # Install the previous timer exactly as the 2026-10-28 creation-review-15 switch did.
        F = load(V2/'retention.py', 'review15_retention_fixture'); F.ROOT = R.ROOT; F.ENTRY = b'creation-review15 run.py'"""),
("    def test_previous_units_match_the_creation_review14_switch_byte_for_byte(self):", "    def test_previous_units_match_the_creation_review15_switch_byte_for_byte(self):"),
("self.assertEqual((result['orderListBuckets'], result['variantNames'], result['avatarMaterials'], result['storeBackOffice'], result['afterSaleReasonFilter']), (True, True, True, True, True))",
 "self.assertEqual((result['orderListBuckets'], result['variantNames'], result['avatarMaterials'], result['storeBackOffice'], result['afterSaleReasonFilter'], result['platformBackOffice']), (True, True, True, True, True, True))"),
("self.assertEqual(complete['retentionOwner'], 'creation-review16'); self.assertIs(complete['creationReview15Live'], True); self.assertIs(complete['creationReview14Live'], True)",
 "self.assertEqual(complete['retentionOwner'], 'creation-review16'); self.assertIs(complete['creationReview16Live'], True); self.assertIs(complete['creationReview15Live'], True); self.assertIs(complete['creationReview14Live'], True)"),
("class ActualCreationReview15Tests(unittest.TestCase):", "class ActualCreationReview16Tests(unittest.TestCase):"),
("        release = manifest['creationReview15Release']", "        release = manifest['creationReview16Release']"),
], text=t)
print('ok')
