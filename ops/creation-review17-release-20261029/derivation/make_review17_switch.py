"""Derive the creation-review-17 switch, its tests and its runtime derivation from creation-review-16: the same shape
(new API image and a rebuilt management web; engine and edge routes kept), re-pointed at the live creation-review-16
runtime, plus one step of its own: the login service's store sign-in settings (identity.py, store-sign-in.sql), applied
after the backups and before the services stop. Only explicit replacements; nothing is renamed blindly except this
release's own names."""
from pathlib import Path
import shutil

OPS = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013\ops')
R16, DST = OPS / 'creation-review16-release-20261028', OPS / 'creation-review17-release-20261029'
R16_MANIFEST, R16_TEMPLATE = '240804596a83d2cb020286b4bc54f6bda53f463764276bf30cd3a49dcfeb8d68', '508908ab70df30f23cf0c9a37788de8e2e94112904c29a8260eb1e694865df92'
R15_MANIFEST, R15_TEMPLATE = '9a4be167a0f319645df7def44e9e0eb4bc7c79d7bdf82527ec804b7fdd1fa844', 'c16a481d278e2e76578d49e1caed72e77729150401e983ef72064528b7e36c3f'
R15_API, R16_API = 'sha256:401f94070d01b25020d9aa0978b7f7aab1e6a6017fc617bf0f3fff9f44b3f320', 'sha256:4e433b3821ffd89daec92a523d1eb3ebfd5e8d771ed4a03c9b0e832e11131678'
R15_WEB, R16_WEB = '5c6b892c5a44f1ad20c48487d56bc3b8ae6443f33345e6b56f1a732c9cbf95f6', 'b8df50371460f49629269cdeac7b30fb82419a4f4f300678827983187ad7a14f'
R16_ARCHIVE, R17_ARCHIVE = '3675acfb38e976941ec3cf751ef2d59716f28a35f4e1c123557d3760820e0f20', '3fdd1435bd78490992a529c4a9e2dc5182adb67443195570b5a47c237af1d271'
R16_IMAGE_SOURCE, R17_IMAGE_SOURCE = '18a3ccf1ebe003a36b040a995a030273dd9d3fa5', 'a43d184f3657a0a4fcdef963b225dea3b7ae0710'


def renamed(name):
    t = (R16 / name).read_text(encoding='utf-8').replace('\r\n', '\n')
    for a, b in (('creation-review16-release-20261028', 'creation-review17-release-20261029'), ('creation-review16-images-20261028', 'creation-review17-images-20261029'),
                 ('creation-review16-switch-20261028', 'creation-review17-switch-20261029'), ('creation-review16-20261028', 'creation-review17-20261029'),
                 ('creation-review16', 'creation-review17'), ('CREATION_REVIEW16', 'CREATION_REVIEW17'), ('creation-review-16', 'creation-review-17'),
                 ('review16', 'review17'), ('REVIEW16', 'REVIEW17')):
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
(t[:t.index('"""', 3) + 3], '''"""Pure creation-review-17 runtime derivation from the live creation-review-16 runtime.

Changes exactly: the API image in the template (the engine image stays), the management web bundle (served contract,
built from one committed source: store sign-in without a one-time code), the edge's pinned web manifest and the
template's edge launcher pin, the start validator's mounted web pins, the release root, the template binding and the
relocation of runtime paths. The edge's routes (including creation-review-13's model-card policy), the migration ledger,
credentials, the API environment (including VIEWING_HISTORY_ENABLED) and every other service are unchanged. The login
service's store settings live in its database, not in these files; the switch changes them (identity.py).
"""'''),
("BEFORE = '/srv/ido-mobile-candidate-v1/creation-review15-20261028-v1'\nAFTER = '/srv/ido-mobile-candidate-v1/creation-review17-20261029-v1'",
 "BEFORE = '/srv/ido-mobile-candidate-v1/creation-review16-20261028-v1'\nAFTER = '/srv/ido-mobile-candidate-v1/creation-review17-20261029-v1'"),
