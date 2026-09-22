"""One bounded web-only switch of the verified 0138 runtime, with recovery.

No standalone CLI or implicit authorization. Verified loader supplies the entry,
installed tool verifier, pure derivation and this source. Historical Progress and
maintenance deadlines are immutable. This operation has its own single intent.
"""
import copy
import hashlib
import json
import os
from pathlib import Path
import pwd
import ssl
import types

BEFORE = '/srv/ido-mobile-candidate-v1/designer-orders-0138-review-20260922-v1'
AFTER = '/srv/ido-mobile-candidate-v1/store-onboarding-web-20260922-v2'
OLD_MANIFEST = '44364a0d941142a455d5ad9170d1a88b6d976d11365e667fea5f58b411fa71bd'
NEW_MANIFEST = '5c6aace29a40afda101391a11c5a4e8cd35876a68efab7c283e8b84ad21eff6e'
OLD_TEMPLATE = '2f10cc8d26e25def6d89d9a39abdb1460e82e64f8c260e54a400a0571ec38886'
NEW_TEMPLATE = '0819a0890232220095554ca7aed5367516d8f914cd407affe67d391a9b30bbc9'
PLAN = dict(format='ido-onboarding-web-switch-v1', beforeManifest=OLD_MANIFEST,
            afterManifest=NEW_MANIFEST, beforeTemplate=OLD_TEMPLATE, afterTemplate=NEW_TEMPLATE,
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
            self.folder = self.C.PRIVATE / 'onboarding-web-switch-20260922-v2'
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
                                     lambda n: self.C.read(Path(AFTER) / 'management-web' / n))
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
        raw = raw.replace(("AFTER = '"+OLD_TEMPLATE+"'").encode(), ('AFTER = '+repr(y)).encode())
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
        gate = self.gates[key]
        self.C.write_new(gate.DIRECTORY/'open.json',gate.RECORD,0o444)
        require(self.health.verify_ready(key,True) is True)
        self.record('complete' if key == 'after' else 'recovered-old', {'runtime':key,
            'manifestSha256':NEW_MANIFEST if key=='after' else OLD_MANIFEST,
            'servicesHealthy':True,'admissionOpen':True,'webResourcesVerified':True,
            'databaseWrites':0,'paidCalls':0,'storeApplicationAccepted':False})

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

    def recover_old_after_web_check_fix(self, authorize):
        """One explicit correction of the .vite/manifest.json HTTP expectation.

        Preserve all original failed claims and the original deadline. Never
        retry the new release or change either deployment's bytes. Caller must
        explicitly select this correction, after inspecting the actual failure.
        """
        require(callable(authorize) and authorize(copy.deepcopy(PLAN)) is True)
        self.authorize = authorize
        self.intent = json.loads(self.C.read(self.folder/'intent.json', mode=0o400))
        require(self.intent['plan'] == PLAN and self.intent['progressSha256'] == sha(self.initial_raw))
        require(json.loads(self.C.read(self.folder/'recovery-required.json',mode=0o400)) ==
                {'admissionOpen':False,'automaticRetry':False})
        require(json.loads(self.C.read(self.folder/'before-start-claim.json',mode=0o400)) ==
                {'runtime':'before','unit':self.units.MAIN})
        self.guard('start')
        self.stopped()
        require(self.selected() == 'before' and self.binding.verify_effective_units('before') is True)
        self.verify_delivery()
        claim = self.folder/'web-check-correction-recovery-claim.json'
        require(not claim.exists() and not claim.is_symlink(), 'WEB_CORRECTION_ALREADY_CLAIMED')
        self.record('web-check-correction-recovery-claim', {'runtime':'before','unit':self.units.MAIN,
            'originalClaimsPreserved':True,'originalDeadlinePreserved':True,'reason':'internal-vite-manifest-must-remain-404'})
        try:
            self.systemctl('start',self.units.MAIN,timeout=630)
            self.guard('finish')
            require(self.health.verify_ready('before',False) is True)
            require(self.live_review() == self.intent['review'])
            self.live_database()
            self.reopen('before')
            return {'status':'original-web-restored','admissionOpen':True,'newWebActivated':False,
                    'originalDeadlinePreserved':True}
        except BaseException:
            self.close_gates()
            self.systemctl('stop',*self.units.UNITS,timeout=630)
            self.record('web-check-correction-failed', {'admissionOpen':False})
            raise

    def close(self): self.progress.close()
