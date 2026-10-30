"""Derive creation-review-18's test_switch.py from creation-review-17's: re-pointed at the live creation-review-17 runtime,
the plugin instead of a rebuilt web, and the in-app sign-in steps (native.py) instead of the store sign-in step."""
from pathlib import Path

OPS = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013\ops')
R17, DST = OPS / 'creation-review17-release-20261029', OPS / 'creation-review18-release-20261029'
DECORATOR = "@unittest.skipUnless(sys.platform == 'linux' and hasattr(os, 'geteuid') and os.geteuid() == 0, 'requires disposable Linux container')\n"


def renamed(name):
    t = (R17 / name).read_text(encoding='utf-8').replace('\r\n', '\n')
    for a, b in (('creation-review17-release-20261029', 'creation-review18-release-20261029'), ('creation-review17-switch-20261029', 'creation-review18-switch-20261029'),
                 ('creation-review17-20261029', 'creation-review18-20261029'), ('creation-review17', 'creation-review18'), ('creation-review-17', 'creation-review-18'),
                 ('review17', 'review18'), ('REVIEW17', 'REVIEW18')):
        t = t.replace(a, b)
    return t


def block(text, start, end):
    assert text.count(start) == 1 and text.count(end) >= 1, (start[:60], end[:60])
    i = text.index(start); j = text.index(end, i)
    return text[i:j]


