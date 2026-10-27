"""Derive the creation-review-13 switch and its tests from the creation-review-12 switch (viewing history, retention with the
PRIVATE tmpdir repair), with only the API image changing (the engine kept, as creation-review-10), no web, and one edge
route change. derive-runtime.py is written by hand beside this script."""
from pathlib import Path
import shutil

OPS = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013\ops')
R12, DST = OPS / 'creation-review12-release-20261026', OPS / 'creation-review13-release-20261027'
R12_MANIFEST = '6934ebccc16059b9a427a2450656ea21e766bcea038196d1fd3914eb93ffdbb9'
R12_ARCHIVE, R13_ARCHIVE = 'fcd484872ec79893b4bad60f22022e77cc17f052b744972e60c9d93a1f8b1138', 'c976045d178de85bfcccfdc0f5e8cd41029c52ace79a04e99cd406b85c17baa8'


def renamed(name):
    t = (R12 / name).read_text(encoding='utf-8').replace('\r\n', '\n')
    for a, b in (('creation-review12-release-20261026', 'creation-review13-release-20261027'), ('creation-review12-images-20261026', 'creation-review13-images-20261027'),
                 ('creation-review12-switch-20261026', 'creation-review13-switch-20261027'),
                 ('creation-review12', 'creation-review13'), ('CREATION_REVIEW12', 'CREATION_REVIEW13'), ('creation-review-12', 'creation-review-13'),
                 ('review12', 'review13'), ('REVIEW12', 'REVIEW13'), ('Review12', 'Review13')):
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


REVIEW12_COMPLETE = f"""# Exactly creation-review-12 switch.py complete_record('after'), as written on the host 2026-10-26.
PREVIOUS_COMPLETE = dict(runtime='after', manifestSha256='{R12_MANIFEST}',
    servicesHealthy=True, admissionOpen=True, managementDomainFixLive=True, managementConsoleUxLive=True, mainlineLive=True,
    mainlineWebLive=True, mainlineAiLive=True, compositionLive=True, photosFixLive=True, creationReviewLive=True,
    creationReview3Live=True, creationReview4Live=True, creationReview5Live=True, creationReview6Live=True,
    creationReview7Live=True, creationReview8Live=True, creationReview9Live=True, creationReview10Live=True,
    creationReview12Live=True, viewingHistoryLive=True, retentionOwner='creation-review12', schemaChanges=0,
    automaticDatabaseRestore=False, mobileBuilds=0, paymentTested=False)"""

