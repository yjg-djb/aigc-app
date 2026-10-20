"""Derive the creation-review-10 switch (new API image; engine unchanged; viewing-history side table) from the API-only
creation-review-7 switch, re-pointed at the live creation-review-9 runtime, plus creation-review-9's retention handover."""
from pathlib import Path

OPS = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013\ops')
R7, R9, DST = OPS/'creation-review7-release-20261020', OPS/'creation-review9-release-20261020', OPS/'creation-review10-release-20261020'
R6_MANIFEST, R6_TEMPLATE = '35dbb4c5103b3b658a9b15658ed89cd747d63d9ae0bfcdc2b94a02219665c8b5', 'f09d51259f28ff550e4bb90514f743ed7eb8e10aa9b9e262d23116dfc91ff0d8'
R9_MANIFEST, R9_TEMPLATE = '9ac885fff98106d703a1af671b3998e3335a816622f9cf75e87de4e4da56f065', '0a9288deb1461e64f12a1cfd4c455bfaab7ef7c93a4f9faa20e8f4a2376685db'
R6_API, R7_API, R9_API, R10_API = ('sha256:ccc46d72ebacf0873a21abe622c8558eb0c95b5506cdd06a0c9ca0cec85e0e69', 'sha256:68e296c21e42a23283788b30f2ca64a20fe00d1caab2f1f9a8df715b224e4588',
    'sha256:c17d726d56c7dd9ae7ab580df91bec147cb16769a3569b4c048871b83330fefb', 'sha256:f75c1fc8c360a8661b52e093ef82c4edba600a71affecf2d532dab037d2a2f37')
R6_AGENT, R9_AGENT = 'sha256:68dfff9488708872e66fe300b2338ec19f7d8dc4d9fd70282ddd32ee3cddf021', 'sha256:efc51913a7ef432cbbd7a867d324188237f67cbdd72c58b740b0a08384e67d49'
R7_SRC, R10_SRC = '0c4c099410326c7dd05d133f219be045a01eb4a2', '185e140a586dbfd07561ea8b4ee8efc74b1aa9fb'
R7_ARCHIVE, R10_ARCHIVE = '44521f543421d3b04bdf55db8e13370fce31e0b6232ec7d8150663a945809d11', '73fdbcd7ed3b53f52a38bb64d0dc4ed58397796b0fb2dadeb3b63a3c85dacc95'


def renamed(folder, name):
    t = (folder/name).read_text(encoding='utf-8').replace('\r\n', '\n')
    n = '7' if folder == R7 else '9'
    for a, b in ((f'creation-review{n}', 'creation-review10'), (f'CREATION_REVIEW{n}', 'CREATION_REVIEW10'), (f'creation-review-{n}', 'creation-review-10'),
                 (f'review{n}', 'review10'), (f'REVIEW{n}', 'REVIEW10'), (f'Review{n}', 'Review10')):
        t = t.replace(a, b)
    return t


def make(name, pairs, text):
    t = text
    for a, b in pairs:
        assert t.count(a) == 1, (name, a[:140], t.count(a)); t = t.replace(a, b)
    (DST/name).write_text(t, encoding='utf-8', newline='\n')
    return t


def block(text, start, end):
    assert text.count(start) == 1 and text.count(end) >= 1, (start[:60], end[:60])
    i = text.index(start); j = text.index(end, i)
    return text[i:j]


