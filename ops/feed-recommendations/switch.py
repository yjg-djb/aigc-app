"""One service-only feed-recommendations switch, using the pinned owner/unit algorithms.

No legacy deployment entrypoint, migrations, database restore or payment calls.
The exported loader supplies sealed libraries and an independently derived runtime.
"""
import copy
import json
import os
from pathlib import Path
import re
import ssl
import stat
import types

FOLDER = 'feed-recommendations-switch-20261008-v1'
DATABASE=None
RETENTION=None
SCHEMA_SQL=None
PREVIOUS = 'studio-personal-photo-switch-20261008-v1'
IDENTITY_SQL = """SELECT json_build_object('database',current_database(),
 'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()),
 'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),
 'schemaHead',(SELECT max(id) FROM public.app_schema_migrations));"""
PENDING_SQL = "SELECT json_build_object('pendingIntents',(SELECT count(*) FROM designer_generation.intents WHERE state='pending'));"
CAPABILITIES = dict(contract='commerce-checkout-v2', direct=True, cart=True, submissionIntents=True)


def require(ok, code='FEED_RECOMMENDATIONS_SWITCH_REFUSED'):
    if ok is not True: raise ValueError(code)


def code(error):
    value = str(error)
    return value if re.fullmatch('[A-Z0-9_]{1,100}', value) else type(error).__name__


def require_idle_counts(counts,keys):
    require(type(counts) is dict and set(counts)==keys and all(type(v) is int and v>=0 for v in counts.values()),
        'FEED_RECOMMENDATIONS_IDLE_COUNTERS_INVALID')
    if any(counts[k] for k in keys-{'pendingPayments'}):
        raise ValueError('FEED_RECOMMENDATIONS_ACTIVE_WORK_PENDING')
    if counts.get('pendingPayments',0):
        raise ValueError('FEED_RECOMMENDATIONS_PAYMENT_RECONCILIATION_REQUIRED')


def module(name, raw, path):
    result = types.ModuleType(name)
    result.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), result.__dict__)
    return result