# ---------------- switch.py ----------------
t = renamed('switch.py')
make('switch.py', [
(block(t, '"""One service switch:', 'import json'), '''"""One service switch: live creation-review-12 runtime -> creation-review-13 runtime (new API image only, engine and
management web unchanged; one edge route: a model card gets its model content's image policy).

Uses the pinned owner/unit/state-transition algorithms of the 2026-10-08 feed switch, as the 2026-10-14
management-link, management-ux and mainline switches did.
No schema or migration-ledger change, database restore, payment or mobile build; the image was built and proven beforehand.
The viewing-history side table installed by creation-review-10 must be present with its exact catalog. Encrypted
backup with isolated restore rehearsal precedes any stop. Failure restores the old runtime once.
"""
'''),
("PREVIOUS = 'creation-review10-switch-20261020-v1'", "PREVIOUS = 'creation-review12-switch-20261026-v1'"),
(block(t, "# Exactly creation-review-10 switch.py complete_record('after')", "\n\n\ndef require("), REVIEW12_COMPLETE),
("        afterAgentImage=D.AGENT_IMAGE, imageSourceCommit=D.IMAGE_SOURCE, webChanged=True, webSourceCommit=D.SOURCE,\n        beforeWeb=D.OLD_WEB,",
 "        afterAgentImage=D.AGENT_IMAGE, imageSourceCommit=D.IMAGE_SOURCE, webChanged=False, edgeRoutesChanged=True,\n        beforeWeb=D.WEB_SERVED,"),
("            # web holds the sealed built bundle; the staged tree carries its served form.\n",
 "            # This release carries no web (web is empty); the staged tree keeps the live bundle byte-for-byte.\n"),
("            # Both new images and both images the old runtime needs for recovery must be present.\n"
 "            require(D.OLD_IMAGE != D.IMAGE and D.OLD_AGENT_IMAGE != D.AGENT_IMAGE and all(",
 "            # The new API image, the unchanged engine image and the old API image for recovery must be present.\n"
 "            require(D.OLD_IMAGE != D.IMAGE and D.OLD_AGENT_IMAGE == D.AGENT_IMAGE and all("),
("""        def recommendation_health(self):
            # Anonymous feed performs only bounded snapshot writes. No publication, payment or user mutation.""",
 """        def recommendation_health(self):
            # Anonymous feed performs only bounded snapshot writes. No publication, payment or user mutation.
            # This release: every author names its store or null (store presentation identities)."""),
("""                    and rec.get('tracking') is False, 'MAINLINE_TRACKING_INVALID')
            return True""",
 """                    and rec.get('tracking') is False, 'MAINLINE_TRACKING_INVALID')
                author = item.get('author')
                store = author.get('store_id', 'absent') if type(author) is dict else 'absent'
                require(store is None or (type(store) is str and re.fullmatch('[a-f0-9-]{36}', store) is not None), 'MAINLINE_AUTHOR_STORE_NOT_LIVE')
            return True"""),
("""            require(status == 401, 'MAINLINE_VIEWING_HISTORY_NOT_LIVE')
            return True
""", """            require(status == 401, 'MAINLINE_VIEWING_HISTORY_NOT_LIVE')
            return True

        def https_cache(self, method, path):
            connection = self.health_module.LocalHTTPS('staging.fcztcx.com', timeout=15, context=ssl.create_default_context())
            try:
                connection.request(method, '/mobile-candidate/app-api'+path,
                    headers={'Host':'staging.fcztcx.com','Connection':'close','Accept-Encoding':'identity'})
                response = connection.getresponse()
                raw = response.read(65537)
                require(len(raw) <= 65536, 'MAINLINE_HTTP_LIMIT')
                return response.status, response.getheader('cache-control')
            finally:
                connection.close()

        def model_card_edge_health(self):
            # Anonymous probe, no account or image read: the edge now serves a model card under its model content's image
            # policy (private cache header; image byte budget and timeout), and the API asks for sign-in.
            for kind in ('content', 'card'):
                status, cache = self.https_cache('GET', '/api/ai/system-models/00000000-0000-4000-8000-000000000000/' + kind)
                require(status == 401 and cache == 'private, no-store', 'MAINLINE_MODEL_CARD_EDGE_NOT_LIVE')
            return True
"""),
("""                self.viewing_history_health()
                RETENTION.take_over(self)""", """                self.viewing_history_health()
                self.model_card_edge_health()
                RETENTION.take_over(self)"""),
("                creationReview7Live=True, creationReview8Live=True, creationReview9Live=True, creationReview10Live=True,\n"
 "                creationReview13Live=(key == 'after'), viewingHistoryLive=True,\n"
 "                retentionOwner='creation-review13' if key == 'after' else 'creation-review10',",
 "                creationReview7Live=True, creationReview8Live=True, creationReview9Live=True, creationReview10Live=True,\n"
 "                creationReview12Live=True, creationReview13Live=(key == 'after'), viewingHistoryLive=True,\n"
 "                retentionOwner='creation-review13' if key == 'after' else 'creation-review12',"),
("                    checkoutContract='commerce-checkout-v2', webChanged=True, previousServedWebManifestSha256=D.OLD_WEB,",
 "                    checkoutContract='commerce-checkout-v2', webChanged=False, previousServedWebManifestSha256=D.WEB_SERVED,"),
("                    typesetText=True, designDirections=True, viewingHistory=True, multiCategoryProcesses=True, inkSeparation=True,\n"
 "                    agentChanged=True, recommendationVersion='rules-v1',",
 "                    typesetText=True, designDirections=True, viewingHistory=True, multiCategoryProcesses=True, inkSeparation=True,\n"
 "                    presentationStores=True, edgeModelCardImagePolicy=True, edgeRoutesChanged=True,\n"
 "                    agentChanged=False, recommendationVersion='rules-v1',"),
])