(f"PARENT = '{R15_MANIFEST}'\nOLD_TEMPLATE = '{R15_TEMPLATE}'\nOLD_IMAGE = '{R15_API}'", f"PARENT = '{R16_MANIFEST}'\nOLD_TEMPLATE = '{R16_TEMPLATE}'\nOLD_IMAGE = '{R16_API}'"),
(f"IMAGE = '{R16_API}'  # observed creation-review-17 build receipt 2026-10-28", "IMAGE = None  # The observed creation-review-17 build receipt's API image; set once the image is built."),
(f"IMAGE_SOURCE = '{R16_IMAGE_SOURCE}'", f"IMAGE_SOURCE = '{R17_IMAGE_SOURCE}'"),
(f"OLD_WEB = '{R15_WEB}'  # Live served web (creation-review-15).", f"OLD_WEB = '{R16_WEB}'  # Live served web (creation-review-16)."),
("and parent['newTemplateSha256'] == OLD_TEMPLATE and len(parent['files']) == 100, 'REVIEW_PARENT_SCOPE')",
 "and parent['newTemplateSha256'] == OLD_TEMPLATE and len(parent['files']) == 102, 'REVIEW_PARENT_SCOPE')"),
("    require(parent['creationReview15Release']['image'] == OLD_IMAGE and parent['creationReview15Release']['agentImage'] == OLD_AGENT_IMAGE\n            and parent['creationReview15Release']['servedWebManifestSha256'] == OLD_WEB, 'REVIEW_PARENT_IMAGE_CHANGED')\n    manifest['creationReview16Release']",
 "    require(parent['creationReview16Release']['image'] == OLD_IMAGE and parent['creationReview16Release']['agentImage'] == OLD_AGENT_IMAGE\n            and parent['creationReview16Release']['servedWebManifestSha256'] == OLD_WEB, 'REVIEW_PARENT_IMAGE_CHANGED')\n    manifest['creationReview17Release']"),
("platformBackOffice=True, schemaChanges=0", "storePasswordSignIn=True, schemaChanges=0"),
], text=t)

REVIEW16_COMPLETE = f"""# Exactly creation-review-16 switch.py complete_record('after'), as written on the host 2026-10-28.
PREVIOUS_COMPLETE = dict(runtime='after', manifestSha256='{R16_MANIFEST}',
    servicesHealthy=True, admissionOpen=True, managementDomainFixLive=True, managementConsoleUxLive=True, mainlineLive=True,
    mainlineWebLive=True, mainlineAiLive=True, compositionLive=True, photosFixLive=True, creationReviewLive=True,
    creationReview3Live=True, creationReview4Live=True, creationReview5Live=True, creationReview6Live=True,
    creationReview7Live=True, creationReview8Live=True, creationReview9Live=True, creationReview10Live=True,
    creationReview12Live=True, creationReview13Live=True, creationReview14Live=True, creationReview15Live=True,
    creationReview16Live=True, viewingHistoryLive=True, retentionOwner='creation-review16', schemaChanges=0,
    automaticDatabaseRestore=False, mobileBuilds=0, paymentTested=False)"""

