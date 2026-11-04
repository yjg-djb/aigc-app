"""Derive creation-review-31 switch tooling from the committed creation-review-30 tooling.

Review31 = the API image only: the live a1109e6f is replaced by its flattened image (2 layers instead of 479), which
the flatten job (ops/flatten-api-20261104, fc8f9dade) proved equal path for path (type, mode, owner, size, link,
content), in configuration and in the review28 in-image proof. The web (review30's), the engine, the flag, the tables
and the schema stay. derive-runtime.py is hand-written (review28's image-only shape on the review30 parent). Two
renaming passes (review30 -> 31, then review29 -> 30) apply to the rest; review28 image identities are untouched by
them. The image proof chain moves from review28's build receipt to the flatten receipt. Exact pins. Run from the root:
  python ops/creation-review31-release-20261104/derivation/make_review31.py
"""
import ast, json
from pathlib import Path
ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT/'ops/creation-review30-release-20261104'; OUT = Path(__file__).resolve().parents[1]
LIVE = json.loads((SRC/'observed-switch-live.json').read_bytes())
FLAT = json.loads((ROOT/'ops/flatten-api-20261104/observed-flatten-receipt.json').read_bytes())
R30_MANIFEST = '842821480726cc290d617271d5c3271caa3ede22f9b8a8b8aff94a64482489f4'
assert LIVE['switch']['status'] == 'creation-review30-service-live' and LIVE['runtime']['manifestSha256'] == R30_MANIFEST
assert FLAT['receipt']['sourceImage'] == LIVE['switch']['image'] and FLAT['receipt']['runtime']['manifestSha256'] == R30_MANIFEST
assert (OUT/'derive-runtime.py').is_file(), 'derive-runtime.py is hand-written first'


def rename(s, old, new):
    for a, b in ((f'creation-review-{old}', f'creation-review-{new}'), (f'review{old}', f'review{new}'), (f'REVIEW{old}', f'REVIEW{new}'), (f'Review{old}', f'Review{new}')):
        s = s.replace(a, b)
    return s


def derive(name, reps):
    s = rename(rename((SRC/name).read_text(encoding='utf-8'), '30', '31'), '29', '30')
    for old, new, count in reps:
        assert s.count(old) == count, (name, old[:100], s.count(old)); s = s.replace(old, new)
    (OUT/name).write_text(s, encoding='utf-8', newline='\n')
    return s


def docstring(name, new):
    s = (OUT/name).read_text(encoding='utf-8'); assert s.startswith('"""')
    (OUT/name).write_text(new + s[s.index('"""', 3) + 3:], encoding='utf-8', newline='\n')


def pin_line(name, prefix, value):
    p = OUT/name; lines = p.read_text(encoding='utf-8').split('\n'); hits = [i for i, l in enumerate(lines) if l.startswith(prefix)]
    assert len(hits) == 1, (name, prefix); lines[hits[0]] = prefix + value
    p.write_text('\n'.join(lines), encoding='utf-8', newline='\n')


# ---------------- switch.py ----------------
derive('switch.py', [
    ("afterImage=D.IMAGE, imageChanged=False, beforeAgentImage", "afterImage=D.IMAGE, imageChanged=True, beforeAgentImage", 1),
    ("imageSourceCommit=D.IMAGE_SOURCE, webChanged=True, webSourceCommit=D.SOURCE", "imageSourceCommit=D.IMAGE_SOURCE, webChanged=False, webSourceCommit=D.SOURCE", 1),
    ("            # The live API image (unchanged by this release: the web talks to it) and the unchanged engine image must be present.\n"
     "            require(D.OLD_IMAGE == D.IMAGE and",
     "            # The flat API image, the unchanged engine image and the old API image for recovery must be present.\n"
     "            require(D.OLD_IMAGE != D.IMAGE and", 1),
    # The second renaming pass turned creationReview29Live into 30; review29 itself stays recorded as live.
    ("creationReview28Live=True, creationReview30Live=True, creationReview31Live=(key == 'after'), crowdfundingLive=True, crowdfundingBackOfficeLive=True, scopedManagementCssLive=(key == 'after')",
     "creationReview28Live=True, creationReview29Live=True, creationReview30Live=True, creationReview31Live=(key == 'after'), crowdfundingLive=True, crowdfundingBackOfficeLive=True, scopedManagementCssLive=True, flattenedApiImageLive=(key == 'after')", 1),
    ("previousAgentImage=D.OLD_AGENT_IMAGE, imageChanged=False, admissionOpen=True", "previousAgentImage=D.OLD_AGENT_IMAGE, imageChanged=True, admissionOpen=True", 1),
    ("checkoutContract='commerce-checkout-v2', webChanged=True, previousServedWebManifestSha256", "checkoutContract='commerce-checkout-v2', webChanged=False, previousServedWebManifestSha256", 1),
    ("crowdfundingBackOffice=True, scopedManagementCss=True,", "crowdfundingBackOffice=True, scopedManagementCss=True, flattenedApiImage=True,", 1),
])
docstring('switch.py', '"""Review31 API image update to the flattened image of the live one (proven identical by the flatten job), using the\n'
    'tested review30 switch and bounded recovery. The web (review30), the API environment, the engine, the edge routes and the\n'
    'database schema stay; the five crowdfunding tables must already match their exact catalog. Back up both databases and\n'
    'rehearse restoration before maintenance.\n'
    'On failure restart the prior runtime once. Do not restore databases automatically; already expired records pruned by the new API stay pruned.\n"""')
