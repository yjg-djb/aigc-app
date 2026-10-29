"""Fixture tests for the creation-review-17 switch (new API image and rebuilt management web; engine and edge routes
unchanged; the login service's store sign-in settings). Never run on the deployment host.

LIVE_RUNTIME points at a verified local copy of the live creation-review-16 runtime (sensitive; never committed), rebuilt
byte-for-byte from the creation-review-15 runtime copy (PREVIOUS_RUNTIME) and the creation-review-16 web (PREVIOUS_WEB)
with the creation-review-16 derivation. BUILT_WEB is the management web built locally from the committed web source.
Root/Linux tests require a disposable container.
"""
import copy
import importlib.util
import json
import os
from pathlib import Path
import pwd
import shutil
import socket
import subprocess
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.claude-tmp/live-runtime-review16'))
FEED = Path(os.environ.get('PREVIOUS_RUNTIME', ROOT/'.claude-tmp/live-runtime-review15'))
PREVIOUS_WEB = Path(os.environ.get('PREVIOUS_WEB', ROOT/'.claude-tmp/review16-web-built'))
BUILT_WEB = Path(os.environ.get('BUILT_WEB', ROOT/'.claude-tmp/review17-web-built'))
V2 = ROOT/'ops/creation-review16-release-20261028'  # The previous (creation-review-16) switch tools.


def load(path, name=None):
    spec = importlib.util.spec_from_file_location(name or path.stem.replace('-', '_'), path)
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m


D = load(HERE/'derive-runtime.py')
S = load(HERE/'switch.py')
R = load(HERE/'retention.py')
DB = load(HERE/'database.py')
I = load(HERE/'identity.py')
old = {n: (LIVE/n).read_bytes() for n in ['ai-deployment-manifest.json', *json.loads((LIVE/'ai-deployment-manifest.json').read_bytes())['files']]}
_built = json.loads((BUILT_WEB/'management-web-manifest.json').read_bytes())
web = {n: (BUILT_WEB/n).read_bytes() for n in ['management-web-manifest.json', *[row['path'] for row in _built['files']]]}
D.WEB, D.WEB_SOURCE, D.WEB_FILES = D.sha(web['management-web-manifest.json']), _built['sourceManifestSha256'], len(_built['files'])
D.SOURCE = _built['sourceCommits']['baseline']
if D.IMAGE is None:  # Fixture identity until the observed build receipt pins the image in derive-runtime.py.
    D.IMAGE = 'sha256:' + 'd' * 64
expected = D.derive(old.__getitem__, web.__getitem__)
LIBRARY_COMMIT = '3352139575385f649475a9d8ebe494bf39fb04c1'
LIBRARIES = ['management/switch-management-login-runtime.py', 'designer-workspace/rollout-switch.py',
    'designer-orders/maintenance-state-transition.py', 'management/backup-rehearsal.py',
    *['mobile-candidate/session-review-'+n+'.py' for n in ('unit-switch','runtime-binding','transition-worker','transition-channel','host','health','proof-window','database')]]


def library(name):
    return (ROOT/'ops'/name).read_bytes()


class DeriveTests(unittest.TestCase):
    def test_changes_only_the_api_image_the_web_and_relocation(self):
        semantic = sorted(n for n in expected if n in old and not n.startswith('management-web/') and n != 'ai-deployment-manifest.json'
                          and expected[n].replace(D.AFTER.encode(), D.BEFORE.encode()) != old[n])
        self.assertEqual(semantic, ['release/'+D.ID+'/remote-edge.mjs', 'runtime/linux-release.py', 'runtime/linux-runtime-template.json',
                                    'runtime/linux-runtime.py', 'runtime/linux-start.py'])
        served = D.sha(expected['management-web/management-web-manifest.json'])
        # The edge changes only its pinned web manifest; routes (creation-review-13's model-card policy included) stay byte-equal.
        edge = 'release/'+D.ID+'/remote-edge.mjs'
        self.assertEqual(expected[edge].replace(served.encode(), D.OLD_WEB.encode()), old[edge]); self.assertEqual(expected[edge].count(D.CARD_ROUTE), 1)
        self.assertEqual({n.removeprefix('management-web/') for n in expected if n.startswith('management-web/')}, set(web))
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
        keep = ('mainline', 'mainlineWeb', 'mainlineAi', 'compositionRelease', 'photosFixRelease', 'creationReviewRelease', 'creationReview3Release', 'creationReview4Release', 'creationReview5Release', 'creationReview6Release', 'creationReview7Release', 'creationReview8Release', 'creationReview9Release', 'creationReview10Release', 'creationReview12Release', 'creationReview13Release', 'creationReview14Release', 'creationReview15Release', 'creationReview16Release', 'apiSourceCommit')
        self.assertEqual({k: manifest[k] for k in keep}, {k: parent[k] for k in keep})
        release = manifest['creationReview17Release']
        self.assertEqual((release['image'], release['agentImage'], release['imageSourceCommit'], release['schemaChanges'], release['webChanged'], release['edgeRoutesChanged']),
                         (D.IMAGE, D.OLD_AGENT_IMAGE, D.IMAGE_SOURCE, 0, True, False))
        self.assertEqual((release['servedWebManifestSha256'], release['previousServedWebManifestSha256'], release['webSourceCommit']), (served, D.OLD_WEB, D.SOURCE))
        self.assertEqual(D.AGENT_IMAGE, D.OLD_AGENT_IMAGE)

    def test_a_changed_web_byte_is_refused(self):
        name = next(row['path'] for row in _built['files'])
        with self.assertRaisesRegex(ValueError, 'REVIEW_WEB_CHANGED'):
            D.derive(old.__getitem__, lambda n: web[n] + (b' ' if n == name else b''))

    def test_an_unset_image_or_a_changed_edge_is_refused(self):
        image = D.IMAGE
        try:
            D.IMAGE = None
            with self.assertRaisesRegex(ValueError, 'REVIEW_IMAGE_UNSET'): D.derive(old.__getitem__, web.__getitem__)
        finally: D.IMAGE = image
        name = 'release/'+D.ID+'/remote-edge.mjs'
        changed = dict(old); changed[name] = old[name].replace(D.CARD_ROUTE, rb'system-models\/[a-f0-9-]{36}\/content|')
        manifest = json.loads(old['ai-deployment-manifest.json']); manifest['files'][name] = D.pin(changed[name])
        changed['ai-deployment-manifest.json'] = D.canonical(manifest)
        with patch.object(D, 'PARENT', D.sha(changed['ai-deployment-manifest.json'])), self.assertRaisesRegex(ValueError, 'REVIEW_EDGE_ROUTES_CHANGED'):
            D.derive(changed.__getitem__, web.__getitem__)

    def test_every_changed_parent_file_is_rejected(self):
        for name in list(old)[::7]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                D.derive(lambda n: old[n]+(b' ' if n == name else b''), web.__getitem__)


