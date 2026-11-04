"""Derive creation-review-29 switch tooling from the committed creation-review-28 tooling.

Review29 = the management web only: the crowdfunding back office (store 众筹, platform 众筹审核 and 众筹与创作者设置;
cd1ed6648 and 73296a807), built locally from one committed source and sealed into the switch. The API image stays the
live review28 image (a1109e6f, its observed build receipt and in-image proofs are re-checked), CROWDFUNDING_ENABLED and
the five side tables stay; no schema or database change (backup and isolated restore rehearsal only). The web parts
(served contract, edge web pin, start validator pins, sealed web/ files) follow creation-review-17, the last web release.
derive-runtime.py is written by hand. Two renaming passes (review28 -> 29, then review27 -> 28) apply to the switch,
retention and test files; the run template and export keep every review28 image identity explicitly. Exact pins.
Run from the repository root:
  python ops/creation-review29-release-20261104/derivation/make_review29.py
"""
import ast, json
from pathlib import Path
ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT/'ops/creation-review28-release-20261104'; OUT = Path(__file__).resolve().parents[1]
LIVE = json.loads((SRC/'observed-switch-live.json').read_bytes())
R28_IMAGE = 'sha256:a1109e6fbf3d5221858767b4af0b21955148b264837e1a05c289a9d87128d717'
R27_IMAGE = 'sha256:864037ed7368ceba1a818e1d5cc4ae037e740084a659d4f27b0fd48b3a657408'
assert LIVE['switch']['status'] == 'creation-review28-service-live' and LIVE['switch']['image'] == R28_IMAGE and LIVE['switch']['previousImage'] == R27_IMAGE
assert LIVE['runtime']['manifestSha256'] == '2830e7db01915147fa25bcb5323fbbc320a804ebd2e883dca727284e44a562c2'
assert (OUT/'derive-runtime.py').is_file(), 'derive-runtime.py is hand-written first'
TABLES = "['community_settings', 'community_settings_events', 'crowdfunding_campaigns', 'crowdfunding_events', 'crowdfunding_reservations']"


def rename(s, old, new):
    for a, b in ((f'creation-review-{old}', f'creation-review-{new}'), (f'review{old}', f'review{new}'), (f'REVIEW{old}', f'REVIEW{new}'), (f'Review{old}', f'Review{new}')):
        s = s.replace(a, b)
    return s


def derive(name, reps, passes=True):
    s = (SRC/name).read_text(encoding='utf-8')
    if passes: s = rename(rename(s, '28', '29'), '27', '28')
    for old, new, count in reps:
        assert s.count(old) == count, (name, old[:100], s.count(old)); s = s.replace(old, new)
    (OUT/name).write_text(s, encoding='utf-8', newline='\n')
    return s


def docstring(name, new):
    s = (OUT/name).read_text(encoding='utf-8'); assert s.startswith('"""')
    end = s.index('"""', 3) + 3
    (OUT/name).write_text(new + s[end:], encoding='utf-8', newline='\n')


def pin_line(name, prefix, value):
    p = OUT/name; lines = p.read_text(encoding='utf-8').split('\n'); hits = [i for i, l in enumerate(lines) if l.startswith(prefix)]
    assert len(hits) == 1, (name, prefix); lines[hits[0]] = prefix + value
    p.write_text('\n'.join(lines), encoding='utf-8', newline='\n')