# ---------------- database.py, retention.py, viewing-history files ----------------
make('database.py', [])
for name in ('viewing-history-install.sql', 'viewing-history-catalog.sql', 'viewing-history-catalog.json'):
    shutil.copyfile(R12 / name, DST / name)
make('retention.py', [
('''"""Hand the daily retention (recommendation sessions 30 days, viewing history 90 days) from the creation-review-10
runtime to this runtime.

The creation-review-10 timer only prunes while that runtime is live, so after a switch it must be replaced,
never left silently failing. Rollback disables ours and re-enables the verified creation-review-10 timer.''',
 '''"""Hand the daily retention (recommendation sessions 30 days, viewing history 90 days) from the creation-review-12
runtime to this runtime.

The creation-review-12 timer only prunes while that runtime is live, so after a switch it must be replaced,
never left silently failing. Rollback disables ours and re-enables the verified creation-review-12 timer.'''),
("PREVIOUS = 'ido-creation-review10-retention-' + ID", "PREVIOUS = 'ido-creation-review12-retention-' + ID"),
("""    # Exactly the units the 2026-10-20 creation-review-10 switch installed (ops/creation-review10-release-20261020/retention.py own()).
    # Its maintenance.py is not compared: the 2026-10-21 temporary-directory repair replaced it on the host.
    runner = host.previous_folder/'maintenance.py'
    service, timer = units(PREVIOUS, 'IDO recommendation session and viewing history retention (creation-review-10 runtime)', runner, 'prune-creation-review10', host.C.PRIVATE)""",
 """    # Exactly the units the 2026-10-26 creation-review-12 switch installed (ops/creation-review12-release-20261026/retention.py own()).
    # Its maintenance.py (that switch's sealed run.py) is checked by mode only, as for the creation-review-10 timer.
    runner = host.previous_folder/'maintenance.py'
    service, timer = units(PREVIOUS, 'IDO recommendation session and viewing history retention (creation-review-12 runtime)', runner, 'prune-creation-review12', host.C.PRIVATE)"""),
])

