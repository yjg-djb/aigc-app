class CrowdfundingProbeTests(unittest.TestCase):
    def test_probe_requires_the_public_list_and_the_signed_in_settings(self):
        base = load(ROOT/'ops/management/switch-management-login-runtime.py', 'base_cf_probe')
        H = S.host_class(base, D, expected, web, {}, types.SimpleNamespace(), lambda c: None, '')
        h = H.__new__(H); seen = []
        def https(method, path, headers=None, limit=0):
            seen.append((method, path))
            return (200, b'{"filter":"live","items":[],"next_cursor":null}') if path.startswith('/api/crowdfunding?') else (401, b'{"code":"AUTHENTICATION_REQUIRED"}')
        h.https = https
        self.assertTrue(type(h).crowdfunding_health(h))
        self.assertEqual(seen, [('GET', '/api/crowdfunding?filter=live&limit=1'), ('GET', '/api/admin/community-settings')])
        for answer in ((404, b'{}'), (503, b'{}'), (200, b'{"items":[]}')):  # Flag off or tables unverified (no route), or a malformed list.
            h.https = lambda method, path, headers=None, limit=0, a=answer: a
            with self.subTest(answer=answer), self.assertRaisesRegex(ValueError, 'MAINLINE_CROWDFUNDING_NOT_LIVE'): type(h).crowdfunding_health(h)


class CrowdfundingDatabaseTests(unittest.TestCase):
    def setUp(self):
        DB.CF_INSTALL = (HERE/'crowdfunding-install.sql').read_bytes()
        DB.CF_CATALOG = (HERE/'crowdfunding-catalog.sql').read_text(encoding='utf-8')
        DB.CF_EXPECTED = json.loads((HERE/'crowdfunding-catalog.json').read_text(encoding='utf-8'))
        DB.VH_CATALOG = (HERE/'viewing-history-catalog.sql').read_text(encoding='utf-8')
        DB.VH_EXPECTED = json.loads((HERE/'viewing-history-catalog.json').read_text(encoding='utf-8'))

    def test_install_sql_is_exactly_the_release_schema(self):
        import re
        ts = (ROOT/'server/storage/postgres/crowdfunding-schema.ts').read_text(encoding='utf-8').replace('\r\n', '\n')
        ddl = re.search(r'export const crowdfundingSchema = `([\s\S]*?)`;', ts).group(1)
        sql = DB.CF_INSTALL.decode()
        self.assertIn(ddl, sql)
        self.assertTrue(sql.startswith('BEGIN;') and sql.rstrip().endswith("SELECT 'crowdfunding-installed';\nCOMMIT;"))
        self.assertIn("'CROWDFUNDING_ALREADY_PRESENT'", sql); self.assertIn("'ido_mobile_candidate_" + D.ID + "'", sql)
        for word in ('drop table', 'drop index', 'delete from', 'update public', 'truncate', 'app_schema_migrations', 'alter table public.profiles', 'grant '):
            self.assertNotIn(word, sql.lower())
        tables = DB.CF_EXPECTED['tables']
        self.assertEqual([t['name'] for t in tables], ['community_settings', 'community_settings_events', 'crowdfunding_campaigns', 'crowdfunding_events', 'crowdfunding_reservations'])
        self.assertTrue(all(t['owner'] == 'postgres' and t['rls'] is True and [g[0] for g in t['grants']] == [False]*7 for t in tables))

    def host(self, present, viewing=True):
        events = []; state = {'present': present}
        def database(sql):
            events.append('query')
            if sql == DB.CF_PRESENT: return {'count': 5 if state['present'] else 0}
            if sql == DB.CF_CATALOG: return DB.CF_EXPECTED
            if sql == DB.VH_PRESENT: return {'count': 1 if viewing else 0}
            if sql == DB.VH_CATALOG: return DB.VH_EXPECTED
            raise AssertionError(sql)
        def docker(args, data=None, **kw):
            events.append(('execute', data == DB.CF_INSTALL))
            if data == DB.CF_INSTALL: state['present'] = True; return b'crowdfunding-installed\n'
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
        self.assertEqual(order, [('backup', True), ('record', 'crowdfunding-install-claim'), ('execute', True), ('record', 'crowdfunding-verified')])
        self.assertTrue(state['present'])

    def test_install_refuses_existing_tables_or_missing_viewing_history_before_any_backup(self):
        for present, viewing, code in ((True, True, 'MAINLINE_CROWDFUNDING_ALREADY_PRESENT'), (False, False, 'MAINLINE_VIEWING_HISTORY_REQUIRED')):
            h, events, state = self.host(present, viewing)
            with self.subTest(code=code), patch.object(DB, 'backup', lambda host, upgrade=False: self.fail('backup must not run')):
                with self.assertRaisesRegex(ValueError, code): DB.install(h)
            self.assertNotIn(('execute', True), events)

    def test_a_partial_table_set_is_refused(self):
        h, events, state = self.host(False)
        h.db.database = lambda sql: {'count': 3}
        with self.assertRaisesRegex(ValueError, 'MAINLINE_CROWDFUNDING_PARTIAL'): DB.crowdfunding_status(h)

    def test_rehearsal_runs_only_in_the_restore_container_and_checks_the_catalog(self):
        calls = []
        def command(args, data=None, **kw):
            calls.append((args, data))
            return b'crowdfunding-installed\n' if data == DB.CF_INSTALL else json.dumps(DB.CF_EXPECTED).encode()
        DB.B = types.SimpleNamespace(DOCKER=['/usr/bin/docker'], command=command)
        self.assertEqual(DB.rehearse_upgrade('ido-management-restore-x-app', 'postgres', DB.DATABASE, {'fp': 1}), {'fp': 1})
        self.assertTrue(all(args[:3] == ['/usr/bin/docker', 'exec', '-i'] and 'ido-management-restore-x-app' in args for args, _ in calls))
        with self.assertRaisesRegex(ValueError, 'MAINLINE_REHEARSAL_SCOPE'): DB.rehearse_upgrade('c', 'keycloak', DB.DATABASE, {})
        DB.B = types.SimpleNamespace(DOCKER=['/usr/bin/docker'], command=lambda args, data=None, **kw: b'crowdfunding-installed' if data == DB.CF_INSTALL else b'{"tables":[]}')
        with self.assertRaisesRegex(ValueError, 'MAINLINE_REHEARSAL_SCHEMA_CHANGED'): DB.rehearse_upgrade('c', 'postgres', DB.DATABASE, {})


class ViewingHistoryKeptTests(unittest.TestCase):