# ---------------- switch.py ----------------
derive('switch.py', [
    ("afterImage=D.IMAGE, imageChanged=True, beforeAgentImage", "afterImage=D.IMAGE, imageChanged=False, beforeAgentImage", 1),
    ("imageSourceCommit=D.IMAGE_SOURCE, webChanged=False, webSourceCommit=D.SOURCE", "imageSourceCommit=D.IMAGE_SOURCE, webChanged=True, webSourceCommit=D.SOURCE", 1),
    ("            # The new API image, the unchanged engine image and the old API image for recovery must be present.\n"
     "            require(D.OLD_IMAGE != D.IMAGE and",
     "            # The live API image (unchanged by this release: the web talks to it) and the unchanged engine image must be present.\n"
     "            require(D.OLD_IMAGE == D.IMAGE and", 1),
    # Review28 installed the five tables: they must be present (exact catalog) before and after.
    ("            require(DATABASE.crowdfunding_status(self) is False, 'MAINLINE_CROWDFUNDING_ALREADY_PRESENT')\n",
     "            require(DATABASE.crowdfunding_status(self) is True, 'MAINLINE_CROWDFUNDING_REQUIRED')\n", 1),
    # The second renaming pass turned creationReview27Live into 28; review27 itself stays recorded as live.
    ("creationReview26Live=True, creationReview28Live=True, creationReview29Live=(key == 'after'), crowdfundingLive=(key == 'after')",
     "creationReview26Live=True, creationReview27Live=True, creationReview28Live=True, creationReview29Live=(key == 'after'), crowdfundingLive=True, crowdfundingBackOfficeLive=(key == 'after')", 1),
    ("                phase = 'backup-rehearse-and-install-crowdfunding'", "                phase = 'backup-and-restore-rehearsal'", 1),
    ("                DATABASE.install(self)  # Backup, isolated restore + install rehearsal, then the production install.\n",
     "                DATABASE.backup(self)  # Encrypted backup and isolated restore rehearsal; no schema or data change.\n", 1),
    ("previousAgentImage=D.OLD_AGENT_IMAGE, imageChanged=True, admissionOpen=True", "previousAgentImage=D.OLD_AGENT_IMAGE, imageChanged=False, admissionOpen=True", 1),
    ("checkoutContract='commerce-checkout-v2', webChanged=False, previousServedWebManifestSha256", "checkoutContract='commerce-checkout-v2', webChanged=True, previousServedWebManifestSha256", 1),
    ("crowdfunding=True, crowdfundingEnabled=True, sideTablesInstalled=" + TABLES + ",",
     "crowdfunding=True, crowdfundingEnabled=True, crowdfundingBackOffice=True,", 1),
])
docstring('switch.py', '"""Review29 management web update (the crowdfunding back office) using the tested review28 switch and bounded recovery.\n'
    'The API image (review28), its environment, the engine, the edge routes and the database schema stay; the five crowdfunding\n'
    'tables must already match their exact catalog. Back up both databases and rehearse restoration before maintenance.\n'
    'On failure restart the prior runtime once. Do not restore databases automatically; already expired records pruned by the new API stay pruned.\n"""')
COMPLETE = ast.literal_eval([l for l in (SRC/'switch.py').read_text(encoding='utf-8').splitlines() if l.startswith('PREVIOUS_COMPLETE = ')][0][len('PREVIOUS_COMPLETE = '):])
REVIEW28_COMPLETE = dict(COMPLETE, manifestSha256=LIVE['runtime']['manifestSha256'], creationReview28Live=True, crowdfundingLive=True, retentionOwner='creation-review28')
pin_line('switch.py', 'PREVIOUS_COMPLETE = ', repr(REVIEW28_COMPLETE))
pin_line('switch.py', '# Exactly creation-review-', '28 switch.py complete_record(\'after\'), as written on the host 2026-11-04.')

# ---------------- retention.py and the unchanged files ----------------
derive('retention.py', [])
for name in ('database.py', 'identity.py', 'native.py', 'nginx-real-ip.py', 'mobile-auth-catalog.json', 'mobile-auth-catalog.sql',
             'viewing-history-catalog.json', 'viewing-history-catalog.sql', 'viewing-history-install.sql',
             'crowdfunding-install.sql', 'crowdfunding-catalog.sql', 'crowdfunding-catalog.json'):
    (OUT/name).write_bytes((SRC/name).read_bytes())

