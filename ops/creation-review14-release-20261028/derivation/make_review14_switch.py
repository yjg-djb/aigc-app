"""Derive the creation-review-14 switch and its tests from the creation-review-13 switch: only the API image changes
(engine, web and edge kept). derive-runtime.py is written by hand beside this script."""
from pathlib import Path
import shutil

OPS = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013\ops')
R13, DST = OPS / 'creation-review13-release-20261027', OPS / 'creation-review14-release-20261028'
R13_MANIFEST = 'd0c83e428a8a361495111c9eda6e50a7cbf4348ca9b200ab3edf02678e5c3cc0'
R13_ARCHIVE = 'c976045d178de85bfcccfdc0f5e8cd41029c52ace79a04e99cd406b85c17baa8'
R14_ARCHIVE = '0169ecba49a0294547097c2061ed2f32eb2485cef5915021f82e419273cceeed'  # creation-review14-images-20261028-v1 archiveSha256


def renamed(name):
    t = (R13 / name).read_text(encoding='utf-8').replace('\r\n', '\n')
    for a, b in (('creation-review13-release-20261027', 'creation-review14-release-20261028'), ('creation-review13-images-20261027', 'creation-review14-images-20261028'),
                 ('creation-review13-switch-20261027', 'creation-review14-switch-20261028'),
                 ('creation-review13', 'creation-review14'), ('CREATION_REVIEW13', 'CREATION_REVIEW14'), ('creation-review-13', 'creation-review-14'),
                 ('review13', 'review14'), ('REVIEW13', 'REVIEW14')):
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


REVIEW13_COMPLETE = f"""# Exactly creation-review-13 switch.py complete_record('after'), as written on the host 2026-10-27.
PREVIOUS_COMPLETE = dict(runtime='after', manifestSha256='{R13_MANIFEST}',
    servicesHealthy=True, admissionOpen=True, managementDomainFixLive=True, managementConsoleUxLive=True, mainlineLive=True,
    mainlineWebLive=True, mainlineAiLive=True, compositionLive=True, photosFixLive=True, creationReviewLive=True,
    creationReview3Live=True, creationReview4Live=True, creationReview5Live=True, creationReview6Live=True,
    creationReview7Live=True, creationReview8Live=True, creationReview9Live=True, creationReview10Live=True,
    creationReview12Live=True, creationReview13Live=True, viewingHistoryLive=True, retentionOwner='creation-review13', schemaChanges=0,
    automaticDatabaseRestore=False, mobileBuilds=0, paymentTested=False)"""

# ---------------- switch.py ----------------
t = renamed('switch.py')
make('switch.py', [
(block(t, '"""One service switch:', 'import json'), '''"""One service switch: live creation-review-13 runtime -> creation-review-14 runtime (new API image only: variant names,
buyer order buckets / keyword / counts, album avatars; engine, management web and edge unchanged).

Uses the pinned owner/unit/state-transition algorithms of the 2026-10-08 feed switch, as the 2026-10-14
management-link, management-ux and mainline switches did.
No schema or migration-ledger change, database restore, payment or mobile build; the image was built and proven beforehand.
The viewing-history side table installed by creation-review-10 must be present with its exact catalog. Encrypted
backup with isolated restore rehearsal precedes any stop. Failure restores the old runtime once.
"""
'''),
("PREVIOUS = 'creation-review12-switch-20261026-v1'", "PREVIOUS = 'creation-review13-switch-20261027-v1'"),
(block(t, "# Exactly creation-review-12 switch.py complete_record('after')", "\n\n\ndef require("), REVIEW13_COMPLETE),
("imageSourceCommit=D.IMAGE_SOURCE, webChanged=False, edgeRoutesChanged=True,", "imageSourceCommit=D.IMAGE_SOURCE, webChanged=False, edgeRoutesChanged=False,"),
("                creationReview12Live=True, creationReview13Live=(key == 'after'), viewingHistoryLive=True,\n"
 "                retentionOwner='creation-review14' if key == 'after' else 'creation-review12',",
 "                creationReview12Live=True, creationReview13Live=True, creationReview14Live=(key == 'after'), viewingHistoryLive=True,\n"
 "                retentionOwner='creation-review14' if key == 'after' else 'creation-review13',"),
("                    presentationStores=True, edgeModelCardImagePolicy=True, edgeRoutesChanged=True,",
 "                    presentationStores=True, edgeModelCardImagePolicy=True, edgeRoutesChanged=False,\n"
 "                    orderListBuckets=True, variantNames=True, avatarMaterials=True,"),
])

