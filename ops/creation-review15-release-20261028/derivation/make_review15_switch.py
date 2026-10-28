"""Derive the creation-review-15 switch and its tests from the creation-review-14 switch: the API image changes and the
management web is rebuilt (engine and edge routes kept). The web handling is creation-review-12's (the last release that
replaced the web), re-applied to the creation-review-14 tools. derive-runtime.py is written by hand beside this script."""
from pathlib import Path
import shutil

OPS = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013\ops')
R14, DST = OPS / 'creation-review14-release-20261028', OPS / 'creation-review15-release-20261028'
R14_MANIFEST = '87aa59c2680ae01378c4ebe83d8239ead8477c212d3e866d22712927cc6add1d'
R14_ARCHIVE = '0169ecba49a0294547097c2061ed2f32eb2485cef5915021f82e419273cceeed'
R15_ARCHIVE = '4cff17d74a6ce3684c1eb91457447d336bedc5978631f70bf7ce1996f71de7d2'  # creation-review15-images-20261028-v1 archiveSha256


def renamed(name):
    t = (R14 / name).read_text(encoding='utf-8').replace('\r\n', '\n')
    for a, b in (('creation-review14-release-20261028', 'creation-review15-release-20261028'), ('creation-review14-images-20261028', 'creation-review15-images-20261028'),
                 ('creation-review14-switch-20261028', 'creation-review15-switch-20261028'),
                 ('creation-review14', 'creation-review15'), ('CREATION_REVIEW14', 'CREATION_REVIEW15'), ('creation-review-14', 'creation-review-15'),
                 ('review14', 'review15'), ('REVIEW14', 'REVIEW15')):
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


REVIEW14_COMPLETE = f"""# Exactly creation-review-14 switch.py complete_record('after'), as written on the host 2026-10-28.
PREVIOUS_COMPLETE = dict(runtime='after', manifestSha256='{R14_MANIFEST}',
    servicesHealthy=True, admissionOpen=True, managementDomainFixLive=True, managementConsoleUxLive=True, mainlineLive=True,
    mainlineWebLive=True, mainlineAiLive=True, compositionLive=True, photosFixLive=True, creationReviewLive=True,
    creationReview3Live=True, creationReview4Live=True, creationReview5Live=True, creationReview6Live=True,
    creationReview7Live=True, creationReview8Live=True, creationReview9Live=True, creationReview10Live=True,
    creationReview12Live=True, creationReview13Live=True, creationReview14Live=True, viewingHistoryLive=True,
    retentionOwner='creation-review14', schemaChanges=0, automaticDatabaseRestore=False, mobileBuilds=0, paymentTested=False)"""

SWITCH_COMMENT = ('会关闭入口、加密备份并在隔离容器验证恢复，再切换到新的 API 和商家后台网页（店铺后台：看板待办和今日数据、商品搜索与库存、'
                  '店铺标志上传、订单显示规格、售后按原因筛选、结算说明）；AI 引擎和入口路由不变；失败自动恢复旧服务；不改数据库结构，不调用付费模型，不构建 APP。')

