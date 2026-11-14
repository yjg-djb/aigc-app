"""One bounded web-only switch of the verified 0138 runtime, with recovery.

No standalone CLI or implicit authorization. Verified loader supplies the entry,
installed tool verifier, pure derivation and this source. Historical Progress and
maintenance deadlines are immutable. This operation has its own single intent.
"""
import copy
import hashlib
import json
import os
import re
import secrets
from urllib.parse import urlencode, urlsplit
from pathlib import Path
import pwd
import ssl
import types

BEFORE = '/srv/ido-mobile-candidate-v1/store-onboarding-web-20260922-v2'
AFTER = '/srv/ido-mobile-candidate-v1/management-login-20260922-v1'
OLD_MANIFEST = '5c6aace29a40afda101391a11c5a4e8cd35876a68efab7c283e8b84ad21eff6e'
NEW_MANIFEST = 'b2921a1a9c9834f1fd28ede3ce7058bce770fbdc2628d57dc6a8fbc976163e91'
OLD_TEMPLATE = '0819a0890232220095554ca7aed5367516d8f914cd407affe67d391a9b30bbc9'
NEW_TEMPLATE = '8203bdf897826f69de5b8851674f9b4687e174cbb55f656b8d2eb890e387d9c7'
THEME = {'theme.properties': 'ido-theme.properties', 'login.ftl': 'ido-login.ftl', 'resources/css/ido-login.css': 'ido-login.css', 'messages/messages_zh_CN.properties': 'ido-messages-zh-CN.properties', 'messages/messages_en.properties': 'ido-messages-en.properties', 'resources/js/ido-login.js': 'ido-login.js'}
OPERATION_FOLDER = 'management-login-switch-20260922-v1'
THEME_VERSION = '20260922'
PLAN = dict(format='ido-management-login-switch-v1', beforeManifest=OLD_MANIFEST,
            afterManifest=NEW_MANIFEST, beforeTemplate=OLD_TEMPLATE, afterTemplate=NEW_TEMPLATE,
            operationId='a0bed8e3958dbc12f01a6ea1481e1962a7210859cc1fdb91c326562166fd2f44',
            acceptanceId='1cb20060dda1439d3da31f4f45bf3e55fd2f334d287dfc2538f55262e5e947a8',
            windowSeconds=1800, schemaChanges=0, accountChanges=0, paidCalls=0,
            restoreDatabases=False, recoverSameImages=True, reopenAfterHealth=True)


def require(ok, code='ONBOARDING_WEB_SWITCH_REFUSED'):
    if ok is not True:
        raise ValueError(code)


def sha(raw): return hashlib.sha256(raw).hexdigest()