class PreviousSwitchTests(unittest.TestCase):
    def test_previous_complete_record_is_exactly_what_the_creation_review16_switch_wrote(self):
        LD = load(V2/'derive-runtime.py', 'review_derive_fixture')
        LS = load(V2/'switch.py', 'review_switch_fixture')
        feed = {n: (FEED/n).read_bytes() for n in ['ai-deployment-manifest.json', *json.loads((FEED/'ai-deployment-manifest.json').read_bytes())['files']]}
        built = json.loads((PREVIOUS_WEB/'management-web-manifest.json').read_bytes())
        previous_web = {n: (PREVIOUS_WEB/n).read_bytes() for n in ['management-web-manifest.json', *[row['path'] for row in built['files']]]}
        LD.WEB, LD.WEB_SOURCE, LD.WEB_FILES, LD.SOURCE = LD.sha(previous_web['management-web-manifest.json']), built['sourceManifestSha256'], len(built['files']), built['sourceCommits']['baseline']
        link_expected = LD.derive(feed.__getitem__, previous_web.__getitem__)
        self.assertEqual(link_expected, old)  # The local copy is exactly the live creation-review-16 runtime.
        observed = json.loads((V2/'observed-switch-live.json').read_text(encoding='utf-8'))
        self.assertEqual(D.sha(link_expected['ai-deployment-manifest.json']), observed['runtime']['manifestSha256'])
        base = load(ROOT/'ops/management/switch-management-login-runtime.py', 'base_previous')
        H = LS.host_class(base, LD, link_expected, {}, {}, types.SimpleNamespace(), lambda c: None, '')
        self.assertEqual(H.__new__(H).complete_record('after'), S.PREVIOUS_COMPLETE)
        self.assertEqual((LS.FOLDER, LD.AFTER, LD.IMAGE, D.sha(link_expected['ai-deployment-manifest.json'])), (S.PREVIOUS, D.BEFORE, D.OLD_IMAGE, D.PARENT))
        self.assertEqual(json.loads(link_expected['runtime/linux-runtime-template.json'])['compose']['services']['agent']['image'], D.OLD_AGENT_IMAGE)