# ---------------- derive-runtime.py ----------------
make('derive-runtime.py', [
('''"""Pure creation-review-10 runtime derivation from the live creation-review-6 runtime.

Changes exactly: the API image in the template (the engine image stays), the release root, the template binding,
and the relocation of runtime paths. The management web, the edge (its pinned web and media routes), the start
validator's mounted web pins, schema, credentials, the API environment and every other service are unchanged.
"""''', '''"""Pure creation-review-10 runtime derivation from the live creation-review-9 runtime.

Changes exactly: the API image in the template (the engine image stays), one added API environment flag
(VIEWING_HISTORY_ENABLED=true, approved UI item C), the release root, the template binding, and the relocation of
runtime paths. The management web, the edge (its pinned web and media routes), the start validator's mounted web pins,
the migration ledger, credentials, every other API environment value and every other service are unchanged.
"""'''),
("BEFORE = '/srv/ido-mobile-candidate-v1/creation-review6-20261019-v1'", "BEFORE = '/srv/ido-mobile-candidate-v1/creation-review9-20261020-v1'"),
(f"PARENT = '{R6_MANIFEST}'\nOLD_TEMPLATE = '{R6_TEMPLATE}'", f"PARENT = '{R9_MANIFEST}'\nOLD_TEMPLATE = '{R9_TEMPLATE}'"),
(f"OLD_IMAGE = '{R6_API}'\nIMAGE = '{R7_API}'", f"OLD_IMAGE = '{R9_API}'\nIMAGE = '{R10_API}'"),
(f"OLD_AGENT_IMAGE = '{R6_AGENT}'", f"OLD_AGENT_IMAGE = '{R9_AGENT}'"),
(f"IMAGE_SOURCE = '{R7_SRC}'", f"IMAGE_SOURCE = '{R10_SRC}'\nFLAG = 'VIEWING_HISTORY_ENABLED'  # The one added API environment value."),
("    require(template == original and services['api']['image'] == OLD_IMAGE and services['agent']['image'] == OLD_AGENT_IMAGE, 'REVIEW_TEMPLATE_SCOPE')\n"
 "    # The only service changes: the two image identities. Environment, mounts and limits stay byte-equal.\n"
 "    services['api']['image'], services['agent']['image'] = IMAGE, AGENT_IMAGE\n",
 "    require(template == original and services['api']['image'] == OLD_IMAGE and services['agent']['image'] == OLD_AGENT_IMAGE\n"
 "            and FLAG not in services['api']['environment'], 'REVIEW_TEMPLATE_SCOPE')\n"
 "    # The only service changes: the API image and the viewing-history flag. Mounts, limits and every other value stay equal.\n"
 "    services['api']['image'], services['agent']['image'] = IMAGE, AGENT_IMAGE\n"
 "    services['api']['environment'][FLAG] = 'true'\n"),
("    restored['compose']['services']['api']['image'], restored['compose']['services']['agent']['image'] = OLD_IMAGE, OLD_AGENT_IMAGE\n",
 "    restored['compose']['services']['api']['image'], restored['compose']['services']['agent']['image'] = OLD_IMAGE, OLD_AGENT_IMAGE\n"
 "    del restored['compose']['services']['api']['environment'][FLAG]\n"),
("    require(parent['creationReview6Release']['image'] == OLD_IMAGE and parent['creationReview6Release']['agentImage'] == OLD_AGENT_IMAGE\n"
 "            and parent['creationReview6Release']['servedWebManifestSha256'] == WEB_SERVED, 'REVIEW_PARENT_IMAGE_CHANGED')",
 "    require(parent['creationReview9Release']['image'] == OLD_IMAGE and parent['creationReview9Release']['agentImage'] == OLD_AGENT_IMAGE\n"
 "            and parent['creationReview9Release']['servedWebManifestSha256'] == WEB_SERVED, 'REVIEW_PARENT_IMAGE_CHANGED')"),
("webChanged=False, edgeChanged=False, agentChanged=False,\n        designStyles=True, schemaChanges=0, paidCalls=0, mobileBuilds=0)",
 "webChanged=False, edgeChanged=False, agentChanged=False,\n        designDirections=True, viewingHistory=True, viewingHistoryEnabled=True, sideTables=['viewing_history'],\n"
 "        schemaChanges=0, paidCalls=0, mobileBuilds=0)"),
], text=renamed(R7, 'derive-runtime.py'))

