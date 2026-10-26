"""Derive the creation-review-12 switch from the creation-review-10 switch (viewing history, retention with 90-day
prune), with both images changing (as creation-review-9) and a rebuilt management web (as photos-fix 2026-10-18).
derive-runtime.py is written by hand beside this script."""
from pathlib import Path

OPS = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013\ops')
R10, DST = OPS / 'creation-review10-release-20261020', OPS / 'creation-review12-release-20261026'
R9_MANIFEST, R10_MANIFEST = '9ac885fff98106d703a1af671b3998e3335a816622f9cf75e87de4e4da56f065', '134da01ef409aa50cb8a3861512f3b7a4c9b0996049d2c4b8cc2a050b70fa6b0'
R10_ARCHIVE, R12_ARCHIVE = '73fdbcd7ed3b53f52a38bb64d0dc4ed58397796b0fb2dadeb3b63a3c85dacc95', 'fcd484872ec79893b4bad60f22022e77cc17f052b744972e60c9d93a1f8b1138'
TMPDIR_OLD = "    with tempfile.TemporaryDirectory(prefix='ido-ai-docker-', dir='/run') as config:\\n"
TMPDIR_NEW = "    with tempfile.TemporaryDirectory(prefix='ido-ai-docker-', dir=PRIVATE) as config:\\n"


def renamed(name):
    t = (R10 / name).read_text(encoding='utf-8').replace('\r\n', '\n')
    for a, b in (('creation-review10', 'creation-review12'), ('CREATION_REVIEW10', 'CREATION_REVIEW12'), ('creation-review-10', 'creation-review-12'),
                 ('review10', 'review12'), ('REVIEW10', 'REVIEW12'), ('Review10', 'Review12')):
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


