"""Fixture tests for the photos-fix switch (store-photos API image, creation-fix engine image, new management web, edge
photo media route). Never run on the deployment host.

LIVE_RUNTIME points at a verified local copy of the live composition runtime (sensitive; never committed),
rebuilt byte-for-byte from the mainline-ai runtime copy (PREVIOUS_RUNTIME) and the composition web build (PREVIOUS_WEB) with the
composition derivation. BUILT_WEB points at the web built by prepare-web.py + build-purchase-management.mjs.
Root/Linux tests require a disposable container.
"""
import copy
import importlib.util
import json
import os
from pathlib import Path
import pwd
import socket
import subprocess
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.claude-tmp/live-runtime-comp'))
WEB = Path(os.environ.get('BUILT_WEB', ROOT/'.claude-tmp/web-photos'))
FEED = Path(os.environ.get('PREVIOUS_RUNTIME', ROOT/'.claude-tmp/live-runtime-mlai'))
LINK_WEB = Path(os.environ.get('PREVIOUS_WEB', ROOT/'.claude-tmp/web-comp'))
V2 = ROOT/'ops/composition-release-20261018'  # The previous (composition) switch tools.
V2_SOURCE = '3099b53d6e10278af59506556022df177c87d1a7'  # Its web source commit.
NODE = os.environ.get('NODE', 'node')


def load(path, name=None):
    spec = importlib.util.spec_from_file_location(name or path.stem.replace('-', '_'), path)
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m


D = load(HERE/'derive-runtime.py')
S = load(HERE/'switch.py')
R = load(HERE/'retention.py')
old = {n: (LIVE/n).read_bytes() for n in ['ai-deployment-manifest.json', *json.loads((LIVE/'ai-deployment-manifest.json').read_bytes())['files']]}
built = json.loads((WEB/'management-web-manifest.json').read_bytes())
web = {n: (WEB/n).read_bytes() for n in ['management-web-manifest.json', *[r['path'] for r in built['files']]]}
D.WEB, D.WEB_SOURCE = D.sha(web['management-web-manifest.json']), built['sourceManifestSha256']
D.SOURCE = built['sourceCommits']['baseline']
D.WEB_FILES = len(built['files'])
expected = D.derive(old.__getitem__, web.__getitem__)
LIBRARY_COMMIT = '3352139575385f649475a9d8ebe494bf39fb04c1'
LIBRARIES = ['management/switch-management-login-runtime.py', 'designer-workspace/rollout-switch.py',
    'designer-orders/maintenance-state-transition.py', 'management/backup-rehearsal.py',
    *['mobile-candidate/session-review-'+n+'.py' for n in ('unit-switch','runtime-binding','transition-worker','transition-channel','host','health','proof-window','database')]]


def library(name):
    return (ROOT/'ops'/name).read_bytes()