# ---------------- switch.py ----------------
t = renamed(R7, 'switch.py')
make('switch.py', [
(block(t, '"""One service switch:', 'import json'), '''"""One service switch: live creation-review-9 runtime -> creation-review-10 runtime (new API image only, engine unchanged; the
web and the edge are unchanged), plus the viewing-history side table (approved UI item C).

Uses the pinned owner/unit/state-transition algorithms of the 2026-10-08 feed switch, as the 2026-10-14
management-link, management-ux and mainline switches did.
No migration-ledger change, database restore, payment or mobile build; the image was built and proven beforehand. Encrypted
backup with isolated restore rehearsal, which also rehearses the viewing-history install and checks its exact catalog,
precedes the production install and any stop. The table is additive and ignored by the old API: failure restores the
old runtime once and keeps the table (no automatic database restore).
"""
'''),
("PREVIOUS = 'creation-review6-switch-20261019-v1'", "PREVIOUS = 'creation-review9-switch-20261020-v1'"),
(block(t, "# Exactly creation-review-6 switch.py complete_record('after')", "\n\n\ndef require("),
 f"""# Exactly creation-review-9 switch.py complete_record('after'), as written on the host 2026-10-20.
PREVIOUS_COMPLETE = dict(runtime='after', manifestSha256='{R9_MANIFEST}',
    servicesHealthy=True, admissionOpen=True, managementDomainFixLive=True, managementConsoleUxLive=True, mainlineLive=True,
    mainlineWebLive=True, mainlineAiLive=True, compositionLive=True, photosFixLive=True, creationReviewLive=True,
    creationReview3Live=True, creationReview4Live=True, creationReview5Live=True, creationReview6Live=True,
    creationReview7Live=True, creationReview8Live=True, creationReview9Live=True, retentionOwner='creation-review9', schemaChanges=0,
    automaticDatabaseRestore=False, mobileBuilds=0, paymentTested=False)"""),
("        schemaChanges=0, retentionTakeover=True, paidCalls=0, mobileBuilds=0,\n",
 "        schemaChanges=0, sideTablesInstalled=['viewing_history'], viewingHistoryEnabled=True, retentionTakeover=True, paidCalls=0, mobileBuilds=0,\n"),
("            require(DATABASE.status(self) is True, 'MAINLINE_RECOMMENDATION_SCHEMA_REQUIRED')\n            RETENTION.check_takeover(self)\n",
 "            require(DATABASE.status(self) is True, 'MAINLINE_RECOMMENDATION_SCHEMA_REQUIRED')\n"
 "            require(DATABASE.viewing_status(self) is False, 'MAINLINE_VIEWING_HISTORY_ALREADY_PRESENT')\n            RETENTION.check_takeover(self)\n"),
("        def maintain(self):", '''        def viewing_history_health(self):
            # Anonymous probe, no account or write: the new route is registered (flag on, table verified) and asks for sign-in.
            status, raw = self.https('GET', '/api/me/viewing-history?limit=1', limit=65536)
            require(status == 401, 'MAINLINE_VIEWING_HISTORY_NOT_LIVE')
            return True

        def maintain(self):'''),
("            return dict(status='creation-review10-retention-complete', retentionDays=30, **DATABASE.prune(self))",
 "            return dict(status='creation-review10-retention-complete', retentionDays=30, viewingHistoryRetentionDays=90, **DATABASE.prune(self))"),
("                creationReview3Live=True, creationReview4Live=True, creationReview5Live=True, creationReview6Live=True,\n"
 "                creationReview10Live=(key == 'after'), retentionOwner='creation-review10' if key == 'after' else 'creation-review6',\n",
 "                creationReview3Live=True, creationReview4Live=True, creationReview5Live=True, creationReview6Live=True,\n"
 "                creationReview7Live=True, creationReview8Live=True, creationReview9Live=True, creationReview10Live=(key == 'after'),\n"
 "                viewingHistoryLive=(key == 'after'), retentionOwner='creation-review10' if key == 'after' else 'creation-review9',\n"),
("                require(DATABASE.status(self) is True, 'MAINLINE_RECOMMENDATION_SCHEMA_REQUIRED')\n            gate = self.gates[key]",
 "                require(DATABASE.status(self) is True, 'MAINLINE_RECOMMENDATION_SCHEMA_REQUIRED')\n"
 "                require(DATABASE.viewing_status(self) is True, 'MAINLINE_VIEWING_HISTORY_REQUIRED')\n            gate = self.gates[key]"),
("                self.photo_route_health()\n                RETENTION.take_over(self)", "                self.photo_route_health()\n                self.viewing_history_health()\n                RETENTION.take_over(self)"),
("                phase = 'backup-and-restore-rehearsal'", "                phase = 'backup-rehearse-and-install-viewing-history'"),
("                DATABASE.backup(self)\n", "                DATABASE.install(self)  # Backup, isolated restore + install rehearsal, then the production install.\n"),
("modelCards=True, cardThumbnails=True, designStyles=True, agentChanged=False, recommendationVersion='rules-v1',\n"
 "                    retentionTimer=RETENTION.NAME+'.timer', schemaChanges=0, mobileBuilds=0, paymentTested=False)",
 "modelCards=True, cardThumbnails=True, designStyles=True, deviationDelivery=True, userColoursKept=True,\n"
 "                    typesetText=True, designDirections=True, viewingHistory=True, agentChanged=False, recommendationVersion='rules-v1',\n"
 "                    retentionTimer=RETENTION.NAME+'.timer', schemaChanges=0, sideTablesInstalled=['viewing_history'], mobileBuilds=0, paymentTested=False)"),
], text=t)