# ---------------- switch.py ----------------
t = renamed('switch.py')
make('switch.py', [
(block(t, '"""One service switch:', 'import json'), '''"""One service switch: live creation-review-10 runtime -> creation-review-12 runtime (new API and engine images and the
rebuilt management web: stage-2 multi-category processes; the edge's routes are unchanged).

Uses the pinned owner/unit/state-transition algorithms of the 2026-10-08 feed switch, as the 2026-10-14
management-link, management-ux and mainline switches did.
No schema or migration-ledger change, database restore, payment or mobile build; images were built and proven beforehand.
The viewing-history side table installed by creation-review-10 must be present with its exact catalog. Encrypted
backup with isolated restore rehearsal precedes any stop. Failure restores the old runtime once.
"""
'''),
("PREVIOUS = 'creation-review9-switch-20261020-v1'", "PREVIOUS = 'creation-review10-switch-20261020-v1'"),
("FOLDER = 'creation-review12-switch-20261020-v1'", "FOLDER = 'creation-review12-switch-20261026-v1'"),
(block(t, "# Exactly creation-review-9 switch.py complete_record('after')", "\n\n\ndef require("),
 f"""# Exactly creation-review-10 switch.py complete_record('after'), as written on the host 2026-10-20.
PREVIOUS_COMPLETE = dict(runtime='after', manifestSha256='{R10_MANIFEST}',
    servicesHealthy=True, admissionOpen=True, managementDomainFixLive=True, managementConsoleUxLive=True, mainlineLive=True,
    mainlineWebLive=True, mainlineAiLive=True, compositionLive=True, photosFixLive=True, creationReviewLive=True,
    creationReview3Live=True, creationReview4Live=True, creationReview5Live=True, creationReview6Live=True,
    creationReview7Live=True, creationReview8Live=True, creationReview9Live=True, creationReview10Live=True,
    viewingHistoryLive=True, retentionOwner='creation-review10', schemaChanges=0, automaticDatabaseRestore=False,
    mobileBuilds=0, paymentTested=False)"""),
("        afterAgentImage=D.AGENT_IMAGE, imageSourceCommit=D.IMAGE_SOURCE, webChanged=False,\n        beforeWeb=D.WEB_SERVED,",
 "        afterAgentImage=D.AGENT_IMAGE, imageSourceCommit=D.IMAGE_SOURCE, webChanged=True, webSourceCommit=D.SOURCE,\n        beforeWeb=D.OLD_WEB,"),
("        schemaChanges=0, sideTablesInstalled=['viewing_history'], viewingHistoryEnabled=True, retentionTakeover=True,",
 "        schemaChanges=0, retentionTakeover=True,"),
("            # The new API image, the unchanged engine image and the old API image for recovery must be present.\n"
 "            require(D.OLD_IMAGE != D.IMAGE and D.OLD_AGENT_IMAGE == D.AGENT_IMAGE and all(",
 "            # Both new images and both images the old runtime needs for recovery must be present.\n"
 "            require(D.OLD_IMAGE != D.IMAGE and D.OLD_AGENT_IMAGE != D.AGENT_IMAGE and all("),
("            require(DATABASE.viewing_status(self) is False, 'MAINLINE_VIEWING_HISTORY_ALREADY_PRESENT')",
 "            require(DATABASE.viewing_status(self) is True, 'MAINLINE_VIEWING_HISTORY_REQUIRED')"),
("                creationReview7Live=True, creationReview8Live=True, creationReview9Live=True, creationReview12Live=(key == 'after'),\n"
 "                viewingHistoryLive=(key == 'after'), retentionOwner='creation-review12' if key == 'after' else 'creation-review9',",
 "                creationReview7Live=True, creationReview8Live=True, creationReview9Live=True, creationReview10Live=True,\n"
 "                creationReview12Live=(key == 'after'), viewingHistoryLive=True,\n"
 "                retentionOwner='creation-review12' if key == 'after' else 'creation-review10',"),
("                phase = 'backup-rehearse-and-install-viewing-history'", "                phase = 'backup-and-restore-rehearsal'"),
("                DATABASE.install(self)  # Backup, isolated restore + install rehearsal, then the production install.\n",
 "                DATABASE.backup(self)\n"),
("                    checkoutContract='commerce-checkout-v2', webChanged=False, previousServedWebManifestSha256=D.WEB_SERVED,",
 "                    checkoutContract='commerce-checkout-v2', webChanged=True, previousServedWebManifestSha256=D.OLD_WEB,"),
("                    typesetText=True, designDirections=True, viewingHistory=True, agentChanged=False, recommendationVersion='rules-v1',\n"
 "                    retentionTimer=RETENTION.NAME+'.timer', schemaChanges=0, sideTablesInstalled=['viewing_history'], mobileBuilds=0, paymentTested=False)",
 "                    typesetText=True, designDirections=True, viewingHistory=True, multiCategoryProcesses=True, inkSeparation=True,\n"
 "                    agentChanged=True, recommendationVersion='rules-v1',\n"
 "                    retentionTimer=RETENTION.NAME+'.timer', schemaChanges=0, mobileBuilds=0, paymentTested=False)"),
])

# ---------------- database.py, retention.py ----------------
make('database.py', [])
make('retention.py', [
('''"""Hand the daily retention from the creation-review-9 runtime to this runtime; ours also prunes viewing history (90 days).

The creation-review-9 timer only prunes while that runtime is live, so after a switch it must be replaced,
never left silently failing. Rollback disables ours and re-enables the verified creation-review-9 timer.''',
 '''"""Hand the daily retention (recommendation sessions 30 days, viewing history 90 days) from the creation-review-10
runtime to this runtime.

The creation-review-10 timer only prunes while that runtime is live, so after a switch it must be replaced,
never left silently failing. Rollback disables ours and re-enables the verified creation-review-10 timer.'''),
("PREVIOUS = 'ido-creation-review9-retention-' + ID", "PREVIOUS = 'ido-creation-review10-retention-' + ID"),
("""    # Exactly the files the 2026-10-20 creation-review-9 switch installed (ops/creation-review9-release-20261020/retention.py own()).
    runner = host.previous_folder/'maintenance.py'
    service, timer = units(PREVIOUS, 'IDO recommendation session retention (creation-review-9 runtime)', runner, 'prune-creation-review9', host.C.PRIVATE)""",
 """    # Exactly the units the 2026-10-20 creation-review-10 switch installed (ops/creation-review10-release-20261020/retention.py own()).
    # Its maintenance.py is not compared: the 2026-10-21 temporary-directory repair replaced it on the host.
    runner = host.previous_folder/'maintenance.py'
    service, timer = units(PREVIOUS, 'IDO recommendation session and viewing history retention (creation-review-10 runtime)', runner, 'prune-creation-review10', host.C.PRIVATE)"""),
])

