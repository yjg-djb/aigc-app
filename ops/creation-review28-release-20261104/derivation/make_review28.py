"""Derive creation-review-28 tooling (images and switch) from the committed creation-review-27 tooling.

Review28 = live review27 API image + reservation-style crowdfunding phase 1 and the platform community settings
(8a7efc4b7, 7e2f5e107): 4 changed and 6 added server files; five side tables installed by the switch (rehearsed in
the restore container and checked against their exact catalog first, like the review10 viewing-history install);
one added API environment flag CROWDFUNDING_ENABLED=true. The management web is unchanged (its pages ship in
review29). Two renaming passes (review27 -> 28, then review26 -> 27), review28 paths dated 2026-11-04, exact pins.
The build receipt pins apply once observed-image-receipt.json and the image handoff exist. Run from the repository
root after derivation/make_crowdfunding_sql.py and the catalog export:
  python ops/creation-review28-release-20261104/derivation/make_review28.py
"""
import ast, json, re
from pathlib import Path
ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT/'ops/creation-review27-release-20261104'; OUT = Path(__file__).resolve().parents[1]
RECEIPT = json.loads((SRC/'observed-image-receipt.json').read_bytes())
LIVE = json.loads((SRC/'observed-switch-live.json').read_bytes())
R27_IMAGE = 'sha256:864037ed7368ceba1a818e1d5cc4ae037e740084a659d4f27b0fd48b3a657408'
R26_IMAGE = 'sha256:4511a0fc51817fefe23ba78f6782dcdae44082c90324b8a4093e9fa7d6cfcb1f'
R27_SOURCE = '8c3b532ae4a6ac1da212019ce3ea18ec67a333564d4238e5b5c3e361c407300f'  # inputs of the built review27 archive (image-handoff.json)
R26_SOURCE = 'f50eed42073e174e2c62504f2444d63c94b440a668a7f77b49a9932c3d982c5f'
R27_COMMIT, R26_COMMIT = '8d00d2c4ce9299733b04f62a0eb26925aa668342', '1216138b53174cc654d81875c83708a8b698cefd'
assert RECEIPT['apiImage'] == R27_IMAGE == LIVE['switch']['image'] and LIVE['switch']['status'] == 'creation-review27-service-live'
assert RECEIPT['apiProof']['sourceCommit'] == R27_COMMIT == LIVE['switch']['imageSourceCommit']
BUILT = OUT/'observed-image-receipt.json'
HANDOFF = ROOT.parent/'ido-claude-full-20261013/deliverables/creation-review28-release-20261104-images-v2/image-handoff.json'
TABLES = "['community_settings', 'community_settings_events', 'crowdfunding_campaigns', 'crowdfunding_events', 'crowdfunding_reservations']"
for name in ('crowdfunding-install.sql', 'crowdfunding-catalog.sql', 'crowdfunding-catalog.json'): assert (OUT/name).is_file(), name

def rename(s, old, new):
    for a, b in ((f'creation-review-{old}', f'creation-review-{new}'), (f'review{old}', f'review{new}'), (f'REVIEW{old}', f'REVIEW{new}'), (f'Review{old}', f'Review{new}')):
        s = s.replace(a, b)
    return s

def derive(name, reps):
    s = rename(rename((SRC/name).read_text(encoding='utf-8'), '27', '28'), '26', '27')
    # Review27 and review26 had different dates; review28's own folders, archives and runtime are dated 2026-11-04 too.
    # Review27 itself is dated 2026-11-04 as well, so its renamed review26 paths move to that date.
    s = re.sub(r'(review2[78][-A-Za-z0-9]*?-)2026110[34]', r'\g<1>20261104', s)
    # The v1 image package failed on the host (per-file layers); review28's image package is v2.
    s = s.replace('creation-review28-images-20261104-v1', 'creation-review28-images-20261104-v2').replace('creation-review28-release-20261104-images-v1', 'creation-review28-release-20261104-images-v2')
    for old, new, count in reps:
        assert s.count(old) == count, (name, old[:90], s.count(old)); s = s.replace(old, new)
    (OUT/name).write_text(s, encoding='utf-8', newline='\n')