class RetentionTests(unittest.TestCase):
    def fixture(self):
        temp = tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        root = Path(temp.name); R.ROOT = root/'units'; R.ROOT.mkdir(); R.ENTRY = b'sealed run.py'
        private = root/'private'; private.mkdir(); folder = private/S.FOLDER; folder.mkdir(); previous = private/S.PREVIOUS; previous.mkdir()
        state = {}; calls = []
        def write(p, b, m):
            with p.open('xb') as f: f.write(b)
            p.chmod(m)
        C = types.SimpleNamespace(PRIVATE=private, read=lambda p, **kw: p.read_bytes(), write_new=write, command=lambda *a, **kw: b'')
        h = types.SimpleNamespace(C=C, folder=folder, previous_folder=previous, lease=lambda: True, guard=lambda *a: True, record=lambda *a: calls.append(('record', a[0])))
        def systemctl(*a, **kw):
            calls.append(a)
            if a[0] == 'show' and a[2].startswith('--property=FragmentPath'):
                return ('FragmentPath='+str(R.ROOT/a[1])+'\nDropInPaths=\nNeedDaemonReload=no\n').encode()
            if a[0] == 'show':
                enabled, active = state.get(a[1], ('disabled', 'inactive'))
                return ('UnitFileState='+enabled+'\nActiveState='+active+'\n').encode()
            if a[0] == 'enable': state[a[2]] = ('enabled', 'active')
            if a[0] == 'disable': state[a[2]] = ('disabled', 'inactive')
            return b''
        h.systemctl = systemctl
        # Install the previous timer exactly as the 2026-10-28 creation-review-16 switch did.
        F = load(V2/'retention.py', 'review16_retention_fixture'); F.ROOT = R.ROOT; F.ENTRY = b'creation-review16 run.py'
        link_host = types.SimpleNamespace(folder=previous, C=C)
        for path, (raw, mode) in F.own(link_host).items(): write(path, raw, mode)
        state[R.PREVIOUS+'.timer'] = ('enabled', 'active')
        return h, state, calls, F

    def test_previous_units_match_the_creation_review16_switch_byte_for_byte(self):
        h, state, calls, F = self.fixture()
        link = F.own(types.SimpleNamespace(folder=h.previous_folder, C=h.C))
        self.assertEqual(F.NAME, R.PREVIOUS); self.assertEqual(set(link), set(R.previous(h)))
        for path, (raw, mode) in R.previous(h).items():
            if raw is not None: self.assertEqual(raw, link[path][0])
            self.assertEqual(mode, link[path][1])

    def test_takeover_then_restore(self):
        h, state, calls, F = self.fixture()
        self.assertTrue(R.check_takeover(h)); R.install_own(h)
        self.assertEqual(state.get(R.NAME+'.timer'), None)  # Installed disabled; feed timer keeps running.
        self.assertEqual(state[R.PREVIOUS+'.timer'], ('enabled', 'active'))
        R.take_over(h)
        self.assertEqual((state[R.PREVIOUS+'.timer'], state[R.NAME+'.timer']), (('disabled', 'inactive'), ('enabled', 'active')))
        self.assertTrue(R.verify(h, enabled=True))
        R.restore_previous(h)
        self.assertEqual((state[R.PREVIOUS+'.timer'], state[R.NAME+'.timer']), (('enabled', 'active'), ('disabled', 'inactive')))

    def test_refuses_foreign_or_changed_units(self):
        h, state, calls, F = self.fixture()
        (R.ROOT/(R.PREVIOUS+'.service')).write_bytes(b'foreign')
        with self.assertRaisesRegex(ValueError, 'RETENTION_FILE_CHANGED'): R.check_takeover(h)
        h, state, calls, F = self.fixture(); state[R.PREVIOUS+'.timer'] = ('disabled', 'inactive')
        with self.assertRaisesRegex(ValueError, 'PREVIOUS_RETENTION_NOT_ACTIVE'): R.check_takeover(h)
        h, state, calls, F = self.fixture(); R.install_own(h); (R.ROOT/(R.NAME+'.timer')).chmod(0o644); (R.ROOT/(R.NAME+'.timer')).write_bytes(b'foreign'); calls.clear()
        with self.assertRaisesRegex(ValueError, 'FOREIGN_UNIT'): R.disable_own(h)
        self.assertNotIn(('disable', '--now', R.NAME+'.timer'), calls)