DERIVE_TESTS = '''class DeriveTests(unittest.TestCase):
    def test_changes_only_the_sign_in_files_and_relocation(self):
        semantic = sorted(n for n in expected if n in old and n != 'ai-deployment-manifest.json'
                          and expected[n].replace(D.AFTER.encode(), D.BEFORE.encode()) != old[n])
        self.assertEqual(semantic, ['release/'+D.ID+'/remote-edge.mjs', 'runtime/linux-release.py', 'runtime/linux-runtime-template.json',
                                    'runtime/linux-runtime.py', 'runtime/linux-start.py'])
        self.assertEqual(sorted(set(expected) - set(old)), [D.JAR, D.SETUP])
        self.assertEqual((expected[D.JAR], json.loads(expected[D.SETUP])), (plugin, D.NATIVE_SETUP))
        self.assertTrue(all(expected[n] == old[n] for n in old if n.startswith('management-web/')))  # The served web is unchanged.
        edge = 'release/'+D.ID+'/remote-edge.mjs'
        # The edge changes only how an API request's client address is forwarded; routes stay byte-equal.
        self.assertEqual(expected[edge].replace(D.EDGE_CLIENT, D.EDGE_HEADERS).replace(D.AFTER.encode(), D.BEFORE.encode()), old[edge])
        self.assertEqual(expected[edge].count(D.CARD_ROUTE), 1); self.assertEqual(expected[edge].count(b't.headers["x-real-ip"]'), 1)
        start = expected['runtime/linux-start.py'].decode()
        self.assertEqual(start.count(D.START_NATIVE), 1)
        self.assertEqual(start.replace(D.START_NATIVE, '').replace(D.AFTER, D.BEFORE), old['runtime/linux-start.py'].decode())
        self.assertNotIn('container", "cp"', D.START_NATIVE)  # The secret mounts are never copied out.
        before = json.loads(old['runtime/linux-runtime-template.json'])
        after = json.loads(expected['runtime/linux-runtime-template.json'].replace(D.AFTER.encode(), D.BEFORE.encode()))
        api, identity = after['compose']['services']['api'], after['compose']['services']['identity']
        self.assertEqual((api['image'], after['compose']['services']['agent']['image']), (D.IMAGE, D.OLD_AGENT_IMAGE))
        self.assertEqual({k: api['environment'][k] for k in D.API_ENVIRONMENT}, {'TRUST_PROXY_HOPS': '1', 'MOBILE_NATIVE_AUTH_CONFIG_PATH': '/run/mobile-native-auth/api.json'})
        self.assertEqual(api['volumes'][-1], D.bind(D.SECRETS + '/api.json', '/run/mobile-native-auth/api.json'))
        self.assertEqual([v['target'] for v in identity['volumes'][-3:]], ['/opt/keycloak/providers/ido-native-auth.jar', '/opt/keycloak/conf/ido-native/setup.json',
                                                                          '/opt/keycloak/conf/ido-native/secrets.json'])
        self.assertTrue(all(v['read_only'] is True for v in identity['volumes'][-3:]))
        self.assertEqual([x['name'] for x in after['launchers'][len(before['launchers']):]], ['ido-native-auth.jar', 'ido-native-setup.json'])
        self.assertEqual([x['name'] for x, y in zip(before['launchers'], after['launchers']) if x != y], ['remote-edge.mjs'])
        manifest = json.loads(expected['ai-deployment-manifest.json'])
        parent = json.loads(old['ai-deployment-manifest.json'])
        keep = ('mainline', 'mainlineWeb', 'mainlineAi', 'compositionRelease', 'photosFixRelease', 'creationReviewRelease', 'creationReview3Release', 'creationReview4Release', 'creationReview5Release', 'creationReview6Release', 'creationReview7Release', 'creationReview8Release', 'creationReview9Release', 'creationReview10Release', 'creationReview12Release', 'creationReview13Release', 'creationReview14Release', 'creationReview15Release', 'creationReview16Release', 'creationReview17Release', 'apiSourceCommit')
        self.assertEqual({k: manifest[k] for k in keep}, {k: parent[k] for k in keep})
        release = manifest['creationReview18Release']
        self.assertEqual((release['image'], release['agentImage'], release['imageSourceCommit'], release['webChanged'], release['edgeClientAddress'], release['pluginSha256']),
                         (D.IMAGE, D.OLD_AGENT_IMAGE, D.IMAGE_SOURCE, False, True, D.PLUGIN))

    def test_a_changed_plugin_is_refused(self):
        with self.assertRaisesRegex(ValueError, 'REVIEW_PLUGIN_CHANGED'):
            D.derive(old.__getitem__, lambda n: plugin + b' ')

    def test_an_unset_image_or_a_changed_edge_is_refused(self):
        image = D.IMAGE
        try:
            D.IMAGE = None
            with self.assertRaisesRegex(ValueError, 'REVIEW_IMAGE_UNSET'): D.derive(old.__getitem__, web.__getitem__)
        finally: D.IMAGE = image
        name = 'release/'+D.ID+'/remote-edge.mjs'
        for replacement in (old[name].replace(D.CARD_ROUTE, rb'system-models\\/[a-f0-9-]{36}\\/content|'), old[name].replace(D.EDGE_HEADERS, b'let p=e.headers(t.headers),g=')):
            changed = dict(old); changed[name] = replacement
            manifest = json.loads(old['ai-deployment-manifest.json']); manifest['files'][name] = D.pin(changed[name])
            changed['ai-deployment-manifest.json'] = D.canonical(manifest)
            with patch.object(D, 'PARENT', D.sha(changed['ai-deployment-manifest.json'])), self.assertRaisesRegex(ValueError, 'REVIEW_EDGE_ROUTES_CHANGED'):
                D.derive(changed.__getitem__, web.__getitem__)

    def test_every_changed_parent_file_is_rejected(self):
        for name in list(old)[::7]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                D.derive(lambda n: old[n]+(b' ' if n == name else b''), web.__getitem__)


'''