# ---------------- switch.py ----------------
t = renamed('switch.py')
make('switch.py', [
(block(t, '"""One service switch:', 'import json'), '''"""One service switch: live creation-review-14 runtime -> creation-review-15 runtime (new API image and the rebuilt
management web: the store back office; engine and edge routes unchanged, the edge only pins the new web).

Uses the pinned owner/unit/state-transition algorithms of the 2026-10-08 feed switch, as the 2026-10-14
management-link, management-ux and mainline switches did.
No schema or migration-ledger change, database restore, payment or mobile build; the image was built and proven beforehand.
The viewing-history side table installed by creation-review-10 must be present with its exact catalog. Encrypted
backup with isolated restore rehearsal precedes any stop. Failure restores the old runtime once.
"""
'''),
("PREVIOUS = 'creation-review13-switch-20261027-v1'", "PREVIOUS = 'creation-review14-switch-20261028-v1'"),
(block(t, "# Exactly creation-review-13 switch.py complete_record('after')", "\n\n\ndef require("), REVIEW14_COMPLETE),
("imageSourceCommit=D.IMAGE_SOURCE, webChanged=False, edgeRoutesChanged=False,\n        beforeWeb=D.WEB_SERVED,",
 "imageSourceCommit=D.IMAGE_SOURCE, webChanged=True, webSourceCommit=D.SOURCE, edgeRoutesChanged=False,\n        beforeWeb=D.OLD_WEB,"),
("            # This release carries no web (web is empty); the staged tree keeps the live bundle byte-for-byte.",
 "            # web holds the sealed built bundle; the staged tree carries its served form."),
("                creationReview12Live=True, creationReview13Live=True, creationReview14Live=(key == 'after'), viewingHistoryLive=True,\n"
 "                retentionOwner='creation-review15' if key == 'after' else 'creation-review13',",
 "                creationReview12Live=True, creationReview13Live=True, creationReview14Live=True, creationReview15Live=(key == 'after'),\n"
 "                viewingHistoryLive=True, retentionOwner='creation-review15' if key == 'after' else 'creation-review14',"),
("checkoutContract='commerce-checkout-v2', webChanged=False, previousServedWebManifestSha256=D.WEB_SERVED,",
 "checkoutContract='commerce-checkout-v2', webChanged=True, previousServedWebManifestSha256=D.OLD_WEB,"),
("                    orderListBuckets=True, variantNames=True, avatarMaterials=True,\n",
 "                    orderListBuckets=True, variantNames=True, avatarMaterials=True, storeBackOffice=True, afterSaleReasonFilter=True,\n"),
], text=t)

# ---------------- database.py, retention.py, viewing-history files ----------------
make('database.py', [])
for name in ('viewing-history-install.sql', 'viewing-history-catalog.sql', 'viewing-history-catalog.json'):
    shutil.copyfile(R14 / name, DST / name)
make('retention.py', [
('''"""Hand the daily retention (recommendation sessions 30 days, viewing history 90 days) from the creation-review-13
runtime to this runtime.

The creation-review-13 timer only prunes while that runtime is live, so after a switch it must be replaced,
never left silently failing. Rollback disables ours and re-enables the verified creation-review-13 timer.''',
 '''"""Hand the daily retention (recommendation sessions 30 days, viewing history 90 days) from the creation-review-14
runtime to this runtime.

The creation-review-14 timer only prunes while that runtime is live, so after a switch it must be replaced,
never left silently failing. Rollback disables ours and re-enables the verified creation-review-14 timer.'''),
("PREVIOUS = 'ido-creation-review13-retention-' + ID", "PREVIOUS = 'ido-creation-review14-retention-' + ID"),
("""    # Exactly the units the 2026-10-27 creation-review-13 switch installed (ops/creation-review13-release-20261027/retention.py own()).
    # Its maintenance.py (that switch's sealed run.py) is checked by mode only, as for the earlier timers.
    runner = host.previous_folder/'maintenance.py'
    service, timer = units(PREVIOUS, 'IDO recommendation session and viewing history retention (creation-review-13 runtime)', runner, 'prune-creation-review13', host.C.PRIVATE)""",
 """    # Exactly the units the 2026-10-28 creation-review-14 switch installed (ops/creation-review14-release-20261028/retention.py own()).
    # Its maintenance.py (that switch's sealed run.py) is checked by mode only, as for the earlier timers.
    runner = host.previous_folder/'maintenance.py'
    service, timer = units(PREVIOUS, 'IDO recommendation session and viewing history retention (creation-review-14 runtime)', runner, 'prune-creation-review14', host.C.PRIVATE)"""),
])