def pin_line(name, prefix, value):
    p = OUT/name; lines = p.read_text(encoding='utf-8').split('\n'); hits = [i for i, l in enumerate(lines) if l.startswith(prefix)]
    assert len(hits) == 1, (name, prefix); lines[hits[0]] = prefix + value
    p.write_text('\n'.join(lines), encoding='utf-8', newline='\n')

# ---------------- images ----------------
NEW_CHECK = """  // What review28 adds: reservation-style crowdfunding and the community settings, served only with CROWDFUNDING_ENABLED=true
  // after the five side tables (installed by the switch, outside the migration ledger) are verified at startup.
  const cfSettings = await load('server/context/community-settings.ts');
  const cfContext = await load('server/context/crowdfunding.ts');
  const cfSchema = await load('server/storage/postgres/crowdfunding-schema.ts');
  await load('server/storage/postgres/crowdfunding-repository.ts');
  const cfService = await load('server/orchestration/crowdfunding-service.ts');
  const cfRoutes = await load('server/api/routes/crowdfunding-routes.ts');
  const cfDraft = cfContext.normalizeCampaignDraft({ title: '珊瑚橙滑雪服', description: '小批量染色需要至少一百件才能开缸。', category: '滑雪服', cover_url: '/api/store-product-photos/s/a.webp',
    image_urls: [], target_quantity: 100, price_min: 1099, price_max: 1299, duration_days: 14, ship_days: 45, per_user_limit: 5, options: [] });
  let cfRangesRefused = false;
  try { cfContext.checkAgainstRules({ ...cfDraft, duration_days: 31 }, cfSettings.DEFAULT_COMMUNITY_SETTINGS.crowdfunding); } catch (error) { cfRangesRefused = error.code === 'CROWDFUNDING_RULES_UNMET'; }
  requireValue(JSON.stringify(cfSettings.normalizeCommunitySettings(cfSettings.DEFAULT_COMMUNITY_SETTINGS)) === JSON.stringify(cfSettings.DEFAULT_COMMUNITY_SETTINGS) && cfRangesRefused
    && cfSchema.crowdfundingSchema.includes('create table if not exists public.crowdfunding_campaigns (') && typeof cfSchema.verifyCrowdfundingSchema === 'function'
    && typeof cfService.createCrowdfundingService === 'function' && typeof cfRoutes.createCrowdfundingRoutes === 'function'
    && bootSource.includes('const crowdfundingEnabled = process.env.CROWDFUNDING_ENABLED === "true";')
    && bootSource.includes('if (crowdfundingEnabled) await verifyCrowdfundingSchema(postgresRuntime.database);'), 'REVIEW_CROWDFUNDING');
"""
FLAGS = ("followingAndStoreOrder=True,", "followingAndStoreOrder=True, crowdfunding=True,", 1)
derive('prepare-images.py', [
    ("API_PARENT = '" + R26_IMAGE + "'", "API_PARENT = '" + R27_IMAGE + "'", 1),
    ("API_PARENT_COMMIT = '" + R26_COMMIT + "'", "API_PARENT_COMMIT = '" + R27_COMMIT + "'", 1),
    ("API_PARENT_SOURCE = '" + R26_SOURCE + "'", "API_PARENT_SOURCE = '" + R27_SOURCE + "'", 1),
    ("API_PARENT_SERVER_FILES = 596", "API_PARENT_SERVER_FILES = 598", 1),  # The review27 image's server tree.
    ("SERVER_TREE = '81b6786cac00b776b13de655b3c40e5bf863ac94'  # git rev-parse 62a257e90:server (store order and following).",
     "SERVER_TREE = 'bf6e2a7483c09d969a3f4646dff516b2e8a9c135'  # git rev-parse 7e2f5e107:server (crowdfunding phase 1).", 1),
    ("\"\"\"Seal the committed store-order-and-following overlay on the observed live review27 image. No host connection.\"\"\"",
     "\"\"\"Seal the committed crowdfunding overlay on the observed live review27 image. No host connection.\"\"\"", 1),
    ("店铺商品排序与店内搜索、市场关注店铺与商品", "预约式众筹与平台创作者设置（新表在切换时安装，构建镜像不写数据库）", 1),
    # 2026-11-04 the per-file COPY layers hit overlayfs' "mount options is too long" on the host (the live image already
    # carries one layer per file of every earlier review). The whole payload is now one layer, plus the verifying RUN.
    ("    for name in sorted(payload): dockerfile += f'COPY --chown=1000:1000 payload/{name} /app/{name}\\n'\n",
     "    # One layer for the whole overlay: per-file layers exceeded overlayfs' mount-option limit on the long-lived parent.\n"
     "    dockerfile += 'COPY --chown=1000:1000 payload/ /app/\\n'\n", 1),
])
derive('launch-template.py', [])
derive('verify-auth-hardening.mjs', [])
derive('verify-api-image.mjs', [
    ("const PARENT_SOURCE = '" + R26_SOURCE + "'", "const PARENT_SOURCE = '" + R27_SOURCE + "'", 1),
    ("  // What review28 adds: store product order", "  // Kept from review27: store product order", 1),
    ("  // Kept from review27: history items carry", "  // Kept from review26: history items carry", 1),
    ("  await verifyAuthHardening(root);\n", NEW_CHECK + "  await verifyAuthHardening(root);\n", 1),
    ("followingAndStoreOrder: true,", "followingAndStoreOrder: true, crowdfunding: true,", 1),
])
derive('build-images.py', [
    ("API_PARENT = '" + R26_IMAGE + "'", "API_PARENT = '" + R27_IMAGE + "'", 1),
    ("API_PARENT_SOURCE = '" + R26_SOURCE + "'", "API_PARENT_SOURCE = '" + R27_SOURCE + "'", 1),
    ("RUNTIME_MANIFEST = '399f0b12e43fbfc9b8d32de0f2c6b163989a69267bef42e4e76e9dc5b06ac6b0'", "RUNTIME_MANIFEST = '" + LIVE['runtime']['manifestSha256'] + "'", 1),
    ("RUNTIME_TEMPLATE = '01498797e79cb0f0c22d7d156a2b832a1edf616cbe1b62a10f6252fc83bee10b'", "RUNTIME_TEMPLATE = '" + LIVE['runtime']['templateSha256'] + "'", 1),
    FLAGS,
])
pin_line('build-images.py', 'API_PARENT_PROOF = ', repr(RECEIPT['apiProof']))
derive('test_images.py', [
    ("(7, 2, 598))", "(4, 6, 604))", 1),
    ("'api/payload/server/storage/postgres/market-following-repository.ts'", "'api/payload/server/storage/postgres/crowdfunding-repository.ts'", 1),
    FLAGS,
    ("    def test_refuses_changed_context_and_existing_receipt(self):\n",
     "    def test_overlay_is_one_copy_layer(self):\n"
     "        # The live parent is near overlayfs' mount-option limit: the whole payload is one layer, plus the verifying RUN.\n"
     "        dockerfile = self.files['api/Dockerfile'].decode()\n"
     "        self.assertEqual(dockerfile.count('COPY '), 1); self.assertIn('COPY --chown=1000:1000 payload/ /app/\\n', dockerfile)\n"
     "        self.assertEqual(dockerfile.count('RUN '), 1)\n\n"
     "    def test_refuses_changed_context_and_existing_receipt(self):\n", 1),
])

