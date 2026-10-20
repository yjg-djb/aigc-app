"""creation-review-10 switch tests: the creation-review-7 (API-only) fixture tests re-pointed at the live creation-review-9
runtime, plus the viewing-history install, flag, probe and retention tests."""
from pathlib import Path

OPS = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013\ops')
R7, DST = OPS/'creation-review7-release-20261020', OPS/'creation-review10-release-20261020'
t = (R7/'test_switch.py').read_text(encoding='utf-8').replace('\r\n', '\n')
for a, b in (('creation-review7', 'creation-review10'), ('CREATION_REVIEW7', 'CREATION_REVIEW10'), ('creation-review-7', 'creation-review-10'),
             ('review7', 'review10'), ('REVIEW7', 'REVIEW10'), ('Review7', 'Review10')):
    t = t.replace(a, b)
pairs = [
('''"""Fixture tests for the creation-review-10 switch (new API and engine images; web and edge unchanged). Never run on the
deployment host.

LIVE_RUNTIME points at a verified local copy of the live creation-review-6 runtime (sensitive; never committed), rebuilt
byte-for-byte from the creation-review-5 runtime copy (PREVIOUS_RUNTIME) with the creation-review-6 derivation (no web input).''',
 '''"""Fixture tests for the creation-review-10 switch (new API image, engine unchanged; viewing-history side table; web and
edge unchanged). Never run on the deployment host.

LIVE_RUNTIME points at a verified local copy of the live creation-review-9 runtime (sensitive; never committed), rebuilt
byte-for-byte from the creation-review-8 runtime copy (PREVIOUS_RUNTIME) with the creation-review-9 derivation (no web input).'''),
("""LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.claude-tmp/live-runtime-review6'))
FEED = Path(os.environ.get('PREVIOUS_RUNTIME', ROOT/'.claude-tmp/live-runtime-review5'))
V2 = ROOT/'ops/creation-review6-release-20261019'  # The previous (creation-review-6) switch tools.""",
 """LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.claude-tmp/live-runtime-review9'))
FEED = Path(os.environ.get('PREVIOUS_RUNTIME', ROOT/'.claude-tmp/live-runtime-review8'))
V2 = ROOT/'ops/creation-review9-release-20261020'  # The previous (creation-review-9) switch tools."""),
("R = load(HERE/'retention.py')\n", "R = load(HERE/'retention.py')\nDB = load(HERE/'database.py')\n"),
("        for service in ('api', 'agent'): after['compose']['services'][service]['image'] = before['compose']['services'][service]['image']\n"
 "        self.assertEqual(after['compose'], before['compose'])  # Only the two image identities change; environment, mounts and limits are equal.\n",
 "        self.assertNotIn('VIEWING_HISTORY_ENABLED', before['compose']['services']['api']['environment'])\n"
 "        self.assertEqual(after['compose']['services']['api']['environment'].pop('VIEWING_HISTORY_ENABLED'), 'true')\n"
 "        for service in ('api', 'agent'): after['compose']['services'][service]['image'] = before['compose']['services'][service]['image']\n"
 "        self.assertEqual(after['compose'], before['compose'])  # Only the API image and the one flag change; mounts and limits are equal.\n"),
("'creationReview5Release', 'creationReview6Release', 'apiSourceCommit')", "'creationReview5Release', 'creationReview6Release', 'creationReview7Release', 'creationReview8Release', 'creationReview9Release', 'apiSourceCommit')"),
("        self.assertEqual((release['image'], release['agentImage'], release['imageSourceCommit'], release['schemaChanges'], release['webChanged'], release['edgeChanged']),\n"
 "                         (D.IMAGE, D.AGENT_IMAGE, D.IMAGE_SOURCE, 0, False, False))",
 "        self.assertEqual((release['image'], release['agentImage'], release['imageSourceCommit'], release['schemaChanges'], release['webChanged'], release['edgeChanged']),\n"
 "                         (D.IMAGE, D.AGENT_IMAGE, D.IMAGE_SOURCE, 0, False, False))\n"
 "        self.assertEqual((release['sideTables'], release['viewingHistoryEnabled'], D.AGENT_IMAGE), (['viewing_history'], True, D.OLD_AGENT_IMAGE))"),
("    def test_previous_complete_record_is_exactly_what_the_creation_review6_switch_wrote(self):", "    def test_previous_complete_record_is_exactly_what_the_creation_review9_switch_wrote(self):"),
("        self.assertEqual(link_expected, old)  # The local copy is exactly the live creation-review-6 runtime.", "        self.assertEqual(link_expected, old)  # The local copy is exactly the live creation-review-9 runtime."),
("""        # Install the previous timer exactly as the 2026-10-20 creation-review-6 switch did.
        F = load(V2/'retention.py', 'review6_retention_fixture'); F.ROOT = R.ROOT; F.ENTRY = b'creation-review6 run.py'""",
 """        # Install the previous timer exactly as the 2026-10-20 creation-review-9 switch did.
        F = load(V2/'retention.py', 'review9_retention_fixture'); F.ROOT = R.ROOT; F.ENTRY = b'creation-review9 run.py'"""),
("    def test_previous_units_match_the_creation_review6_switch_byte_for_byte(self):", "    def test_previous_units_match_the_creation_review9_switch_byte_for_byte(self):"),
("""        def backup(h):
            events.append('backup')
            if failure == 'backup': raise ValueError('MAINLINE_RESTORE_FINGERPRINT_MISMATCH')
        S.DATABASE = types.SimpleNamespace(backup=backup, status=lambda h: True, prune=lambda h: {'pruned': 0})""",
 """        installed = []
        def install(h):
            events.append('install')
            if failure == 'install': raise ValueError('MAINLINE_REHEARSAL_SCHEMA_CHANGED')
            installed.append(True)
        S.DATABASE = types.SimpleNamespace(install=install, status=lambda h: True, viewing_status=lambda h: bool(installed),
                                           prune=lambda h: {'pruned': 0, 'viewingHistoryPruned': 0})"""),
("                     'photo_route_health'):", "                     'photo_route_health', 'viewing_history_health'):"),
("        for a, b in (('backup', 'stop'), ('retention-install', 'stop'),", "        for a, b in (('install', 'stop'), ('install', 'retention-install'), ('retention-install', 'stop'), ('viewing_history_health', 'retention-takeover'),"),
("        self.assertEqual((result['status'], result['image'], result['agentImage'], result['designStyles'], result['webChanged']),\n"
 "                         ('creation-review10-service-live', D.IMAGE, D.AGENT_IMAGE, True, False))",
 "        self.assertEqual((result['status'], result['image'], result['agentImage'], result['designDirections'], result['viewingHistory'], result['webChanged']),\n"
 "                         ('creation-review10-service-live', D.IMAGE, D.AGENT_IMAGE, True, True, False))\n"
 "        self.assertEqual(result['sideTablesInstalled'], ['viewing_history'])"),
("        self.assertEqual(complete['retentionOwner'], 'creation-review10'); self.assertIs(complete['creationReview10Live'], True); self.assertIs(complete['creationReview6Live'], True)",
 "        self.assertEqual(complete['retentionOwner'], 'creation-review10'); self.assertIs(complete['creationReview10Live'], True); self.assertIs(complete['creationReview9Live'], True)\n"
 "        self.assertIs(complete['viewingHistoryLive'], True)"),
("        for failure in ('backup', 'busy'):", "        for failure in ('install', 'busy'):"),
]
for a, b in pairs:
    assert t.count(a) == 1, (a[:120], t.count(a)); t = t.replace(a, b)