class LifecycleTests(unittest.TestCase):
    def make(self, failure=None):
        temporary = tempfile.TemporaryDirectory(); self.addCleanup(temporary.cleanup)
        folder = Path(temporary.name)/'operation'; events = []
        C = types.SimpleNamespace(read=lambda p, **kw: p.read_bytes(), fsync_directory=lambda p: None, DeployError=ValueError,
                                  write_new=lambda *a: events.append('gate-open'))
        base = load(ROOT/'ops/management/switch-management-login-runtime.py', 'base_fixture')
        H = S.host_class(base, D, expected, web, {}, C, lambda c: None, '')
        h = H.__new__(H); h.C = C; h.folder = folder; h.initial_raw = b'progress'; h.cleanup_mode = False; h.stale_payments = 0
        def backup(h):
            events.append('backup')
            if failure == 'backup': raise ValueError('MAINLINE_RESTORE_FINGERPRINT_MISMATCH')
        S.DATABASE = types.SimpleNamespace(backup=backup, status=lambda h: True, viewing_status=lambda h: True,
                                           prune=lambda h: {'pruned': 0, 'viewingHistoryPruned': 0})
        S.RETENTION = types.SimpleNamespace(install_own=lambda *a: events.append('retention-install'), take_over=lambda *a: events.append('retention-takeover'),
            disable_own=lambda *a: events.append('retention-off'), restore_previous=lambda *a: events.append('retention-restore'), NAME='fixture')
        def store_sign_in(h):
            h.record('store-sign-in-claim', {}); events.append('store-sign-in')
            if failure == 'store-sign-in': raise ValueError('STORE_SIGN_IN_NOT_APPLIED')
            h.record('store-sign-in-applied', {})
            return {'changed': {'acrUpdated': 2, 'defaultActionUpdated': 1, 'pendingCleared': 0}}
        S.IDENTITY = types.SimpleNamespace(apply=store_sign_in, preflight=lambda h: events.append('store-sign-in-preflight'))
        h.lease = lambda: True
        h.check = lambda: events.append('check')
        h.live_review = lambda: {'unchanged': True}
        h.window = types.SimpleNamespace(clock=lambda: 1, elapsed=lambda a, b: 10)
        h.reader = types.SimpleNamespace(read=lambda: {'fixture': True})
        h.units = types.SimpleNamespace(UNITS=('main', 'recovery'))
        h.health = types.SimpleNamespace(verify_ready=lambda *a: True)
        def record(n, v):
            events.append(n)
            with (folder/(n+'.json')).open('x') as f: json.dump(v, f)
        h.record = record
        h.close_gates = lambda: events.append('close')
        h.verify_startup_tls = lambda: events.append('tls')
        def idle():
            events.append('idle')
            if failure == 'busy': raise ValueError('MAINLINE_BUSY')
        h.live_database = idle
        h.systemctl = lambda *a, **kw: events.append('stop')
        h.stopped = lambda: True
        h.stop_if_needed = lambda: events.append('recovery-stop')
        def select(reverse=False):
            events.append('select-old' if reverse else 'select-new')
            if failure == 'partial-select' and not reverse: raise ValueError('FIXTURE_UNIT_FAILURE')
        h.select = select
        def start(k):
            h.guard('start'); events.append('start-'+k)
            if failure in (k, 'both'): raise ValueError('FIXTURE_START_FAILED')
        h.start = start
        h.web_health = lambda k: True
        h.gates = {k: types.SimpleNamespace(DIRECTORY=folder, RECORD=b'open') for k in ('before', 'after')}
        h.selected = lambda: 'after' if 'start-after' in events and failure not in ('after', 'health', 'both', 'partial-select') else 'before'
        for name in ('checkout_health', 'material_health', 'material_edge_health', 'recommendation_health', 'mainline_route_health', 'agent_health', 'customization_health',
                     'photo_route_health', 'viewing_history_health', 'model_card_edge_health'):
            setattr(h, name, (lambda n: lambda: events.append(n))(name))
        def domain():
            events.append('domain')
            if failure == 'health': raise ValueError('MAINLINE_STORE_SCOPE_STILL_DENIED')
        h.management_domain_health = domain
        return h, events

    def test_success_order_and_single_start(self):
        h, events = self.make()
        result = h.apply()
        self.assertEqual((result['status'], result['image'], result['agentImage'], result['presentationStores'], result['viewingHistory'], result['webChanged']),
                         ('creation-review17-service-live', D.IMAGE, D.OLD_AGENT_IMAGE, True, True, True))
        self.assertEqual((result['agentChanged'], result['edgeRoutesChanged'], result['edgeModelCardImagePolicy']), (False, False, True))
        self.assertEqual((result['orderListBuckets'], result['variantNames'], result['avatarMaterials'], result['storeBackOffice'], result['afterSaleReasonFilter'], result['platformBackOffice']), (True, True, True, True, True, True))
        self.assertEqual((result['storePasswordSignIn'], result['platformOneTimeCodeKept'], result['storeSignInChanged']['acrUpdated']), (True, True, 2))
        self.assertEqual((result['previousServedWebManifestSha256'], result['servedWebManifestSha256']), (D.OLD_WEB, D.sha(expected['management-web/management-web-manifest.json'])))
        self.assertNotIn('sideTablesInstalled', result)
        for a, b in (('backup', 'store-sign-in'), ('store-sign-in', 'stop'), ('store-sign-in', 'retention-install'), ('backup', 'stop'), ('backup', 'retention-install'), ('retention-install', 'stop'), ('viewing_history_health', 'retention-takeover'), ('stop', 'select-new'), ('start-after', 'domain'), ('domain', 'retention-takeover'),
                     ('agent_health', 'gate-open'), ('customization_health', 'retention-takeover'), ('photo_route_health', 'retention-takeover'),
                     ('model_card_edge_health', 'retention-takeover'), ('gate-open', 'model_card_edge_health')):
            self.assertLess(events.index(a), events.index(b), (a, b))
        self.assertEqual(events.count('start-after'), 1); self.assertNotIn('start-before', events)
        complete = json.loads((h.folder/'complete.json').read_text())
        self.assertEqual(complete['retentionOwner'], 'creation-review17'); self.assertIs(complete['creationReview17Live'], True); self.assertIs(complete['creationReview16Live'], True); self.assertIs(complete['creationReview15Live'], True); self.assertIs(complete['creationReview14Live'], True); self.assertIs(complete['creationReview13Live'], True); self.assertIs(complete['creationReview12Live'], True)
        self.assertIs(complete['viewingHistoryLive'], True)
        with self.assertRaises(FileExistsError): h.apply()

    def test_backup_or_idle_failure_reopens_old_without_stopping(self):
        for failure in ('backup', 'busy', 'store-sign-in'):
            with self.subTest(failure=failure):
                h, events = self.make(failure)
                result = h.apply()
                self.assertEqual(result['status'], 'mainline-restored-old')
                self.assertEqual((result['storeSignInClaimed'], result['storeSignInApplied']), (failure == 'store-sign-in', False))
                if failure != 'store-sign-in': self.assertNotIn('store-sign-in', events)
                self.assertNotIn('stop', events); self.assertNotIn('start-before', events)
                self.assertIn('retention-off', events); self.assertEqual(events[-1], 'recovered-old')

    def test_failures_after_stop_restore_once(self):
        for failure in ('after', 'health', 'partial-select'):
            with self.subTest(failure=failure):
                h, events = self.make(failure)
                result = h.apply()
                self.assertEqual(result['status'], 'mainline-restored-old')
                self.assertIs(result['storeSignInApplied'], True)  # Kept: the old runtime works with it.
                self.assertEqual(events.count('start-before'), 1); self.assertLessEqual(events.count('start-after'), 1)
                self.assertIn('retention-restore', events); self.assertNotIn('retention-takeover', events)

    def test_both_start_failures_leave_closed(self):
        h, events = self.make('both')
        with self.assertRaises(ValueError): h.apply()
        self.assertEqual(events[-1], 'recovery-required'); self.assertNotIn('gate-open', events)

    def test_preflight_failure_never_closes_or_stops(self):
        h, events = self.make()
        def fail(): raise ValueError('MAINLINE_TLS_PREFLIGHT_FAILED')
        h.check = fail
        with self.assertRaises(ValueError): h.apply()
        self.assertEqual(events, [])

    def test_domain_probe_requires_fix_semantics(self):
        h, events = self.make()
        responses = {}
        h.https = lambda method, path, headers=None, limit=0: responses[(method, path, tuple(sorted((headers or {}).items())))]
        cat = ('GET', '/api/product-categories?limit=1')
        responses[cat+((),)] = (200, b'{"items":[]}')
        responses[cat+((('X-IDO-Identity-Scope', 'store'),),)] = (401, b'{}')
        responses[('POST', '/api/products', (('Content-Type', 'application/json'), ('X-IDO-Identity-Scope', 'platform')))] = (403, b'{"code":"MANAGEMENT_ACCOUNT_DENIED"}')
        responses[('POST', '/api/products', (('Content-Type', 'application/json'),))] = (401, b'{}')
        self.assertTrue(type(h).management_domain_health(h))
        responses[cat+((('X-IDO-Identity-Scope', 'store'),),)] = (403, b'{"code":"MANAGEMENT_ACCOUNT_DENIED"}')  # Old API behaviour.
        with self.assertRaisesRegex(ValueError, 'STORE_SCOPE_STILL_DENIED'): type(h).management_domain_health(h)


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
        ts = (ROOT/'server/storage/postgres/viewing-history-schema.ts').read_text(encoding='utf-8').replace('\r\n', '\n')
        ddl = re.search(r'export const viewingHistorySchema = `([\s\S]*?)`;', ts).group(1)
        sql = DB.VH_INSTALL.decode()
        self.assertIn(ddl, sql)
        self.assertTrue(sql.startswith('BEGIN;') and sql.rstrip().endswith("SELECT 'viewing-history-installed';\nCOMMIT;"))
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
            if data == DB.VH_INSTALL: state['present'] = True; return b'viewing-history-installed\n'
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
            return b'viewing-history-installed\n' if data == DB.VH_INSTALL else json.dumps(DB.VH_EXPECTED).encode()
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