# ---------------- run-template.py ----------------
t = renamed('run-template.py')
make('run-template.py', [
(t[:t.index('\n')], '"""Sealed creation-review-15 service-switch entry (new API image; rebuilt management web; engine and edge routes unchanged). Export inserts authenticated public code."""'),
("            (B.API_PARENT, 'node', ['/app/verify-review13-release-image.mjs', B.API_PARENT_SOURCE], B.API_PARENT_PROOF),",
 "            (B.API_PARENT, 'node', ['/app/verify-review14-release-image.mjs', B.API_PARENT_SOURCE], B.API_PARENT_PROOF),"),
("    web = {}  # This release carries no web; the live bundle is kept byte-for-byte.\n",
 "    D.WEB, D.WEB_SOURCE = value['web']['manifestSha256'], value['web']['sourceManifestSha256']\n"
 "    D.SOURCE, D.WEB_FILES = value['web']['sourceCommit'], value['web']['files']\n"
 "    web = {n.removeprefix('web/'): b for n, b in files.items() if n.startswith('web/')}\n"),
], text=t)

# ---------------- prepare-switch.py ----------------
t = renamed('prepare-switch.py')
make('prepare-switch.py', [
(t[:t.index('"""', 3) + 3], '''"""Export the sealed creation-review-15 switch from committed tools, the digest-pinned live creation-review-14 runtime,
the observed creation-review-15 image build receipt and a management web built from one committed source.

Shared algorithms come byte-for-byte from the 2026-10-08 feed switch controller commit, which ran on this host
(feed 2026-10-08 through creation-review-14 2026-10-28). The new API image is proven by its build receipt and the sealed
image archive inputs; the engine image is unchanged and re-proven by its own creation-review-12 proof; the web by its
built manifest, whose source must hold the image's server and engine code.
"""'''),
(f"IMAGE_ARCHIVE_SHA = '{R14_ARCHIVE}'", f"IMAGE_ARCHIVE_SHA = '{R15_ARCHIVE}'"),
("orderListBuckets=True, variantNames=True, avatarMaterials=True, smsAlertsEnabled=False,",
 "orderListBuckets=True, variantNames=True, avatarMaterials=True, merchantOrderVariants=True, storeDashboardTodos=True, merchantProductSearch=True, storeLogoUploads=True, afterSaleReasonFilter=True, smsAlertsEnabled=False,"),
("def assemble(commit, old):", "def assemble(commit, old, web):"),
("    D = load('derive-runtime.py', files['derive-runtime.py'])\n",
 """    D = load('derive-runtime.py', files['derive-runtime.py'])
    built = json.loads(web['management-web-manifest.json'])
    D.WEB, D.WEB_SOURCE, D.WEB_FILES = sha(web['management-web-manifest.json']), built['sourceManifestSha256'], len(built['files'])
    D.SOURCE = built['sourceCommits']['baseline']
    require(re.fullmatch('[a-f0-9]{40}', D.SOURCE) is not None and built['sourceCommits'] == dict(baseline=D.SOURCE, pricing=D.SOURCE), 'MAINLINE_WEB_SOURCE_COMMIT')
    # The web may be built from a later commit than the image; the server and engine code it talks to must be identical.
    for path in ('server', 'ido-ai-engine/backend/app'):
        require(subprocess.run(['git', 'diff', '--quiet', D.IMAGE_SOURCE, D.SOURCE, '--', path], cwd=ROOT).returncode == 0, 'MAINLINE_WEB_SOURCE_DRIFT')
"""),
("    expected = D.derive(old.__getitem__)\n    files['deployment-common.py'] = old['operations/deployment-common.py']\n",
 "    expected = D.derive(old.__getitem__, web.__getitem__)\n    files['deployment-common.py'] = old['operations/deployment-common.py']\n    files.update({'web/'+n: b for n, b in web.items()})\n"),
("        runtimeManifestSha256=sha(expected['ai-deployment-manifest.json']), imageInputs=inputs, imageReceipt=image_receipt(inputs, observed))",
 "        runtimeManifestSha256=sha(expected['ai-deployment-manifest.json']), imageInputs=inputs, imageReceipt=image_receipt(inputs, observed),\n"
 "        web=dict(manifestSha256=D.WEB, sourceManifestSha256=D.WEB_SOURCE, sourceCommit=D.SOURCE, files=D.WEB_FILES))"),
("def export(commit, old, destination):\n    raw, expected, value = assemble(commit, old)", "def export(commit, old, web, destination):\n    raw, expected, value = assemble(commit, old, web)"),
(block(t, "            '只读预检：", "'),\n"), "            '只读预检：核对新的 API 镜像、新管理网页、构建回执、运行目录、进度锁和上一次（10-28 creation-review-14）切换记录；不写文件、不停服务、不改数据库。"),
(block(t, "            '会关闭入口", "'),\n"), "            '" + SWITCH_COMMENT),
("    p = argparse.ArgumentParser(); p.add_argument('commit'); p.add_argument('live_runtime'); p.add_argument('destination')",
 "    p = argparse.ArgumentParser(); p.add_argument('commit'); p.add_argument('live_runtime'); p.add_argument('built_web'); p.add_argument('destination')"),
("    print(json.dumps(export(a.commit, old, a.destination)))",
 "    built = json.loads((Path(a.built_web)/'management-web-manifest.json').read_bytes())\n"
 "    web = read_tree(a.built_web, ['management-web-manifest.json', *[row['path'] for row in built['files']]])\n"
 "    print(json.dumps(export(a.commit, old, web, a.destination)))"),
], text=t)
assert 'import re\n' in (DST / 'prepare-switch.py').read_text(encoding='utf-8') and 'import subprocess\n' in (DST / 'prepare-switch.py').read_text(encoding='utf-8')