# ---------------- run-template.py ----------------
t = renamed('run-template.py')
make('run-template.py', [
(t[:t.index('\n')], '"""Sealed creation-review-13 service-switch entry (new API image; engine and web unchanged; one edge route). Export inserts authenticated public code."""'),
("""    D.WEB, D.WEB_SOURCE = value['web']['manifestSha256'], value['web']['sourceManifestSha256']
    D.SOURCE, D.WEB_FILES = value['web']['sourceCommit'], value['web']['files']
    # Both images are pinned in the derivation; the sealed build receipt must name exactly them.
    receipt = value['imageReceipt']
    require(receipt['apiImage'] == D.IMAGE != D.OLD_IMAGE and receipt['agentImage'] == D.AGENT_IMAGE != D.OLD_AGENT_IMAGE
            and receipt['sourceCommit'] == D.IMAGE_SOURCE, 'MAINLINE_IMAGE_CHANGED')
    web = {n.removeprefix('web/'): b for n, b in files.items() if n.startswith('web/')}""",
 """    # Both images are pinned in the derivation; the sealed build receipt must name exactly them (the engine unchanged).
    receipt = value['imageReceipt']
    require(receipt['apiImage'] == D.IMAGE != D.OLD_IMAGE and receipt['agentImage'] == D.AGENT_IMAGE == D.OLD_AGENT_IMAGE and receipt['agentUnchanged'] is True
            and receipt['sourceCommit'] == D.IMAGE_SOURCE, 'MAINLINE_IMAGE_CHANGED')
    web = {}  # This release carries no web; the live bundle is kept byte-for-byte."""),
("""        # The same proofs as the image build: each new image is exactly the successor of the live image it replaces.
        images = {n: common.inspect('image', n) for n in (B.API_PARENT, D.IMAGE, B.AGENT_PARENT, D.AGENT_IMAGE)}
        require(all(images[n]['Id'] == n for n in images), 'MAINLINE_IMAGE_MISSING')
        B.verify_successor(images[B.API_PARENT], images[D.IMAGE], value['imageInputs']['api']['labels'])
        B.verify_successor(images[B.AGENT_PARENT], images[D.AGENT_IMAGE], value['imageInputs']['agent']['labels'])""",
 """        # The same proofs as the image build: the new API image is exactly the successor of the live one, and the
        # unchanged engine image still gives its own creation-review-12 proof.
        images = {n: common.inspect('image', n) for n in (B.API_PARENT, D.IMAGE, B.AGENT_PARENT)}
        require(all(images[n]['Id'] == n for n in images), 'MAINLINE_IMAGE_MISSING')
        B.verify_successor(images[B.API_PARENT], images[D.IMAGE], value['imageInputs']['api']['labels'])"""),
(block(t, "            (B.API_PARENT, 'node', ['/app/verify-review10-release-image.mjs'", "            raw = common.transient("),
 """            (B.API_PARENT, 'node', ['/app/verify-review12-release-image.mjs', B.API_PARENT_SOURCE], B.API_PARENT_PROOF),
            (D.IMAGE, 'node', ['/app/verify-review13-release-image.mjs', value['imageInputs']['api']['sourceSha256']], receipt['apiProof']),
            (B.AGENT_PARENT, 'python', ['-I', '-B', '/app/verify-creation-review12-agent.py', 'successor'], receipt['agentProof'])):
"""),
], text=t)