# ---------------- database.py (creation-review-9's, plus the viewing-history install) ----------------
t = renamed(R9, 'database.py')
make('database.py', [
('''"""Encrypted backup with isolated restore rehearsal (no schema change) and the existing
recommendation-session retention prune. No credential read, production restore or arbitrary SQL.
"""''', '''"""Encrypted backup with isolated restore rehearsal, the bound viewing-history side-table install (rehearsed in the
restore container and checked against its exact catalog before the production install), and the daily retention
prune of recommendation sessions (30 days) and viewing history (90 days). No credential read, production restore,
migration-ledger change or arbitrary SQL.
"""'''),
('''PRESENT = "SELECT json_build_object('count',count(*)) FROM pg_class WHERE relnamespace='public'::regnamespace AND relname IN('content_recommendation_sessions','content_recommendation_items','content_recommendation_dismissals');"
''', '''PRESENT = "SELECT json_build_object('count',count(*)) FROM pg_class WHERE relnamespace='public'::regnamespace AND relname IN('content_recommendation_sessions','content_recommendation_items','content_recommendation_dismissals');"
VH_INSTALL = None   # viewing-history-install.sql (bytes)
VH_CATALOG = None   # viewing-history-catalog.sql
VH_EXPECTED = None  # viewing-history-catalog.json
VH_RESULT = b'viewing-history-installed'
VH_PRESENT = "SELECT json_build_object('count',count(*)) FROM pg_class WHERE relnamespace='public'::regnamespace AND relname='viewing_history';"
'''),
('''def execute(C, container, sql, timeout=60):''', '''def viewing_status(host):
    """False before the install; afterwards the one table must match its exact catalog."""
    host.live_review()
    value = query(host, VH_PRESENT)
    require(value in ({'count': 0}, {'count': 1}), 'MAINLINE_VIEWING_HISTORY_PARTIAL')
    if value['count'] == 1: require(query(host, VH_CATALOG) == VH_EXPECTED, 'MAINLINE_VIEWING_HISTORY_SCHEMA_CHANGED')
    return value['count'] == 1


def execute(C, container, sql, timeout=60):'''),
('''def fingerprint(snapshot):''', '''def rehearse_upgrade(container, user, database, restored):
    """Inside the network-less restore container only: install, then compare the exact catalog."""
    require(user == 'postgres' and database == DATABASE, 'MAINLINE_REHEARSAL_SCOPE')
    class Transport:
        @staticmethod
        def docker(args, data=None, **kwargs): return B.command(B.DOCKER + args, data, **kwargs)
    require(execute(Transport, container, VH_INSTALL).strip() == VH_RESULT, 'MAINLINE_REHEARSAL_INSTALL')
    actual = json.loads(execute(Transport, container, ('SET search_path=pg_catalog,public;\\n' + VH_CATALOG).encode()))
    require(actual == VH_EXPECTED, 'MAINLINE_REHEARSAL_SCHEMA_CHANGED')
    return restored


def fingerprint(snapshot):'''),
("def backup(host):\n", "def backup(host, upgrade=False):\n"),
("    restored = B.restore(host.C.read(folder/'app.dump.aesgcm', B.LIMIT+28, mode=0o400), recovered, aad, 'app', run, folder)\n",
 "    sealed = host.C.read(folder/'app.dump.aesgcm', B.LIMIT+28, mode=0o400)\n"
 "    restored = (B.restore(sealed, recovered, aad, 'app', run, folder, verify_upgrade=rehearse_upgrade) if upgrade\n"
 "                else B.restore(sealed, recovered, aad, 'app', run, folder))\n"),
("        restoreContainerRemoved=True, encrypted=True, automaticRestore=False, schemaChanges=0)\n",
 "        restoreContainerRemoved=True, encrypted=True, automaticRestore=False, schemaChanges=0, viewingHistoryInstallRehearsed=upgrade)\n"),
('''def prune(host):''', '''def install(host):
    """Backup and rehearsal first; then the one bound additive DDL on production while admission is closed."""
    host.guard(); require(viewing_status(host) is False, 'MAINLINE_VIEWING_HISTORY_ALREADY_PRESENT')
    proof = backup(host, upgrade=True)
    host.guard(); host.live_database(); bound = host.db.binding(host.reader.read())
    host.record('viewing-history-install-claim', dict(retry=False, sqlSha256=hashlib.sha256(VH_INSTALL).hexdigest()))
    require(execute(host.C, bound[0], VH_INSTALL).strip() == VH_RESULT, 'MAINLINE_VIEWING_HISTORY_INSTALL_UNCONFIRMED')
    require(host.db.binding(host.reader.read()) == bound, 'MAINLINE_DATABASE_CHANGED')
    require(viewing_status(host) is True, 'MAINLINE_VIEWING_HISTORY_REQUIRED')
    host.record('viewing-history-verified', dict(tables=1, keptOnRuntimeRollback=True, migrationLedgerChanged=False))
    return proof


def prune(host):'''),
("    host.lease(); require(status(host) is True, 'MAINLINE_RECOMMENDATION_SCHEMA_REQUIRED')\n",
 "    host.lease(); require(status(host) is True, 'MAINLINE_RECOMMENDATION_SCHEMA_REQUIRED')\n"
 "    require(viewing_status(host) is True, 'MAINLINE_VIEWING_HISTORY_REQUIRED')\n"),
('''WITH expired AS (DELETE FROM public.content_recommendation_sessions WHERE created_at<now()-interval '30 days' RETURNING 1)
SELECT json_build_object('pruned',count(*)) FROM expired;''', '''WITH expired AS (DELETE FROM public.content_recommendation_sessions WHERE created_at<now()-interval '30 days' RETURNING 1),
viewed AS (DELETE FROM public.viewing_history WHERE viewed_at<now()-interval '90 days' RETURNING 1)
SELECT json_build_object('pruned',(SELECT count(*) FROM expired),'viewingHistoryPruned',(SELECT count(*) FROM viewed));'''),
("    require(set(result) == {'pruned'} and type(result['pruned']) is int and result['pruned'] >= 0, 'MAINLINE_RETENTION_RESULT')",
 "    require(set(result) == {'pruned', 'viewingHistoryPruned'} and all(type(result[k]) is int and result[k] >= 0 for k in result), 'MAINLINE_RETENTION_RESULT')"),
], text=t)