# ---------------- run-template.py ----------------
derive('run-template.py', [
    ('"""Sealed creation-review-29 service-switch entry (new API image; existing login integration, management web, engine and edge routes unchanged). Export inserts authenticated public code."""',
     '"""Sealed creation-review-29 service-switch entry (rebuilt management web: the crowdfunding back office; the live review28 API image,\n'
     'login integration, engine and edge routes unchanged). Export inserts authenticated public code."""', 1),
    ("RECEIPT_FOLDER = None  # Build job folder of the creation-review-29 images; set by prepare-switch.",
     "RECEIPT_FOLDER = None  # Build job folder of the creation-review-28 images (the live API image, unchanged); set by prepare-switch.", 1),
    ("    # Both images are pinned in the derivation; the sealed build receipt must name exactly them (the engine unchanged).\n"
     "    receipt = value['imageReceipt']\n"
     "    require(receipt['apiImage'] == D.IMAGE != D.OLD_IMAGE and",
     "    # Both images are pinned in the derivation and unchanged; the sealed review28 build receipt must name exactly them.\n"
     "    receipt = value['imageReceipt']\n"
     "    require(receipt['apiImage'] == D.IMAGE == D.OLD_IMAGE and", 1),
    ("    web = {}  # Existing jar/setup/secret mount definitions are preserved by derivation.\n",
     "    D.WEB, D.WEB_SOURCE = value['web']['manifestSha256'], value['web']['sourceManifestSha256']\n"
     "    D.SOURCE, D.WEB_FILES = value['web']['sourceCommit'], value['web']['files']\n"
     "    web = {n.removeprefix('web/'): b for n, b in files.items() if n.startswith('web/')}  # The sealed built bundle.\n", 1),
    ("    require(B.API_PARENT == D.OLD_IMAGE and B.AGENT_PARENT == D.OLD_AGENT_IMAGE, 'MAINLINE_IMAGE_PARENTS_CHANGED')",
     "    # B is the review28 image build tool: the live (unchanged) API image is its successor of the review27 image.\n"
     "    require(B.API_PARENT == " + repr(R27_IMAGE) + " != D.OLD_IMAGE == D.IMAGE and B.AGENT_PARENT == D.OLD_AGENT_IMAGE, 'MAINLINE_IMAGE_PARENTS_CHANGED')", 1),
    ("        # The same proofs as the image build: the new API image is exactly the successor of the live one, and the\n",
     "        # The proofs of the review28 image build, re-run: the live API image is exactly the successor of the review27 one, and the\n", 1),
    # The renaming passes moved both in-image verifiers on by one; the images (and their verifiers) are review27's and review28's.
    ("['/app/verify-review28-release-image.mjs', B.API_PARENT_SOURCE]", "['/app/verify-review27-release-image.mjs', B.API_PARENT_SOURCE]", 1),
    ("['/app/verify-review29-release-image.mjs', value['imageInputs']['api']['sourceSha256']]", "['/app/verify-review28-release-image.mjs', value['imageInputs']['api']['sourceSha256']]", 1),
])