class Switch:
    def __init__(self, entry, verifier, installed_sha, derivation):
        self.entry, self.verifier, self.installed_sha, self.derive = entry, verifier, installed_sha, derivation
        self.ctx, self.loaded, self.sources = entry.context(verifier, installed_sha)
        self.C = self.ctx['common']
        self.C.target()
        self.initial_raw = self.C.read(self.C.PRIVATE / 'progress.json', mode=0o600)
        self.initial = json.loads(self.initial_raw)
        require(self.initial['revision'] == 287 and self.initial['phase'] == 'opened'
                and self.initial['passwordAccountMaintenance']['stage'] == 'service-recovery-complete')
        self.progress = self.C.Progress(self.initial['manifestSha256'])
        try:
            require(self.progress.value == self.initial)
            self.lease_base = self.loaded['flow'].S.RuntimeStopGuard(self.ctx, self.progress).assert_lease
            self.folder = self.C.PRIVATE / OPERATION_FOLDER
            self.intent = None
            self.authorize = None
            self.verify_delivery()
            self.units = self.module('mobile-candidate/session-review-unit-switch.py')
            self.units.BEFORE, self.units.AFTER = BEFORE, AFTER
            self.binding = self.loaded['runtime-binding'].BASE.RuntimeBinding(self.C, None, self.units)
            self.worker = self.module('mobile-candidate/session-review-transition-worker.py')
            self.forward = self.worker_sources(False)
            modules = self.worker.load_sources(self.forward)
            reader_module = self.module('mobile-candidate/session-review-host.py')
            reader_module.TEMPLATES = {'before': OLD_TEMPLATE, 'after': NEW_TEMPLATE}
            self.reader = reader_module.StateReader({'before': modules['old-state'], 'after': modules['new-state']})
            self.runtimes = {}
            self.gates = {}
            for key, directory in [('before', BEFORE), ('after', AFTER)]:
                path = Path(directory)
                self.runtimes[key] = {'manifest': json.loads(self.C.read(path / 'ai-deployment-manifest.json')),
                    'template': json.loads(self.C.read(path / 'runtime/linux-runtime-template.json')),
                    'state': self.reader.states[key]}
                self.gates[key] = entry.module('web_gate_' + key, self.C.read(path / 'runtime/linux-admission.py'), path / 'runtime/linux-admission.py')
            self.health_module = self.ctx['modules']['health']
            self.health = self.health_module.RuntimeHealth(self.C, self.binding, self.runtimes, self.reader.read, self.admission)
            self.review = self.loaded['review']
            # The operation has its own identity; acceptanceId still identifies
            # the actual unchanged provider proof queried by the review module.
            require(self.review.ACCEPTANCE == PLAN['acceptanceId'])
            self.window = self.module('mobile-candidate/session-review-proof-window.py')
            self.window.ACCEPTANCE = PLAN['acceptanceId']
            self.window.TEMPLATE = NEW_TEMPLATE
            self.window.SQL = self.review.W.SQL
            self.db_module = self.module('mobile-candidate/session-review-database.py')
            self.db = self.db_module.Database.__new__(self.db_module.Database)
            self.db.C, self.db.runtimes, self.db.read_state, self.db.guard = self.C, self.runtimes, self.reader.read, self.lease
            queries = []
            self.review.R.snapshot(types.SimpleNamespace(database=lambda sql: queries.append(sql) or {'scope': self.review.R.SCOPE}))
            self.db.allowed = {sql: 'json' for sql in [*queries, self.window.SQL, self.db_module.IDLE_SQL]}
            self.ledger_module = self.module('designer-orders/maintenance-successor-database.py')
            self.db.allowed[self.ledger_module.SQL] = 'json'
        except BaseException:
            self.progress.close()
            raise

    def module(self, name):
        return self.entry.module('web_' + Path(name).stem, self.sources[name], self.verifier.ROOT / name)

    def lease(self):
        require(self.lease_base() is True and self.progress.value == self.initial)
        require(self.C.read(self.C.PRIVATE / 'progress.json', mode=0o600) == self.initial_raw)
        require(all(g.verify() is False for g in self.ctx['gates'].values()))
        return True

    def verify_delivery(self):
        require(self.verifier.verify(self.installed_sha) == self.sources)
        old = self.C.read(Path(BEFORE) / 'ai-deployment-manifest.json')
        new = self.C.read(Path(AFTER) / 'ai-deployment-manifest.json')
        require(sha(old) == OLD_MANIFEST and sha(new) == NEW_MANIFEST)
        expected = self.derive.derive(lambda n: self.C.read(Path(BEFORE) / n),
                                     lambda n: self.C.read(Path(AFTER) / 'management-web' / n),
                                     lambda n: self.C.read(Path(AFTER) / 'release/34bcd68236c945dcaa6c181b1d505867' / THEME[n]))
        require(all(self.C.read(Path(AFTER) / name, mode=0o444) == raw for name, raw in expected.items()))
        return True

    def verify_release_inputs(self):
        # Execute the real no-credential public-release reader as the service
        # user before downtime; digest-only artifact comparison missed a stale
        # segmented ROOT_PARTS path in v1.
        program = ('import importlib.util,json;from pathlib import Path;'
            'p=Path('+repr(AFTER)+')/"runtime/linux-release.py";'
            's=importlib.util.spec_from_file_location("web_preflight_release",p);'
            'm=importlib.util.module_from_spec(s);s.loader.exec_module(m);'
            'r=m.verify_release_inputs('+repr(self.C.ID)+','+repr(self.units.AUTHORITY)+');'
            'print(json.dumps(r.recheck()));r.close()')
        raw = self.C.command(['/usr/sbin/runuser','-u','ecs-user','--','/usr/bin/python3','-I','-B','-c',program],timeout=20)
        result = json.loads(raw)
        require(result['status'] == 'public-release-inputs-verified' and result['credentialsRead'] is False
                and result['dockerActionsExecuted'] is False)
        return True

    def worker_sources(self, reverse):
        a, b = (AFTER, BEFORE) if reverse else (BEFORE, AFTER)
        x, y = (NEW_TEMPLATE, OLD_TEMPLATE) if reverse else (OLD_TEMPLATE, NEW_TEMPLATE)
        raw = self.sources['designer-orders/maintenance-state-transition.py']
        raw = raw.replace(b"BEFORE = '41484d9577a4d5bb8c71235a73f5c1bcf62f73de7f6854bb85f708310cd8a8a0'", ('BEFORE = '+repr(x)).encode())
        raw = raw.replace(b"AFTER = '2f10cc8d26e25def6d89d9a39abdb1460e82e64f8c260e54a400a0571ec38886'", ('AFTER = '+repr(y)).encode())
        values = {'old-runtime': self.C.read(Path(a)/'runtime/linux-runtime.py'),
                  'new-runtime': self.C.read(Path(b)/'runtime/linux-runtime.py'),
                  'old-state': self.C.read(Path(a)/'runtime/linux-state.py'),
                  'new-state': self.C.read(Path(b)/'runtime/linux-state.py'),
                  'transition': raw, 'channel': self.sources['mobile-candidate/session-review-transition-channel.py']}
        self.worker.PINS = {k: (Path(a if k.startswith('old-') else b)/'runtime'/('linux-'+k.split('-')[1]+'.py')
                               if k.endswith(('-runtime','-state')) else Path('/verified-memory')/(k+'.py'), sha(v)) for k,v in values.items()}
        modules = self.worker.load_sources(values)
        require(modules['transition'].BEFORE == x and modules['transition'].AFTER == y)
        return values

    def selected(self):
        template = self.reader.read()['runtimeTemplateSha256']
        require(template in (OLD_TEMPLATE, NEW_TEMPLATE))
        return 'before' if template == OLD_TEMPLATE else 'after'

    def admission(self):
        key = self.selected()
        require(self.gates['after' if key == 'before' else 'before'].verify() is False)
        return self.gates[key].verify()

    def close_gates(self):
        self.lease()
        for gate in self.gates.values():
            if gate.verify():
                (gate.DIRECTORY/'open.json').unlink()
                self.C.fsync_directory(gate.DIRECTORY)
            require(gate.verify() is False)

    def live_review(self):
        require(self.review.verify_receipt(self.C, self.db, self.lease) is True)
        return self.review.R.snapshot(self.db)

    def live_database(self):
        value = self.ledger_module.classify(self.db.database(self.ledger_module.SQL),
            self.entry.IDENTITIES['databaseIdentity'], 'ido_mobile_candidate_'+self.C.ID)
        require(value['state'] == 'target')
        require(self.db.verify_idle(self.reader.read()) is True)
        return value

    def check(self):
        self.lease()
        self.verify_delivery()
        self.verify_release_inputs()
        require(self.selected() == 'before' and self.health.verify_ready('before', True) is True)
        require(self.gates['after'].verify() is False)
        self.live_database()
        self.live_review()
        self.window.capture(self.db.database, PLAN)
        self.binding.baseline_units()
        require(not self.folder.exists() and not self.folder.is_symlink(), 'WEB_SWITCH_ALREADY_HAS_INTENT')
        return {'status': 'onboarding-web-switch-preflight-passed', 'plan': PLAN,
                'servicesStopped': 0, 'databaseWrites': 0, 'paidCalls': 0}

    def record(self, name, value):
        self.lease()
        self.C.write_new(self.folder/(name+'.json'), self.C.canonical(value), 0o400)

    def guard(self, action='select'):
        self.lease()
        require(callable(self.authorize) and self.authorize(copy.deepcopy(PLAN)) is True)
        require(self.intent is not None and json.loads(self.C.read(self.folder/'intent.json', mode=0o400)) == self.intent)
        require(self.window.check(self.intent['proof'], PLAN, action) is True)
        return True

    def stopped(self):
        self.guard()
        require(all(g.verify() is False for g in self.gates.values()))
        require(self.health.verify_all_stopped() is True)
        # No leftover helper may still have either business volume mounted.
        for volume in self.reader.read()['resources']['volume'].values():
            require(self.C.docker(['container','ls','-aq','--filter','volume='+volume]).strip() == b'')
        return True

    def systemctl(self, *args, timeout=30):
        return self.C.command(['/usr/bin/systemctl', *args], timeout=timeout, limit=16384)

    def select(self, reverse=False):
        self.stopped()
        self.verify_delivery()
        units = self.module('mobile-candidate/session-review-unit-switch.py')
        units.BEFORE, units.AFTER = (AFTER, BEFORE) if reverse else (BEFORE, AFTER)
        selector = units.UnitSelection(self.C, self.systemctl, self.stopped, self.binding.baseline_units())
        require(selector.select_candidate() is True)
        key = 'before' if reverse else 'after'
        require(self.binding.verify_effective_units(key) is True)
        values = self.worker_sources(reverse)
        modules = self.worker.load_sources(values)
        owner = pwd.getpwnam('ecs-user')
        require(owner.pw_uid > 0 and owner.pw_gid > 0 and owner.pw_dir == '/home/ecs-user')
        before = self.reader.read()
        after = copy.deepcopy(before)
        if after['runtimeTemplateSha256'] != modules['transition'].AFTER:
            after['runtimeTemplateSha256'] = modules['transition'].AFTER
            after['revision'] += 1
        def bound():
            require(pwd.getpwnam('ecs-user') == owner and self.stopped() is True)
            return self.binding.verify_effective_units(key)
        require(modules['channel'].run_worker(self.worker.worker_command(values), owner.pw_uid, owner.pw_gid,
            self.progress.fd, before, bound, lambda result: result == after and self.reader.read() == after) == after)
        self.record('old-selected' if reverse else 'new-selected', {'state':after})

    def start(self, key):
        self.guard('start')
        self.stopped()
        require(self.selected() == key and self.binding.verify_effective_units(key) is True)
        self.verify_delivery()
        for unit in self.units.UNITS:
            status = self.systemctl('show',unit,'--property=ActiveState','--value').strip()
            if status == b'failed':
                self.systemctl('reset-failed',unit)
                require(self.systemctl('show',unit,'--property=ActiveState','--value').strip() == b'inactive')
        # Exclusive claim before dispatch: this operation never retries start.
        path = self.folder/(key+'-start-claim.json')
        require(not path.exists() and not path.is_symlink(), 'WEB_START_ALREADY_CLAIMED')
        self.record(key+'-start-claim', {'unit':self.units.MAIN, 'runtime':key})
        self.systemctl('start',self.units.MAIN,timeout=630)
        self.guard('finish')
        require(self.health.verify_ready(key,False) is True)
        require(self.live_review() == self.intent['review'])
        self.live_database()

    def web_health(self, key):
        root = Path(BEFORE if key == 'before' else AFTER)/'management-web'
        manifest = json.loads(self.C.read(root/'management-web-manifest.json'))
        for path in ['/manage/store','/manage/platform', *[manifest['basePath'].rstrip('/')+'/'+f['path'] for f in manifest['files']]]:
            connection = self.health_module.LocalHTTPS('staging.fcztcx.com',timeout=15,context=ssl.create_default_context())
            try:
                connection.request('GET',path,headers={'Host':'staging.fcztcx.com','Connection':'close','Accept-Encoding':'identity'})
                response = connection.getresponse()
                raw = response.read(4*1024*1024+1)
                name = 'index.html' if path in ('/manage/store','/manage/platform') else path.removeprefix(manifest['basePath'].rstrip('/')+'/')
                if name == '.vite/manifest.json':
                    # loadManagementWeb verifies this internal build inventory
                    # on disk but intentionally never serves it over HTTP.
                    require(response.status == 404 and raw == b'', 'WEB_INTERNAL_MANIFEST_EXPOSED')
                    continue
                require(response.status == 200 and raw == self.C.read(root/name), 'WEB_HTTPS_RESOURCE_MISMATCH')
            finally: connection.close()
        return True

    def reopen(self, key):
        self.guard('finish')
        require(self.selected() == key and self.health.verify_ready(key,False) is True)
        require(self.web_health(key) is True)
        if key == 'after': require(self.theme_health() is True)
        gate = self.gates[key]
        self.C.write_new(gate.DIRECTORY/'open.json',gate.RECORD,0o444)
        require(self.health.verify_ready(key,True) is True)
        self.record('complete' if key == 'after' else 'recovered-old', {'runtime':key,
            'manifestSha256':NEW_MANIFEST if key=='after' else OLD_MANIFEST,
            'servicesHealthy':True,'admissionOpen':True,'webResourcesVerified':True,
            'databaseWrites':0,'paidCalls':0,'storeApplicationAccepted':False})

    def theme_health(self):
        # Public password forms only. Never submit an account, password or OTP.
        origin = 'https://staging.fcztcx.com'
        def get(path):
            connection = self.health_module.LocalHTTPS('staging.fcztcx.com',timeout=15,context=ssl.create_default_context())
            try:
                connection.request('GET',path,headers={'Host':'staging.fcztcx.com','Connection':'close','Accept-Encoding':'identity'})
                response = connection.getresponse(); raw = response.read(1024*1024+1)
                require(response.status == 200 and len(raw)<=1024*1024, 'LOGIN_THEME_HTTP_FAILED')
                return raw
            finally: connection.close()
        for domain,title in [('store','登录商家中心'),('platform','登录平台管理')]:
            query = urlencode(dict(client_id='ido-'+domain,redirect_uri=origin+'/manage/'+domain,
                response_type='code',scope='openid',code_challenge='a'*43,code_challenge_method='S256',state=secrets.token_hex(16),ui_locales='zh-CN'))
            html = get('/mobile-candidate/auth/realms/ido-'+domain+'/protocol/openid-connect/auth?'+query).decode()
            require(title in html and 'ido-unavailable-method' not in html, 'LOGIN_THEME_OLD_FORM')
            for resource,name in [('css','ido-login.css'),('js','ido-login.js')]:
                matches = re.findall(r'(?:href|src)="([^"<>]+/'+resource+'/'+re.escape(name)+r'\?v='+re.escape(THEME_VERSION)+r')"',html)
                require(len(matches)==1,'LOGIN_THEME_RESOURCE_MISSING')
                url = urlsplit(matches[0].replace('&amp;','&'))
                require((not url.netloc or url.netloc=='staging.fcztcx.com') and url.path.startswith('/mobile-candidate/auth/resources/') and not url.fragment,'LOGIN_THEME_ORIGIN_INVALID')
                actual = get(url.path+'?'+url.query)
                expected = self.C.read(Path(AFTER)/'release/34bcd68236c945dcaa6c181b1d505867'/name)
                require(actual==expected,'LOGIN_THEME_RESOURCE_MISMATCH')
        return True

    def apply(self, authorize):
        require(callable(authorize) and authorize(copy.deepcopy(PLAN)) is True, 'WEB_SWITCH_AUTHORIZATION_REQUIRED')
        self.authorize = authorize
        self.check()
        proof = self.window.capture(self.db.database, PLAN)
        review = self.live_review()
        self.intent = {'plan':PLAN,'proof':proof,'review':review,'progressSha256':sha(self.initial_raw),
                       'state':self.reader.read(),'units':{k:{n:v.decode() for n,v in row.items()} for k,row in self.binding.baseline_units().items()},
                       'dropins':{k:v.decode() for k,v in self.units.dropins(BEFORE).items()}}
        self.folder.mkdir(mode=0o700)
        self.C.fsync_directory(self.C.PRIVATE)
        self.record('intent', self.intent)
        try:
            self.guard('stop')
            self.close_gates()
            require(self.health.verify_ready('before',False) is True)
            self.live_database()
            self.record('stop-claim', {'units':list(self.units.UNITS)})
            self.systemctl('stop',*self.units.UNITS,timeout=630)
            self.stopped()
            self.select()
            self.start('after')
            self.reopen('after')
            return {'status':'onboarding-web-live','manifestSha256':NEW_MANIFEST,'admissionOpen':True}
        except BaseException:
            self.close_gates()
            self.record('failure', {'automaticRetry':False,'databasesRestored':False})
            try:
                self.systemctl('stop',*self.units.UNITS,timeout=630)
                self.stopped()
                self.select(reverse=True)
                self.start('before')
                self.reopen('before')
            except BaseException:
                self.close_gates()
                self.systemctl('stop',*self.units.UNITS,timeout=630)
                self.record('recovery-required', {'admissionOpen':False,'automaticRetry':False})
                raise
            raise

    def close(self): self.progress.close()