class DeriveTests(unittest.TestCase):
    def test_changes_only_images_web_edge_pins_and_relocation(self):
        semantic = sorted(n for n in expected if n in old and not n.startswith('management-web/') and n != 'ai-deployment-manifest.json'
                          and expected[n].replace(D.AFTER.encode(), D.BEFORE.encode()) != old[n])
        self.assertEqual(semantic, ['release/'+D.ID+'/remote-edge.mjs', 'runtime/linux-release.py', 'runtime/linux-runtime-template.json',
                                    'runtime/linux-runtime.py', 'runtime/linux-start.py'])
        before = json.loads(old['runtime/linux-runtime-template.json'])
        after = json.loads(expected['runtime/linux-runtime-template.json'].replace(D.AFTER.encode(), D.BEFORE.encode()))
        self.assertEqual((before['compose']['services']['api']['image'], before['compose']['services']['agent']['image']), (D.OLD_IMAGE, D.OLD_AGENT_IMAGE))
        self.assertEqual((after['compose']['services']['api']['image'], after['compose']['services']['agent']['image']), (D.IMAGE, D.AGENT_IMAGE))
        for service in ('api', 'agent'): after['compose']['services'][service]['image'] = before['compose']['services'][service]['image']
        self.assertEqual(after['compose'], before['compose'])  # Only the two image identities change; environment, mounts and limits are equal.
        manifest = json.loads(expected['ai-deployment-manifest.json'])
        parent = json.loads(old['ai-deployment-manifest.json'])
        self.assertEqual((manifest['mainline'], manifest['mainlineWeb'], manifest['mainlineAi'], manifest['compositionRelease'], manifest['apiSourceCommit']),
                         (parent['mainline'], parent['mainlineWeb'], parent['mainlineAi'], parent['compositionRelease'], parent['apiSourceCommit']))
        release = manifest['photosFixRelease']
        self.assertEqual((release['image'], release['agentImage'], release['webSourceCommit'], release['apiSourceCommit'], release['agentSourceCommit'],
                          release['schemaChanges'], release['storeProductPhotos'], release['edgePhotoMediaRoute']),
                         (D.IMAGE, D.AGENT_IMAGE, D.SOURCE, D.API_SOURCE, D.AGENT_SOURCE, 0, True, True))
        self.assertEqual(sum(n.startswith('management-web/') for n in expected), 52)
        served = json.loads(expected['management-web/management-web-manifest.json'])
        self.assertEqual((served['format'], served['origin']), ('ido-management-web-v1', 'https://staging.fcztcx.com'))
        self.assertIn(D.sha(expected['management-web/management-web-manifest.json']).encode(), expected['release/'+D.ID+'/remote-edge.mjs'])
        self.assertNotIn(D.OLD_WEB.encode(), expected['release/'+D.ID+'/remote-edge.mjs'])

    def test_edge_changes_only_the_web_pin_and_the_photo_media_route(self):
        name = 'release/'+D.ID+'/remote-edge.mjs'
        restored = expected[name].replace(D.EDGE_MEDIA_PHOTOS, D.EDGE_MEDIA).replace(D.EDGE_MEDIA_END_PHOTOS, D.EDGE_MEDIA_END)
        restored = restored.replace(D.sha(expected['management-web/management-web-manifest.json']).encode(), D.OLD_WEB.encode())
        self.assertEqual(restored.replace(D.AFTER.encode(), D.BEFORE.encode()), old[name])
        with self.assertRaisesRegex(ValueError, 'EDGE_MEDIA_ROUTES'):  # Never applied twice or to a changed edge.
            D.edge_media(expected[name])

    def test_edge_media_predicate_classifies_photo_paths(self):
        edge = expected['release/'+D.ID+'/remote-edge.mjs'].decode()
        start = edge.index('function B(e,r)'); end = edge.index('function G(e,r)')
        store, sha = '6e1f4c2a-0b9d-4c55-9d0e-1a2b3c4d5e6f', 'a'*64
        cases = {('GET', '/api/store-product-photos/'+store+'/'+sha+'.jpg'): True, ('GET', '/api/store-product-photos/'+store+'/'+sha+'.webp?x=1'): True,
                 ('HEAD', '/api/store-product-photos/'+store+'/'+sha+'.png'): False, ('GET', '/api/store-product-photos/'+store+'/'+sha+'.gif'): False,
                 ('GET', '/api/store-product-photos/not-a-store/'+sha+'.jpg'): False, ('GET', '/api/store-product-photos/'+store+'/'+sha+'.jpg/x'): False,
                 ('GET', '/api/ai/agent-media/content'): True, ('GET', '/api/products'): False}
        program = edge[start:end] + 'const cases=' + json.dumps([[m, p] for m, p in cases]) + ';console.log(JSON.stringify(cases.map(([m,p])=>B({service:"api",path:p},m))));'
        try:
            out = subprocess.run([NODE, '-e', program], capture_output=True, check=True, timeout=30).stdout
        except FileNotFoundError:
            self.skipTest('node is not installed here')
        self.assertEqual(json.loads(out), list(cases.values()))

    def test_every_changed_parent_or_web_file_is_rejected(self):
        for name in list(old)[::7]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                D.derive(lambda n: old[n]+(b' ' if n == name else b''), web.__getitem__)
        for name in list(web)[::9]:
            with self.subTest(web=name), self.assertRaises(ValueError):
                D.derive(old.__getitem__, lambda n: web[n]+(b' ' if n == name else b''))