# ---------------- prepare-switch.py ----------------
t = renamed('prepare-switch.py')
make('prepare-switch.py', [
(t[:t.index('"""', 3) + 3], '''"""Export the sealed creation-review-13 switch from committed tools, the digest-pinned live creation-review-12 runtime and
the observed creation-review-13 image build receipt. No web: the live management web is kept byte-for-byte.

Shared algorithms come byte-for-byte from the 2026-10-08 feed switch controller commit, which ran on this host
(feed 2026-10-08 through creation-review-12 2026-10-26). The new API image is proven by the 2026-10-27 build receipt and
the sealed image archive inputs; the engine image is unchanged and re-proven by its own creation-review-12 proof.
"""'''),
(f"IMAGE_ARCHIVE_SHA = '{R12_ARCHIVE}'", f"IMAGE_ARCHIVE_SHA = '{R13_ARCHIVE}'"),
("        designDirections=True, viewingHistory=True, multiCategoryProcesses=True, smsAlertsEnabled=False,",
 "        designDirections=True, viewingHistory=True, multiCategoryProcesses=True, presentationStores=True, smsAlertsEnabled=False,"),
("    agent_proof = dict(sourceCommit=inputs['sourceCommit'], **B.AGENT_PROOF_KEYS)\n",
 "    agent_proof = dict(B.AGENT_PARENT_PROOF)  # The unchanged engine's own proof, re-run by the build.\n"),
("        imagesBuilt=2, servicesChanged=False, databaseWrites=0, mobileBuilds=0, paidCalls=0)",
 "        agentUnchanged=True, imagesBuilt=1, servicesChanged=False, databaseWrites=0, mobileBuilds=0, paidCalls=0)"),
("def assemble(commit, old, web):\n", "def assemble(commit, old):\n"),
(block(t, "    built = json.loads(web['management-web-manifest.json'])\n", "    packed = (ROOT/IMAGE_ARCHIVE)"), ""),
("    expected = D.derive(old.__getitem__, web.__getitem__)\n    files['deployment-common.py'] = old['operations/deployment-common.py']\n    files.update({'web/'+n: b for n, b in web.items()})\n",
 "    expected = D.derive(old.__getitem__)\n    files['deployment-common.py'] = old['operations/deployment-common.py']\n"),
("""    require(inputs['api']['parentImage'] == D.OLD_IMAGE and inputs['agent']['parentImage'] == D.OLD_AGENT_IMAGE
            and observed['status'] == 'creation-review13-images-built-not-deployed')""",
 """    require(inputs['api']['parentImage'] == D.OLD_IMAGE and inputs['agent'] == dict(parentImage=D.OLD_AGENT_IMAGE, unchanged=True)
            and observed['agentUnchanged'] is True and observed['status'] == 'creation-review13-images-built-not-deployed')"""),
(",\n        web=dict(manifestSha256=D.WEB, sourceManifestSha256=D.WEB_SOURCE, sourceCommit=D.SOURCE, files=D.WEB_FILES))", ")"),
(block(t, "            '只读预检：", "'),\n"), "            '只读预检：核对新的 API 镜像、构建回执、运行目录、入口路由的一处改动、进度锁和上一次（10-26 creation-review-12）切换记录；不写文件、不停服务、不改数据库。"),
(block(t, "            '会关闭入口", "'),\n"), "            '会关闭入口、加密备份并在隔离容器验证恢复，再切换到新的 API（首页点店铺展示身份进店铺页，店铺身份只按系统导入记录认定；搜索里同一家店只出现一次）和入口的一处改动（模特小图按图片规格放行）；AI 引擎和商家后台不变；失败自动恢复旧服务；不改数据库结构，不调用付费模型，不构建 APP。"),
("def export(commit, old, web, destination):\n    raw, expected, value = assemble(commit, old, web)\n", "def export(commit, old, destination):\n    raw, expected, value = assemble(commit, old)\n"),
("""    p = argparse.ArgumentParser(); p.add_argument('commit'); p.add_argument('live_runtime'); p.add_argument('built_web'); p.add_argument('destination')
    a = p.parse_args()
    manifest = json.loads((Path(a.live_runtime)/'ai-deployment-manifest.json').read_bytes())
    old = read_tree(a.live_runtime, ['ai-deployment-manifest.json', *manifest['files']])
    built = json.loads((Path(a.built_web)/'management-web-manifest.json').read_bytes())
    web = read_tree(a.built_web, ['management-web-manifest.json', *[row['path'] for row in built['files']]])
    print(json.dumps(export(a.commit, old, web, a.destination)))""",
 """    p = argparse.ArgumentParser(); p.add_argument('commit'); p.add_argument('live_runtime'); p.add_argument('destination')
    a = p.parse_args()
    manifest = json.loads((Path(a.live_runtime)/'ai-deployment-manifest.json').read_bytes())
    old = read_tree(a.live_runtime, ['ai-deployment-manifest.json', *manifest['files']])
    print(json.dumps(export(a.commit, old, a.destination)))"""),
], text=t)