# ---------------- switch.py ----------------
t = renamed('switch.py')
make('switch.py', [
(block(t, '"""One service switch:', 'import json'), '''"""One service switch: live creation-review-16 runtime -> creation-review-17 runtime (new API image and the rebuilt
management web: store sign-in without a one-time code; engine and edge routes unchanged, the edge only pins the new web),
plus the login service's store sign-in settings (identity.py).

Uses the pinned owner/unit/state-transition algorithms of the 2026-10-08 feed switch, as the 2026-10-14
management-link, management-ux and mainline switches did.
No schema or migration-ledger change of the app database, database restore, payment or mobile build; the image was built
and proven beforehand. The viewing-history side table installed by creation-review-10 must be present with its exact
catalog. Encrypted backups (app and login-service databases) with isolated restore rehearsals precede any change or stop.
The store sign-in settings are changed in one transaction while admission is closed and before the services stop; the
login service reads them when it restarts. Failure restores the old runtime once and keeps those settings (the old
runtime still works with them: its store login asks for level 2, which the realm still offers).
"""
'''),
("PREVIOUS = 'creation-review15-switch-20261028-v1'", "PREVIOUS = 'creation-review16-switch-20261028-v1'"),
("RETENTION = None\n", "RETENTION = None\nIDENTITY = None  # identity.py: the login service's store sign-in settings.\n"),
(block(t, "# Exactly creation-review-15 switch.py complete_record('after')", "\n\n\ndef require("), REVIEW16_COMPLETE),
("                creationReview12Live=True, creationReview13Live=True, creationReview14Live=True, creationReview15Live=True,\n"
 "                creationReview16Live=(key == 'after'), viewingHistoryLive=True,\n"
 "                retentionOwner='creation-review17' if key == 'after' else 'creation-review15',",
 "                creationReview12Live=True, creationReview13Live=True, creationReview14Live=True, creationReview15Live=True,\n"
 "                creationReview16Live=True, creationReview17Live=(key == 'after'), viewingHistoryLive=True,\n"
 "                retentionOwner='creation-review17' if key == 'after' else 'creation-review16',"),
("            RETENTION.check_takeover(self)\n            self.binding.baseline_units()\n",
 "            RETENTION.check_takeover(self)\n            IDENTITY.preflight(self)\n            self.binding.baseline_units()\n"),
("                DATABASE.backup(self)\n                RETENTION.install_own(self)\n",
 "                DATABASE.backup(self)\n"
 "                phase = 'store-sign-in'\n"
 "                print(json.dumps(dict(status='mainline-switch-progress', phase=phase)), flush=True)\n"
 "                store_sign_in = IDENTITY.apply(self)\n"
 "                RETENTION.install_own(self)\n"),
("afterSaleReasonFilter=True, platformBackOffice=True,\n",
 "afterSaleReasonFilter=True, platformBackOffice=True,\n"
 "                    storePasswordSignIn=True, storeSignInChanged=store_sign_in['changed'], platformOneTimeCodeKept=True,\n"),
("                    return dict(status='mainline-restored-old', admissionOpen=True, failure=failure,\n                        automaticDatabaseRestore=False, mobileBuilds=0, paymentTested=False)",
 "                    # The store sign-in settings are never reverted automatically; say whether they were reached.\n"
 "                    return dict(status='mainline-restored-old', admissionOpen=True, failure=failure,\n"
 "                        storeSignInClaimed=(self.folder/'store-sign-in-claim.json').exists(),\n"
 "                        storeSignInApplied=(self.folder/'store-sign-in-applied.json').exists(),\n"
 "                        automaticDatabaseRestore=False, mobileBuilds=0, paymentTested=False)"),
], text=t)

# ---------------- database.py, retention.py, viewing-history files ----------------
make('database.py', [])
for name in ('viewing-history-install.sql', 'viewing-history-catalog.sql', 'viewing-history-catalog.json'):
    shutil.copyfile(R16 / name, DST / name)
make('retention.py', [
('''"""Hand the daily retention (recommendation sessions 30 days, viewing history 90 days) from the creation-review-15
runtime to this runtime.

The creation-review-15 timer only prunes while that runtime is live, so after a switch it must be replaced,
never left silently failing. Rollback disables ours and re-enables the verified creation-review-15 timer.''',
 '''"""Hand the daily retention (recommendation sessions 30 days, viewing history 90 days) from the creation-review-16
runtime to this runtime.

The creation-review-16 timer only prunes while that runtime is live, so after a switch it must be replaced,
never left silently failing. Rollback disables ours and re-enables the verified creation-review-16 timer.'''),
("PREVIOUS = 'ido-creation-review15-retention-' + ID", "PREVIOUS = 'ido-creation-review16-retention-' + ID"),
("""    # Exactly the units the 2026-10-28 creation-review-15 switch installed (ops/creation-review15-release-20261028/retention.py own()).
    # Its maintenance.py (that switch's sealed run.py) is checked by mode only, as for the earlier timers.
    runner = host.previous_folder/'maintenance.py'
    service, timer = units(PREVIOUS, 'IDO recommendation session and viewing history retention (creation-review-15 runtime)', runner, 'prune-creation-review15', host.C.PRIVATE)""",
 """    # Exactly the units the 2026-10-28 creation-review-16 switch installed (ops/creation-review16-release-20261028/retention.py own()).
    # Its maintenance.py (that switch's sealed run.py) is checked by mode only, as for the earlier timers.
    runner = host.previous_folder/'maintenance.py'
    service, timer = units(PREVIOUS, 'IDO recommendation session and viewing history retention (creation-review-16 runtime)', runner, 'prune-creation-review16', host.C.PRIVATE)"""),
])