# ---------------- database.py, retention.py, viewing-history files ----------------
make('database.py', [])
for name in ('viewing-history-install.sql', 'viewing-history-catalog.sql', 'viewing-history-catalog.json'):
    shutil.copyfile(R13 / name, DST / name)
make('retention.py', [
('''"""Hand the daily retention (recommendation sessions 30 days, viewing history 90 days) from the creation-review-12
runtime to this runtime.

The creation-review-12 timer only prunes while that runtime is live, so after a switch it must be replaced,
never left silently failing. Rollback disables ours and re-enables the verified creation-review-12 timer.''',
 '''"""Hand the daily retention (recommendation sessions 30 days, viewing history 90 days) from the creation-review-13
runtime to this runtime.

The creation-review-13 timer only prunes while that runtime is live, so after a switch it must be replaced,
never left silently failing. Rollback disables ours and re-enables the verified creation-review-13 timer.'''),
("PREVIOUS = 'ido-creation-review12-retention-' + ID", "PREVIOUS = 'ido-creation-review13-retention-' + ID"),
("""    # Exactly the units the 2026-10-26 creation-review-12 switch installed (ops/creation-review12-release-20261026/retention.py own()).
    # Its maintenance.py (that switch's sealed run.py) is checked by mode only, as for the creation-review-10 timer.
    runner = host.previous_folder/'maintenance.py'
    service, timer = units(PREVIOUS, 'IDO recommendation session and viewing history retention (creation-review-12 runtime)', runner, 'prune-creation-review12', host.C.PRIVATE)""",
 """    # Exactly the units the 2026-10-27 creation-review-13 switch installed (ops/creation-review13-release-20261027/retention.py own()).
    # Its maintenance.py (that switch's sealed run.py) is checked by mode only, as for the earlier timers.
    runner = host.previous_folder/'maintenance.py'
    service, timer = units(PREVIOUS, 'IDO recommendation session and viewing history retention (creation-review-13 runtime)', runner, 'prune-creation-review13', host.C.PRIVATE)"""),
])

# ---------------- run-template.py ----------------
t = renamed('run-template.py')
make('run-template.py', [
(t[:t.index('\n')], '"""Sealed creation-review-14 service-switch entry (new API image; engine, web and edge unchanged). Export inserts authenticated public code."""'),
("            (B.API_PARENT, 'node', ['/app/verify-review12-release-image.mjs', B.API_PARENT_SOURCE], B.API_PARENT_PROOF),",
 "            (B.API_PARENT, 'node', ['/app/verify-review13-release-image.mjs', B.API_PARENT_SOURCE], B.API_PARENT_PROOF),"),
], text=t)

# ---------------- prepare-switch.py ----------------
t = renamed('prepare-switch.py')
assert R14_ARCHIVE, 'set R14_ARCHIVE'
make('prepare-switch.py', [
(t[:t.index('"""', 3) + 3], '''"""Export the sealed creation-review-14 switch from committed tools, the digest-pinned live creation-review-13 runtime and
the observed creation-review-14 image build receipt. No web: the live management web is kept byte-for-byte.

Shared algorithms come byte-for-byte from the 2026-10-08 feed switch controller commit, which ran on this host
(feed 2026-10-08 through creation-review-13 2026-10-27). The new API image is proven by its build receipt and the sealed
image archive inputs; the engine image is unchanged and re-proven by its own creation-review-12 proof.
"""'''),
(f"IMAGE_ARCHIVE_SHA = '{R13_ARCHIVE}'", f"IMAGE_ARCHIVE_SHA = '{R14_ARCHIVE}'"),
("multiCategoryProcesses=True, presentationStores=True, smsAlertsEnabled=False,",
 "multiCategoryProcesses=True, presentationStores=True, orderListBuckets=True, variantNames=True, avatarMaterials=True, smsAlertsEnabled=False,"),
(block(t, "            '只读预检：", "'),\n"), "            '只读预检：核对新的 API 镜像、构建回执、运行目录、进度锁和上一次（10-27 creation-review-13）切换记录；不写文件、不停服务、不改数据库。"),
(block(t, "            '会关闭入口", "'),\n"), "            '会关闭入口、加密备份并在隔离容器验证恢复，再切换到新的 API（购物车和订单显示规格名称；我的订单按状态筛选、搜索并显示数量；相册头像可公开显示）；AI 引擎、商家后台和入口不变；失败自动恢复旧服务；不改数据库结构，不调用付费模型，不构建 APP。"),
], text=t)