# ---------------- prepare-switch.py ----------------
WEB_INPUT = """    built = json.loads(web['management-web-manifest.json'])
    D.WEB, D.WEB_SOURCE, D.WEB_FILES = sha(web['management-web-manifest.json']), built['sourceManifestSha256'], len(built['files'])
    D.SOURCE = built['sourceCommits']['baseline']
    require(re.fullmatch('[a-f0-9]{40}', D.SOURCE) is not None and built['sourceCommits'] == dict(baseline=D.SOURCE, pricing=D.SOURCE), 'MAINLINE_WEB_SOURCE_COMMIT')
    # The web is built from a later commit than the image; the server and engine code it talks to must be identical.
    for path in ('server', 'ido-ai-engine/backend/app'):
        require(subprocess.run(['git', 'diff', '--quiet', D.IMAGE_SOURCE, D.SOURCE, '--', path], cwd=ROOT).returncode == 0, 'MAINLINE_WEB_SOURCE_DRIFT')
"""
derive('prepare-switch.py', [
    ('"""Export review29 from committed tools, the exact live review28 runtime, and the observed review29 image receipt."""',
     '"""Export review29 from committed tools, the exact live review28 runtime, the observed review28 image receipt (that image is\n'
     'live and unchanged) and a management web built from one committed source."""', 1),
    ("IMAGE_TOOLS = HERE  # Image build tool and observed receipt live beside the switch.",
     "IMAGE_TOOLS = 'ops/creation-review28-release-20261104/'  # The live API image's build tool and observed receipt (review28).", 1),
    ("IMAGE_ARCHIVE = 'deliverables/creation-review29-release-20261104-images-v2/creation-review29-images-20261104-v2.tar.gz'",
     "IMAGE_ARCHIVE = 'deliverables/creation-review28-release-20261104-images-v2/creation-review28-images-20261104-v2.tar.gz'\n"
     "API_IMAGE_PARENT = " + repr(R27_IMAGE) + "  # The review27 image the live review28 image was built on.", 1),
    ("status='review29-api-source-verified'", "status='review28-api-source-verified'", 1),
    ("'creation-review29-images-built-not-deployed'", "'creation-review28-images-built-not-deployed'", 2),
    ("    require(web == {}, 'MAINLINE_UNEXPECTED_WEB_INPUT')\n", WEB_INPUT, 1),
    ("    files['deployment-common.py'] = old['operations/deployment-common.py']\n    require(inputs['api']['parentImage'] == D.OLD_IMAGE and",
     "    files['deployment-common.py'] = old['operations/deployment-common.py']\n    files.update({'web/'+n: b for n, b in web.items()})\n"
     "    require(inputs['api']['parentImage'] == API_IMAGE_PARENT and D.IMAGE == D.OLD_IMAGE and", 1),
    ("imageReceipt=image_receipt(inputs, observed, files['build-images.py']))",
     "imageReceipt=image_receipt(inputs, observed, files['build-images.py']),\n"
     "        web=dict(manifestSha256=D.WEB, sourceManifestSha256=D.WEB_SOURCE, sourceCommit=D.SOURCE, files=D.WEB_FILES))", 1),
    ("'核对镜像回执、旧版运行目录、上次成功切换记录及现有短信配置，并确认众筹新表尚不存在。后台任务会保存检查日志；不切换服务、不修改数据库、不发送短信。'",
     "'核对镜像回执（API 镜像沿用 review28，不变）、旧版运行目录、上次成功切换记录、现有短信配置和众筹表结构。后台任务会保存检查日志；不切换服务、不修改数据库、不发送短信。'", 1),
    ("'先关闭入口，加密备份并验证应用和登录数据库可恢复，并在隔离容器里先试装众筹新表、逐项核对表结构；随后在正式库新增 5 张众筹表（只新增，不改原有表、数据和迁移记录），再切换 API 镜像并打开众筹开关。现有运行单元会重启；通过健康检查后开放入口。现有短信密钥、协议版本和登录插件保持不变。失败时恢复旧运行版本一次并保留新表（旧版不使用它们）；不自动恢复数据库",
     "'先关闭入口，加密备份并验证应用和登录数据库可恢复，再换上新的管理后台网页（店铺众筹、平台众筹审核、众筹与创作者设置）。API 镜像、众筹开关、数据库结构、短信密钥、协议版本和登录插件都不变。现有运行单元会重启；通过健康检查后开放入口。失败时恢复旧运行版本一次；不自动恢复数据库", 1),
    ("    p = argparse.ArgumentParser(); p.add_argument('commit'); p.add_argument('live_runtime'); p.add_argument('destination')\n",
     "    p = argparse.ArgumentParser(); p.add_argument('commit'); p.add_argument('live_runtime'); p.add_argument('built_web'); p.add_argument('destination')\n", 1),
    ("    print(json.dumps(export(a.commit, old, {}, a.destination)))",
     "    built = json.loads((Path(a.built_web)/'management-web-manifest.json').read_bytes())\n"
     "    web = read_tree(a.built_web, ['management-web-manifest.json', *[row['path'] for row in built['files']]])\n"
     "    print(json.dumps(export(a.commit, old, web, a.destination)))", 1),
])