# ---------------- run-template.py ----------------
t = renamed('run-template.py')
make('run-template.py', [
("import sys\n", "import sys\nimport types\n"),
("            (B.API_PARENT, 'node', ['/app/verify-review15-release-image.mjs', B.API_PARENT_SOURCE], B.API_PARENT_PROOF),",
 "            (B.API_PARENT, 'node', ['/app/verify-review16-release-image.mjs', B.API_PARENT_SOURCE], B.API_PARENT_PROOF),"),
("\n\ndef compose(C, D, expected, web, value, files):\n", '''

def identity(files):
    """identity.py with its reviewed transaction; compose gives it the app backup's library and fingerprint."""
    I = load('mainline_identity', files['identity.py'], '/sealed-mainline-ai/identity.py')
    I.APPLY = files['store-sign-in.sql']
    return I


def store_sign_in(C, files):
    """Read-only: the login service's store settings are the previous (or already applied) ones; the platform keeps level 2."""
    I = identity(files)
    I.B = load('mainline_identity_backup', files['management/backup-rehearsal.py'], '/sealed-mainline-ai/backup.py')
    value = I.preflight(types.SimpleNamespace(C=C))
    return dict(alreadyApplied=value['alreadyApplied'], pendingOneTimeCodeBindings=value['pendingTotp'], platformRequiresOneTimeCode=True)


def compose(C, D, expected, web, value, files):
'''),
("    S.RETENTION.ENTRY = C.read(Path(__file__), mode=0o400)\n",
 "    S.RETENTION.ENTRY = C.read(Path(__file__), mode=0o400)\n    S.IDENTITY = identity(files)\n    S.IDENTITY.B, S.IDENTITY.FINGERPRINT = S.DATABASE.B, S.DATABASE.fingerprint\n"),
("        servicesChanged=False, filesWritten=0, databaseWrites=0)", "        storeSignIn=store_sign_in(C, files), servicesChanged=False, filesWritten=0, databaseWrites=0)"),
], text=t)

# ---------------- prepare-switch.py ----------------
t = renamed('prepare-switch.py')
make('prepare-switch.py', [
(t[:t.index('"""', 3) + 3], '''"""Export the sealed creation-review-17 switch from committed tools, the digest-pinned live creation-review-16 runtime,
the observed creation-review-17 image build receipt and a management web built from one committed source.

Shared algorithms come byte-for-byte from the 2026-10-08 feed switch controller commit, which ran on this host
(feed 2026-10-08 through creation-review-16 2026-10-28). The new API image is proven by its build receipt and the sealed
image archive inputs; the engine image is unchanged and re-proven by its own creation-review-12 proof; the web by its
built manifest, whose source must hold the image's server and engine code. The login service's store sign-in change is
the committed identity.py and store-sign-in.sql.
"""'''),
("'viewing-history-catalog.sql', 'viewing-history-catalog.json']", "'viewing-history-catalog.sql', 'viewing-history-catalog.json', 'identity.py', 'store-sign-in.sql']"),
(f"IMAGE_ARCHIVE_SHA = '{R16_ARCHIVE}'", f"IMAGE_ARCHIVE_SHA = '{R17_ARCHIVE}'"),
("afterSaleReasonFilter=True, platformBackOffice=True, smsAlertsEnabled=False,", "afterSaleReasonFilter=True, platformBackOffice=True, storePasswordSignIn=True, smsAlertsEnabled=False,"),
(block(t, "            '只读预检：", "'),\n"), "            '只读预检：核对新的 API 镜像、新管理网页、构建回执、运行目录、进度锁、上一次（10-28 creation-review-16）切换记录和登录服务里的店铺登录设置；不写文件、不停服务、不改数据库。"),
(block(t, "            '会关闭入口", "'),\n"), "            '会关闭入口、加密备份应用数据库和登录服务数据库并在隔离容器验证恢复，再把店铺登录改为手机号加密码（不再要一次性验证码；平台后台仍要），切换到新的 API 和管理后台网页（同意售后、确认退货验收时，距上次输入密码超过 10 分钟需重新输入）；AI 引擎和入口路由不变；失败自动恢复旧服务（店铺登录设置保留，旧服务照常可用）；不改应用数据库结构，不调用付费模型，不构建 APP。"),
], text=t)