class RetentionTmpdirTests(unittest.TestCase):
    """2026-10-21: the review-10 retention failed with EROFS (docker()'s temporary directory under /run, ProtectSystem=strict).
    Our retention must load the shared library with the same one-line repair; the switch keeps the pinned original."""

    def test_prune_loads_the_shared_library_with_the_private_tmpdir(self):
        common = old['operations/deployment-common.py']
        line = b"    with tempfile.TemporaryDirectory(prefix='ido-ai-docker-', dir='/run') as config:\n"
        self.assertEqual(common.count(line), 1)
        patched = common.replace(line, line.replace(b"dir='/run'", b"dir=PRIVATE"))
        compile(patched, 'deployment-common.py', 'exec')
        self.assertRegex(patched.decode(), r'(?m)^PRIVATE\s*=')
        text = (HERE/'run-template.py').read_text(encoding='utf-8')
        self.assertIn("if action == 'prune-creation-review17':", text)
        self.assertEqual(text.count("dir=PRIVATE) as config:"), 1)


class MainlineRouteProbeTests(unittest.TestCase):
    def test_receipt_route_probe_requires_the_mainline_route(self):
        base = load(ROOT/'ops/management/switch-management-login-runtime.py', 'base_probe')
        H = S.host_class(base, D, expected, web, {}, types.SimpleNamespace(), lambda c: None, '')
        h = H.__new__(H); seen = []
        h.https = lambda method, path, headers=None, limit=0: (seen.append((method, path)) or (401, b'{"code":"AUTHENTICATION_REQUIRED"}'))
        self.assertTrue(type(h).mainline_route_health(h))
        self.assertEqual(seen, [('POST', '/api/order-fulfillments/00000000-0000-4000-8000-000000000000/receipt-confirmation')])
        h.https = lambda method, path, headers=None, limit=0: (404, b'{"code":"NOT_FOUND"}')  # Previous runtime has no such route.
        with self.assertRaisesRegex(ValueError, 'MAINLINE_RECEIPT_ROUTE_NOT_LIVE'): type(h).mainline_route_health(h)


class ReleaseProbeTests(unittest.TestCase):
    def host(self, C=None):
        base = load(ROOT/'ops/management/switch-management-login-runtime.py', 'base_release_probe')
        H = S.host_class(base, D, expected, web, {}, C or types.SimpleNamespace(), lambda c: None, '')
        return H.__new__(H)

    def test_customization_probe_requires_the_new_product_detail(self):
        h = self.host(); seen = []
        item = '40000000-0000-4000-8000-000000000001'
        detail = {'customization': None}
        def https(method, path, headers=None, limit=0):
            seen.append((method, path))
            return (200, json.dumps({'items': [{'id': item}]}).encode()) if path == '/api/products?limit=1' else (200, json.dumps(detail).encode())
        h.https = https
        self.assertTrue(type(h).customization_health(h))
        self.assertEqual(seen, [('GET', '/api/products?limit=1'), ('GET', '/api/products/'+item+'/detail?variantLimit=1&reviewLimit=1')])
        detail = {'customization': {'verified_by_store': True, 'processes': ['数码直喷'], 'options': []}}
        self.assertTrue(type(h).customization_health(h))
        for bad in ({}, {'customization': {'processes': []}}, {'customization': 'x'}):  # The previous API has no such field.
            detail = bad
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, 'MAINLINE_CUSTOMIZATION_NOT_LIVE'): type(h).customization_health(h)

    def test_photo_route_probe_requires_the_new_route(self):
        h = self.host(); seen = []
        h.https = lambda method, path, headers=None, limit=0: (seen.append((method, path)) or (404, b'{"error":"x","code":"PRODUCT_PHOTO_NOT_FOUND"}'))
        self.assertTrue(type(h).photo_route_health(h))
        self.assertEqual(seen, [('GET', '/api/store-product-photos/00000000-0000-4000-8000-000000000000/'+'0'*64+'.jpg?probe=1')])
        for status, raw in ((404, b'{"code":"NOT_FOUND"}'), (200, b'{}'), (502, b'{}')):  # Previous API, or a read where none may happen.
            h.https = lambda method, path, headers=None, limit=0, r=(status, raw): r
            with self.subTest(status=status), self.assertRaisesRegex(ValueError, 'PHOTO_ROUTE_NOT_LIVE'): type(h).photo_route_health(h)

    def test_model_card_probe_requires_the_image_policy_on_both_routes(self):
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

    def test_agent_probe_requires_the_live_engine_image(self):
        containers = {'agent-container': {'Image': D.AGENT_IMAGE, 'State': {'Running': True}}}
        h = self.host(types.SimpleNamespace(inspect=lambda kind, n: containers[n]))
        state = {'resources': {'container': {'agent': 'agent-container'}}}
        h.reader = types.SimpleNamespace(read=lambda: state)
        self.assertTrue(type(h).agent_health(h))
        self.assertEqual(D.AGENT_IMAGE, D.OLD_AGENT_IMAGE)  # This release keeps the engine image.
        containers['agent-container'] = {'Image': 'sha256:' + 'e' * 64, 'State': {'Running': True}}  # A foreign engine bound.
        with self.assertRaisesRegex(ValueError, 'MAINLINE_AGENT_BINDING_CHANGED'): type(h).agent_health(h)
        containers['agent-container'] = {'Image': D.AGENT_IMAGE, 'State': {'Running': False}}
        with self.assertRaisesRegex(ValueError, 'MAINLINE_AGENT_BINDING_CHANGED'): type(h).agent_health(h)