class PreviousSwitchTests(unittest.TestCase):
    def test_previous_complete_record_is_exactly_what_the_mainline_ai_switch_wrote(self):
        LD = load(V2/'derive-runtime.py', 'mlai_derive_fixture')
        LS = load(V2/'switch.py', 'mlai_switch_fixture')
        raw = (LINK_WEB/'management-web-manifest.json').read_bytes(); manifest = json.loads(raw)
        LD.WEB, LD.WEB_SOURCE = LD.sha(raw), manifest['sourceManifestSha256']
        LD.SOURCE = V2_SOURCE; LD.WEB_FILES = len(manifest['files'])
        link_web = {n: (LINK_WEB/n).read_bytes() for n in ['management-web-manifest.json', *[r['path'] for r in manifest['files']]]}
        feed = {n: (FEED/n).read_bytes() for n in ['ai-deployment-manifest.json', *json.loads((FEED/'ai-deployment-manifest.json').read_bytes())['files']]}
        link_expected = LD.derive(feed.__getitem__, link_web.__getitem__)
        self.assertEqual(link_expected, old)  # The local copy is exactly the live composition runtime.
        base = load(ROOT/'ops/management/switch-management-login-runtime.py', 'base_previous')
        H = LS.host_class(base, LD, link_expected, link_web, {}, types.SimpleNamespace(), lambda c: None, '')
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
        # Install the previous timer exactly as the 2026-10-18 composition switch did.
        F = load(V2/'retention.py', 'composition_retention_fixture'); F.ROOT = R.ROOT; F.ENTRY = b'composition run.py'
        link_host = types.SimpleNamespace(folder=previous, C=C)
        for path, (raw, mode) in F.own(link_host).items(): write(path, raw, mode)
        state[R.PREVIOUS+'.timer'] = ('enabled', 'active')
        return h, state, calls, F

    def test_previous_units_match_the_composition_switch_byte_for_byte(self):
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
        S.DATABASE = types.SimpleNamespace(backup=backup, status=lambda h: True, prune=lambda h: {'pruned': 0})
        S.RETENTION = types.SimpleNamespace(install_own=lambda *a: events.append('retention-install'), take_over=lambda *a: events.append('retention-takeover'),
            disable_own=lambda *a: events.append('retention-off'), restore_previous=lambda *a: events.append('retention-restore'), NAME='fixture')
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
                     'photo_route_health'):
            setattr(h, name, (lambda n: lambda: events.append(n))(name))
        def domain():
            events.append('domain')
            if failure == 'health': raise ValueError('MAINLINE_STORE_SCOPE_STILL_DENIED')
        h.management_domain_health = domain
        return h, events

    def test_success_order_and_single_start(self):
        h, events = self.make()
        result = h.apply()
        self.assertEqual((result['status'], result['image'], result['agentImage'], result['storeProductPhotos'], result['creationFix']),
                         ('photos-fix-service-live', D.IMAGE, D.AGENT_IMAGE, True, True))
        for a, b in (('backup', 'stop'), ('retention-install', 'stop'), ('stop', 'select-new'), ('start-after', 'domain'), ('domain', 'retention-takeover'),
                     ('agent_health', 'gate-open'), ('customization_health', 'retention-takeover'), ('photo_route_health', 'retention-takeover')):
            self.assertLess(events.index(a), events.index(b), (a, b))
        self.assertEqual(events.count('start-after'), 1); self.assertNotIn('start-before', events)
        complete = json.loads((h.folder/'complete.json').read_text())
        self.assertEqual(complete['retentionOwner'], 'photos-fix'); self.assertIs(complete['photosFixLive'], True); self.assertIs(complete['compositionLive'], True)
        with self.assertRaises(FileExistsError): h.apply()

    def test_backup_or_idle_failure_reopens_old_without_stopping(self):
        for failure in ('backup', 'busy'):
            with self.subTest(failure=failure):
                h, events = self.make(failure)
                self.assertEqual(h.apply()['status'], 'mainline-restored-old')
                self.assertNotIn('stop', events); self.assertNotIn('start-before', events)
                self.assertIn('retention-off', events); self.assertEqual(events[-1], 'recovered-old')

    def test_failures_after_stop_restore_once(self):
        for failure in ('after', 'health', 'partial-select'):
            with self.subTest(failure=failure):
                h, events = self.make(failure)
                self.assertEqual(h.apply()['status'], 'mainline-restored-old')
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

    def test_agent_probe_requires_the_new_engine_image(self):
        containers = {'agent-container': {'Image': D.AGENT_IMAGE, 'State': {'Running': True}}}
        h = self.host(types.SimpleNamespace(inspect=lambda kind, n: containers[n]))
        state = {'resources': {'container': {'agent': 'agent-container'}}}
        h.reader = types.SimpleNamespace(read=lambda: state)
        self.assertTrue(type(h).agent_health(h))
        containers['agent-container'] = {'Image': D.OLD_AGENT_IMAGE, 'State': {'Running': True}}  # Previous engine still bound.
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


@unittest.skipUnless(sys.platform == 'linux' and hasattr(os, 'geteuid') and os.geteuid() == 0, 'requires disposable Linux container')
class ActualPhotosFixTests(unittest.TestCase):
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
        S.DATABASE = types.SimpleNamespace(); S.RETENTION = types.SimpleNamespace()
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
        with patch('builtins.print') as printed:
            self.assertEqual(self.RUN.preflight(self.C, D, expected, value, files), 0)
        result = json.loads(printed.call_args.args[0])
        self.assertEqual((result['status'], result['alreadyStagedVerified'], result['filesWritten']), ('photos-fix-preflight-passed', True, 0))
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
        folder = Path('/var/lib/photos-fix-unit-fixture'); folder.mkdir(exist_ok=True)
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