# ---------------- test_switch.py ----------------
IDENTITY_TESTS = '''

class StoreSignInTests(unittest.TestCase):
    """identity.py against a fake login-service database; the SQL itself was rehearsed on a real Keycloak 26.7.0 realm."""
    PREVIOUS = dict(minimumAcr='2', defaultAcr='2', totpDefault=True, pendingTotp=1, platformMinimumAcr='2')

    def setUp(self):
        I.APPLY = (HERE/'store-sign-in.sql').read_bytes()
        I.B = types.SimpleNamespace(SOURCES={'identity': ('identity-db', 'keycloak', 'keycloak', 'sha256:'+'e'*64)})

    def host(self, state, changed=None, image=None, after=None):
        events = []; current = dict(state)
        def docker(args, data=None, **kw):
            if args[:2] == ['container', 'inspect']:
                return json.dumps([{'Id': 'cid', 'Name': '/'+I.CONTAINER, 'Image': image or I.B.SOURCES['identity'][3], 'State': {'Running': True},
                                    'Config': {'Labels': {'io.ido.mobile-candidate-deployment': I.ID}}}]).encode()
            self.assertEqual(args[:3], ['exec', '-i', 'cid']); self.assertIn('ON_ERROR_STOP=1', args)
            if data == I.STATE.encode(): events.append('read'); return (json.dumps(current)+'\\n').encode()
            self.assertEqual(data, I.APPLY + I.STATE.encode()); events.append('execute')
            current.update(after or I.APPLIED)
            return ('\\n'+json.dumps(changed or {'acrUpdated': 2, 'defaultActionUpdated': 1, 'pendingCleared': 1})+'\\n'+json.dumps(current)+'\\n').encode()
        h = types.SimpleNamespace(C=types.SimpleNamespace(docker=docker), guard=lambda *a: events.append('guard'),
                                  record=lambda n, v: events.append(('record', n)))
        return h, events

    def test_sql_changes_only_the_store_realm_in_one_transaction(self):
        sql = I.APPLY.decode().lower()
        self.assertTrue(sql.startswith('begin;') and sql.rstrip().endswith('commit;'))
        self.assertNotIn('ido-platform', sql); self.assertIn("name='ido-store'", sql); self.assertIn("c.client_id='ido-store'", sql)
        for word in ('drop ', 'truncate', 'insert ', 'alter ', 'grant ', 'credential', 'update_password'):
            self.assertNotIn(word, sql)
        self.assertEqual(sql.count('update '), 2); self.assertEqual(sql.count('delete from'), 1)
        self.assertIn("delete from user_required_action where required_action='configure_totp'", sql)

    def test_preflight_accepts_the_previous_or_applied_state_only(self):
        for state, applied in ((self.PREVIOUS, False), (I.APPLIED, True)):
            h, events = self.host(state)
            self.assertEqual(I.preflight(h)['alreadyApplied'], applied); self.assertEqual(events, ['read'])
        for patch_ in ({'minimumAcr': '1'}, {'totpDefault': False}, {'platformMinimumAcr': '1'}, {'platformMinimumAcr': None}, {'minimumAcr': '3'}):
            with self.subTest(patch_=patch_):
                h, events = self.host(dict(self.PREVIOUS, **patch_))
                with self.assertRaisesRegex(ValueError, 'STORE_SIGN_IN_'): I.preflight(h)
        h, events = self.host(self.PREVIOUS, image='sha256:'+'f'*64)
        with self.assertRaisesRegex(ValueError, 'STORE_SIGN_IN_CONTAINER'): I.preflight(h)

    def test_apply_backs_up_before_the_one_transaction_and_reads_back(self):
        h, events = self.host(self.PREVIOUS)
        with patch.object(I, 'backup', lambda host, cid: events.append('backup') or {'file': 'identity-backup/identity.dump.aesgcm'}):
            result = I.apply(h)
        order = [e for e in events if e not in ('guard', 'read')]
        self.assertEqual(order, ['backup', ('record', 'store-sign-in-claim'), 'execute', ('record', 'store-sign-in-applied')])
        self.assertEqual((result['after'], result['changed']['acrUpdated'], result['platformUnchanged']), (I.APPLIED, 2, True))

    def test_apply_refuses_an_unconfirmed_or_partial_change(self):
        for changed, after in (({'acrUpdated': 3, 'defaultActionUpdated': 1, 'pendingCleared': 0}, None), (None, {'defaultAcr': '2'}), (None, {'platformMinimumAcr': '1'})):
            with self.subTest(changed=changed, after=after):
                h, events = self.host(self.PREVIOUS, changed=changed, after=after)
                with patch.object(I, 'backup', lambda host, cid: {'file': 'x'}), self.assertRaisesRegex(ValueError, 'STORE_SIGN_IN_'): I.apply(h)
                self.assertNotIn(('record', 'store-sign-in-applied'), events)

    def test_backup_is_encrypted_and_restored_before_any_change(self):
        temporary = tempfile.TemporaryDirectory(); self.addCleanup(temporary.cleanup)
        calls = []; sealed = {}
        def command(args, data=None, **kw):
            calls.append(args[:4])
            if 'encrypt' in args: sealed['key'] = data; return b'sealed-key'
            if 'decrypt' in args: return sealed['key']
            if 'pg_dump' in args: self.assertIn('--snapshot=0000000A-00000002-1', args); return b'PGDMP dump'
            if args[1:3] == ['container', 'ls']: return b''
            raise AssertionError(args)
        class Snapshot:
            def __init__(self, *a): calls.append(('snapshot',) + a)
            def __enter__(self): return self
            def __exit__(self, *a): return False
            def query(self, q): return '4096' if 'pg_database_size' in q else '0000000A-00000002-1'
        restored = {'value': {'tables': 90}}
        I.B = types.SimpleNamespace(SOURCES=I.B.SOURCES, LIMIT=1 << 20, DOCKER=['docker'], command=command, Snapshot=Snapshot,
            encrypt=lambda dump, key, aad: b'n'*12 + dump, restore=lambda *a: restored['value'])
        I.FINGERPRINT = lambda snapshot: {'tables': 90}
        folder = Path(temporary.name)/'operation'; folder.mkdir()
        def write_new(p, b, mode): p.write_bytes(b)
        C = types.SimpleNamespace(fsync_directory=lambda p: None, write_new=write_new, read=lambda p, *a, **kw: p.read_bytes(), canonical=D.canonical)
        h = types.SimpleNamespace(C=C, folder=folder, intent={'scope': {'fixture': True}})
        proof = I.backup(h, 'cid')
        self.assertEqual((proof['restoreRehearsed'], proof['encrypted'], proof['automaticRestore']), (True, True, False))
        self.assertEqual(sorted(p.name for p in (folder/'identity-backup').iterdir()), ['identity.dump.aesgcm', 'key.credential', 'scope.json'])
        self.assertIn(('snapshot', 'cid', 'keycloak', 'keycloak'), calls)
        restored['value'] = {'tables': 89}
        shutil.rmtree(folder/'identity-backup')
        with self.assertRaisesRegex(ValueError, 'STORE_SIGN_IN_RESTORE_MISMATCH'): I.backup(h, 'cid')
'''