NATIVE_TESTS = '''class NativeAuthTests(unittest.TestCase):
    """native.py with stand-ins for the host, databases and HTTPS; nginx's reader is the real nginx-real-ip.py."""
    def setUp(self):
        N.NGINX = load(HERE/'nginx-real-ip.py', 'nginx_fixture')
        N.INSTALL = (HERE/'mobile-auth-install.sql').read_bytes()
        N.CATALOG = (HERE/'mobile-auth-catalog.sql').read_text(encoding='utf-8')
        N.EXPECTED = json.loads((HERE/'mobile-auth-catalog.json').read_text(encoding='utf-8'))

    def test_install_sql_is_one_guarded_transaction_of_the_reviewed_tables(self):
        sql = N.INSTALL.decode()
        self.assertTrue(sql.startswith('BEGIN;') and sql.rstrip().endswith("SELECT 'mobile-auth-installed';\\nCOMMIT;"))
        self.assertIn("'MOBILE_AUTH_ALREADY_PRESENT'", sql); self.assertIn("'ido_mobile_candidate_" + D.ID + "'", sql)
        for word in ('drop ', 'delete ', 'update ', 'truncate', 'alter ', 'grant ', 'app_schema_migrations', 'public.'):
            self.assertNotIn(word, sql.lower())
        self.assertEqual([t['name'] for t in N.EXPECTED['tables']], ['native_login_reservations', 'sms_challenges', 'sms_send_reservations'])
        self.assertTrue(all(t['owner'] == 'postgres' and t['rls'] is False for t in N.EXPECTED['tables']))
        self.assertEqual((N.EXPECTED['otherObjects'], N.EXPECTED['publicSchemaAccess']), (0, False))
        # The API's store reads exactly these columns.
        store = (ROOT/'server/storage/postgres/mobile-sms-challenge-store.ts').read_text(encoding='utf-8')
        self.assertIn('id, phone, digest, binding, expires_at, attempts_left', store)

    def test_nginx_must_set_the_client_address_in_the_candidate_location(self):
        live = 'location ^~ /mobile-candidate/ {\\n    proxy_set_header Upgrade "";\\n    proxy_pass_request_headers on;\\n}\\n'
        with patch.object(N.NGINX, 'configuration', lambda: {'/etc/nginx/a.conf': live}):
            with self.assertRaisesRegex(ValueError, 'NATIVE_AUTH_NGINX_REAL_IP_REQUIRED'): N.nginx_ready()
        ready = live.replace('Upgrade "";', 'Upgrade "";\\n    proxy_set_header X-Real-IP $remote_addr;')
        with patch.object(N.NGINX, 'configuration', lambda: {'/etc/nginx/a.conf': ready, '/etc/nginx/nginx.conf': 'http {}'}):
            self.assertIs(N.nginx_ready(), True)
        with patch.object(N.NGINX, 'configuration', lambda: {'/etc/nginx/a.conf': ready.replace('$remote_addr', '$http_x_real_ip')}):
            with self.assertRaisesRegex(ValueError, 'NATIVE_AUTH_NGINX_UNEXPECTED'): N.nginx_ready()

    def host(self, installed=False):
        events = []; state = {'installed': installed}
        def query(host, sql):
            if sql == N.PRESENT: return {'count': 1 if state['installed'] else 0}
            if sql == N.CATALOG: return N.EXPECTED
            raise AssertionError(sql)
        def execute(C, container, sql):
            events.append('install'); self.assertEqual(sql, N.INSTALL); state['installed'] = True; return b'mobile-auth-installed\\n'  # psql output is bytes
        N.DB = types.SimpleNamespace(query=query, execute=execute)
        N.IDENTITY = types.SimpleNamespace(container=lambda h: 'identity-db', backup=lambda h, cid: events.append('identity-backup') or {'file': 'identity-backup/identity.dump.aesgcm'},
            psql=lambda h, cid, sql: json.dumps(N.REALM_EXPECTED) + '\\n')
        h = types.SimpleNamespace(guard=lambda *a: None, live_database=lambda: None, db=types.SimpleNamespace(binding=lambda s: ('app-db', 'image')),
            reader=types.SimpleNamespace(read=lambda: {}), C=None, record=lambda n, v: events.append(('record', n)),
            https=lambda method, path, limit: (200, json.dumps(dict(password=True, sms=True, policy=N.POLICY)).encode()))
        return h, events

    def test_prepare_backs_up_the_login_service_before_the_one_install_and_is_idempotent(self):
        h, events = self.host()
        with patch.object(N, 'host_preflight', lambda: dict(nginxRealIp=True, serverConfigurationReady=True)):
            result = N.prepare(h)
            self.assertEqual(events, ['identity-backup', ('record', 'native-auth-identity-backup'), ('record', 'mobile-auth-install-claim'), 'install', ('record', 'mobile-auth-verified')])
            self.assertEqual((result['installedNow'], result['migrationLedgerChanged']), (True, False))
            h, events = self.host(installed=True)
            self.assertIs(N.prepare(h)['installedNow'], False); self.assertNotIn('install', events)

    def test_verify_requires_the_reconciled_realm_and_the_live_route(self):
        h, events = self.host()
        self.assertEqual(N.verify(h), dict(realmReconciled=True))
        self.assertEqual(N.route_health(h), dict(availability='sms'))
        N.IDENTITY.psql = lambda h, cid, sql: json.dumps(dict(N.REALM_EXPECTED, enabled=None)) + '\\n'
        with self.assertRaisesRegex(ValueError, 'NATIVE_AUTH_REALM_NOT_RECONCILED'): N.verify(h)
        h, events = self.host(); h.https = lambda method, path, limit: (200, json.dumps(dict(password=True, sms=False, policy=N.POLICY)).encode())
        with self.assertRaisesRegex(ValueError, 'NATIVE_AUTH_AVAILABILITY_CHANGED'): N.route_health(h)
        h.https = lambda method, path, limit: (503, b'')  # The closed edge (2026-10-30 v2).
        with self.assertRaisesRegex(ValueError, 'NATIVE_AUTH_ROUTE_NOT_LIVE'): N.route_health(h)


''' + DECORATOR + '''class NativeSecretFileTests(unittest.TestCase):
    """The real config step writes the pair; the switch accepts only that exact, consistent, 0400 pair."""
    def setUp(self):
        self.directory = Path(tempfile.mkdtemp()) / 'ido-mobile-native-auth' / '20261029-v1'
        config = load(HERE/'native-auth-config.py', 'native_config_fixture')
        answers = iter(['LTAI5tSyntheticKey01', 'synthetic-secret-0123456789'])
        with patch('builtins.print'), patch('sys.stderr'): config.main(reader=lambda prompt: next(answers), directory=self.directory)
        self.patch = patch.object(N, 'SECRETS', self.directory); self.patch.start(); self.addCleanup(self.patch.stop)

    def test_accepts_the_written_pair_and_refuses_any_drift(self):
        self.assertIs(N.secrets_ready(), True)
        identity = self.directory/'identity.json'; value = json.loads(identity.read_text())
        identity.chmod(0o600); identity.write_text(json.dumps(dict(value, gatewaySecret='x'*43))); identity.chmod(0o400)
        with self.assertRaisesRegex(ValueError, 'NATIVE_AUTH_SECRETS_MISMATCH'): N.secrets_ready()
        identity.chmod(0o440)
        with self.assertRaisesRegex(ValueError, 'NATIVE_AUTH_SECRET_FILE_INVALID'): N.secrets_ready()
        identity.chmod(0o400); (self.directory/'extra.json').write_text('{}')
        with self.assertRaisesRegex(ValueError, 'NATIVE_AUTH_SECRET_DIRECTORY_INVALID'): N.secrets_ready()


'''