# ---------------- retention.py (creation-review-9's handover, re-pointed) ----------------
t = renamed(R9, 'retention.py')
make('retention.py', [
('''"""Hand the daily 30-day recommendation-session retention from the creation-review-8 runtime to this runtime.

The creation-review-8 timer only prunes while that runtime is live, so after a switch it must be replaced,
never left silently failing. Rollback disables ours and re-enables the verified creation-review-8 timer.''',
 '''"""Hand the daily retention from the creation-review-9 runtime to this runtime; ours also prunes viewing history (90 days).

The creation-review-9 timer only prunes while that runtime is live, so after a switch it must be replaced,
never left silently failing. Rollback disables ours and re-enables the verified creation-review-9 timer.'''),
("PREVIOUS = 'ido-creation-review8-retention-' + ID", "PREVIOUS = 'ido-creation-review9-retention-' + ID"),
("'IDO recommendation session retention (creation-review-10 runtime)'", "'IDO recommendation session and viewing history retention (creation-review-10 runtime)'"),
("""    # Exactly the files the 2026-10-20 creation-review-8 switch installed (ops/creation-review8-release-20261020/retention.py own()).
    runner = host.previous_folder/'maintenance.py'
    service, timer = units(PREVIOUS, 'IDO recommendation session retention (creation-review-8 runtime)', runner, 'prune-creation-review8', host.C.PRIVATE)""",
 """    # Exactly the files the 2026-10-20 creation-review-9 switch installed (ops/creation-review9-release-20261020/retention.py own()).
    runner = host.previous_folder/'maintenance.py'
    service, timer = units(PREVIOUS, 'IDO recommendation session retention (creation-review-9 runtime)', runner, 'prune-creation-review9', host.C.PRIVATE)"""),
], text=t)