class PaymentIdleTests(unittest.TestCase):
    KEYS = {'jobs', 'agent', 'text', 'personal', 'pendingPayments', 'queries', 'refunds', 'refundCommands'}

    def host(self, idle, stale):
        base = load(ROOT/'ops/management/switch-management-login-runtime.py', 'base_idle')
        H = S.host_class(base, D, expected, web, {}, types.SimpleNamespace(), lambda c: None, '')
        h = H.__new__(H); h.stale_payments = None; calls = []
        answers = {'idle': idle, 'stale': stale}
        def database(sql):
            key = 'stale' if sql == S.STALE_PAYMENTS_SQL else 'idle'
            calls.append(key); value = answers[key]
            return dict(value() if callable(value) else value)
        h.db = types.SimpleNamespace(database=database)
        h.db_module = types.SimpleNamespace(IDLE_SQL='IDLE', IDLE_KEYS=self.KEYS)
        return h, calls

    def zero(self, **changes): return {**{k: 0 for k in self.KEYS}, **changes}

    def test_no_pending_payment_never_queries_stale_rows(self):
        h, calls = self.host(self.zero(), None)
        S.require_idle_counts(h.idle_counts(), self.KEYS)
        self.assertEqual((calls, h.stale_payments), (['idle'], 0))

    def test_expired_unpayable_payment_is_tolerated_and_recorded(self):
        h, calls = self.host(self.zero(pendingPayments=1), {'pending': 1, 'expiredUnpayable': 1})
        S.require_idle_counts(h.idle_counts(), self.KEYS)
        self.assertEqual(h.stale_payments, 1)

    def test_in_flight_payment_still_blocks(self):
        for stale in ({'pending': 2, 'expiredUnpayable': 1}, {'pending': 1, 'expiredUnpayable': 0}):
            with self.subTest(stale=stale):
                h, calls = self.host(self.zero(pendingPayments=stale['pending']), stale)
                with self.assertRaisesRegex(ValueError, 'PAYMENT_RECONCILIATION_REQUIRED'): S.require_idle_counts(h.idle_counts(), self.KEYS)

    def test_inconsistent_or_growing_counts_are_refused(self):
        h, calls = self.host(self.zero(pendingPayments=1), {'pending': 2, 'expiredUnpayable': 2})
        with self.assertRaisesRegex(ValueError, 'PAYMENT_COUNTS_INVALID'): h.idle_counts()
        h, calls = self.host(self.zero(pendingPayments=1), {'pending': 1, 'expiredUnpayable': 1}); h.idle_counts()
        h.db.database = lambda sql: self.zero(pendingPayments=2) if sql == 'IDLE' else {'pending': 2, 'expiredUnpayable': 2}
        with self.assertRaisesRegex(ValueError, 'PAYMENT_COUNTS_CHANGED'): h.idle_counts()

    def test_other_active_work_is_never_masked(self):
        h, calls = self.host(self.zero(pendingPayments=1, queries=1), {'pending': 1, 'expiredUnpayable': 1})
        with self.assertRaisesRegex(ValueError, 'ACTIVE_WORK_PENDING'): S.require_idle_counts(h.idle_counts(), self.KEYS)

    def test_stale_query_is_read_only_and_bounded(self):
        sql = S.STALE_PAYMENTS_SQL.upper()
        for word in ('UPDATE', 'DELETE', 'INSERT', 'ALTER', 'DROP'): self.assertNotIn(word, sql)
        for clause in ("O.STATUS='CANCELLED'", "O.PAYMENT_STATUS='UNPAID'", "P.PROVIDER_EXPIRES_AT < NOW()-INTERVAL '1 HOUR'", "O.PAYMENT_DUE_AT < NOW()-INTERVAL '1 HOUR'", 'NOT EXISTS'):
            self.assertIn(clause, sql)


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
            if data == I.STATE.encode(): events.append('read'); return (json.dumps(current)+'\n').encode()
            self.assertEqual(data, I.APPLY + I.STATE.encode()); events.append('execute')
            current.update(after or I.APPLIED)
            return ('\n'+json.dumps(changed or {'acrUpdated': 2, 'defaultActionUpdated': 1, 'pendingCleared': 1})+'\n'+json.dumps(current)+'\n').encode()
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