# ---------------- switch ----------------
COMPLETE = ast.literal_eval([l for l in (SRC/'switch.py').read_text(encoding='utf-8').splitlines() if l.startswith('PREVIOUS_COMPLETE = ')][0][len('PREVIOUS_COMPLETE = '):])
REVIEW27_COMPLETE = dict(COMPLETE, manifestSha256=LIVE['runtime']['manifestSha256'], creationReview27Live=True, retentionOwner='creation-review27')
derive('switch.py', [
    ('"""Review28 API update using the tested review27 switch and bounded recovery.\nBack up both databases and rehearse restoration before maintenance. Existing login configuration and schema must already match.\n',
     '"""Review28 API update using the tested review27 switch and bounded recovery, plus the five crowdfunding side tables.\n'
     'Back up both databases and rehearse restoration (which also rehearses the crowdfunding install and checks its exact catalog)\n'
     'before maintenance; then install the additive tables on production while admission is closed. Existing login configuration\n'
     'and every existing table must already match. The old API ignores the new tables, so a failure restores the old runtime once\n'
     'and keeps them (no automatic database restore).\n', 1),
    ("creationReview23Live=True, creationReview24Live=True, creationReview25Live=True, creationReview27Live=True, creationReview28Live=(key == 'after')",
     "creationReview23Live=True, creationReview24Live=True, creationReview25Live=True, creationReview26Live=True, creationReview27Live=True, creationReview28Live=(key == 'after'), crowdfundingLive=(key == 'after')", 1),
    ("            require(DATABASE.viewing_status(self) is True, 'MAINLINE_VIEWING_HISTORY_REQUIRED')\n            RETENTION.check_takeover(self)\n",
     "            require(DATABASE.viewing_status(self) is True, 'MAINLINE_VIEWING_HISTORY_REQUIRED')\n"
     "            require(DATABASE.crowdfunding_status(self) is False, 'MAINLINE_CROWDFUNDING_ALREADY_PRESENT')\n            RETENTION.check_takeover(self)\n", 1),
    ("                require(DATABASE.viewing_status(self) is True, 'MAINLINE_VIEWING_HISTORY_REQUIRED')\n                self.native = NATIVE.verify(self)\n",
     "                require(DATABASE.viewing_status(self) is True, 'MAINLINE_VIEWING_HISTORY_REQUIRED')\n"
     "                require(DATABASE.crowdfunding_status(self) is True, 'MAINLINE_CROWDFUNDING_REQUIRED')\n                self.native = NATIVE.verify(self)\n", 1),
    ("        def https_cache(self, method, path):", '''        def crowdfunding_health(self):
            # Anonymous probes, no account or write: the public list answers (flag on, tables verified) and settings ask for sign-in.
            status, raw = self.https('GET', '/api/crowdfunding?filter=live&limit=1', limit=65536)
            require(status == 200, 'MAINLINE_CROWDFUNDING_NOT_LIVE')
            body = json.loads(raw)
            require(type(body) is dict and body.get('filter') == 'live' and type(body.get('items')) is list, 'MAINLINE_CROWDFUNDING_NOT_LIVE')
            status, raw = self.https('GET', '/api/admin/community-settings', limit=65536)
            require(status == 401, 'MAINLINE_CROWDFUNDING_NOT_LIVE')
            return True

        def https_cache(self, method, path):''', 1),
    ("                self.viewing_history_health()\n", "                self.viewing_history_health()\n                self.crowdfunding_health()\n", 1),
    ("                phase = 'backup-and-restore-rehearsal'", "                phase = 'backup-rehearse-and-install-crowdfunding'", 1),
    ("                DATABASE.backup(self)\n", "                DATABASE.install(self)  # Backup, isolated restore + install rehearsal, then the production install.\n", 1),
    ("                    retentionTimer=RETENTION.NAME+'.timer', schemaChanges=0, mobileBuilds=0, paymentTested=False)",
     "                    crowdfunding=True, crowdfundingEnabled=True, sideTablesInstalled=" + TABLES + ",\n"
     "                    retentionTimer=RETENTION.NAME+'.timer', schemaChanges=0, mobileBuilds=0, paymentTested=False)", 1),
])
pin_line('switch.py', 'PREVIOUS_COMPLETE = ', repr(REVIEW27_COMPLETE))
derive('database.py', [
    ('"""Encrypted backup with isolated restore rehearsal, the bound viewing-history side-table install (rehearsed in the\n'
     'restore container and checked against its exact catalog before the production install), and the daily retention\n'
     'prune of recommendation sessions (30 days) and viewing history (90 days). No credential read, production restore,\n'
     'migration-ledger change or arbitrary SQL.\n"""',
     '"""Encrypted backup with isolated restore rehearsal, the bound crowdfunding side-table install (five tables, rehearsed in\n'
     'the restore container and checked against their exact catalog before the production install), the checks that the\n'
     'live viewing-history and recommendation tables are unchanged, and the daily retention prune of recommendation\n'
     'sessions (30 days) and viewing history (90 days). No credential read, production restore, migration-ledger change\n'
     'or arbitrary SQL.\n"""', 1),
    ("VH_PRESENT = \"SELECT json_build_object('count',count(*)) FROM pg_class WHERE relnamespace='public'::regnamespace AND relname='viewing_history';\"\n",
     "VH_PRESENT = \"SELECT json_build_object('count',count(*)) FROM pg_class WHERE relnamespace='public'::regnamespace AND relname='viewing_history';\"\n"
     "CF_INSTALL = None   # crowdfunding-install.sql (bytes)\nCF_CATALOG = None   # crowdfunding-catalog.sql\nCF_EXPECTED = None  # crowdfunding-catalog.json\n"
     "CF_RESULT = b'crowdfunding-installed'\n"
     "CF_PRESENT = \"SELECT json_build_object('count',count(*)) FROM pg_class WHERE relnamespace='public'::regnamespace AND relname IN('community_settings','community_settings_events','crowdfunding_campaigns','crowdfunding_events','crowdfunding_reservations');\"\n", 1),
    ("def execute(C, container, sql, timeout=60):", '''def crowdfunding_status(host):
    """False before the install; afterwards all five tables must match their exact catalog (never a partial set)."""
    host.live_review()
    value = query(host, CF_PRESENT)
    require(value in ({'count': 0}, {'count': 5}), 'MAINLINE_CROWDFUNDING_PARTIAL')
    if value['count'] == 5: require(query(host, CF_CATALOG) == CF_EXPECTED, 'MAINLINE_CROWDFUNDING_SCHEMA_CHANGED')
    return value['count'] == 5


def execute(C, container, sql, timeout=60):''', 1),
    ("    require(execute(Transport, container, VH_INSTALL).strip() == VH_RESULT, 'MAINLINE_REHEARSAL_INSTALL')\n"
     "    actual = json.loads(execute(Transport, container, ('SET search_path=pg_catalog,public;\\n' + VH_CATALOG).encode()))\n"
     "    require(actual == VH_EXPECTED, 'MAINLINE_REHEARSAL_SCHEMA_CHANGED')\n",
     "    require(execute(Transport, container, CF_INSTALL).strip() == CF_RESULT, 'MAINLINE_REHEARSAL_INSTALL')\n"
     "    actual = json.loads(execute(Transport, container, ('SET search_path=pg_catalog,public;\\n' + CF_CATALOG).encode()))\n"
     "    require(actual == CF_EXPECTED, 'MAINLINE_REHEARSAL_SCHEMA_CHANGED')\n", 1),
    ("automaticRestore=False, schemaChanges=0, viewingHistoryInstallRehearsed=upgrade)", "automaticRestore=False, schemaChanges=0, crowdfundingInstallRehearsed=upgrade)", 1),
    ("    host.guard(); require(viewing_status(host) is False, 'MAINLINE_VIEWING_HISTORY_ALREADY_PRESENT')\n"
     "    proof = backup(host, upgrade=True)\n"
     "    host.guard(); host.live_database(); bound = host.db.binding(host.reader.read())\n"
     "    host.record('viewing-history-install-claim', dict(retry=False, sqlSha256=hashlib.sha256(VH_INSTALL).hexdigest()))\n"
     "    require(execute(host.C, bound[0], VH_INSTALL).strip() == VH_RESULT, 'MAINLINE_VIEWING_HISTORY_INSTALL_UNCONFIRMED')\n"
     "    require(host.db.binding(host.reader.read()) == bound, 'MAINLINE_DATABASE_CHANGED')\n"
     "    require(viewing_status(host) is True, 'MAINLINE_VIEWING_HISTORY_REQUIRED')\n"
     "    host.record('viewing-history-verified', dict(tables=1, keptOnRuntimeRollback=True, migrationLedgerChanged=False))\n",
     "    host.guard(); require(crowdfunding_status(host) is False, 'MAINLINE_CROWDFUNDING_ALREADY_PRESENT')\n"
     "    require(viewing_status(host) is True, 'MAINLINE_VIEWING_HISTORY_REQUIRED')\n"
     "    proof = backup(host, upgrade=True)\n"
     "    host.guard(); host.live_database(); bound = host.db.binding(host.reader.read())\n"
     "    host.record('crowdfunding-install-claim', dict(retry=False, sqlSha256=hashlib.sha256(CF_INSTALL).hexdigest()))\n"
     "    require(execute(host.C, bound[0], CF_INSTALL).strip() == CF_RESULT, 'MAINLINE_CROWDFUNDING_INSTALL_UNCONFIRMED')\n"
     "    require(host.db.binding(host.reader.read()) == bound, 'MAINLINE_DATABASE_CHANGED')\n"
     "    require(crowdfunding_status(host) is True, 'MAINLINE_CROWDFUNDING_REQUIRED')\n"
     "    host.record('crowdfunding-verified', dict(tables=5, keptOnRuntimeRollback=True, migrationLedgerChanged=False))\n", 1),
])
derive('derive-runtime.py', [
    ('"""Review28: only the API image and runtime root/bindings change; preserve the live review27 login integration."""',
     '"""Review28: the API image, one added API flag (CROWDFUNDING_ENABLED=true) and runtime root/bindings change;\npreserve the live review27 login integration."""', 1),
    ("AGENT_IMAGE = OLD_AGENT_IMAGE  # Unchanged by this release.\n",
     "AGENT_IMAGE = OLD_AGENT_IMAGE  # Unchanged by this release.\nFLAG = 'CROWDFUNDING_ENABLED'  # The one added API environment value (crowdfunding phase 1).\n", 1),
    ("    require(services['api']['image'] == OLD_IMAGE and services['agent']['image'] == OLD_AGENT_IMAGE, 'REVIEW_TEMPLATE_SCOPE')\n    services['api']['image'] = IMAGE\n",
     "    require(services['api']['image'] == OLD_IMAGE and services['agent']['image'] == OLD_AGENT_IMAGE\n"
     "            and FLAG not in services['api']['environment'], 'REVIEW_TEMPLATE_SCOPE')\n"
     "    # The only service changes: the API image and the crowdfunding flag. Mounts, limits and every other value stay equal.\n"
     "    services['api']['image'] = IMAGE\n    services['api']['environment'][FLAG] = 'true'\n", 1),
    ("    restored['compose']['services']['api']['image'] = OLD_IMAGE\n",
     "    restored['compose']['services']['api']['image'] = OLD_IMAGE\n    del restored['compose']['services']['api']['environment'][FLAG]\n", 1),
    (FLAGS[0], FLAGS[1] + " crowdfundingEnabled=True, sideTablesInstalled=" + TABLES + ",", 1),
])
pin_line('derive-runtime.py', 'PARENT = ', "'" + LIVE['runtime']['manifestSha256'] + "'")
pin_line('derive-runtime.py', 'OLD_TEMPLATE = ', "'" + LIVE['runtime']['templateSha256'] + "'")
pin_line('derive-runtime.py', 'OLD_IMAGE = ', "'" + R27_IMAGE + "'")
derive('retention.py', [])
derive('run-template.py', [
    ("    S.DATABASE.VH_EXPECTED = json.loads(files['viewing-history-catalog.json'])\n",
     "    S.DATABASE.VH_EXPECTED = json.loads(files['viewing-history-catalog.json'])\n"
     "    S.DATABASE.CF_INSTALL = files['crowdfunding-install.sql']\n"
     "    S.DATABASE.CF_CATALOG = files['crowdfunding-catalog.sql'].decode()\n"
     "    S.DATABASE.CF_EXPECTED = json.loads(files['crowdfunding-catalog.json'])\n", 1),
])
derive('prepare-switch.py', [
    FLAGS,
    ("'viewing-history-install.sql', 'viewing-history-catalog.sql', 'viewing-history-catalog.json',",
     "'viewing-history-install.sql', 'viewing-history-catalog.sql', 'viewing-history-catalog.json', 'crowdfunding-install.sql', 'crowdfunding-catalog.sql', 'crowdfunding-catalog.json',", 1),
    ("'核对镜像回执、旧版运行目录、上次成功切换记录及现有短信配置。后台任务会保存检查日志；不切换服务、不修改数据库、不发送短信。'",
     "'核对镜像回执、旧版运行目录、上次成功切换记录及现有短信配置，并确认众筹新表尚不存在。后台任务会保存检查日志；不切换服务、不修改数据库、不发送短信。'", 1),
    ("'先关闭入口，加密备份并验证应用和登录数据库可恢复，再切换 API 镜像。现有运行单元会重启；通过健康检查后开放入口。现有短信密钥、协议版本、登录插件及数据库结构保持不变。",
     "'先关闭入口，加密备份并验证应用和登录数据库可恢复，并在隔离容器里先试装众筹新表、逐项核对表结构；随后在正式库新增 5 张众筹表（只新增，不改原有表、数据和迁移记录），再切换 API 镜像并打开众筹开关。现有运行单元会重启；通过健康检查后开放入口。现有短信密钥、协议版本和登录插件保持不变。失败时恢复旧运行版本一次并保留新表（旧版不使用它们）；", 1),
    ("失败时恢复旧运行版本一次；不自动恢复数据库", "不自动恢复数据库", 1),
])
derive('test_switch.py', [
    ("        S.DATABASE = types.SimpleNamespace(backup=backup, status=lambda h: True, viewing_status=lambda h: True,\n",
     "        S.DATABASE = types.SimpleNamespace(backup=backup, install=backup, status=lambda h: True, viewing_status=lambda h: True, crowdfunding_status=lambda h: True,\n", 1),
    ("'photo_route_health', 'viewing_history_health', 'model_card_edge_health'):", "'photo_route_health', 'viewing_history_health', 'crowdfunding_health', 'model_card_edge_health'):", 1),
    ("        self.assertNotIn('sideTablesInstalled', result)\n",
     "        self.assertEqual((result['sideTablesInstalled'], result['crowdfunding'], result['crowdfundingEnabled']), (" + TABLES + ", True, True))\n"
     "        self.assertLess(events.index('viewing_history_health'), events.index('crowdfunding_health')); self.assertLess(events.index('crowdfunding_health'), events.index('retention-takeover'))\n", 1),
    ("        self.assertIs(complete['viewingHistoryLive'], True)\n", "        self.assertIs(complete['viewingHistoryLive'], True); self.assertIs(complete['crowdfundingLive'], True)\n", 1),
    # The template now differs by the image and the one added flag.
    ("        after['compose']['services']['api']['image'] = D.OLD_IMAGE\n        self.assertEqual(after, before)",
     "        after['compose']['services']['api']['image'] = D.OLD_IMAGE\n"
     "        self.assertEqual(after['compose']['services']['api']['environment'].pop(D.FLAG), 'true')\n"
     "        self.assertNotIn(D.FLAG, before['compose']['services']['api']['environment'])\n        self.assertEqual(after, before)", 1),
    # Review28 installs the crowdfunding tables; viewing history is only checked, so the install tests move over.
    ("class ViewingHistoryDatabaseTests(unittest.TestCase):\n", (OUT/'derivation/crowdfunding_switch_tests.py').read_text(encoding='utf-8'), 1),
])
for name in ('database.py', 'identity.py', 'native.py', 'nginx-real-ip.py', 'mobile-auth-catalog.json', 'mobile-auth-catalog.sql',
             'viewing-history-catalog.json', 'viewing-history-catalog.sql', 'viewing-history-install.sql'):
    if name != 'database.py': (OUT/name).write_bytes((SRC/name).read_bytes())