# ---------------- run-template.py ----------------
t = renamed(R7, 'run-template.py')
make('run-template.py', [
("        # unchanged engine image still gives its own creation-review-6 proof.", "        # unchanged engine image still gives its own creation-review-9 proof."),
("(B.API_PARENT, 'node', ['/app/verify-review6-release-image.mjs', B.API_PARENT_SOURCE]", "(B.API_PARENT, 'node', ['/app/verify-review9-release-image.mjs', B.API_PARENT_SOURCE]"),
("(B.AGENT_PARENT, 'python', ['-I', '-B', '/app/verify-creation-review6-agent.py', 'successor']", "(B.AGENT_PARENT, 'python', ['-I', '-B', '/app/verify-creation-review9-agent.py', 'successor']"),
("    S.DATABASE.CATALOG = files['feed-recommendations/catalog.sql'].decode()\n",
 "    S.DATABASE.CATALOG = files['feed-recommendations/catalog.sql'].decode()\n"
 "    S.DATABASE.VH_INSTALL = files['viewing-history-install.sql']\n"
 "    S.DATABASE.VH_CATALOG = files['viewing-history-catalog.sql'].decode()\n"
 "    S.DATABASE.VH_EXPECTED = json.loads(files['viewing-history-catalog.json'])\n"),
], text=t)

# ---------------- prepare-switch.py ----------------
t = renamed(R7, 'prepare-switch.py')
make('prepare-switch.py', [
('the digest-pinned live creation-review-6 runtime and', 'the digest-pinned live creation-review-9 runtime and'),
('creation-review-6 2026-10-20). The new API image', 'creation-review-6, -7, -8 and -9 2026-10-20). The new API image'),
("OWN = ['derive-runtime.py', 'switch.py', 'database.py', 'retention.py']",
 "OWN = ['derive-runtime.py', 'switch.py', 'database.py', 'retention.py', 'viewing-history-install.sql', 'viewing-history-catalog.sql', 'viewing-history-catalog.json']"),
(f"IMAGE_ARCHIVE_SHA = '{R7_ARCHIVE}'", f"IMAGE_ARCHIVE_SHA = '{R10_ARCHIVE}'"),
("unlicensedCharactersDeclined=True, modelCards=True, designStyles=True, smsAlertsEnabled=False,",
 "unlicensedCharactersDeclined=True, modelCards=True, designStyles=True, deviationDelivery=True, userColoursKept=True, typesetText=True,\n"
 "        designDirections=True, viewingHistory=True, smsAlertsEnabled=False,"),
(block(t, "            '只读预检：", "'),\n"), "            '只读预检：核对新的 API 镜像、未变的 AI 引擎镜像、构建回执、运行目录、进度锁和上一次（10-20 creation-review-9）切换记录；不写文件、不停服务、不改数据库。"),
(block(t, "            '会关闭入口", "'),\n"), "            '会关闭入口、加密备份并在隔离容器验证恢复和观看历史建表，再在正式库建观看历史表（只新增一张表，不改原有数据和迁移记录），然后切换到新的 API（说得笼统时先给风格方向；账号观看历史开启），AI 引擎保持不变；管理网页和入口不变；失败自动恢复旧服务（新表保留，旧服务不读它）；不调用付费模型，不构建 APP。"),
], text=t)
print('ok')