# ---------------- test_switch.py ----------------
t = renamed('test_switch.py')
make('test_switch.py', [
(t[:t.index('"""', 3) + 3], '''"""Fixture tests for the creation-review-13 switch (new API image; engine and web unchanged; one edge route). Never run
on the deployment host.

LIVE_RUNTIME points at a verified local copy of the live creation-review-12 runtime (sensitive; never committed), rebuilt
byte-for-byte from the creation-review-10 runtime copy (PREVIOUS_RUNTIME) and the creation-review-12 management web
(PREVIOUS_WEB) with the creation-review-12 derivation. Root/Linux tests require a disposable container.
"""'''),
("""LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.claude-tmp/live-runtime-review10'))
FEED = Path(os.environ.get('PREVIOUS_RUNTIME', ROOT/'.claude-tmp/live-runtime-review9'))
BUILT_WEB = Path(os.environ.get('BUILT_WEB', ROOT/'.claude-tmp/review13-web-built'))
V2 = ROOT/'ops/creation-review10-release-20261020'  # The previous (creation-review-10) switch tools.""",
 """LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.claude-tmp/live-runtime-review12'))
FEED = Path(os.environ.get('PREVIOUS_RUNTIME', ROOT/'.claude-tmp/live-runtime-review10'))
PREVIOUS_WEB = Path(os.environ.get('PREVIOUS_WEB', ROOT/'.claude-tmp/review12-web-built'))
V2 = ROOT/'ops/creation-review12-release-20261026'  # The previous (creation-review-12) switch tools."""),
("""_built = json.loads((BUILT_WEB/'management-web-manifest.json').read_bytes())
web = {n: (BUILT_WEB/n).read_bytes() for n in ['management-web-manifest.json', *[row['path'] for row in _built['files']]]}
D.WEB, D.WEB_SOURCE, D.WEB_FILES = D.sha(web['management-web-manifest.json']), _built['sourceManifestSha256'], len(_built['files'])
D.SOURCE = _built['sourceCommits']['baseline']
expected = D.derive(old.__getitem__, web.__getitem__)
""", """web = {}  # This release carries no web.
if D.IMAGE is None:  # Fixture identity until the observed build receipt pins the image in derive-runtime.py.
    D.IMAGE, D.IMAGE_SOURCE = 'sha256:' + 'd' * 64, '0' * 40
expected = D.derive(old.__getitem__)
"""),
(block(t, "    def test_changes_only_the_two_images_the_web_and_relocation(self):", "    def test_every_changed_parent_file_is_rejected(self):"),
 """    def test_changes_only_the_api_image_one_edge_route_and_relocation(self):
        semantic = sorted(n for n in expected if n in old and n != 'ai-deployment-manifest.json'
                          and expected[n].replace(D.AFTER.encode(), D.BEFORE.encode()) != old[n])
        self.assertEqual(semantic, ['release/'+D.ID+'/remote-edge.mjs', 'runtime/linux-release.py', 'runtime/linux-runtime-template.json', 'runtime/linux-runtime.py'])
        self.assertEqual(set(expected), set(old))
        self.assertEqual({n: b for n, b in expected.items() if n.startswith('management-web/')}, {n: b for n, b in old.items() if n.startswith('management-web/')})
        edge, previous = expected['release/'+D.ID+'/remote-edge.mjs'], old['release/'+D.ID+'/remote-edge.mjs']
        self.assertEqual(edge.replace(D.NEW_ROUTE, D.OLD_ROUTE), previous)
        self.assertEqual((edge.count(D.NEW_ROUTE), previous.count(D.OLD_ROUTE)), (1, 1))
        # The bundle's whole private-image route is exactly the committed edge source's (ops/mobile-candidate/edge-response.ts).
        import re
        source = (ROOT/'ops/mobile-candidate/edge-response.ts').read_bytes()
        route = re.search(rb'/\\^\\\\/api\\\\/ai\\\\/\\(\\?:.*?\\)\\$/u', source).group(0)
        self.assertIn(D.NEW_ROUTE, route); self.assertIn(route, edge); self.assertIn(route.replace(D.NEW_ROUTE, D.OLD_ROUTE), previous)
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
        keep = ('mainline', 'mainlineWeb', 'mainlineAi', 'compositionRelease', 'photosFixRelease', 'creationReviewRelease', 'creationReview3Release', 'creationReview4Release', 'creationReview5Release', 'creationReview6Release', 'creationReview7Release', 'creationReview8Release', 'creationReview9Release', 'creationReview10Release', 'creationReview12Release', 'apiSourceCommit')
        self.assertEqual({k: manifest[k] for k in keep}, {k: parent[k] for k in keep})
        release = manifest['creationReview13Release']
        self.assertEqual((release['image'], release['agentImage'], release['imageSourceCommit'], release['schemaChanges'], release['webChanged'], release['edgeRoutesChanged']),
                         (D.IMAGE, D.OLD_AGENT_IMAGE, D.IMAGE_SOURCE, 0, False, True))
        self.assertEqual((release['previousEdgeSha256'], release['edgeSha256']), (D.sha(previous), D.sha(edge)))
        self.assertEqual(D.AGENT_IMAGE, D.OLD_AGENT_IMAGE)

    def test_an_unset_image_or_an_already_changed_edge_is_refused(self):
        image = D.IMAGE
        try:
            D.IMAGE = None
            with self.assertRaisesRegex(ValueError, 'REVIEW_IMAGE_UNSET'): D.derive(old.__getitem__)
        finally: D.IMAGE = image
        name = 'release/'+D.ID+'/remote-edge.mjs'
        changed = dict(old); changed[name] = old[name].replace(D.OLD_ROUTE, D.NEW_ROUTE)
        manifest = json.loads(old['ai-deployment-manifest.json']); manifest['files'][name] = D.pin(changed[name])
        changed['ai-deployment-manifest.json'] = D.canonical(manifest)
        with patch.object(D, 'PARENT', D.sha(changed['ai-deployment-manifest.json'])), self.assertRaisesRegex(ValueError, 'REVIEW_EDGE_ROUTE_CHANGED'):
            D.derive(changed.__getitem__)

"""),
("                D.derive(lambda n: old[n]+(b' ' if n == name else b''), web.__getitem__)", "                D.derive(lambda n: old[n]+(b' ' if n == name else b''))"),
("""    def test_previous_complete_record_is_exactly_what_the_creation_review10_switch_wrote(self):
        LD = load(V2/'derive-runtime.py', 'review_derive_fixture')
        LS = load(V2/'switch.py', 'review_switch_fixture')
        feed = {n: (FEED/n).read_bytes() for n in ['ai-deployment-manifest.json', *json.loads((FEED/'ai-deployment-manifest.json').read_bytes())['files']]}
        link_expected = LD.derive(feed.__getitem__)
        self.assertEqual(link_expected, old)  # The local copy is exactly the live creation-review-10 runtime.""",
 """    def test_previous_complete_record_is_exactly_what_the_creation_review12_switch_wrote(self):
        LD = load(V2/'derive-runtime.py', 'review_derive_fixture')
        LS = load(V2/'switch.py', 'review_switch_fixture')
        feed = {n: (FEED/n).read_bytes() for n in ['ai-deployment-manifest.json', *json.loads((FEED/'ai-deployment-manifest.json').read_bytes())['files']]}
        built = json.loads((PREVIOUS_WEB/'management-web-manifest.json').read_bytes())
        previous_web = {n: (PREVIOUS_WEB/n).read_bytes() for n in ['management-web-manifest.json', *[row['path'] for row in built['files']]]}
        LD.WEB, LD.WEB_SOURCE, LD.WEB_FILES = LD.sha(previous_web['management-web-manifest.json']), built['sourceManifestSha256'], len(built['files'])
        LD.SOURCE = built['sourceCommits']['baseline']
        link_expected = LD.derive(feed.__getitem__, previous_web.__getitem__)
        self.assertEqual(link_expected, old)  # The local copy is exactly the live creation-review-12 runtime."""),
("""        # Install the previous timer exactly as the 2026-10-20 creation-review-10 switch did.
        F = load(V2/'retention.py', 'review10_retention_fixture'); F.ROOT = R.ROOT; F.ENTRY = b'creation-review10 run.py'""",
 """        # Install the previous timer exactly as the 2026-10-26 creation-review-12 switch did.
        F = load(V2/'retention.py', 'review12_retention_fixture'); F.ROOT = R.ROOT; F.ENTRY = b'creation-review12 run.py'"""),
("    def test_previous_units_match_the_creation_review10_switch_byte_for_byte(self):", "    def test_previous_units_match_the_creation_review12_switch_byte_for_byte(self):"),
("""                     'photo_route_health', 'viewing_history_health'):""", """                     'photo_route_health', 'viewing_history_health', 'model_card_edge_health'):"""),
("""        self.assertEqual((result['status'], result['image'], result['agentImage'], result['multiCategoryProcesses'], result['viewingHistory'], result['webChanged']),
                         ('creation-review13-service-live', D.IMAGE, D.AGENT_IMAGE, True, True, True))
        self.assertIs(result['agentChanged'], True); self.assertNotIn('sideTablesInstalled', result)""",
 """        self.assertEqual((result['status'], result['image'], result['agentImage'], result['presentationStores'], result['viewingHistory'], result['webChanged']),
                         ('creation-review13-service-live', D.IMAGE, D.OLD_AGENT_IMAGE, True, True, False))
        self.assertEqual((result['agentChanged'], result['edgeRoutesChanged'], result['edgeModelCardImagePolicy']), (False, True, True))
        self.assertNotIn('sideTablesInstalled', result)"""),
("('customization_health', 'retention-takeover'), ('photo_route_health', 'retention-takeover')):",
 "('customization_health', 'retention-takeover'), ('photo_route_health', 'retention-takeover'),\n                     ('model_card_edge_health', 'retention-takeover'), ('gate-open', 'model_card_edge_health')):"),
("self.assertIs(complete['creationReview13Live'], True); self.assertIs(complete['creationReview10Live'], True)",
 "self.assertIs(complete['creationReview13Live'], True); self.assertIs(complete['creationReview12Live'], True)"),
("""    def test_agent_probe_requires_the_new_engine_image(self):""", """    def test_model_card_probe_requires_the_image_policy_on_both_routes(self):
        h = self.host(); seen = []
        h.https_cache = lambda method, path: (seen.append((method, path)) or (401, 'private, no-store'))
        self.assertTrue(type(h).model_card_edge_health(h))
        model = '/api/ai/system-models/00000000-0000-4000-8000-000000000000/'
        self.assertEqual(seen, [('GET', model+'content'), ('GET', model+'card')])
        # The previous edge gives the card the ordinary policy (observed 2026-10-27); a read where none may happen also fails.
        for answer in ({'content': (401, 'private, no-store'), 'card': (401, 'no-store')}, {'content': (401, 'private, no-store'), 'card': (200, 'private, no-store')}):
            h.https_cache = lambda method, path, a=answer: a[path.rsplit('/', 1)[1]]
            with self.subTest(answer=answer), self.assertRaisesRegex(ValueError, 'MAINLINE_MODEL_CARD_EDGE_NOT_LIVE'): type(h).model_card_edge_health(h)

    def test_feed_probe_requires_author_store_names(self):
        h = self.host(); store = '2ac59846-e789-51cd-bbae-6a472829aacf'
        def feed(*authors):
            items = [{'author': a, 'recommendation': {'session_id': '50000000-0000-4000-8000-000000000001', 'tracking': False}} for a in authors]
            return lambda method, path, headers=None, limit=0: (200, json.dumps({'items': items, 'strategy': 'rules-v1'}).encode())
        h.https = feed({'id': 'a', 'store_id': store}, {'id': 'b', 'store_id': None})
        self.assertTrue(type(h).recommendation_health(h))
        for authors in (({'id': 'a', 'name': 'x'},), ({'id': 'a', 'store_id': 'store-A'},), ('author',)):  # The previous API has no such field.
            h.https = feed(*authors)
            with self.subTest(authors=authors), self.assertRaisesRegex(ValueError, 'MAINLINE_AUTHOR_STORE_NOT_LIVE'): type(h).recommendation_health(h)

    def test_agent_probe_requires_the_live_engine_image(self):"""),
("        self.assertNotEqual(D.AGENT_IMAGE, D.OLD_AGENT_IMAGE)  # This release replaces the engine image.",
 "        self.assertEqual(D.AGENT_IMAGE, D.OLD_AGENT_IMAGE)  # This release keeps the engine image."),
], text=t)
print('ok')