# ---------------- test_switch.py ----------------
t = renamed('test_switch.py')
make('test_switch.py', [
(t[:t.index('"""', 3) + 3], '''"""Fixture tests for the creation-review-15 switch (new API image and rebuilt management web; engine and edge routes
unchanged). Never run on the deployment host.

LIVE_RUNTIME points at a verified local copy of the live creation-review-14 runtime (sensitive; never committed), rebuilt
byte-for-byte from the creation-review-13 runtime copy (PREVIOUS_RUNTIME) with the creation-review-14 derivation. BUILT_WEB
is the management web built locally from the committed web source. Root/Linux tests require a disposable container.
"""'''),
("""LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.claude-tmp/live-runtime-review13'))
FEED = Path(os.environ.get('PREVIOUS_RUNTIME', ROOT/'.claude-tmp/live-runtime-review12'))
V2 = ROOT/'ops/creation-review13-release-20261027'  # The previous (creation-review-13) switch tools.""",
 """LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.claude-tmp/live-runtime-review14'))
FEED = Path(os.environ.get('PREVIOUS_RUNTIME', ROOT/'.claude-tmp/live-runtime-review13'))
BUILT_WEB = Path(os.environ.get('BUILT_WEB', ROOT/'.claude-tmp/review15-web-built'))
V2 = ROOT/'ops/creation-review14-release-20261028'  # The previous (creation-review-14) switch tools."""),
("""web = {}  # This release carries no web.
if D.IMAGE is None:  # Fixture identity until the observed build receipt pins the image in derive-runtime.py.
    D.IMAGE, D.IMAGE_SOURCE = 'sha256:' + 'd' * 64, '0' * 40
expected = D.derive(old.__getitem__)""",
 """_built = json.loads((BUILT_WEB/'management-web-manifest.json').read_bytes())
web = {n: (BUILT_WEB/n).read_bytes() for n in ['management-web-manifest.json', *[row['path'] for row in _built['files']]]}
D.WEB, D.WEB_SOURCE, D.WEB_FILES = D.sha(web['management-web-manifest.json']), _built['sourceManifestSha256'], len(_built['files'])
D.SOURCE = _built['sourceCommits']['baseline']
if D.IMAGE is None:  # Fixture identity until the observed build receipt pins the image in derive-runtime.py.
    D.IMAGE = 'sha256:' + 'd' * 64
expected = D.derive(old.__getitem__, web.__getitem__)"""),
(block(t, "    def test_changes_only_the_api_image_and_relocation(self):", "    def test_every_changed_parent_file_is_rejected(self):"),
 """    def test_changes_only_the_api_image_the_web_and_relocation(self):
        semantic = sorted(n for n in expected if n in old and not n.startswith('management-web/') and n != 'ai-deployment-manifest.json'
                          and expected[n].replace(D.AFTER.encode(), D.BEFORE.encode()) != old[n])
        self.assertEqual(semantic, ['release/'+D.ID+'/remote-edge.mjs', 'runtime/linux-release.py', 'runtime/linux-runtime-template.json',
                                    'runtime/linux-runtime.py', 'runtime/linux-start.py'])
        served = D.sha(expected['management-web/management-web-manifest.json'])
        # The edge changes only its pinned web manifest; routes (creation-review-13's model-card policy included) stay byte-equal.
        edge = 'release/'+D.ID+'/remote-edge.mjs'
        self.assertEqual(expected[edge].replace(served.encode(), D.OLD_WEB.encode()), old[edge]); self.assertEqual(expected[edge].count(D.CARD_ROUTE), 1)
        self.assertEqual({n.removeprefix('management-web/') for n in expected if n.startswith('management-web/')}, set(web))
        before = json.loads(old['runtime/linux-runtime-template.json'])
        after = json.loads(expected['runtime/linux-runtime-template.json'].replace(D.AFTER.encode(), D.BEFORE.encode()))
        self.assertEqual((before['compose']['services']['api']['image'], before['compose']['services']['agent']['image']), (D.OLD_IMAGE, D.OLD_AGENT_IMAGE))
        self.assertEqual((after['compose']['services']['api']['image'], after['compose']['services']['agent']['image']), (D.IMAGE, D.OLD_AGENT_IMAGE))
        self.assertEqual(after['compose']['services']['api']['environment']['VIEWING_HISTORY_ENABLED'], 'true')
        after['compose']['services']['api']['image'] = D.OLD_IMAGE
        self.assertEqual(after['compose'], before['compose'])  # Only the API image identity changes; environment, mounts and limits are equal.
        self.assertEqual([x['name'] for x, y in zip(before['launchers'], after['launchers']) if x != y], ['remote-edge.mjs'])
        manifest = json.loads(expected['ai-deployment-manifest.json'])
        parent = json.loads(old['ai-deployment-manifest.json'])
        keep = ('mainline', 'mainlineWeb', 'mainlineAi', 'compositionRelease', 'photosFixRelease', 'creationReviewRelease', 'creationReview3Release', 'creationReview4Release', 'creationReview5Release', 'creationReview6Release', 'creationReview7Release', 'creationReview8Release', 'creationReview9Release', 'creationReview10Release', 'creationReview12Release', 'creationReview13Release', 'creationReview14Release', 'apiSourceCommit')
        self.assertEqual({k: manifest[k] for k in keep}, {k: parent[k] for k in keep})
        release = manifest['creationReview15Release']
        self.assertEqual((release['image'], release['agentImage'], release['imageSourceCommit'], release['schemaChanges'], release['webChanged'], release['edgeRoutesChanged']),
                         (D.IMAGE, D.OLD_AGENT_IMAGE, D.IMAGE_SOURCE, 0, True, False))
        self.assertEqual((release['servedWebManifestSha256'], release['previousServedWebManifestSha256'], release['webSourceCommit']), (served, D.OLD_WEB, D.SOURCE))
        self.assertEqual(D.AGENT_IMAGE, D.OLD_AGENT_IMAGE)

    def test_a_changed_web_byte_is_refused(self):
        name = next(row['path'] for row in _built['files'])
        with self.assertRaisesRegex(ValueError, 'REVIEW_WEB_CHANGED'):
            D.derive(old.__getitem__, lambda n: web[n] + (b' ' if n == name else b''))

    def test_an_unset_image_or_a_changed_edge_is_refused(self):
        image = D.IMAGE
        try:
            D.IMAGE = None
            with self.assertRaisesRegex(ValueError, 'REVIEW_IMAGE_UNSET'): D.derive(old.__getitem__, web.__getitem__)
        finally: D.IMAGE = image
        name = 'release/'+D.ID+'/remote-edge.mjs'
        changed = dict(old); changed[name] = old[name].replace(D.CARD_ROUTE, rb'system-models\\/[a-f0-9-]{36}\\/content|')
        manifest = json.loads(old['ai-deployment-manifest.json']); manifest['files'][name] = D.pin(changed[name])
        changed['ai-deployment-manifest.json'] = D.canonical(manifest)
        with patch.object(D, 'PARENT', D.sha(changed['ai-deployment-manifest.json'])), self.assertRaisesRegex(ValueError, 'REVIEW_EDGE_ROUTES_CHANGED'):
            D.derive(changed.__getitem__, web.__getitem__)

"""),
("                D.derive(lambda n: old[n]+(b' ' if n == name else b''))", "                D.derive(lambda n: old[n]+(b' ' if n == name else b''), web.__getitem__)"),
(block(t, "    def test_previous_complete_record_is_exactly_what_the_creation_review13_switch_wrote(self):", "        observed = json.loads((V2/'observed-switch-live.json')"),
 """    def test_previous_complete_record_is_exactly_what_the_creation_review14_switch_wrote(self):
        LD = load(V2/'derive-runtime.py', 'review_derive_fixture')
        LS = load(V2/'switch.py', 'review_switch_fixture')
        feed = {n: (FEED/n).read_bytes() for n in ['ai-deployment-manifest.json', *json.loads((FEED/'ai-deployment-manifest.json').read_bytes())['files']]}
        link_expected = LD.derive(feed.__getitem__)
        self.assertEqual(link_expected, old)  # The local copy is exactly the live creation-review-14 runtime.
"""),
("""        # Install the previous timer exactly as the 2026-10-27 creation-review-13 switch did.
        F = load(V2/'retention.py', 'review13_retention_fixture'); F.ROOT = R.ROOT; F.ENTRY = b'creation-review13 run.py'""",
 """        # Install the previous timer exactly as the 2026-10-28 creation-review-14 switch did.
        F = load(V2/'retention.py', 'review14_retention_fixture'); F.ROOT = R.ROOT; F.ENTRY = b'creation-review14 run.py'"""),
("    def test_previous_units_match_the_creation_review13_switch_byte_for_byte(self):", "    def test_previous_units_match_the_creation_review14_switch_byte_for_byte(self):"),
("""                         ('creation-review15-service-live', D.IMAGE, D.OLD_AGENT_IMAGE, True, True, False))
        self.assertEqual((result['agentChanged'], result['edgeRoutesChanged'], result['edgeModelCardImagePolicy']), (False, False, True))
        self.assertEqual((result['orderListBuckets'], result['variantNames'], result['avatarMaterials']), (True, True, True))""",
 """                         ('creation-review15-service-live', D.IMAGE, D.OLD_AGENT_IMAGE, True, True, True))
        self.assertEqual((result['agentChanged'], result['edgeRoutesChanged'], result['edgeModelCardImagePolicy']), (False, False, True))
        self.assertEqual((result['orderListBuckets'], result['variantNames'], result['avatarMaterials'], result['storeBackOffice'], result['afterSaleReasonFilter']), (True, True, True, True, True))
        self.assertEqual((result['previousServedWebManifestSha256'], result['servedWebManifestSha256']), (D.OLD_WEB, D.sha(expected['management-web/management-web-manifest.json'])))"""),
("self.assertEqual(complete['retentionOwner'], 'creation-review15'); self.assertIs(complete['creationReview14Live'], True); self.assertIs(complete['creationReview13Live'], True)",
 "self.assertEqual(complete['retentionOwner'], 'creation-review15'); self.assertIs(complete['creationReview15Live'], True); self.assertIs(complete['creationReview14Live'], True); self.assertIs(complete['creationReview13Live'], True)"),
("class ActualCreationReview13Tests(unittest.TestCase):", "class ActualCreationReview15Tests(unittest.TestCase):"),
], text=t)
print('ok')