def host_class(base, D, expected, sources, C, image_check, tls_program):
    manifest = D.sha(expected['ai-deployment-manifest.json'])
    template = D.sha(expected['runtime/linux-runtime-template.json'])
    for key, value in dict(BEFORE=D.BEFORE, AFTER=D.AFTER, OLD_TEMPLATE=D.OLD_TEMPLATE,
            NEW_TEMPLATE=template, OLD_MANIFEST=D.PARENT, NEW_MANIFEST=manifest).items():
        setattr(base, key, value)
    plan = dict(operation=FOLDER, previousOperation=PREVIOUS, beforeManifest=D.PARENT, afterManifest=manifest,
        beforeImage=D.OLD_IMAGE, afterImage=D.IMAGE, sourceCommit=D.SOURCE,
        schemaTables=3, retentionDays=30, paidCalls=0, mobileBuilds=0,
        forwardStarts=1, recoveryStarts=1, windowSeconds=3600, automaticDatabaseRestore=False)

    class Host(base.Switch):
        def __init__(self):
            self.C, self.sources = C, dict(sources)
            C.target()
            self.initial_raw = C.read(C.PRIVATE / 'progress.json', mode=0o600)
            self.initial = json.loads(self.initial_raw)
            require(self.initial['revision'] == 289 and self.initial['phase'] == 'opened',
                    'FEED_RECOMMENDATIONS_HISTORICAL_PROGRESS_CHANGED')
            self.progress = C.Progress(self.initial['manifestSha256'])
            try:
                require(self.progress.value == self.initial)
                self.lock_identity = self.lock()
                self.folder = C.PRIVATE / FOLDER
                self.intent = None
                self.cleanup_mode = False
                self.units = self.module('mobile-candidate/session-review-unit-switch.py')
                self.units.BEFORE, self.units.AFTER = D.BEFORE, D.AFTER
                binding = self.module('mobile-candidate/session-review-runtime-binding.py')
                self.binding = binding.RuntimeBinding(C, None, self.units)
                self.worker = self.module('mobile-candidate/session-review-transition-worker.py')
                # The state transition still validates the exact current trust anchor.
                name = 'designer-orders/maintenance-state-transition.py'
                raw = self.sources[name]
                require(raw.count(D.OLD_AUTHORITY.encode()) == 1)
                self.sources[name] = raw.replace(D.OLD_AUTHORITY.encode(), D.AUTHORITY.encode())
                self.verify_delivery()
                modules = self.worker.load_sources(self.worker_sources(False))
                reader = self.module('mobile-candidate/session-review-host.py')
                reader.TEMPLATES = dict(before=D.OLD_TEMPLATE, after=template)
                self.reader = reader.StateReader({'before': modules['old-state'], 'after': modules['new-state']})
                self.runtimes, self.gates = {}, {}
                for key, folder in [('before', D.BEFORE), ('after', D.AFTER)]:
                    root = Path(folder)
                    self.runtimes[key] = dict(manifest=json.loads(C.read(root/'ai-deployment-manifest.json')),
                        template=json.loads(C.read(root/'runtime/linux-runtime-template.json')), state=self.reader.states[key])
                    self.gates[key] = module('feed-recommendations_gate_'+key, C.read(root/'runtime/linux-admission.py'), root/'runtime/linux-admission.py')
                self.health_module = self.module('mobile-candidate/session-review-health.py')
                self.health = self.health_module.RuntimeHealth(C, self.binding, self.runtimes, self.reader.read, self.admission)
                self.window = self.module('mobile-candidate/session-review-proof-window.py')
                self.db_module = self.module('mobile-candidate/session-review-database.py')
                self.db = self.db_module.Database.__new__(self.db_module.Database)
                self.db.C, self.db.runtimes, self.db.read_state, self.db.guard = C, self.runtimes, self.reader.read, self.lease
                self.db.allowed = {q: 'json' for q in (IDENTITY_SQL, PENDING_SQL, self.db_module.IDLE_SQL)}
            except BaseException:
                self.progress.close()
                raise

        def module(self, name):
            m = module('feed-recommendations_'+Path(name).stem, self.sources[name], Path('/sealed-feed-recommendations-tools')/name)
            if hasattr(m, 'AUTHORITY'):
                require(m.AUTHORITY == D.OLD_AUTHORITY, 'FEED_RECOMMENDATIONS_ALGORITHM_TRUST_CHANGED')
                m.AUTHORITY = D.AUTHORITY
            return m

        def lock(self):
            value = os.fstat(self.progress.fd)
            named = (C.PRIVATE/'lock').lstat()
            require(stat.S_ISREG(value.st_mode) and value.st_uid == 0 and value.st_nlink == 1
                    and stat.S_IMODE(value.st_mode) == 0o600 and value.st_size == 0
                    and (value.st_dev, value.st_ino) == (named.st_dev, named.st_ino), 'FEED_RECOMMENDATIONS_LOCK_CHANGED')
            return value.st_dev, value.st_ino

        def lease(self):
            require(self.lock() == self.lock_identity and self.progress.value == self.initial
                    and C.read(C.PRIVATE/'progress.json', mode=0o600) == self.initial_raw,
                    'FEED_RECOMMENDATIONS_LEASE_CHANGED')
            return True

        def verify_delivery(self):
            self.lease()
            derived = D.derive(lambda n: C.read(Path(D.BEFORE)/n))
            require(derived == expected)
            require(all(C.read(Path(D.AFTER)/n, mode=0o444) == b for n,b in expected.items()),
                    'FEED_RECOMMENDATIONS_STAGED_RUNTIME_CHANGED')
            for identifier in (D.OLD_IMAGE, D.IMAGE):
                require(C.inspect('image', identifier)['Id'] == identifier, 'FEED_RECOMMENDATIONS_IMAGE_MISSING')
            return True

        def verify_release_inputs(self):
            for root in (D.BEFORE, D.AFTER):
                program = ('import importlib.util,json;from pathlib import Path;'
                    'p=Path('+repr(root)+')/"runtime/linux-release.py";'
                    's=importlib.util.spec_from_file_location("feed-recommendations_release",p);'
                    'm=importlib.util.module_from_spec(s);s.loader.exec_module(m);'
                    'r=m.verify_release_inputs('+repr(D.ID)+','+repr(D.AUTHORITY)+');'
                    'print(json.dumps(r.recheck()));r.close()')
                proof = json.loads(C.command(['/usr/sbin/runuser','-u','ecs-user','--','/usr/bin/python3','-I','-B','-c',program], timeout=30))
                require(proof['status'] == 'public-release-inputs-verified' and proof['credentialsRead'] is False
                        and proof['dockerActionsExecuted'] is False, 'FEED_RECOMMENDATIONS_RELEASE_INPUTS_FAILED')
            return True

        def verify_startup_tls(self):
            self.lease()
            self.verify_delivery()
            roots = [D.BEFORE, D.AFTER]
            proof = json.loads(C.command(['/usr/bin/python3','-I','-B','-c',tls_program,
                json.dumps(roots),D.ID,D.AUTHORITY], timeout=45, limit=4096))
            require(proof.get('status') == 'startup-tls-verified',
                    proof.get('code', 'FEED_RECOMMENDATIONS_TLS_PREFLIGHT_FAILED'))
            require(proof['runtimes'] == roots and proof['authoritySha256'] == D.AUTHORITY
                    and proof['minimumRemainingSeconds'] == 7*86400 and proof['operationReserveSeconds'] == 3600)
            require(getattr(self, '_tls', proof) == proof, 'FEED_RECOMMENDATIONS_TLS_CHANGED')
            self._tls = proof
            return proof

        def live_review(self):
            value = self.db.database(IDENTITY_SQL)
            require(value == dict(database='ido_mobile_candidate_'+D.ID,
                systemIdentifier='7683155203019587622', databaseOid='16384',
                schemaHead=self.runtimes['before']['manifest']['schema']), 'FEED_RECOMMENDATIONS_DATABASE_IDENTITY_CHANGED')
            return value

        def live_database(self):
            self.live_review()
            require_idle_counts(self.db.database(self.db_module.IDLE_SQL), self.db_module.IDLE_KEYS)
            require(self.db.verify_idle(self.reader.read()) is True, 'FEED_RECOMMENDATIONS_BUSY')
            pending = self.db.database(PENDING_SQL)
            require(D.canonical(pending) == b'{"pendingIntents":0}', 'FEED_RECOMMENDATIONS_GENERATION_BUSY')
            return True

        def verify_previous_recovery(self):
            self.lease()
            previous = C.PRIVATE / PREVIOUS
            C.directory(previous)
            complete = dict(runtime='after', manifestSha256=D.PARENT, servicesHealthy=True,
                admissionOpen=True, databaseWrites=0, mobileBuilds=0, paymentTested=False)
            require(json.loads(C.read(previous/'complete.json', mode=0o400)) == complete,
                'FEED_RECOMMENDATIONS_PARENT_SWITCH_UNCONFIRMED')
            require(all(not (previous/name).exists() and not (previous/name).is_symlink()
                for name in ('failure.json','recovered-old.json','recovery-required.json')),
                'FEED_RECOMMENDATIONS_PARENT_SWITCH_CHANGED')
            return True

        def check(self):
            self.lease()
            self.verify_delivery()
            self.verify_previous_recovery()
            require(not self.folder.exists() and not self.folder.is_symlink(), 'FEED_RECOMMENDATIONS_SWITCH_ALREADY_CLAIMED')
            require(self.selected() == 'before' and self.health.verify_ready('before', True) is True)
            self.verify_release_inputs()
            self.verify_startup_tls()
            image_check(C)
            self.live_database()
            require(not DATABASE.status(self), 'FEED_SCHEMA_ALREADY_PRESENT')
            RETENTION.check_new(self)
            self.binding.baseline_units()
            return dict(status='feed-recommendations-switch-preflight-passed', servicesChanged=False, plan=plan)

        def guard(self, action='select'):
            self.lease()
            require(self.intent is not None and self.intent['scope'] == plan
                    and json.loads(C.read(self.folder/'intent.json', mode=0o400)) == self.intent)
            if self.cleanup_mode:
                require(action != 'start', 'FEED_RECOMMENDATIONS_CLEANUP_CANNOT_START')
                return True
            elapsed = self.window.elapsed(self.intent['started'], self.window.clock())
            require(elapsed < (2700 if action == 'start' else 3600), 'FEED_RECOMMENDATIONS_SWITCH_WINDOW_EXPIRED')
            return True

        def start(self, key):
            if key == 'after':
                require(self.window.elapsed(self.intent['started'], self.window.clock()) < 1500,
                        'FEED_RECOMMENDATIONS_FORWARD_START_WINDOW_EXPIRED')
            self.verify_startup_tls()
            return super().start(key)

        def checkout_health(self):
            for path in ('/api/health', '/api/health/ready'):
                connection = self.health_module.LocalHTTPS('staging.fcztcx.com', timeout=15, context=ssl.create_default_context())
                try:
                    connection.request('GET','/mobile-candidate/app-api'+path,
                        headers={'Host':'staging.fcztcx.com','Connection':'close','Accept-Encoding':'identity'})
                    response = connection.getresponse()
                    raw = response.read(65537)
                    require(response.status == 200 and len(raw) <= 65536, 'FEED_RECOMMENDATIONS_HTTP_NOT_READY')
                    value = json.loads(raw)
                    require((path != '/api/health/ready' or value.get('status') == 'ready') and value.get('ok') is True and value.get('releaseSha') == self.runtimes['after']['manifest']['apiSourceCommit']
                        and D.canonical(value.get('checkout')) == D.canonical(CAPABILITIES), 'FEED_RECOMMENDATIONS_CONTRACT_NOT_READY')
                finally:
                    connection.close()
            return True

        def material_edge_health(self):
            connection=self.health_module.LocalHTTPS('staging.fcztcx.com',timeout=15,context=ssl.create_default_context())
            try:
                connection.request('GET','/mobile-candidate/app-api/api/ai/materials/preview?token='+'A'*43,
                    headers={'Host':'staging.fcztcx.com','Connection':'close','Accept-Encoding':'identity'})
                response=connection.getresponse();raw=response.read(65537)
                require(response.status==404 and len(raw)<=65536,'FEED_RECOMMENDATIONS_PUBLIC_ROUTE_NOT_READY')
                require(json.loads(raw).get('code')=='MATERIAL_PREVIEW_EXPIRED','FEED_RECOMMENDATIONS_PUBLIC_ROUTE_NOT_READY')
            finally:connection.close()
            return True

        def material_health(self):
            state=self.reader.read();identifier=state['resources']['container']['api']
            value=C.inspect('container',identifier)
            require(value['Image']==D.IMAGE and value['State']['Running'] is True,'FEED_RECOMMENDATIONS_API_BINDING_CHANGED')
            program="""const r=await fetch('http://127.0.0.1:8787/api/ai/materials/preview?token='+'A'.repeat(43),{signal:AbortSignal.timeout(10000)});
const v=await r.json();if(r.status!==404 || v.code!=='MATERIAL_PREVIEW_EXPIRED')throw Error('FEED_RECOMMENDATIONS_ROUTE_NOT_READY');
console.log('FEED_RECOMMENDATIONS_ROUTE_READY');"""
            proof=C.docker(['exec',identifier,'node','--input-type=module','-e',program],timeout=15,limit=4096)
            require(proof.strip()==b'FEED_RECOMMENDATIONS_ROUTE_READY','FEED_RECOMMENDATIONS_ROUTE_NOT_READY')
            require(self.reader.read()==state,'FEED_RECOMMENDATIONS_API_BINDING_CHANGED')

        def recommendation_health(self, edge):
            # Anonymous feed performs only the new bounded snapshot writes. No publication, payment or user mutation.
            path='/api/content/feed?feed=recommend&limit=2'
            if edge:
                connection=self.health_module.LocalHTTPS('staging.fcztcx.com',timeout=15,context=ssl.create_default_context())
                try:
                    connection.request('GET','/mobile-candidate/app-api'+path,headers={'Host':'staging.fcztcx.com','Connection':'close','Accept-Encoding':'identity'})
                    response=connection.getresponse();raw=response.read(262145)
                    require(response.status==200 and len(raw)<=262144,'FEED_RECOMMENDATIONS_EDGE_NOT_READY')
                    value=json.loads(raw)
                finally:connection.close()
            else:
                state=self.reader.read();identifier=state['resources']['container']['api']
                require(C.inspect('container',identifier)['Image']==D.IMAGE,'FEED_RECOMMENDATIONS_API_CHANGED')
                program="const r=await fetch('http://127.0.0.1:8787"+path+"',{signal:AbortSignal.timeout(10000)});if(r.status!==200)throw Error('FEED_HTTP');console.log(JSON.stringify(await r.json()));"
                value=json.loads(C.docker(['exec',identifier,'node','--input-type=module','-e',program],timeout=15,limit=262144))
                require(self.reader.read()==state,'FEED_RECOMMENDATIONS_API_CHANGED')
            require(type(value.get('items')) is list and len(value['items'])<=2,'FEED_RECOMMENDATIONS_FEED_SHAPE')
            require(value.get('strategy')=='rules-v1','FEED_RECOMMENDATIONS_NOT_ENABLED')
            for item in value['items']:
                rec=item.get('recommendation',{})
                require(type(rec.get('session_id')) is str and re.fullmatch('[a-f0-9-]{36}',rec['session_id']) is not None
                    and rec.get('tracking') is False,'FEED_RECOMMENDATIONS_TRACKING_INVALID')
            return True

        def maintain(self):
            self.lease();self.verify_delivery()
            require(self.selected()=='after' and self.health.verify_ready('after',True) is True,'FEED_RETENTION_RUNTIME_NOT_LIVE')
            complete=json.loads(C.read(self.folder/'complete.json',mode=0o400))
            require(complete==dict(runtime='after',manifestSha256=manifest,servicesHealthy=True,admissionOpen=True,
                schemaPresent=True,retentionEnabled=True,automaticDatabaseRestore=False,mobileBuilds=0,paymentTested=False),'FEED_RETENTION_SWITCH_UNCONFIRMED')
            require(all(not (self.folder/(n+'.json')).exists() and not (self.folder/(n+'.json')).is_symlink()
                for n in ('failure','recovered-old','recovery-required')),'FEED_RETENTION_SWITCH_FAILED')
            RETENTION.verify(self,enabled=True)
            return dict(status='feed-recommendations-retention-complete',retentionDays=30,**DATABASE.prune(self))

        def reopen(self, key):
            self.guard('finish')
            require(self.selected() == key and self.health.verify_ready(key, False) is True)
            require(self.web_health(key) is True)
            require(self.live_review() == self.intent['review'])
            if key == 'after':
                self.checkout_health()
                self.material_health()
                require(DATABASE.status(self), 'FEED_SCHEMA_REQUIRED')
                self.recommendation_health(edge=False)
                RETENTION.verify(self)
                self.record('retention-initial',DATABASE.prune(self))
            gate = self.gates[key]
            C.write_new(gate.DIRECTORY/'open.json', gate.RECORD, 0o444)
            require(self.health.verify_ready(key, True) is True)
            if key == 'after':
                self.checkout_health()
                self.material_edge_health()
                self.recommendation_health(edge=True)
                RETENTION.enable(self)
            self.record('complete' if key == 'after' else 'recovered-old', dict(runtime=key,
                manifestSha256=manifest if key == 'after' else D.PARENT, servicesHealthy=True,
                admissionOpen=True, schemaPresent=DATABASE.status(self), retentionEnabled=(key=='after'), automaticDatabaseRestore=False, mobileBuilds=0, paymentTested=False))

        def stop_if_needed(self):
            self.guard()
            # Partial drop-in selection can still be fully stopped; don't run a
            # mismatched recovery command just to stop an already stopped service.
            try:
                self.stopped()
                return
            except (ValueError, C.DeployError):
                pass
            self.systemctl('stop', *self.units.UNITS, timeout=630)
            self.stopped()

        def restore_old(self):
            self.guard('start')
            RETENTION.disable_if_owned(self)
            self.close_gates()
            self.stop_if_needed()
            self.select(reverse=True)
            self.start('before')
            self.reopen('before')

        def safe_stop(self):
            self.cleanup_mode = True
            try:RETENTION.disable_if_owned(self)
            finally:
                self.close_gates()
                self.stop_if_needed()
            self.record('recovery-required', dict(admissionOpen=False, automaticRetry=False,
                volumesRemoved=False, databasesRestored=False))

        def apply(self):
            self.check()
            self.intent = dict(scope=plan, started=self.window.clock(), review=self.live_review(),
                progressSha256=D.sha(self.initial_raw), state=self.reader.read())
            self.folder.mkdir(mode=0o700)
            C.fsync_directory(self.folder.parent)
            self.record('intent', self.intent)
            stop_claimed = False
            phase = 'close-and-check-idle'
            try:
                print(json.dumps(dict(status='feed-recommendations-switch-progress', phase=phase)), flush=True)
                self.guard()
                self.close_gates()
                require(self.health.verify_ready('before', False) is True)
                self.live_database()
                require(self.live_review() == self.intent['review'])
                self.verify_startup_tls()
                phase = 'backup-and-schema'
                print(json.dumps(dict(status='feed-recommendations-switch-progress', phase=phase)), flush=True)
                DATABASE.install(self,SCHEMA_SQL)
                RETENTION.install(self)
                self.live_database()
                phase = 'stop-and-select'
                print(json.dumps(dict(status='feed-recommendations-switch-progress', phase=phase)), flush=True)
                self.record('stop-claim', dict(units=list(self.units.UNITS)))
                stop_claimed = True
                self.systemctl('stop', *self.units.UNITS, timeout=630)
                self.stopped()
                self.select()
                phase = 'start-new'
                print(json.dumps(dict(status='feed-recommendations-switch-progress', phase=phase)), flush=True)
                self.start('after')
                phase = 'verify-and-open'
                self.reopen('after')
                return dict(status='feed-recommendations-service-live', image=D.IMAGE, admissionOpen=True,
                    checkoutContract='commerce-checkout-v2', sourceCommit=D.SOURCE,
                    personalPhotoResolverEnabled=True, materialsEnabled=True, schemaInstalled=True,
                    recommendationsEnabled=True, recommendationVersion='rules-v1', retentionDays=30,
                    retentionTimer=RETENTION.NAME+'.timer', mobileBuilds=0, paymentTested=False)
            except BaseException as error:
                failure = dict(phase=phase, code=code(error), automaticRetry=False)
                print(json.dumps(dict(status='feed-recommendations-switch-recovering', **failure)), flush=True)
                try:
                    RETENTION.disable_if_owned(self)
                    self.close_gates()
                    self.record('failure', failure)
                    if stop_claimed: self.restore_old()
                    else: self.reopen('before')
                    return dict(status='feed-recommendations-restored-old', admissionOpen=True, failure=failure,
                        schemaPresent=DATABASE.status(self), automaticDatabaseRestore=False, mobileBuilds=0, paymentTested=False)
                except BaseException as recovery:
                    print(json.dumps(dict(status='feed-recommendations-recovery-failed', code=code(recovery))), flush=True)
                    self.safe_stop()
                    raise
    return Host