# ---------------- run-template.py ----------------
t = renamed('run-template.py')
make('run-template.py', [
(t[:t.index('\n')], '"""Sealed creation-review-12 service-switch entry (new API and engine images; rebuilt management web). Export inserts authenticated public code."""'),
("""    # Both images are pinned in the derivation; the sealed build receipt must name exactly them (the engine unchanged).
    receipt = value['imageReceipt']
    require(receipt['apiImage'] == D.IMAGE != D.OLD_IMAGE and receipt['agentImage'] == D.AGENT_IMAGE == D.OLD_AGENT_IMAGE and receipt['agentUnchanged'] is True
            and receipt['sourceCommit'] == D.IMAGE_SOURCE, 'MAINLINE_IMAGE_CHANGED')
    web = {}  # This release carries no web; the live bundle is kept byte-for-byte.
    C = load('mainline_common', files['deployment-common.py'], Path(D.BEFORE)/'operations/deployment-common.py')""",
 f"""    D.WEB, D.WEB_SOURCE = value['web']['manifestSha256'], value['web']['sourceManifestSha256']
    D.SOURCE, D.WEB_FILES = value['web']['sourceCommit'], value['web']['files']
    # Both images are pinned in the derivation; the sealed build receipt must name exactly them.
    receipt = value['imageReceipt']
    require(receipt['apiImage'] == D.IMAGE != D.OLD_IMAGE and receipt['agentImage'] == D.AGENT_IMAGE != D.OLD_AGENT_IMAGE
            and receipt['sourceCommit'] == D.IMAGE_SOURCE, 'MAINLINE_IMAGE_CHANGED')
    web = {{n.removeprefix('web/'): b for n, b in files.items() if n.startswith('web/')}}
    common = files['deployment-common.py']
    if action == 'prune-creation-review12':
        # The retention unit runs with ProtectSystem=strict and may write only PRIVATE: docker()'s temporary
        # directory under /run raised EROFS (2026-10-21; the same one-line repair the review-10 timer runs with).
        require(common.count(b"{TMPDIR_OLD}") == 1, 'MAINLINE_RETENTION_TMPDIR')
        common = common.replace(b"{TMPDIR_OLD}", b"{TMPDIR_NEW}")
    C = load('mainline_common', common, Path(D.BEFORE)/'operations/deployment-common.py')"""),
("""        # The same proofs as the image build: the new API image is exactly the successor of the live one, and the
        # unchanged engine image still gives its own creation-review-9 proof.
        images = {n: common.inspect('image', n) for n in (B.API_PARENT, D.IMAGE, B.AGENT_PARENT)}
        require(all(images[n]['Id'] == n for n in images), 'MAINLINE_IMAGE_MISSING')
        B.verify_successor(images[B.API_PARENT], images[D.IMAGE], value['imageInputs']['api']['labels'])""",
 """        # The same proofs as the image build: each new image is exactly the successor of the live image it replaces.
        images = {n: common.inspect('image', n) for n in (B.API_PARENT, D.IMAGE, B.AGENT_PARENT, D.AGENT_IMAGE)}
        require(all(images[n]['Id'] == n for n in images), 'MAINLINE_IMAGE_MISSING')
        B.verify_successor(images[B.API_PARENT], images[D.IMAGE], value['imageInputs']['api']['labels'])
        B.verify_successor(images[B.AGENT_PARENT], images[D.AGENT_IMAGE], value['imageInputs']['agent']['labels'])"""),
("""            (B.API_PARENT, 'node', ['/app/verify-review9-release-image.mjs', B.API_PARENT_SOURCE], B.API_PARENT_PROOF),
            (D.IMAGE, 'node', ['/app/verify-review12-release-image.mjs', value['imageInputs']['api']['sourceSha256']], receipt['apiProof']),
            (B.AGENT_PARENT, 'python', ['-I', '-B', '/app/verify-creation-review9-agent.py', 'successor'], receipt['agentProof'])):""",
 """            (B.API_PARENT, 'node', ['/app/verify-review10-release-image.mjs', B.API_PARENT_SOURCE], B.API_PARENT_PROOF),
            (D.IMAGE, 'node', ['/app/verify-review12-release-image.mjs', value['imageInputs']['api']['sourceSha256']], receipt['apiProof']),
            (B.AGENT_PARENT, 'python', ['-I', '-B', '/app/verify-creation-review9-agent.py', 'successor'], B.AGENT_PARENT_PROOF),
            (D.AGENT_IMAGE, 'python', ['-I', '-B', '/app/verify-creation-review12-agent.py', 'successor'], receipt['agentProof'])):"""),
], text=t)