t = renamed('test_switch.py')
pairs = [
(t[:t.index('"""', 3) + 3], '''"""Fixture tests for the creation-review-18 switch (the in-app sign-in: new API image and configuration, the
login-service plugin, the edge's client address; web, engine and edge routes unchanged). Never run on the deployment host.

LIVE_RUNTIME points at a verified local copy of the live creation-review-17 runtime (sensitive; never committed), rebuilt
byte-for-byte from the creation-review-16 runtime copy (PREVIOUS_RUNTIME) and the creation-review-17 web (PREVIOUS_WEB)
with the creation-review-17 derivation. PLUGIN_RECORD is build-plugin.py's record (the jar beside it).
Root/Linux tests require a disposable container.
"""'''),
("""LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.claude-tmp/live-runtime-review16'))
FEED = Path(os.environ.get('PREVIOUS_RUNTIME', ROOT/'.claude-tmp/live-runtime-review15'))
PREVIOUS_WEB = Path(os.environ.get('PREVIOUS_WEB', ROOT/'.claude-tmp/review16-web-built'))
BUILT_WEB = Path(os.environ.get('BUILT_WEB', ROOT/'.claude-tmp/review18-web-built'))
V2 = ROOT/'ops/creation-review16-release-20261028'  # The previous (creation-review-16) switch tools.""",
 """LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.claude-tmp/live-runtime-review17'))
FEED = Path(os.environ.get('PREVIOUS_RUNTIME', ROOT/'.claude-tmp/live-runtime-review16'))
PREVIOUS_WEB = Path(os.environ.get('PREVIOUS_WEB', ROOT/'.claude-tmp/review17-web-built'))
PLUGIN_RECORD = Path(os.environ.get('PLUGIN_RECORD', ROOT/'.claude-tmp/plugin-current.json'))
V2 = ROOT/'ops/creation-review17-release-20261029'  # The previous (creation-review-17) switch tools."""),
("I = load(HERE/'identity.py')\n", "I = load(HERE/'identity.py')\nN = load(HERE/'native.py')\n"),
(block(t, "_built = json.loads((BUILT_WEB/'management-web-manifest.json').read_bytes())\n", "expected = D.derive(old.__getitem__, web.__getitem__)\n"),
 """_record = json.loads(PLUGIN_RECORD.read_text(encoding='utf-8'))
plugin = PLUGIN_RECORD.with_suffix('.jar').read_bytes()
D.PLUGIN, D.PLUGIN_SOURCE = _record['sha256'], _record['commit']
web = {'ido-native-auth.jar': plugin}  # The switch's web plumbing carries the plugin (the web itself is unchanged).
if D.IMAGE is None:  # Fixture identity until the observed build receipt pins the image in derive-runtime.py.
    D.IMAGE = 'sha256:' + 'd' * 64
"""),
(block(t, "class DeriveTests(unittest.TestCase):", "class PreviousSwitchTests(unittest.TestCase):"), DERIVE_TESTS),
("    def test_previous_complete_record_is_exactly_what_the_creation_review16_switch_wrote(self):", "    def test_previous_complete_record_is_exactly_what_the_creation_review17_switch_wrote(self):"),
("        self.assertEqual(link_expected, old)  # The local copy is exactly the live creation-review-16 runtime.", "        self.assertEqual(link_expected, old)  # The local copy is exactly the live creation-review-17 runtime."),
("""        # Install the previous timer exactly as the 2026-10-28 creation-review-16 switch did.
        F = load(V2/'retention.py', 'review16_retention_fixture'); F.ROOT = R.ROOT; F.ENTRY = b'creation-review16 run.py'""",
 """        # Install the previous timer exactly as the 2026-10-29 creation-review-17 switch did.
        F = load(V2/'retention.py', 'review17_retention_fixture'); F.ROOT = R.ROOT; F.ENTRY = b'creation-review17 run.py'"""),
("    def test_previous_units_match_the_creation_review16_switch_byte_for_byte(self):", "    def test_previous_units_match_the_creation_review17_switch_byte_for_byte(self):"),
("\n\nclass LifecycleTests(unittest.TestCase):", "\n    def test_a_retry_replaces_only_the_exact_units_of_a_restored_earlier_attempt(self):\n        h, state, calls, F = self.fixture()\n        earlier = types.SimpleNamespace(**vars(h)); earlier.folder = h.C.PRIVATE/'creation-review18-switch-20261029-v2'; earlier.folder.mkdir()\n        R.install_own(earlier); R.disable_own(earlier)\n        with self.assertRaisesRegex(ValueError, 'RETENTION_ALREADY_INSTALLED'): R.check_takeover(h)  # Not yet recorded as restored.\n        for name in ('failure', 'recovered-old'): (earlier.folder/(name+'.json')).write_text('{}')\n        self.assertTrue(R.check_takeover(h)); calls.clear()\n        R.install_own(h)\n        self.assertIn(('record', 'retention-leftover-replaced'), calls)\n        self.assertEqual(R.own(h)[R.ROOT/(R.NAME+'.service')][0], (R.ROOT/(R.NAME+'.service')).read_bytes())  # Now runs this attempt's runner.\n        self.assertTrue(R.verify(h)); self.assertEqual(state[R.PREVIOUS+'.timer'], ('enabled', 'active'))\n        # A foreign unit, or an enabled leftover, is still refused.\n        h, state, calls, F = self.fixture(); (R.ROOT/(R.NAME+'.timer')).write_bytes(b'foreign')\n        with self.assertRaisesRegex(ValueError, 'RETENTION_ALREADY_INSTALLED'): R.check_takeover(h)\n        h, state, calls, F = self.fixture()\n        earlier = types.SimpleNamespace(**vars(h)); earlier.folder = h.C.PRIVATE/'creation-review18-switch-20261029-v2'; earlier.folder.mkdir()\n        R.install_own(earlier)\n        for name in ('failure', 'recovered-old'): (earlier.folder/(name+'.json')).write_text('{}')\n        state[R.NAME+'.timer'] = ('enabled', 'active')\n        with self.assertRaisesRegex(ValueError, 'RETENTION_ALREADY_INSTALLED'): R.check_takeover(h)\n" + "\n\nclass LifecycleTests(unittest.TestCase):"),
(block(t, "        def store_sign_in(h):\n", "        h.lease = lambda: True\n"), """        def native_prepare(h):
            h.record('mobile-auth-install-claim', {}); events.append('native-auth')
            if failure == 'native-auth': raise ValueError('NATIVE_AUTH_SCHEMA_UNCONFIRMED')
            h.record('mobile-auth-verified', {})
            return {'installedNow': True}
        def native_verify(h):
            events.append('native-verify')
            if failure == 'native-verify': raise ValueError('NATIVE_AUTH_REALM_NOT_RECONCILED')
            return {'realmReconciled': True}
        def native_route(h):
            events.append('native-route')
            if failure == 'native-route': raise ValueError('NATIVE_AUTH_ROUTE_NOT_LIVE')
            return {'availability': 'sms'}
        S.NATIVE = types.SimpleNamespace(prepare=native_prepare, verify=native_verify, route_health=native_route, preflight=lambda h: events.append('native-preflight'))
"""),
("result['presentationStores'], result['viewingHistory'], result['webChanged']),\n                         ('creation-review18-service-live', D.IMAGE, D.OLD_AGENT_IMAGE, True, True, True))",
 "result['presentationStores'], result['viewingHistory'], result['webChanged']),\n                         ('creation-review18-service-live', D.IMAGE, D.OLD_AGENT_IMAGE, True, True, False))"),
("        self.assertEqual((result['storePasswordSignIn'], result['platformOneTimeCodeKept'], result['storeSignInChanged']['acrUpdated']), (True, True, 2))",
 "        self.assertEqual((result['storePasswordSignIn'], result['platformOneTimeCodeKept'], result['mobileNativeAuth'], result['edgeClientAddress'], result['realmReconciled'], result['mobileAuthInstalledNow']),\n                         (True, True, True, True, True, True))"),
("        for a, b in (('backup', 'store-sign-in'), ('store-sign-in', 'stop'), ('store-sign-in', 'retention-install'),",
 "        for a, b in (('backup', 'native-auth'), ('native-auth', 'stop'), ('native-auth', 'retention-install'), ('start-after', 'native-verify'), ('native-verify', 'gate-open'), ('gate-open', 'native-route'), ('native-route', 'retention-takeover'),"),
("self.assertEqual(complete['retentionOwner'], 'creation-review18'); self.assertIs(complete['creationReview17Live'], True);",
 "self.assertEqual(complete['retentionOwner'], 'creation-review18'); self.assertIs(complete['creationReview18Live'], True); self.assertIs(complete['creationReview17Live'], True);"),
("""        for failure in ('backup', 'busy', 'store-sign-in'):
            with self.subTest(failure=failure):
                h, events = self.make(failure)
                result = h.apply()
                self.assertEqual(result['status'], 'mainline-restored-old')
                self.assertEqual((result['storeSignInClaimed'], result['storeSignInApplied']), (failure == 'store-sign-in', False))
                if failure != 'store-sign-in': self.assertNotIn('store-sign-in', events)""",
 """        for failure in ('backup', 'busy', 'native-auth'):
            with self.subTest(failure=failure):
                h, events = self.make(failure)
                result = h.apply()
                self.assertEqual(result['status'], 'mainline-restored-old')
                self.assertEqual((result['mobileAuthClaimed'], result['mobileAuthVerified']), (failure == 'native-auth', False))
                if failure != 'native-auth': self.assertNotIn('native-auth', events)"""),
("""        for failure in ('after', 'health', 'partial-select'):
            with self.subTest(failure=failure):
                h, events = self.make(failure)
                result = h.apply()
                self.assertEqual(result['status'], 'mainline-restored-old')
                self.assertIs(result['storeSignInApplied'], True)  # Kept: the old runtime works with it.""",
 """        for failure in ('after', 'health', 'partial-select', 'native-verify', 'native-route'):
            with self.subTest(failure=failure):
                h, events = self.make(failure)
                result = h.apply()
                self.assertEqual(result['status'], 'mainline-restored-old')
                self.assertIs(result['mobileAuthVerified'], True)  # Kept: the old runtime ignores it.
                if failure == 'native-verify': self.assertNotIn('gate-open', events[:events.index('native-verify')])"""),
(block(t, "class StoreSignInTests(unittest.TestCase):", DECORATOR + "class ActualCreationReview17Tests"), NATIVE_TESTS),
("h.selected = lambda: 'after' if 'start-after' in events and failure not in ('after', 'health', 'both', 'partial-select') else 'before'",
 "h.selected = lambda: 'after' if 'start-after' in events and failure not in ('after', 'health', 'both', 'partial-select') and 'select-old' not in events else 'before'"),
(DECORATOR + "class ActualCreationReview17Tests(unittest.TestCase):", DECORATOR + "class ActualCreationReview18Tests(unittest.TestCase):"),
("S.RETENTION = types.SimpleNamespace(); S.IDENTITY = types.SimpleNamespace()\n", "S.RETENTION = types.SimpleNamespace(); S.NATIVE = types.SimpleNamespace()\n"),
("""        store = dict(alreadyApplied=False, pendingOneTimeCodeBindings=0, platformRequiresOneTimeCode=True)
        with patch.object(self.RUN, 'store_sign_in', lambda C, f: store), patch('builtins.print') as printed:""",
 """        store = dict(nginxRealIp=True, serverConfigurationReady=True)
        with patch.object(self.RUN, 'native_preflight', lambda f: store), patch('builtins.print') as printed:"""),
("        self.assertEqual(result['storeSignIn'], store)", "        self.assertEqual(result['nativeAuth'], store)"),
]
for a, b in pairs:
    assert t.count(a) == 1, (a[:100], t.count(a)); t = t.replace(a, b)
(DST / 'test_switch.py').write_text(t, encoding='utf-8', newline='\n')
print('ok')