extra = '''

class ViewingHistoryProbeTests(unittest.TestCase):
    def test_probe_requires_the_signed_in_route(self):
        base = load(ROOT/'ops/management/switch-management-login-runtime.py', 'base_vh_probe')
        H = S.host_class(base, D, expected, web, {}, types.SimpleNamespace(), lambda c: None, '')
        h = H.__new__(H); seen = []
        h.https = lambda method, path, headers=None, limit=0: (seen.append((method, path)) or (401, b'{"code":"AUTHENTICATION_REQUIRED"}'))
        self.assertTrue(type(h).viewing_history_health(h))
        self.assertEqual(seen, [('GET', '/api/me/viewing-history?limit=1')])
        for status in (404, 200, 503):  # Flag off or table unverified (no route), or a read where none may happen.
            h.https = lambda method, path, headers=None, limit=0, s=status: (s, b'{}')
            with self.subTest(status=status), self.assertRaisesRegex(ValueError, 'MAINLINE_VIEWING_HISTORY_NOT_LIVE'): type(h).viewing_history_health(h)


class ViewingHistoryDatabaseTests(unittest.TestCase):
    def setUp(self):
        DB.VH_INSTALL = (HERE/'viewing-history-install.sql').read_bytes()
        DB.VH_CATALOG = (HERE/'viewing-history-catalog.sql').read_text(encoding='utf-8')
        DB.VH_EXPECTED = json.loads((HERE/'viewing-history-catalog.json').read_text(encoding='utf-8'))

    def test_install_sql_is_exactly_the_release_schema(self):
        import re
        ts = (ROOT/'server/storage/postgres/viewing-history-schema.ts').read_text(encoding='utf-8').replace('\\r\\n', '\\n')
        ddl = re.search(r'export const viewingHistorySchema = `([\\s\\S]*?)`;', ts).group(1)
        sql = DB.VH_INSTALL.decode()
        self.assertIn(ddl, sql)
        self.assertTrue(sql.startswith('BEGIN;') and sql.rstrip().endswith("SELECT 'viewing-history-installed';\\nCOMMIT;"))
        self.assertIn("'VIEWING_HISTORY_ALREADY_PRESENT'", sql); self.assertIn("'ido_mobile_candidate_" + D.ID + "'", sql)
        for word in ('drop table', 'drop index', 'delete from', 'update public', 'truncate', 'app_schema_migrations', 'alter table public.profiles', 'grant '):
            self.assertNotIn(word, sql.lower())
        table = DB.VH_EXPECTED['tables'][0]
        self.assertEqual((table['name'], table['owner'], table['rls'], [g[0] for g in table['grants']]), ('viewing_history', 'postgres', True, [False]*7))

    def host(self, present):
        events = []; state = {'present': present}
        def database(sql):
            events.append('query')
            if sql == DB.VH_PRESENT: return {'count': 1 if state['present'] else 0}
            if sql == DB.VH_CATALOG: return DB.VH_EXPECTED
            raise AssertionError(sql)
        def docker(args, data=None, **kw):
            events.append(('execute', data == DB.VH_INSTALL))
            if data == DB.VH_INSTALL: state['present'] = True; return b'viewing-history-installed\\n'
            raise AssertionError(args)
        h = types.SimpleNamespace(guard=lambda *a: events.append('guard'), live_review=lambda: True, live_database=lambda: events.append('idle'),
            db=types.SimpleNamespace(allowed={}, database=database, binding=lambda s: ('app-db-container', 'image')),
            reader=types.SimpleNamespace(read=lambda: {'state': 1}), record=lambda n, v: events.append(('record', n)), C=types.SimpleNamespace(docker=docker))
        return h, events, state

    def test_install_backs_up_and_rehearses_before_the_production_ddl(self):
        h, events, state = self.host(False)
        with patch.object(DB, 'backup', lambda host, upgrade=False: events.append(('backup', upgrade)) or {'restoreRehearsed': True}):
            self.assertEqual(DB.install(h), {'restoreRehearsed': True})
        order = [e for e in events if e not in ('query', 'guard', 'idle')]
        self.assertEqual(order, [('backup', True), ('record', 'viewing-history-install-claim'), ('execute', True), ('record', 'viewing-history-verified')])
        self.assertTrue(state['present'])

    def test_install_refuses_an_existing_table_before_any_backup(self):
        h, events, state = self.host(True)
        with patch.object(DB, 'backup', lambda host, upgrade=False: self.fail('backup must not run')):
            with self.assertRaisesRegex(ValueError, 'MAINLINE_VIEWING_HISTORY_ALREADY_PRESENT'): DB.install(h)
        self.assertNotIn(('execute', True), events)

    def test_rehearsal_runs_only_in_the_restore_container_and_checks_the_catalog(self):
        calls = []
        def command(args, data=None, **kw):
            calls.append((args, data))
            return b'viewing-history-installed\\n' if data == DB.VH_INSTALL else json.dumps(DB.VH_EXPECTED).encode()
        DB.B = types.SimpleNamespace(DOCKER=['/usr/bin/docker'], command=command)
        self.assertEqual(DB.rehearse_upgrade('ido-management-restore-x-app', 'postgres', DB.DATABASE, {'fp': 1}), {'fp': 1})
        self.assertTrue(all(args[:3] == ['/usr/bin/docker', 'exec', '-i'] and 'ido-management-restore-x-app' in args for args, _ in calls))
        with self.assertRaisesRegex(ValueError, 'MAINLINE_REHEARSAL_SCOPE'): DB.rehearse_upgrade('c', 'keycloak', DB.DATABASE, {})
        DB.B = types.SimpleNamespace(DOCKER=['/usr/bin/docker'], command=lambda args, data=None, **kw: b'viewing-history-installed' if data == DB.VH_INSTALL else b'{"tables":[]}')
        with self.assertRaisesRegex(ValueError, 'MAINLINE_REHEARSAL_SCHEMA_CHANGED'): DB.rehearse_upgrade('c', 'postgres', DB.DATABASE, {})

    def test_retention_prunes_both_windows(self):
        import inspect
        source = inspect.getsource(DB.prune)
        self.assertIn("DELETE FROM public.viewing_history WHERE viewed_at<now()-interval '90 days'", source)
        self.assertIn("DELETE FROM public.content_recommendation_sessions WHERE created_at<now()-interval '30 days'", source)
        self.assertIn("{'pruned', 'viewingHistoryPruned'}", source)
'''
marker = "\n\nclass MainlineRouteProbeTests(unittest.TestCase):"
assert t.count(marker) == 1
t = t.replace(marker, extra + marker)
(DST/'test_switch.py').write_text(t, encoding='utf-8', newline='\n')
print('ok')