# ---------------- prepare-switch.py ----------------
t = renamed('prepare-switch.py')
make('prepare-switch.py', [
(t[:t.index('"""', 3) + 3], '''"""Export the sealed creation-review-12 switch from committed tools, the digest-pinned live creation-review-10 runtime,
the observed creation-review-12 image build receipt and a management web built from one committed source.

Shared algorithms come byte-for-byte from the 2026-10-08 feed switch controller commit, which ran on this host
(feed 2026-10-08 through creation-review-10 2026-10-20). Both new images are proven by the 2026-10-26 build receipt and
the sealed image archive inputs; the web by its built manifest, whose source must hold the images' server and engine code.
"""'''),
(f"IMAGE_ARCHIVE_SHA = '{R10_ARCHIVE}'", f"IMAGE_ARCHIVE_SHA = '{R12_ARCHIVE}'"),
("IMAGE_ARCHIVE = 'deliverables/creation-review12-release-20261020-images-v1/creation-review12-images-20261020-v1.tar.gz'",
 "IMAGE_ARCHIVE = 'deliverables/creation-review12-release-20261026-images-v1/creation-review12-images-20261026-v1.tar.gz'"),
("HERE = 'ops/creation-review12-release-20261020/'", "HERE = 'ops/creation-review12-release-20261026/'"),
("FILENAME = 'creation-review12-switch-20261020-v1.py.gz'", "FILENAME = 'creation-review12-switch-20261026-v1.py.gz'"),
(block(t, "            '只读预检：", "'),\n"), "            '只读预检：核对两个新镜像、新管理网页、构建回执、运行目录、进度锁和上一次（10-20 creation-review-10）切换记录；不写文件、不停服务、不改数据库。"),
(block(t, "            '会关闭入口", "'),\n"), "            '会关闭入口、加密备份并在隔离容器验证恢复，再切换到新的 API、AI 引擎和商家后台网页（多品类第 2 阶段：UV 打印、热升华、丝网印刷、烫金、激光雕刻图案）；入口路由不变；失败自动恢复旧服务；不改数据库结构，不调用付费模型，不构建 APP。"),
("        designDirections=True, viewingHistory=True, smsAlertsEnabled=False,", "        designDirections=True, viewingHistory=True, multiCategoryProcesses=True, smsAlertsEnabled=False,"),
("    agent_proof = dict(B.AGENT_PARENT_PROOF)  # The unchanged engine's own proof, re-run by the build.\n",
 "    agent_proof = dict(sourceCommit=inputs['sourceCommit'], **B.AGENT_PROOF_KEYS)\n"),
("        agentUnchanged=True, imagesBuilt=1, servicesChanged=False, databaseWrites=0, mobileBuilds=0, paidCalls=0)",
 "        imagesBuilt=2, servicesChanged=False, databaseWrites=0, mobileBuilds=0, paidCalls=0)"),
("def assemble(commit, old):\n", "def assemble(commit, old, web):\n"),
("    D = load('derive-runtime.py', files['derive-runtime.py'])\n", """    D = load('derive-runtime.py', files['derive-runtime.py'])
    built = json.loads(web['management-web-manifest.json'])
    D.WEB, D.WEB_SOURCE, D.WEB_FILES = sha(web['management-web-manifest.json']), built['sourceManifestSha256'], len(built['files'])
    D.SOURCE = built['sourceCommits']['baseline']
    require(re.fullmatch('[a-f0-9]{40}', D.SOURCE) is not None and built['sourceCommits'] == dict(baseline=D.SOURCE, pricing=D.SOURCE), 'MAINLINE_WEB_SOURCE_COMMIT')
    # The web may be built from a later commit than the images; the server and engine code it talks to must be identical.
    for path in ('server', 'ido-ai-engine/backend/app'):
        require(subprocess.run(['git', 'diff', '--quiet', D.IMAGE_SOURCE, D.SOURCE, '--', path], cwd=ROOT).returncode == 0, 'MAINLINE_WEB_SOURCE_DRIFT')
"""),
("    expected = D.derive(old.__getitem__)\n    files['deployment-common.py'] = old['operations/deployment-common.py']\n",
 "    expected = D.derive(old.__getitem__, web.__getitem__)\n    files['deployment-common.py'] = old['operations/deployment-common.py']\n"
 "    files.update({'web/'+n: b for n, b in web.items()})\n"),
("""    require(inputs['api']['parentImage'] == D.OLD_IMAGE and inputs['agent'] == dict(parentImage=D.OLD_AGENT_IMAGE, unchanged=True)
            and observed['agentUnchanged'] is True and observed['status'] == 'creation-review12-images-built-not-deployed')""",
 """    require(inputs['api']['parentImage'] == D.OLD_IMAGE and inputs['agent']['parentImage'] == D.OLD_AGENT_IMAGE
            and observed['status'] == 'creation-review12-images-built-not-deployed')"""),
("        runtimeManifestSha256=sha(expected['ai-deployment-manifest.json']), imageInputs=inputs, imageReceipt=image_receipt(inputs, observed))",
 "        runtimeManifestSha256=sha(expected['ai-deployment-manifest.json']), imageInputs=inputs, imageReceipt=image_receipt(inputs, observed),\n"
 "        web=dict(manifestSha256=D.WEB, sourceManifestSha256=D.WEB_SOURCE, sourceCommit=D.SOURCE, files=D.WEB_FILES))"),
("def export(commit, old, destination):\n    raw, expected, value = assemble(commit, old)\n", "def export(commit, old, web, destination):\n    raw, expected, value = assemble(commit, old, web)\n"),
("""    p = argparse.ArgumentParser(); p.add_argument('commit'); p.add_argument('live_runtime'); p.add_argument('destination')
    a = p.parse_args()
    manifest = json.loads((Path(a.live_runtime)/'ai-deployment-manifest.json').read_bytes())
    old = read_tree(a.live_runtime, ['ai-deployment-manifest.json', *manifest['files']])
    print(json.dumps(export(a.commit, old, a.destination)))""",
 """    p = argparse.ArgumentParser(); p.add_argument('commit'); p.add_argument('live_runtime'); p.add_argument('built_web'); p.add_argument('destination')
    a = p.parse_args()
    manifest = json.loads((Path(a.live_runtime)/'ai-deployment-manifest.json').read_bytes())
    old = read_tree(a.live_runtime, ['ai-deployment-manifest.json', *manifest['files']])
    built = json.loads((Path(a.built_web)/'management-web-manifest.json').read_bytes())
    web = read_tree(a.built_web, ['management-web-manifest.json', *[row['path'] for row in built['files']]])
    print(json.dumps(export(a.commit, old, web, a.destination)))"""),
], text=t)
print('ok')