t = renamed('test_switch.py')
make('test_switch.py', [
(t[:t.index('"""', 3) + 3], '''"""Fixture tests for the creation-review-17 switch (new API image and rebuilt management web; engine and edge routes
unchanged; the login service's store sign-in settings). Never run on the deployment host.

LIVE_RUNTIME points at a verified local copy of the live creation-review-16 runtime (sensitive; never committed), rebuilt
byte-for-byte from the creation-review-15 runtime copy (PREVIOUS_RUNTIME) and the creation-review-16 web (PREVIOUS_WEB)
with the creation-review-16 derivation. BUILT_WEB is the management web built locally from the committed web source.
Root/Linux tests require a disposable container.
"""'''),
("import os\nfrom pathlib import Path\nimport pwd\n", "import os\nfrom pathlib import Path\nimport pwd\nimport shutil\n"),
("""LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.claude-tmp/live-runtime-review15'))
FEED = Path(os.environ.get('PREVIOUS_RUNTIME', ROOT/'.claude-tmp/live-runtime-review14'))
PREVIOUS_WEB = Path(os.environ.get('PREVIOUS_WEB', ROOT/'.claude-tmp/review15-web-built'))
BUILT_WEB = Path(os.environ.get('BUILT_WEB', ROOT/'.claude-tmp/review17-web-built'))
V2 = ROOT/'ops/creation-review15-release-20261028'  # The previous (creation-review-15) switch tools.""",
 """LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.claude-tmp/live-runtime-review16'))
FEED = Path(os.environ.get('PREVIOUS_RUNTIME', ROOT/'.claude-tmp/live-runtime-review15'))
PREVIOUS_WEB = Path(os.environ.get('PREVIOUS_WEB', ROOT/'.claude-tmp/review16-web-built'))
BUILT_WEB = Path(os.environ.get('BUILT_WEB', ROOT/'.claude-tmp/review17-web-built'))
V2 = ROOT/'ops/creation-review16-release-20261028'  # The previous (creation-review-16) switch tools."""),
("DB = load(HERE/'database.py')\n", "DB = load(HERE/'database.py')\nI = load(HERE/'identity.py')\n"),
("        release = manifest['creationReview16Release']", "        release = manifest['creationReview17Release']"),
("'creationReview14Release', 'creationReview15Release', 'apiSourceCommit')", "'creationReview14Release', 'creationReview15Release', 'creationReview16Release', 'apiSourceCommit')"),
("    def test_previous_complete_record_is_exactly_what_the_creation_review15_switch_wrote(self):", "    def test_previous_complete_record_is_exactly_what_the_creation_review16_switch_wrote(self):"),
("        self.assertEqual(link_expected, old)  # The local copy is exactly the live creation-review-15 runtime.", "        self.assertEqual(link_expected, old)  # The local copy is exactly the live creation-review-16 runtime."),
("""        # Install the previous timer exactly as the 2026-10-28 creation-review-15 switch did.
        F = load(V2/'retention.py', 'review15_retention_fixture'); F.ROOT = R.ROOT; F.ENTRY = b'creation-review15 run.py'""",
 """        # Install the previous timer exactly as the 2026-10-28 creation-review-16 switch did.
        F = load(V2/'retention.py', 'review16_retention_fixture'); F.ROOT = R.ROOT; F.ENTRY = b'creation-review16 run.py'"""),
("    def test_previous_units_match_the_creation_review15_switch_byte_for_byte(self):", "    def test_previous_units_match_the_creation_review16_switch_byte_for_byte(self):"),
("            disable_own=lambda *a: events.append('retention-off'), restore_previous=lambda *a: events.append('retention-restore'), NAME='fixture')\n",
 """            disable_own=lambda *a: events.append('retention-off'), restore_previous=lambda *a: events.append('retention-restore'), NAME='fixture')
        def store_sign_in(h):
            h.record('store-sign-in-claim', {}); events.append('store-sign-in')
            if failure == 'store-sign-in': raise ValueError('STORE_SIGN_IN_NOT_APPLIED')
            h.record('store-sign-in-applied', {})
            return {'changed': {'acrUpdated': 2, 'defaultActionUpdated': 1, 'pendingCleared': 0}}
        S.IDENTITY = types.SimpleNamespace(apply=store_sign_in, preflight=lambda h: events.append('store-sign-in-preflight'))
"""),
("result['afterSaleReasonFilter'], result['platformBackOffice']), (True, True, True, True, True, True))",
 "result['afterSaleReasonFilter'], result['platformBackOffice']), (True, True, True, True, True, True))\n"
 "        self.assertEqual((result['storePasswordSignIn'], result['platformOneTimeCodeKept'], result['storeSignInChanged']['acrUpdated']), (True, True, 2))"),
("        for a, b in (('backup', 'stop'), ('backup', 'retention-install'),",
 "        for a, b in (('backup', 'store-sign-in'), ('store-sign-in', 'stop'), ('store-sign-in', 'retention-install'), ('backup', 'stop'), ('backup', 'retention-install'),"),
("self.assertEqual(complete['retentionOwner'], 'creation-review17'); self.assertIs(complete['creationReview16Live'], True);",
 "self.assertEqual(complete['retentionOwner'], 'creation-review17'); self.assertIs(complete['creationReview17Live'], True); self.assertIs(complete['creationReview16Live'], True);"),
("""        for failure in ('backup', 'busy'):
            with self.subTest(failure=failure):
                h, events = self.make(failure)
                self.assertEqual(h.apply()['status'], 'mainline-restored-old')""",
 """        for failure in ('backup', 'busy', 'store-sign-in'):
            with self.subTest(failure=failure):
                h, events = self.make(failure)
                result = h.apply()
                self.assertEqual(result['status'], 'mainline-restored-old')
                self.assertEqual((result['storeSignInClaimed'], result['storeSignInApplied']), (failure == 'store-sign-in', False))
                if failure != 'store-sign-in': self.assertNotIn('store-sign-in', events)"""),
("""        for failure in ('after', 'health', 'partial-select'):
            with self.subTest(failure=failure):
                h, events = self.make(failure)
                self.assertEqual(h.apply()['status'], 'mainline-restored-old')""",
 """        for failure in ('after', 'health', 'partial-select'):
            with self.subTest(failure=failure):
                h, events = self.make(failure)
                result = h.apply()
                self.assertEqual(result['status'], 'mainline-restored-old')
                self.assertIs(result['storeSignInApplied'], True)  # Kept: the old runtime works with it."""),
("        S.DATABASE = types.SimpleNamespace(); S.RETENTION = types.SimpleNamespace()\n",
 "        S.DATABASE = types.SimpleNamespace(); S.RETENTION = types.SimpleNamespace(); S.IDENTITY = types.SimpleNamespace()\n"),
("""        with patch('builtins.print') as printed:
            self.assertEqual(self.RUN.preflight(self.C, D, expected, value, files), 0)
        result = json.loads(printed.call_args.args[0])""",
 """        store = dict(alreadyApplied=False, pendingOneTimeCodeBindings=0, platformRequiresOneTimeCode=True)
        with patch.object(self.RUN, 'store_sign_in', lambda C, f: store), patch('builtins.print') as printed:
            self.assertEqual(self.RUN.preflight(self.C, D, expected, value, files), 0)
        result = json.loads(printed.call_args.args[0])
        self.assertEqual(result['storeSignIn'], store)"""),
("\n\n@unittest.skipUnless(sys.platform == 'linux' and hasattr(os, 'geteuid') and os.geteuid() == 0, 'requires disposable Linux container')\nclass ActualCreationReview16Tests(unittest.TestCase):",
 IDENTITY_TESTS + "\n\n@unittest.skipUnless(sys.platform == 'linux' and hasattr(os, 'geteuid') and os.geteuid() == 0, 'requires disposable Linux container')\nclass ActualCreationReview17Tests(unittest.TestCase):"),
], text=t)
print('ok')