@unittest.skipUnless(sys.platform == 'linux' and hasattr(os, 'geteuid') and os.geteuid() == 0, 'requires disposable Linux container')
class ActualCreationReview17Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if socket.gethostname().split('.')[0] == 'ido-staging-app-01' or not Path('/.dockerenv').exists(): raise RuntimeError('NEVER_RUN_ON_SERVER')
        try: cls.owner = pwd.getpwnam('ecs-user')
        except KeyError:
            subprocess.run(['useradd', '-m', 'ecs-user'], check=True); cls.owner = pwd.getpwnam('ecs-user')
        root = Path(D.BEFORE); root.mkdir(parents=True, mode=0o755)
        os.chmod('/srv', 0o755); os.chmod(root.parent, 0o755)
        for n, b in old.items():
            p = root/n; p.parent.mkdir(parents=True, exist_ok=True)
            for d in (p.parent, *p.parent.parents):
                if d == root.parent: break
                os.chmod(d, 0o755)
            p.write_bytes(b); p.chmod(0o444)
        (root/'admission').mkdir()
        cls.C = load(root/'operations/deployment-common.py', 'actual_common')
        cls.C.target = lambda: None
        cls.C.inspect = lambda kind, n: {'Id': n}
        cls.RUN = load(HERE/'run-template.py', 'run_fixture')
        mask = os.umask(0o077)
        try: cls.RUN.stage(cls.C, D, expected)
        finally: os.umask(mask)
        cls.C.PRIVATE.mkdir(mode=0o700, exist_ok=True)
        cls.progress = dict(format='ido-ai-deployment-progress-v1', executionId=D.ID, manifestSha256='a'*64, phase='opened', revision=289)
        cls.C.write_new(cls.C.PRIVATE/'progress.json', D.canonical(cls.progress), 0o600)
        lock = cls.C.PRIVATE/'lock'
        if not lock.exists(): cls.C.write_new(lock, b'', 0o600)
        cls.statepath = Path('/var/lib/ido-mobile-candidate-v1/state.json')
        cls.statepath.parent.mkdir(mode=0o700, exist_ok=True); os.chown(cls.statepath.parent, cls.owner.pw_uid, cls.owner.pw_gid)
        owner_lock = cls.statepath.parent/'owner.lock'
        if not owner_lock.exists():
            owner_lock.write_bytes(b''); owner_lock.chmod(0o600); os.chown(owner_lock, cls.owner.pw_uid, cls.owner.pw_gid)
        cls.sources = {n: library(n) for n in LIBRARIES}

    def state(self, template=None):
        v = dict(format='ido-linux-supervisor-state-v1', executionId=D.ID, authoritySha256=D.AUTHORITY,
            runtimeTemplateSha256=template or D.OLD_TEMPLATE, revision=3572, status='stopped', pending=None,
            resources=dict(container={}, network={}, volume={r: 'ido-mobile-candidate-v1-'+D.ID+'-'+r for r in ('app-db', 'identity-db')}))
        self.statepath.write_bytes(D.canonical(v)+b'\n'); self.statepath.chmod(0o600)
        os.chown(self.statepath, self.owner.pw_uid, self.owner.pw_gid)
        return v

    def host(self):
        base = load(ROOT/'ops/management/switch-management-login-runtime.py', 'base_actual')
        S.DATABASE = types.SimpleNamespace(); S.RETENTION = types.SimpleNamespace(); S.IDENTITY = types.SimpleNamespace()
        H = S.host_class(base, D, expected, web, self.sources, self.C, lambda c: None, '')
        h = H(); self.addCleanup(h.close); return h

    def test_staged_tree_is_exact_and_traversable(self):
        import stat
        for path in Path(D.AFTER).rglob('*'):
            if path.is_dir(): self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o755, str(path))
        actual = {p.relative_to(D.AFTER).as_posix() for p in Path(D.AFTER).rglob('*') if p.is_file()}
        self.assertEqual(actual, set(expected))
        self.RUN.stage(self.C, D, expected)  # Repeat is idempotent.
        p = Path(D.AFTER)/'runtime/linux-runtime.py'; original = p.read_bytes()
        try:
            p.chmod(0o644); p.write_bytes(original+b'\n'); p.chmod(0o444)  # Content-only tamper; mode changes are refused separately.
            with self.assertRaisesRegex(ValueError, 'DESTINATION_OCCUPIED'): self.RUN.stage(self.C, D, expected)
        finally: p.write_bytes(original); p.chmod(0o444)

    def test_preflight_accepts_identical_staged_tree_and_refuses_tamper(self):
        previous = self.C.PRIVATE/S.PREVIOUS; previous.mkdir(mode=0o700, exist_ok=True)
        if not (previous/'complete.json').exists(): self.C.write_new(previous/'complete.json', D.canonical(S.PREVIOUS_COMPLETE), 0o400)
        value = dict(runtimeManifestSha256=D.sha(expected['ai-deployment-manifest.json']))
        files = {'switch.py': (HERE/'switch.py').read_bytes()}
        self.assertTrue(Path(D.AFTER).exists())  # Staged by setUpClass, as by the first (refused) switch attempt.
        before = {p: p.stat().st_mtime_ns for p in Path(D.AFTER).rglob('*')}
        store = dict(alreadyApplied=False, pendingOneTimeCodeBindings=0, platformRequiresOneTimeCode=True)
        with patch.object(self.RUN, 'store_sign_in', lambda C, f: store), patch('builtins.print') as printed:
            self.assertEqual(self.RUN.preflight(self.C, D, expected, value, files), 0)
        result = json.loads(printed.call_args.args[0])
        self.assertEqual(result['storeSignIn'], store)
        self.assertEqual((result['status'], result['alreadyStagedVerified'], result['filesWritten']), ('creation-review17-preflight-passed', True, 0))
        self.assertEqual(before, {p: p.stat().st_mtime_ns for p in Path(D.AFTER).rglob('*')})
        extra = Path(D.AFTER)/'runtime/unexpected.py'
        try:
            self.C.write_new(extra, b'x', 0o444)
            with self.assertRaisesRegex(ValueError, 'STAGED_EXTRA_FILE'): self.RUN.preflight(self.C, D, expected, value, files)
        finally: extra.unlink()

    def test_real_release_readers_accept_old_and_new(self):
        for root in (D.BEFORE, D.AFTER):
            program = ('import importlib.util,json;from pathlib import Path;p=Path('+repr(root)+')/"runtime/linux-release.py";'
                's=importlib.util.spec_from_file_location("r",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);'
                'r=m.verify_release_inputs('+repr(D.ID)+','+repr(D.AUTHORITY)+');print(json.dumps(r.recheck()));r.close()')
            out = subprocess.run(['/usr/sbin/runuser', '-u', 'ecs-user', '--', sys.executable, '-I', '-B', '-c', program], capture_output=True, check=True).stdout
            self.assertEqual(json.loads(out)['status'], 'public-release-inputs-verified', root)

    def test_host_constructs_and_state_transitions_both_ways(self):
        before = self.state(); h = self.host()
        self.assertTrue(h.verify_release_inputs())
        self.assertEqual(h.reader.read(), before)
        self.assertEqual(h.selected(), 'before')
        for reverse in (False, True):
            values = h.worker_sources(reverse); modules = h.worker.load_sources(values)
            observed = h.reader.read(); want = copy.deepcopy(observed)
            want['runtimeTemplateSha256'] = modules['transition'].AFTER; want['revision'] += 1
            result = modules['channel'].run_worker(h.worker.worker_command(values), self.owner.pw_uid, self.owner.pw_gid,
                h.progress.fd, observed, h.lease, lambda got: got == want and h.reader.read() == want)
            self.assertEqual(result, want)
            self.assertEqual(h.selected(), 'before' if reverse else 'after')
        self.assertEqual(h.reader.read()['revision'], 3574)
        self.assertEqual(json.loads(self.C.read(self.C.PRIVATE/'progress.json', mode=0o600)), self.progress)

    def test_new_runtime_state_module_accepts_only_new_template(self):
        new_state = load(Path(D.AFTER)/'runtime/linux-state.py', 'new_state_fixture')
        self.assertEqual(new_state.RUNTIME.TEMPLATE_SHA256, D.sha(expected['runtime/linux-runtime-template.json']))

    def test_unit_selection_writes_exact_dropins_and_reverses(self):
        units = load(ROOT/'ops/mobile-candidate/session-review-unit-switch.py', 'units_fixture')
        folder = Path('/var/lib/creation-review17-unit-fixture'); folder.mkdir(exist_ok=True)
        units.ROOT = folder; units.BEFORE = D.BEFORE; units.AFTER = D.AFTER; units.AUTHORITY = D.AUTHORITY
        baseline = {n: {'unit': b'unit', 'theme': b'theme'} for n in units.UNITS}
        for n in units.UNITS:
            p = folder/(n+'.d'); p.mkdir(exist_ok=True)
            for f, b in ((folder/n, b'unit'), (p/units.THEME, b'theme'), (p/units.DROPIN, units.dropins(D.BEFORE)[n])):
                if f.exists(): f.unlink()
                self.C.write_new(f, b, 0o644)
        live_main = (b'[Unit]\nRequires=ido-alipay-signer.service\nAfter=ido-alipay-signer.service\n[Service]\nLoadCredentialEncrypted=ai:/etc/ido-mobile-candidate-v1/ai.cred\n'
                     b'ExecStart=\nExecStart=/usr/bin/python3 -I -B '+D.BEFORE.encode()+b'/runtime/linux-runner.py --run '+D.ID.encode()+b' '+D.AUTHORITY.encode()+b'\nRestart=no\n'
                     b'ExecStopPost=\nExecStopPost=/usr/bin/python3 -I -B '+D.BEFORE.encode()+b'/runtime/linux-runner.py --recover '+D.ID.encode()+b' '+D.AUTHORITY.encode()+b'\n')
        self.assertEqual(units.dropins(D.BEFORE)[units.MAIN], live_main)  # Exactly the 90-ido-ai-experience.conf observed on the host.
        def systemctl(*a, **kw):
            if a == ('daemon-reload',): return b''
            if '--property=ActiveState' in a: return b'inactive'
            p = folder/(a[1]+'.d')
            return ('FragmentPath='+str(folder/a[1])+'\nDropInPaths='+str(p/units.THEME)+' '+str(p/units.DROPIN)+'\nNeedDaemonReload=no').encode()
        self.assertTrue(units.UnitSelection(self.C, systemctl, lambda: True, baseline).select_candidate())
        for n in units.UNITS: self.assertEqual(self.C.read(folder/(n+'.d')/units.DROPIN), units.dropins(D.AFTER)[n])
        units.BEFORE, units.AFTER = D.AFTER, D.BEFORE
        self.assertTrue(units.UnitSelection(self.C, systemctl, lambda: True, baseline).select_candidate())
        for n in units.UNITS: self.assertEqual(self.C.read(folder/(n+'.d')/units.DROPIN), units.dropins(D.BEFORE)[n])


if __name__ == '__main__':
    unittest.main(verbosity=2)