if BUILT.exists():  # Second pass, after the operator's build: pin what was actually built.
    built = json.loads(BUILT.read_bytes()); handoff = json.loads(HANDOFF.read_bytes())
    assert built['status'] == 'creation-review28-images-built-not-deployed' and built['apiParentImage'] == R27_IMAGE and built['sourceCommit'] == handoff['sourceCommit']
    pin_line('derive-runtime.py', 'IMAGE = ', "'" + built['apiImage'] + "'  # observed creation-review-28 build receipt 2026-11-04")
    pin_line('derive-runtime.py', 'IMAGE_SOURCE = ', "'" + built['sourceCommit'] + "'")
    pin_line('prepare-switch.py', 'IMAGE_ARCHIVE_SHA = ', "'" + handoff['archiveSha256'] + "'")
# Keep only the viewing-history retention check from the old database tests: its install no longer happens here.
text = (OUT/'test_switch.py').read_text(encoding='utf-8')
start = text.index('class ViewingHistoryKeptTests(unittest.TestCase):\n'); end = text.index('    def test_retention_prunes_both_windows(self):', start)
text = text[:start] + 'class ViewingHistoryKeptTests(unittest.TestCase):\n' + text[end:]
(OUT/'test_switch.py').write_text(text, encoding='utf-8', newline='\n')
print('derived', 'with build pins' if BUILT.exists() else '(image stage)')