COMPLETE = ast.literal_eval([l for l in (SRC/'switch.py').read_text(encoding='utf-8').splitlines() if l.startswith('PREVIOUS_COMPLETE = ')][0][len('PREVIOUS_COMPLETE = '):])
REVIEW30_COMPLETE = dict(COMPLETE, manifestSha256=R30_MANIFEST, creationReview30Live=True, scopedManagementCssLive=True, retentionOwner='creation-review30')
pin_line('switch.py', 'PREVIOUS_COMPLETE = ', repr(REVIEW30_COMPLETE))
pin_line('switch.py', '# Exactly creation-review-', '30 switch.py complete_record(\'after\'), as written on the host 2026-11-04.')

derive('retention.py', [])
for name in ('database.py', 'identity.py', 'native.py', 'nginx-real-ip.py', 'mobile-auth-catalog.json', 'mobile-auth-catalog.sql',
             'viewing-history-catalog.json', 'viewing-history-catalog.sql', 'viewing-history-install.sql',
             'crowdfunding-install.sql', 'crowdfunding-catalog.sql', 'crowdfunding-catalog.json'):
    (OUT/name).write_bytes((SRC/name).read_bytes())

# ---------------- run-template.py ----------------
derive('run-template.py', [
    ('"""Sealed creation-review-31 service-switch entry (rebuilt management web: scoped Tailwind scan; the live review28 API image,\n'
     'login integration, engine and edge routes unchanged). Export inserts authenticated public code."""',
     '"""Sealed creation-review-31 service-switch entry (the flattened API image; login integration, management web, engine and\n'
     'edge routes unchanged). Export inserts authenticated public code."""', 1),
    ("RECEIPT_FOLDER = None  # Build job folder of the creation-review-28 images (the live API image, unchanged); set by prepare-switch.",
     "RECEIPT_FOLDER = None  # Job folder of the API image flatten (its receipt.json); set by prepare-switch.", 1),
    ("    # Both images are pinned in the derivation and unchanged; the sealed review28 build receipt must name exactly them.\n"
     "    receipt = value['imageReceipt']\n"
     "    require(receipt['apiImage'] == D.IMAGE == D.OLD_IMAGE and receipt['agentImage'] == D.AGENT_IMAGE == D.OLD_AGENT_IMAGE and receipt['agentUnchanged'] is True\n"
     "            and receipt['sourceCommit'] == D.IMAGE_SOURCE, 'MAINLINE_IMAGE_CHANGED')\n",
     "    # The sealed flatten receipt names the flat image of the live API image (the engine unchanged); it is re-read on the host.\n"
     "    receipt = value['imageReceipt']\n"
     "    require(receipt['status'] == 'api-image-flattened-not-deployed' and receipt['flatImage'] == D.IMAGE != D.OLD_IMAGE == receipt['sourceImage']\n"
     "            and receipt['agentImage'] == D.AGENT_IMAGE == D.OLD_AGENT_IMAGE and receipt['apiProof']['sourceCommit'] == D.IMAGE_SOURCE, 'MAINLINE_IMAGE_CHANGED')\n", 1),
    ("    D.WEB, D.WEB_SOURCE = value['web']['manifestSha256'], value['web']['sourceManifestSha256']\n"
     "    D.SOURCE, D.WEB_FILES = value['web']['sourceCommit'], value['web']['files']\n"
     "    web = {n.removeprefix('web/'): b for n, b in files.items() if n.startswith('web/')}  # The sealed built bundle.\n",
     "    web = {}  # The management web is unchanged (creation-review-30's).\n", 1),
    ("    # B is the review28 image build tool: the live (unchanged) API image is its successor of the review27 image.\n"
     "    require(B.API_PARENT == 'sha256:864037ed7368ceba1a818e1d5cc4ae037e740084a659d4f27b0fd48b3a657408' != D.OLD_IMAGE == D.IMAGE and B.AGENT_PARENT == D.OLD_AGENT_IMAGE, 'MAINLINE_IMAGE_PARENTS_CHANGED')\n"
     "\n"
     "    def image_check(common):\n"
     "        # The proofs of the review28 image build, re-run: the live API image is exactly the successor of the review27 one, and the\n"
     "        # unchanged engine image still gives its own creation-review-12 proof.\n"
     "        images = {n: common.inspect('image', n) for n in (B.API_PARENT, D.IMAGE, B.AGENT_PARENT)}\n"
     "        require(all(images[n]['Id'] == n for n in images), 'MAINLINE_IMAGE_MISSING')\n"
     "        B.verify_successor(images[B.API_PARENT], images[D.IMAGE], value['imageInputs']['api']['labels'])\n"
     "        receipt = value['imageReceipt']\n"
     "        for image, entry, arguments, proof in (\n"
     "            (B.API_PARENT, 'node', ['/app/verify-review27-release-image.mjs', B.API_PARENT_SOURCE], B.API_PARENT_PROOF),\n"
     "            (D.IMAGE, 'node', ['/app/verify-review28-release-image.mjs', value['imageInputs']['api']['sourceSha256']], receipt['apiProof']),\n"
     "            (B.AGENT_PARENT, 'python', ['-I', '-B', '/app/verify-creation-review12-agent.py', 'successor'], receipt['agentProof'])):\n",
     "    # B is the review28 image build tool; only its proof of the unchanged engine image is used.\n"
     "    require(B.AGENT_PARENT == D.OLD_AGENT_IMAGE == D.AGENT_IMAGE, 'MAINLINE_IMAGE_PARENTS_CHANGED')\n"
     "\n"
     "    def image_check(common):\n"
     "        # The flat image is content-addressed: the flatten job proved this id equal to the live image file for file. Re-check\n"
     "        # its shape (two layers, flattened-from the live image, same configuration) and re-run the API and engine proofs.\n"
     "        receipt = value['imageReceipt']\n"
     "        images = {n: common.inspect('image', n) for n in (D.OLD_IMAGE, D.IMAGE, B.AGENT_PARENT)}\n"
     "        require(all(images[n]['Id'] == n for n in images), 'MAINLINE_IMAGE_MISSING')\n"
     "        flat, live = images[D.IMAGE], images[D.OLD_IMAGE]\n"
     "        require(len(flat['RootFS']['Layers']) == receipt['flatLayers'] == 2 and (flat['Config'].get('Labels') or {}).get('io.ido.flattened-from') == D.OLD_IMAGE\n"
     "                and all(flat['Config'].get(k) == live['Config'].get(k) for k in receipt['configKeysEqual']), 'MAINLINE_FLAT_IMAGE_CHANGED')\n"
     "        for image, entry, arguments, proof in (\n"
     "            (D.IMAGE, 'node', ['/app/verify-review28-release-image.mjs', value['imageInputs']['api']['sourceSha256']], receipt['apiProof']),\n"
     "            (B.AGENT_PARENT, 'python', ['-I', '-B', '/app/verify-creation-review12-agent.py', 'successor'], B.AGENT_PARENT_PROOF)):\n", 1),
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
FLAT_RECEIPT = '''def flat_receipt(flat, build_receipt, D):
    """The observed flatten receipt, consistent with the live image's own build receipt and the live runtime."""
    receipt = flat['receipt']
    require(receipt['status'] == 'api-image-flattened-not-deployed' and receipt['sourceImage'] == D.OLD_IMAGE and receipt['flatImage'] == D.IMAGE
            and receipt['agentImage'] == D.AGENT_IMAGE and receipt['apiProof'] == build_receipt['apiProof'] and receipt['flatLayers'] == 2
            and receipt['runtime']['manifestSha256'] == D.PARENT and receipt['runtime']['templateSha256'] == D.OLD_TEMPLATE
            and receipt['servicesChanged'] is False and receipt['databaseWrites'] == 0 and receipt['tree']['paths'] > 0, 'MAINLINE_FLAT_RECEIPT')
    return receipt


def assemble(commit, old, web):'''
derive('prepare-switch.py', [
    ('"""Export review31 from committed tools, the exact live review30 runtime, the observed review28 image receipt (that image is\n'
     'live and unchanged) and a management web built from one committed source."""',
     '"""Export review31 from committed tools, the exact live review30 runtime and the observed flatten receipt of the live\n'
     '(review28) API image, with that image\'s own build receipt and inputs; the management web is unchanged."""', 1),
    ("IMAGE_ARCHIVE_SHA = 'a91dcd77b89b170a632403db0f5951c610cf9fa4beb1ce3233d586dd5a53a34a'\n",
     "IMAGE_ARCHIVE_SHA = 'a91dcd77b89b170a632403db0f5951c610cf9fa4beb1ce3233d586dd5a53a34a'\n"
     "FLATTEN = 'ops/flatten-api-20261104/'  # The flatten job's tool and observed receipt.\n", 1),
    ("def assemble(commit, old, web):", FLAT_RECEIPT, 1),
    (WEB_INPUT, "    require(web == {}, 'MAINLINE_UNEXPECTED_WEB_INPUT')\n", 1),
    ("    require(observed['apiImage'] == D.IMAGE and observed['agentImage'] == D.AGENT_IMAGE and inputs['sourceCommit'] == D.IMAGE_SOURCE, 'MAINLINE_AI_IMAGE_CHANGED')\n",
     "    flat = json.loads(blob(commit, FLATTEN+'observed-flatten-receipt.json'))\n"
     "    require(observed['apiImage'] == D.OLD_IMAGE and observed['agentImage'] == D.AGENT_IMAGE and inputs['sourceCommit'] == D.IMAGE_SOURCE, 'MAINLINE_AI_IMAGE_CHANGED')\n", 1),
    ("    files.update({'web/'+n: b for n, b in web.items()})\n", "", 1),
    ("and D.IMAGE == D.OLD_IMAGE and inputs['agent']", "and D.IMAGE != D.OLD_IMAGE and inputs['agent']", 1),
    ("imageReceipt=image_receipt(inputs, observed, files['build-images.py']),\n"
     "        web=dict(manifestSha256=D.WEB, sourceManifestSha256=D.WEB_SOURCE, sourceCommit=D.SOURCE, files=D.WEB_FILES))",
     "imageReceipt=flat_receipt(flat, image_receipt(inputs, observed, files['build-images.py']), D))", 1),
    ("    receipt_folder = observed['unit']\n", "    receipt_folder = flat['unit']\n", 1),
    ("image=value['imageReceipt']['apiImage'], agentImage=", "image=value['imageReceipt']['flatImage'], agentImage=", 1),
    ("'核对镜像回执（API 镜像沿用 review28，不变）、旧版运行目录、上次成功切换记录、现有短信配置和众筹表结构。",
     "'核对压平镜像的回执、旧版运行目录、上次成功切换记录、现有短信配置和众筹表结构。", 1),
    ("再换上新的管理后台网页（页面和功能不变，首屏样式文件从约 180 KiB 减到约 60 KiB）。API 镜像、众筹开关",
     "再把 API 换成压平后的镜像（文件与原镜像逐个一致，层数从 479 减到 2）。管理后台网页、众筹开关", 1),
    ("    p = argparse.ArgumentParser(); p.add_argument('commit'); p.add_argument('live_runtime'); p.add_argument('built_web'); p.add_argument('destination')\n",
     "    p = argparse.ArgumentParser(); p.add_argument('commit'); p.add_argument('live_runtime'); p.add_argument('destination')\n", 1),
    ("    built = json.loads((Path(a.built_web)/'management-web-manifest.json').read_bytes())\n"
     "    web = read_tree(a.built_web, ['management-web-manifest.json', *[row['path'] for row in built['files']]])\n"
     "    print(json.dumps(export(a.commit, old, web, a.destination)))",
     "    print(json.dumps(export(a.commit, old, {}, a.destination)))", 1),
])

# ---------------- test_switch.py ----------------
DERIVE_TESTS = '''class DeriveTests(unittest.TestCase):
    def test_only_the_api_image_and_root_bindings_change(self):
        semantic = sorted(n for n in expected if n != 'ai-deployment-manifest.json' and expected[n].replace(D.AFTER.encode(), D.BEFORE.encode()) != old[n])
        self.assertEqual(semantic, ['runtime/linux-release.py', 'runtime/linux-runtime-template.json', 'runtime/linux-runtime.py'])
        self.assertEqual(set(expected), set(old))
        self.assertEqual(expected[D.JAR], old[D.JAR]); self.assertEqual(expected[D.SETUP], old[D.SETUP])
        self.assertTrue(all(expected[n] == old[n] for n in old if n.startswith('management-web/')))
        before = json.loads(old['runtime/linux-runtime-template.json'])
        after = json.loads(expected['runtime/linux-runtime-template.json'].replace(D.AFTER.encode(), D.BEFORE.encode()))
        self.assertEqual((after['compose']['services']['api']['image'], before['compose']['services']['api']['image']), (D.IMAGE, D.OLD_IMAGE))
        self.assertEqual(after['compose']['services']['api']['environment'][D.FLAG], 'true')
        after['compose']['services']['api']['image'] = D.OLD_IMAGE
        self.assertEqual(after, before)  # Mounts, environment, native settings, plugin pins, edge and every other service equal.
        manifest = json.loads(expected['ai-deployment-manifest.json']); parent = json.loads(old['ai-deployment-manifest.json'])
        changed = {'files', 'destination', 'parentManifestSha256', 'oldTemplateSha256', 'newTemplateSha256'}
        self.assertEqual({k: v for k, v in manifest.items() if k not in changed and k != 'creationReview31Release'}, {k: v for k, v in parent.items() if k not in changed})
        release = manifest['creationReview31Release']
        self.assertEqual((release['image'], release['previousImage'], release['flattenedFrom'], release['imageChanged'], release['webChanged']),
                         (D.IMAGE, D.OLD_IMAGE, D.OLD_IMAGE, True, False))

    def test_the_image_is_the_observed_flat_image(self):
        flat = json.loads((ROOT/'ops/flatten-api-20261104/observed-flatten-receipt.json').read_bytes())['receipt']
        self.assertEqual((flat['flatImage'], flat['sourceImage'], flat['flatLayers'], flat['sourceLayers']), (D.IMAGE, D.OLD_IMAGE, 2, 479))
        self.assertEqual(flat['runtime']['manifestSha256'], D.PARENT)

    def test_every_sampled_changed_parent_file_is_rejected(self):
        for name in [D.JAR, D.SETUP, *list(old)[::7]]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                D.derive(lambda n: old[n] + (b' ' if n == name else b''))

    def test_unset_or_unchanged_image_is_rejected(self):
        for image in (None, D.OLD_IMAGE):
            with patch.object(D, 'IMAGE', image), self.assertRaisesRegex(ValueError, 'REVIEW_IMAGE_UNSET'):
                D.derive(old.__getitem__)


'''
text = derive('test_switch.py', [
    ('"""Review31 web-only switch tests (the live review30 API image is kept).', '"""Review31 API-image-only switch tests (the flattened image of the live one).', 1),
    ("BUILT_WEB = Path(os.environ.get('BUILT_WEB', ROOT/'.tmp/review31-web-built'))\n", "", 1),
    ("_built = json.loads((BUILT_WEB/'management-web-manifest.json').read_bytes())\n"
     "web = {n: (BUILT_WEB/n).read_bytes() for n in ['management-web-manifest.json', *[row['path'] for row in _built['files']]]}\n"
     "D.WEB, D.WEB_SOURCE, D.WEB_FILES = D.sha(web['management-web-manifest.json']), _built['sourceManifestSha256'], len(_built['files'])\n"
     "D.SOURCE = _built['sourceCommits']['baseline']\n", "web = {}\n", 1),
    ("('creation-review31-service-live', D.OLD_IMAGE, D.OLD_AGENT_IMAGE, True, True, True))", "('creation-review31-service-live', D.IMAGE, D.OLD_AGENT_IMAGE, True, True, False))", 1),
    ("(result['crowdfunding'], result['crowdfundingEnabled'], result['crowdfundingBackOffice'], result['imageChanged']), (True, True, True, False))",
     "(result['crowdfunding'], result['crowdfundingEnabled'], result['crowdfundingBackOffice'], result['imageChanged'], result['flattenedApiImage']), (True, True, True, True, True))", 1),
    ("self.assertIs(complete['scopedManagementCssLive'], True); self.assertIs(result['scopedManagementCss'], True)\n",
     "self.assertIs(complete['scopedManagementCssLive'], True); self.assertIs(result['scopedManagementCss'], True)\n"
     "        self.assertIs(complete['flattenedApiImageLive'], True); self.assertIs(complete['creationReview29Live'], True); self.assertIs(complete['creationReview30Live'], True)\n", 1),
])
start = text.index('class DeriveTests(unittest.TestCase):\n'); end = text.index('class PreviousSwitchTests(unittest.TestCase):\n')
(OUT/'test_switch.py').write_text(text[:start] + DERIVE_TESTS + text[end:], encoding='utf-8', newline='\n')
for name in ('run-template.py', 'prepare-switch.py', 'switch.py'):
    s = (OUT/name).read_text(encoding='utf-8')
    assert "value['web']" not in s and 'built_web' not in s, name
print('derived review31 switch tooling')