# ---------------- test_switch.py ----------------
t = renamed('test_switch.py')
make('test_switch.py', [
(t[:t.index('"""', 3) + 3], '''"""Fixture tests for the creation-review-14 switch (new API image; engine, web and edge unchanged). Never run on the
deployment host.

LIVE_RUNTIME points at a verified local copy of the live creation-review-13 runtime (sensitive; never committed), rebuilt
byte-for-byte from the creation-review-12 runtime copy (PREVIOUS_RUNTIME) with the creation-review-13 derivation.
Root/Linux tests require a disposable container.
"""'''),
("""LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.claude-tmp/live-runtime-review12'))
FEED = Path(os.environ.get('PREVIOUS_RUNTIME', ROOT/'.claude-tmp/live-runtime-review10'))
PREVIOUS_WEB = Path(os.environ.get('PREVIOUS_WEB', ROOT/'.claude-tmp/review12-web-built'))
V2 = ROOT/'ops/creation-review12-release-20261026'  # The previous (creation-review-12) switch tools.""",
 """LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.claude-tmp/live-runtime-review13'))
FEED = Path(os.environ.get('PREVIOUS_RUNTIME', ROOT/'.claude-tmp/live-runtime-review12'))
V2 = ROOT/'ops/creation-review13-release-20261027'  # The previous (creation-review-13) switch tools."""),
(block(t, "    def test_changes_only_the_api_image_one_edge_route_and_relocation(self):", "    def test_every_changed_parent_file_is_rejected(self):"),
 """    def test_changes_only_the_api_image_and_relocation(self):
        semantic = sorted(n for n in expected if n in old and n != 'ai-deployment-manifest.json'
                          and expected[n].replace(D.AFTER.encode(), D.BEFORE.encode()) != old[n])
        self.assertEqual(semantic, ['runtime/linux-release.py', 'runtime/linux-runtime-template.json', 'runtime/linux-runtime.py'])
        self.assertEqual(set(expected), set(old))
        self.assertEqual({n: b for n, b in expected.items() if n.startswith('management-web/')}, {n: b for n, b in old.items() if n.startswith('management-web/')})
        edge = 'release/'+D.ID+'/remote-edge.mjs'
        self.assertEqual(expected[edge], old[edge]); self.assertEqual(expected[edge].count(D.CARD_ROUTE), 1)  # creation-review-13's edge, byte-equal.
        before = json.loads(old['runtime/linux-runtime-template.json'])
        after = json.loads(expected['runtime/linux-runtime-template.json'].replace(D.AFTER.encode(), D.BEFORE.encode()))
        self.assertEqual((before['compose']['services']['api']['image'], before['compose']['services']['agent']['image']), (D.OLD_IMAGE, D.OLD_AGENT_IMAGE))
        self.assertEqual((after['compose']['services']['api']['image'], after['compose']['services']['agent']['image']), (D.IMAGE, D.OLD_AGENT_IMAGE))
        self.assertEqual(after['compose']['services']['api']['environment']['VIEWING_HISTORY_ENABLED'], 'true')
        after['compose']['services']['api']['image'] = D.OLD_IMAGE
        self.assertEqual(after, before)  # Only the API image identity changes; launchers, environment, mounts and limits are equal.
        manifest = json.loads(expected['ai-deployment-manifest.json'])
        parent = json.loads(old['ai-deployment-manifest.json'])
        keep = ('mainline', 'mainlineWeb', 'mainlineAi', 'compositionRelease', 'photosFixRelease', 'creationReviewRelease', 'creationReview3Release', 'creationReview4Release', 'creationReview5Release', 'creationReview6Release', 'creationReview7Release', 'creationReview8Release', 'creationReview9Release', 'creationReview10Release', 'creationReview12Release', 'creationReview13Release', 'apiSourceCommit')
        self.assertEqual({k: manifest[k] for k in keep}, {k: parent[k] for k in keep})
        release = manifest['creationReview14Release']
        self.assertEqual((release['image'], release['agentImage'], release['imageSourceCommit'], release['schemaChanges'], release['webChanged'], release['edgeRoutesChanged']),
                         (D.IMAGE, D.OLD_AGENT_IMAGE, D.IMAGE_SOURCE, 0, False, False))
        self.assertEqual(D.AGENT_IMAGE, D.OLD_AGENT_IMAGE)

    def test_an_unset_image_or_a_changed_edge_is_refused(self):
        image = D.IMAGE
        try:
            D.IMAGE = None
            with self.assertRaisesRegex(ValueError, 'REVIEW_IMAGE_UNSET'): D.derive(old.__getitem__)
        finally: D.IMAGE = image
        name = 'release/'+D.ID+'/remote-edge.mjs'
        changed = dict(old); changed[name] = old[name].replace(D.CARD_ROUTE, rb'system-models\\/[a-f0-9-]{36}\\/content|')
        manifest = json.loads(old['ai-deployment-manifest.json']); manifest['files'][name] = D.pin(changed[name])
        changed['ai-deployment-manifest.json'] = D.canonical(manifest)
        with patch.object(D, 'PARENT', D.sha(changed['ai-deployment-manifest.json'])), self.assertRaises(ValueError):
            D.derive(changed.__getitem__)

"""),
(block(t, "    def test_previous_complete_record_is_exactly_what_the_creation_review12_switch_wrote(self):", "        observed = json.loads((V2/'observed-switch-live.json')"),
 """    def test_previous_complete_record_is_exactly_what_the_creation_review13_switch_wrote(self):
        LD = load(V2/'derive-runtime.py', 'review_derive_fixture')
        LS = load(V2/'switch.py', 'review_switch_fixture')
        feed = {n: (FEED/n).read_bytes() for n in ['ai-deployment-manifest.json', *json.loads((FEED/'ai-deployment-manifest.json').read_bytes())['files']]}
        link_expected = LD.derive(feed.__getitem__)
        self.assertEqual(link_expected, old)  # The local copy is exactly the live creation-review-13 runtime.
"""),
("""        # Install the previous timer exactly as the 2026-10-26 creation-review-12 switch did.
        F = load(V2/'retention.py', 'review12_retention_fixture'); F.ROOT = R.ROOT; F.ENTRY = b'creation-review12 run.py'""",
 """        # Install the previous timer exactly as the 2026-10-27 creation-review-13 switch did.
        F = load(V2/'retention.py', 'review13_retention_fixture'); F.ROOT = R.ROOT; F.ENTRY = b'creation-review13 run.py'"""),
("    def test_previous_units_match_the_creation_review12_switch_byte_for_byte(self):", "    def test_previous_units_match_the_creation_review13_switch_byte_for_byte(self):"),
("""                         ('creation-review14-service-live', D.IMAGE, D.OLD_AGENT_IMAGE, True, True, False))
        self.assertEqual((result['agentChanged'], result['edgeRoutesChanged'], result['edgeModelCardImagePolicy']), (False, True, True))""",
 """                         ('creation-review14-service-live', D.IMAGE, D.OLD_AGENT_IMAGE, True, True, False))
        self.assertEqual((result['agentChanged'], result['edgeRoutesChanged'], result['edgeModelCardImagePolicy']), (False, False, True))
        self.assertEqual((result['orderListBuckets'], result['variantNames'], result['avatarMaterials']), (True, True, True))"""),
("self.assertIs(complete['creationReview13Live'], True); self.assertIs(complete['creationReview12Live'], True)",
 "self.assertIs(complete['creationReview14Live'], True); self.assertIs(complete['creationReview13Live'], True); self.assertIs(complete['creationReview12Live'], True)"),
], text=t)
print('ok')