# ---------------- test_switch.py ----------------
DERIVE_TESTS = '''class DeriveTests(unittest.TestCase):
    def test_changes_only_the_web_and_relocation(self):
        semantic = sorted(n for n in expected if n in old and not n.startswith('management-web/') and n != 'ai-deployment-manifest.json'
                          and expected[n].replace(D.AFTER.encode(), D.BEFORE.encode()) != old[n])
        self.assertEqual(semantic, ['release/'+D.ID+'/remote-edge.mjs', 'runtime/linux-release.py', 'runtime/linux-runtime-template.json',
                                    'runtime/linux-runtime.py', 'runtime/linux-start.py'])
        self.assertEqual(expected[D.JAR], old[D.JAR]); self.assertEqual(expected[D.SETUP], old[D.SETUP])
        served = D.sha(expected['management-web/management-web-manifest.json'])
        # The edge changes only its pinned web manifest; routes (creation-review-13's model-card policy included) stay byte-equal.
        self.assertEqual(expected[D.EDGE].replace(served.encode(), D.OLD_WEB.encode()), old[D.EDGE]); self.assertEqual(expected[D.EDGE].count(D.CARD_ROUTE), 1)
        self.assertEqual({n.removeprefix('management-web/') for n in expected if n.startswith('management-web/')}, set(web))
        self.assertEqual({n for n in old if not n.startswith('management-web/')}, {n for n in expected if not n.startswith('management-web/')})
        before = json.loads(old['runtime/linux-runtime-template.json'])
        after = json.loads(expected['runtime/linux-runtime-template.json'].replace(D.AFTER.encode(), D.BEFORE.encode()))
        self.assertEqual(after['compose'], before['compose'])  # No service change: API image, flag, mounts, limits and engine equal.
        self.assertEqual((after['compose']['services']['api']['image'], after['compose']['services']['api']['environment'][D.FLAG]), (D.OLD_IMAGE, 'true'))
        self.assertEqual([x['name'] for x, y in zip(before['launchers'], after['launchers']) if x != y], ['remote-edge.mjs'])
        manifest = json.loads(expected['ai-deployment-manifest.json'])
        parent = json.loads(old['ai-deployment-manifest.json'])
        changed = {'files', 'destination', 'parentManifestSha256', 'oldTemplateSha256', 'newTemplateSha256'}
        self.assertEqual({k: v for k, v in manifest.items() if k not in changed and k != 'creationReview29Release'},
                         {k: v for k, v in parent.items() if k not in changed})
        release = manifest['creationReview29Release']
        self.assertEqual((release['image'], release['previousImage'], release['agentImage'], release['imageSourceCommit'], release['imageChanged'], release['webChanged']),
                         (D.OLD_IMAGE, D.OLD_IMAGE, D.OLD_AGENT_IMAGE, D.IMAGE_SOURCE, False, True))
        self.assertEqual((release['servedWebManifestSha256'], release['previousServedWebManifestSha256'], release['webSourceCommit'], release['schemaChanges']), (served, D.OLD_WEB, D.SOURCE, 0))

    def test_the_built_web_carries_the_crowdfunding_back_office(self):
        names = [row['path'] for row in _built['files']]
        self.assertTrue(any(n.startswith('assets/StoreCrowdfundingPage-') for n in names))
        self.assertTrue(any(n.startswith('assets/PlatformCrowdfundingPages-') for n in names))
        self.assertEqual(_built['environment']['VITE_API_BASE_URL'], 'https://staging.fcztcx.com/mobile-candidate/app-api')

    def test_a_changed_web_byte_is_refused(self):
        name = next(row['path'] for row in _built['files'])
        with self.assertRaisesRegex(ValueError, 'REVIEW_WEB_CHANGED'):
            D.derive(old.__getitem__, lambda n: web[n] + (b' ' if n == name else b''))

    def test_every_sampled_changed_parent_file_is_rejected(self):
        for name in [D.JAR, D.SETUP, *list(old)[::7]]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                D.derive(lambda n: old[n] + (b' ' if n == name else b''), web.__getitem__)

    def test_a_changed_image_or_edge_is_refused(self):
        with patch.object(D, 'IMAGE', 'sha256:' + 'd' * 64), self.assertRaisesRegex(ValueError, 'REVIEW_IMAGE_CHANGED'):
            D.derive(old.__getitem__, web.__getitem__)
        changed = dict(old); changed[D.EDGE] = old[D.EDGE].replace(D.CARD_ROUTE, rb'system-models\\/[a-f0-9-]{36}\\/content|')
        manifest = json.loads(old['ai-deployment-manifest.json']); manifest['files'][D.EDGE] = D.pin(changed[D.EDGE])
        changed['ai-deployment-manifest.json'] = D.canonical(manifest)
        with patch.object(D, 'PARENT', D.sha(changed['ai-deployment-manifest.json'])), self.assertRaisesRegex(ValueError, 'REVIEW_EDGE_ROUTES_CHANGED'):
            D.derive(changed.__getitem__, web.__getitem__)


'''
text = derive('test_switch.py', [
    ('"""Review29 API-only switch tests.', '"""Review29 web-only switch tests (the live review28 API image is kept).', 1),
    ("LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.tmp/live-review28'))\n",
     "LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.tmp/live-review28'))\nBUILT_WEB = Path(os.environ.get('BUILT_WEB', ROOT/'.tmp/review29-web-built'))\n", 1),
    ("web = {}\nexpected = D.derive(old.__getitem__, web.__getitem__)\n",
     "_built = json.loads((BUILT_WEB/'management-web-manifest.json').read_bytes())\n"
     "web = {n: (BUILT_WEB/n).read_bytes() for n in ['management-web-manifest.json', *[row['path'] for row in _built['files']]]}\n"
     "D.WEB, D.WEB_SOURCE, D.WEB_FILES = D.sha(web['management-web-manifest.json']), _built['sourceManifestSha256'], len(_built['files'])\n"
     "D.SOURCE = _built['sourceCommits']['baseline']\n"
     "expected = D.derive(old.__getitem__, web.__getitem__)\n", 1),
    ("('creation-review29-service-live', D.IMAGE, D.OLD_AGENT_IMAGE, True, True, False))",
     "('creation-review29-service-live', D.OLD_IMAGE, D.OLD_AGENT_IMAGE, True, True, True))", 1),
    ("        self.assertEqual((result['sideTablesInstalled'], result['crowdfunding'], result['crowdfundingEnabled']), (" + TABLES + ", True, True))\n",
     "        self.assertEqual((result['crowdfunding'], result['crowdfundingEnabled'], result['crowdfundingBackOffice'], result['imageChanged']), (True, True, True, False))\n"
     "        self.assertNotIn('sideTablesInstalled', result)\n", 1),
    ("self.assertIs(complete['crowdfundingLive'], True)\n",
     "self.assertIs(complete['crowdfundingLive'], True); self.assertIs(complete['crowdfundingBackOfficeLive'], True); self.assertIs(complete['creationReview27Live'], True)\n", 1),
])
start = text.index('class DeriveTests(unittest.TestCase):\n'); end = text.index('class PreviousSwitchTests(unittest.TestCase):\n')
text = text[:start] + DERIVE_TESTS + text[end:]
(OUT/'test_switch.py').write_text(text, encoding='utf-8', newline='\n')
print('derived review29 switch tooling')
