"""Account erasure API update using the pinned review20 switch and bounded recovery.
Back up both databases and rehearse restoration before maintenance. Existing login configuration and schema must already match.
On failure restart the prior runtime once. Do not restore databases automatically; already expired records pruned by the new API stay pruned.
"""
import json
import os
from pathlib import Path
import re
import ssl
import stat
import types

FOLDER = 'account-erasure-switch-20261102-v3'
FAILED_FOLDER = 'account-erasure-switch-20261102-v1'
FAILED_UNIT = 'ido-account-erasure-switch-5b70d963327c.service'
FAILED_ENTRY_SHA = 'f8dc6444cd432b370c75395c910b06d62ae945528293101e1b4faeb89321b1f8'
FAILED_SCHEMA_SHA = '073cd4608a1b9d001dcfb75231ff67122b605a1f6fe9d5b6168df95e12f54837'
# v2 (80a35e287) stopped at the backup comparison before any production DDL (observed 2026-11-02:
# erasure schema/roles absent, restore exact on all 215 tables; the AI agent's asset cleanup kept writing).
SECOND_FOLDER = 'account-erasure-switch-20261102-v2'
SECOND_UNIT = 'ido-account-erasure-switch-80a35e2870ee.service'
SECOND_ENTRY_BYTES = 165827
SECOND_ENTRY_SHA = 'f7b3380372bd4cf82b71e6c04dcdb779d157035fcf5a7a3919270e4fce4dc81b'
OUTCOMES = ('complete.json','recovery-required.json','stop-claim.json','erasure-installed-closed.json',
    'mobile-auth-install-claim.json','mobile-auth-verified.json')
PREVIOUS = 'creation-review20-switch-20261030-v1'
DATABASE = None
RETENTION = None
NATIVE = None  # Existing sign-in integration.
ERASURE = None  # Explicit installation, rehearsal and closed-admission verification.
IDENTITY_SQL = """SELECT json_build_object('database',current_database(),
 'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()),
 'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),
 'schemaHead',(SELECT max(id) FROM public.app_schema_migrations));"""
PENDING_SQL = "SELECT json_build_object('pendingIntents',(SELECT count(*) FROM designer_generation.intents WHERE state='pending'));"
# A pending payment blocks the switch unless it provably cannot be paid any more: its order expired
# (cancelled + unpaid), Alipay's time_expire and the order's payment deadline passed over an hour ago,
# and no provider query job is still active. Such rows are counted and recorded, never modified.
STALE_PAYMENTS_SQL = """SELECT json_build_object(
 'pending',(SELECT count(*) FROM payments WHERE status='pending'),
 'expiredUnpayable',(SELECT count(*) FROM payments p JOIN orders o ON o.id=p.order_id
   WHERE p.status='pending' AND o.status='cancelled' AND o.payment_status='unpaid'
   AND p.provider_expires_at IS NOT NULL AND p.provider_expires_at < now()-interval '1 hour'
   AND o.payment_due_at IS NOT NULL AND o.payment_due_at < now()-interval '1 hour'
   AND NOT EXISTS(SELECT 1 FROM payment_query_jobs j WHERE j.payment_id=p.id
     AND j.status IN('scheduled','leased','retry_wait','processing','running'))));"""
CAPABILITIES = dict(contract='commerce-checkout-v2', direct=True, cart=True, submissionIntents=True)
# Exactly creation-review-17 switch.py complete_record('after'), as written on the host 2026-10-29.
PREVIOUS_COMPLETE = {'runtime': 'after', 'manifestSha256': '1f4234cd7dfbed0987f946dcc45891077c5e228799d946dc1d7cc0d9c5baee69', 'servicesHealthy': True, 'admissionOpen': True, 'managementDomainFixLive': True, 'managementConsoleUxLive': True, 'mainlineLive': True, 'mainlineWebLive': True, 'mainlineAiLive': True, 'compositionLive': True, 'photosFixLive': True, 'creationReviewLive': True, 'creationReview3Live': True, 'creationReview4Live': True, 'creationReview5Live': True, 'creationReview6Live': True, 'creationReview7Live': True, 'creationReview8Live': True, 'creationReview9Live': True, 'creationReview10Live': True, 'creationReview12Live': True, 'creationReview13Live': True, 'creationReview14Live': True, 'creationReview15Live': True, 'creationReview16Live': True, 'creationReview17Live': True, 'creationReview18Live': True, 'creationReview19Live': True, 'creationReview20Live': True, 'viewingHistoryLive': True, 'retentionOwner': 'creation-review20', 'schemaChanges': 0, 'automaticDatabaseRestore': False, 'mobileBuilds': 0, 'paymentTested': False}


def require(ok, code='MAINLINE_SWITCH_REFUSED'):
    if ok is not True: raise ValueError(code)


def code(error):
    value = str(error)
    return value if re.fullmatch('[A-Z0-9_]{1,100}', value) else type(error).__name__


def verify_attempt(C, D, folder_name, unit_name, entry_bytes, entry_sha, failure, claim, prefix):
    """One rolled-back attempt: stopped unit, sealed entry, exact failure, old runtime recovered, no forward outcome."""
    folder=C.PRIVATE/folder_name
    C.directory(folder)
    entry=C.read(C.PRIVATE/unit_name[:-len('.service')]/'run.py',mode=0o400)
    require(len(entry)==entry_bytes and D.sha(entry)==entry_sha,prefix+'_ENTRY_CHANGED')
    unit=dict(line.split('=',1) for line in C.command(['/usr/bin/systemctl','show',unit_name,'--no-pager',
        '--property=ActiveState,SubState,MainPID,ControlPID,ExecMainStatus'],timeout=15).decode().splitlines())
    require(unit==dict(ActiveState='failed',SubState='failed',MainPID='0',ControlPID='0',ExecMainStatus='2'),
        prefix+'_TASK_NOT_STOPPED')
    def read(name):return json.loads(C.read(folder/(name+'.json'),mode=0o400))
    require(read('failure')==failure,prefix+'_FAILURE_CHANGED')
    claimed=folder/'erasure-install-claim.json'
    if claim is None:
        # No install claim: this attempt never reached the production DDL.
        require(not claimed.exists() and not claimed.is_symlink(),prefix+'_CLAIM_CHANGED')
    else:
        require(read('erasure-install-claim')==claim,prefix+'_CLAIM_CHANGED')
    scope=read('intent')['scope']
    require(scope['operation']==folder_name and scope['beforeManifest']==D.PARENT
        and scope['beforeImage']==D.OLD_IMAGE and scope['afterImage']==D.IMAGE,prefix+'_SCOPE_CHANGED')
    recovered=read('recovered-old')
    expected=dict(runtime='before',manifestSha256=D.PARENT,servicesHealthy=True,admissionOpen=True,
        accountErasureApiLive=False,publicErasureAdmissionEnabled=False,erasureWorkerStarted=False,
        automaticDatabaseRestore=False,retentionOwner='creation-review20',schemaChanges=None)
    require(all(k in recovered and type(recovered[k]) is type(v) and recovered[k]==v for k,v in expected.items()),
        prefix+'_RECOVERY_UNCONFIRMED')
    require(all(not (folder/n).exists() and not (folder/n).is_symlink() for n in OUTCOMES),prefix+'_OUTCOME_CHANGED')
    return True


def verify_failed_attempt(C, D):
    """Continue only after both known rolled-back attempts; preserve their sealed journals.

    This is not an automatic replay. The v3 journal is single use;
    current image/database/absent-schema checks still run before every install.
    """
    verify_attempt(C, D, FAILED_FOLDER, FAILED_UNIT, 162069, FAILED_ENTRY_SHA,
        dict(phase='backup-and-restore-rehearsal',code='AI_DEPLOY_COMMAND_FAILED',automaticRetry=False),
        dict(scriptSha256=FAILED_SCHEMA_SHA,sourceCommit=D.IMAGE_SOURCE,restoreRehearsed=True,
            automaticRetry=False,atomic=True,publicErasureAdmissionEnabled=False),'ERASURE_RETRY_PRIOR')
    verify_attempt(C, D, SECOND_FOLDER, SECOND_UNIT, SECOND_ENTRY_BYTES, SECOND_ENTRY_SHA,
        dict(phase='backup-and-restore-rehearsal',code='MAINLINE_RESTORE_FINGERPRINT_MISMATCH',automaticRetry=False),
        None,'ERASURE_RETRY_SECOND')
    return True


def require_idle_counts(counts, keys):
    require(type(counts) is dict and set(counts) == keys and all(type(v) is int and v >= 0 for v in counts.values()),
        'MAINLINE_IDLE_COUNTERS_INVALID')
    if any(counts[k] for k in keys - {'pendingPayments'}):
        raise ValueError('MAINLINE_ACTIVE_WORK_PENDING')
    if counts.get('pendingPayments', 0):
        raise ValueError('MAINLINE_PAYMENT_RECONCILIATION_REQUIRED')


def module(name, raw, path):
    result = types.ModuleType(name)
    result.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), result.__dict__)
    return result


def host_class(base, D, expected, web, sources, C, image_check, tls_program):
    manifest = D.sha(expected['ai-deployment-manifest.json'])
    template = D.sha(expected['runtime/linux-runtime-template.json'])
    for key, value in dict(BEFORE=D.BEFORE, AFTER=D.AFTER, OLD_TEMPLATE=D.OLD_TEMPLATE,
            NEW_TEMPLATE=template, OLD_MANIFEST=D.PARENT, NEW_MANIFEST=manifest).items():
        setattr(base, key, value)
    plan = dict(operation=FOLDER, previousOperation=PREVIOUS, previousFailedOperation=FAILED_FOLDER, secondFailedOperation=SECOND_FOLDER, beforeManifest=D.PARENT, afterManifest=manifest,
        beforeImage=D.OLD_IMAGE, afterImage=D.IMAGE, imageChanged=True, beforeAgentImage=D.OLD_AGENT_IMAGE,
        afterAgentImage=D.AGENT_IMAGE, imageSourceCommit=D.IMAGE_SOURCE, webChanged=False, webSourceCommit=D.SOURCE, edgeRoutesChanged=False, edgeClientAddress=True,
        beforeWeb=D.OLD_WEB, afterWeb=D.sha(expected['management-web/management-web-manifest.json']),
        schemaChanges=1, publicErasureAdmissionEnabled=False, erasureWorkerStarted=False, retentionTakeover=True, paidCalls=0, mobileBuilds=0,
        forwardStarts=1, recoveryStarts=1, windowSeconds=3600, automaticDatabaseRestore=False)

    class Host(base.Switch):
        def __init__(self):
            self.C, self.sources = C, dict(sources)
            C.target()
            self.initial_raw = C.read(C.PRIVATE / 'progress.json', mode=0o600)
            self.initial = json.loads(self.initial_raw)
            require(self.initial['revision'] == 289 and self.initial['phase'] == 'opened',
                    'MAINLINE_HISTORICAL_PROGRESS_CHANGED')
            self.progress = C.Progress(self.initial['manifestSha256'])
            try:
                require(self.progress.value == self.initial)
                self.lock_identity = self.lock()
                self.folder = C.PRIVATE / FOLDER
                self.previous_folder = C.PRIVATE / PREVIOUS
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
                    self.gates[key] = module('mainline_gate_'+key, C.read(root/'runtime/linux-admission.py'), root/'runtime/linux-admission.py')
                self.health_module = self.module('mobile-candidate/session-review-health.py')
                self.health = self.health_module.RuntimeHealth(C, self.binding, self.runtimes, self.reader.read, self.admission)
                self.window = self.module('mobile-candidate/session-review-proof-window.py')
                self.db_module = self.module('mobile-candidate/session-review-database.py')
                self.db = self.db_module.Database.__new__(self.db_module.Database)
                self.db.C, self.db.runtimes, self.db.read_state, self.db.guard = C, self.runtimes, self.reader.read, self.lease
                self.db.allowed = {q: 'json' for q in (IDENTITY_SQL, PENDING_SQL, STALE_PAYMENTS_SQL, self.db_module.IDLE_SQL)}
                self.stale_payments = None
            except BaseException:
                self.progress.close()
                raise

        def module(self, name):
            m = module('mainline_'+Path(name).stem.replace('-', '_'), self.sources[name], Path('/sealed-mainline-tools')/name)
            if hasattr(m, 'AUTHORITY'):
                require(m.AUTHORITY == D.OLD_AUTHORITY, 'MAINLINE_ALGORITHM_TRUST_CHANGED')
                m.AUTHORITY = D.AUTHORITY
            return m

        def lock(self):
            value = os.fstat(self.progress.fd)
            named = (C.PRIVATE/'lock').lstat()
            require(stat.S_ISREG(value.st_mode) and value.st_uid == 0 and value.st_nlink == 1
                    and stat.S_IMODE(value.st_mode) == 0o600 and value.st_size == 0
                    and (value.st_dev, value.st_ino) == (named.st_dev, named.st_ino), 'MAINLINE_LOCK_CHANGED')
            return value.st_dev, value.st_ino

        def lease(self):
            require(self.lock() == self.lock_identity and self.progress.value == self.initial
                    and C.read(C.PRIVATE/'progress.json', mode=0o600) == self.initial_raw,
                    'MAINLINE_LEASE_CHANGED')
            return True

        def verify_delivery(self):
            self.lease()
            # web holds the sealed built bundle; the staged tree carries its served form.
            derived = D.derive(lambda n: C.read(Path(D.BEFORE)/n), web.__getitem__)
            require(derived == expected)
            require(all(C.read(Path(D.AFTER)/n, mode=0o444) == b for n, b in expected.items()),
                    'MAINLINE_STAGED_RUNTIME_CHANGED')
            # The new API image, the unchanged engine image and the old API image for recovery must be present.
            require(D.OLD_IMAGE != D.IMAGE and D.OLD_AGENT_IMAGE == D.AGENT_IMAGE and all(C.inspect('image', image)['Id'] == image
                for image in (D.IMAGE, D.AGENT_IMAGE, D.OLD_IMAGE, D.OLD_AGENT_IMAGE)), 'MAINLINE_IMAGE_MISSING')
            return True

        def verify_release_inputs(self):
            for root in (D.BEFORE, D.AFTER):
                program = ('import importlib.util,json;from pathlib import Path;'
                    'p=Path('+repr(root)+')/"runtime/linux-release.py";'
                    's=importlib.util.spec_from_file_location("mainline_release",p);'
                    'm=importlib.util.module_from_spec(s);s.loader.exec_module(m);'
                    'r=m.verify_release_inputs('+repr(D.ID)+','+repr(D.AUTHORITY)+');'
                    'print(json.dumps(r.recheck()));r.close()')
                proof = json.loads(C.command(['/usr/sbin/runuser','-u','ecs-user','--','/usr/bin/python3','-I','-B','-c',program], timeout=30))
                require(proof['status'] == 'public-release-inputs-verified' and proof['credentialsRead'] is False
                        and proof['dockerActionsExecuted'] is False, 'MAINLINE_RELEASE_INPUTS_FAILED')
            return True

        def verify_startup_tls(self):
            self.lease()
            self.verify_delivery()
            roots = [D.BEFORE, D.AFTER]
            proof = json.loads(C.command(['/usr/bin/python3','-I','-B','-c',tls_program,
                json.dumps(roots),D.ID,D.AUTHORITY], timeout=45, limit=4096))
            require(proof.get('status') == 'startup-tls-verified',
                    proof.get('code', 'MAINLINE_TLS_PREFLIGHT_FAILED'))
            require(proof['runtimes'] == roots and proof['authoritySha256'] == D.AUTHORITY
                    and proof['minimumRemainingSeconds'] == 7*86400 and proof['operationReserveSeconds'] == 3600)
            require(getattr(self, '_tls', proof) == proof, 'MAINLINE_TLS_CHANGED')
            self._tls = proof
            return proof

        def live_review(self):
            value = self.db.database(IDENTITY_SQL)
            require(value == dict(database='ido_mobile_candidate_'+D.ID,
                systemIdentifier='7683155203019587622', databaseOid='16384',
                schemaHead=self.runtimes['before']['manifest']['schema']), 'MAINLINE_DATABASE_IDENTITY_CHANGED')
            return value

        def idle_counts(self):
            counts = dict(self.db.database(self.db_module.IDLE_SQL))
            if type(counts.get('pendingPayments')) is int and counts['pendingPayments'] > 0:
                stale = self.db.database(STALE_PAYMENTS_SQL)
                require(type(stale) is dict and set(stale) == {'pending', 'expiredUnpayable'}
                        and all(type(v) is int and v >= 0 for v in stale.values())
                        and stale['pending'] == counts['pendingPayments'] and stale['expiredUnpayable'] <= stale['pending'],
                        'MAINLINE_PAYMENT_COUNTS_INVALID')
                # A stale count may only shrink across checks: a new pending payment is never tolerated.
                require(self.stale_payments is None or stale['expiredUnpayable'] <= self.stale_payments, 'MAINLINE_PAYMENT_COUNTS_CHANGED')
                self.stale_payments = stale['expiredUnpayable']
                counts['pendingPayments'] -= stale['expiredUnpayable']
            elif self.stale_payments is None:
                self.stale_payments = 0
            return counts

        def live_database(self):
            self.live_review()
            # Same owner/database binding and stable-state guarantees as session-review Database.verify_idle,
            # with provably unpayable expired payments separated from in-flight ones.
            observed = self.reader.read()
            require_idle_counts(self.idle_counts(), self.db_module.IDLE_KEYS)
            require(self.reader.read() == observed, 'MAINLINE_BUSY')
            pending = self.db.database(PENDING_SQL)
            require(D.canonical(pending) == b'{"pendingIntents":0}', 'MAINLINE_GENERATION_BUSY')
            return True

        def verify_previous_recovery(self):
            self.lease()
            C.directory(self.previous_folder)
            require(json.loads(C.read(self.previous_folder/'complete.json', mode=0o400)) == PREVIOUS_COMPLETE,
                'MAINLINE_PARENT_SWITCH_UNCONFIRMED')
            require(all(not (self.previous_folder/name).exists() and not (self.previous_folder/name).is_symlink()
                for name in ('failure.json','recovered-old.json','recovery-required.json')),
                'MAINLINE_PARENT_SWITCH_CHANGED')
            return True

        def check(self):
            self.lease()
            self.verify_delivery()
            self.verify_previous_recovery()
            verify_failed_attempt(C, D)
            require(not self.folder.exists() and not self.folder.is_symlink(), 'MAINLINE_SWITCH_ALREADY_CLAIMED')
            require(self.selected() == 'before' and self.health.verify_ready('before', True) is True)
            self.verify_release_inputs()
            self.verify_startup_tls()
            image_check(C)
            self.live_database()
            require(DATABASE.status(self) is True, 'MAINLINE_RECOMMENDATION_SCHEMA_REQUIRED')
            require(DATABASE.viewing_status(self) is True, 'MAINLINE_VIEWING_HISTORY_REQUIRED')
            RETENTION.check_takeover(self)
            NATIVE.preflight(self)
            ERASURE.preflight(self)
            self.binding.baseline_units()
            return dict(status='mainline-switch-preflight-passed', servicesChanged=False, plan=plan)

        def guard(self, action='select'):
            self.lease()
            require(self.intent is not None and self.intent['scope'] == plan
                    and json.loads(C.read(self.folder/'intent.json', mode=0o400)) == self.intent)
            if self.cleanup_mode:
                require(action != 'start', 'MAINLINE_CLEANUP_CANNOT_START')
                return True
            elapsed = self.window.elapsed(self.intent['started'], self.window.clock())
            require(elapsed < (2700 if action == 'start' else 3600), 'MAINLINE_SWITCH_WINDOW_EXPIRED')
            return True

        def start(self, key):
            if key == 'after':
                require(self.window.elapsed(self.intent['started'], self.window.clock()) < 1500,
                        'MAINLINE_FORWARD_START_WINDOW_EXPIRED')
            self.verify_startup_tls()
            return super().start(key)

        def https(self, method, path, headers=None, limit=262144):
            connection = self.health_module.LocalHTTPS('staging.fcztcx.com', timeout=15, context=ssl.create_default_context())
            try:
                connection.request(method, '/mobile-candidate/app-api'+path, body=b'' if method == 'POST' else None,
                    headers={'Host':'staging.fcztcx.com','Connection':'close','Accept-Encoding':'identity', **(headers or {})})
                response = connection.getresponse()
                raw = response.read(limit+1)
                require(len(raw) <= limit, 'MAINLINE_HTTP_LIMIT')
                return response.status, raw
            finally:
                connection.close()

        def checkout_health(self):
            for path in ('/api/health', '/api/health/ready'):
                status, raw = self.https('GET', path, limit=65536)
                require(status == 200, 'MAINLINE_HTTP_NOT_READY')
                value = json.loads(raw)
                require((path != '/api/health/ready' or value.get('status') == 'ready') and value.get('ok') is True and value.get('releaseSha') == self.runtimes['after']['manifest']['apiSourceCommit']
                    and D.canonical(value.get('checkout')) == D.canonical(CAPABILITIES), 'MAINLINE_CONTRACT_NOT_READY')
            return True

        def management_domain_health(self):
            # Anonymous probes only: no account, token, write or payment. Proves the 403 fix is live.
            status, raw = self.https('GET', '/api/product-categories?limit=1')
            require(status == 200 and type(json.loads(raw).get('items')) is list, 'MAINLINE_PUBLIC_CATALOGUE_NOT_READY')
            status, raw = self.https('GET', '/api/product-categories?limit=1', {'X-IDO-Identity-Scope': 'store'}, 65536)
            require(status == 401, 'MAINLINE_STORE_SCOPE_STILL_DENIED')
            status, raw = self.https('POST', '/api/products', {'X-IDO-Identity-Scope': 'platform', 'Content-Type': 'application/json'}, 65536)
            require(status == 403 and json.loads(raw).get('code') == 'MANAGEMENT_ACCOUNT_DENIED', 'MAINLINE_CROSS_REALM_NOT_DENIED')
            status, raw = self.https('POST', '/api/products', {'Content-Type': 'application/json'}, 65536)
            require(status == 401, 'MAINLINE_PRODUCT_WRITE_NOT_STORE_BOUND')
            return True

        def mainline_route_health(self):
            status, raw = self.https('POST', '/api/order-fulfillments/00000000-0000-4000-8000-000000000000/receipt-confirmation', {'Content-Type': 'application/json'}, 65536)
            require(status == 401, 'MAINLINE_RECEIPT_ROUTE_NOT_LIVE')
            return True

        def material_edge_health(self):
            status, raw = self.https('GET', '/api/ai/materials/preview?token='+'A'*43, limit=65536)
            require(status == 404 and json.loads(raw).get('code') == 'MATERIAL_PREVIEW_EXPIRED', 'MAINLINE_PUBLIC_ROUTE_NOT_READY')
            return True

        def material_health(self):
            state = self.reader.read(); identifier = state['resources']['container']['api']
            value = C.inspect('container', identifier)
            require(value['Image'] == D.IMAGE and value['State']['Running'] is True, 'MAINLINE_API_BINDING_CHANGED')
            program = """const r=await fetch('http://127.0.0.1:8787/api/ai/materials/preview?token='+'A'.repeat(43),{signal:AbortSignal.timeout(10000)});
const v=await r.json();if(r.status!==404 || v.code!=='MATERIAL_PREVIEW_EXPIRED')throw Error('MAINLINE_ROUTE_NOT_READY');
console.log('MAINLINE_ROUTE_READY');"""
            proof = C.docker(['exec',identifier,'node','--input-type=module','-e',program],timeout=15,limit=4096)
            require(proof.strip() == b'MAINLINE_ROUTE_READY', 'MAINLINE_ROUTE_NOT_READY')
            require(self.reader.read() == state, 'MAINLINE_API_BINDING_CHANGED')
            return True

        def agent_health(self):
            # The engine container of the live runtime runs exactly the new engine image.
            state = self.reader.read(); identifier = state['resources']['container']['agent']
            value = C.inspect('container', identifier)
            require(value['Image'] == D.AGENT_IMAGE and value['State']['Running'] is True, 'MAINLINE_AGENT_BINDING_CHANGED')
            require(self.reader.read() == state, 'MAINLINE_AGENT_BINDING_CHANGED')
            return True

        def photo_route_health(self):
            # Anonymous probe, no storage read: the route answers a query-string request with its own 404 code.
            status, raw = self.https('GET', '/api/store-product-photos/00000000-0000-4000-8000-000000000000/' + '0'*64 + '.jpg?probe=1', limit=65536)
            require(status == 404 and json.loads(raw).get('code') == 'PRODUCT_PHOTO_NOT_FOUND', 'PHOTOS_FIX_PHOTO_ROUTE_NOT_LIVE')
            return True

        def customization_health(self):
            # Anonymous public reads only: the new API answers product detail with its customization field.
            status, raw = self.https('GET', '/api/products?limit=1')
            require(status == 200, 'MAINLINE_CATALOGUE_NOT_READY')
            items = json.loads(raw).get('items')
            require(type(items) is list and len(items) == 1 and type(items[0].get('id')) is str
                    and re.fullmatch('[a-f0-9-]{36}', items[0]['id']) is not None, 'MAINLINE_CATALOGUE_NOT_READY')
            status, raw = self.https('GET', '/api/products/' + items[0]['id'] + '/detail?variantLimit=1&reviewLimit=1')
            require(status == 200, 'MAINLINE_PRODUCT_DETAIL_NOT_READY')
            value = json.loads(raw)
            custom = value.get('customization', 'absent')
            require(custom is None or (type(custom) is dict and set(custom) == {'verified_by_store', 'processes', 'options'}
                    and type(custom['verified_by_store']) is bool), 'MAINLINE_CUSTOMIZATION_NOT_LIVE')
            return True

        def recommendation_health(self):
            # Anonymous feed performs only bounded snapshot writes. No publication, payment or user mutation.
            # This release: every author names its store or null (store presentation identities).
            status, raw = self.https('GET', '/api/content/feed?feed=recommend&limit=2')
            require(status == 200, 'MAINLINE_FEED_NOT_READY')
            value = json.loads(raw)
            require(type(value.get('items')) is list and len(value['items']) <= 2 and value.get('strategy') == 'rules-v1',
                    'MAINLINE_RECOMMENDATIONS_REGRESSED')
            for item in value['items']:
                rec = item.get('recommendation', {})
                require(type(rec.get('session_id')) is str and re.fullmatch('[a-f0-9-]{36}', rec['session_id']) is not None
                    and rec.get('tracking') is False, 'MAINLINE_TRACKING_INVALID')
                author = item.get('author')
                store = author.get('store_id', 'absent') if type(author) is dict else 'absent'
                require(store is None or (type(store) is str and re.fullmatch('[a-f0-9-]{36}', store) is not None), 'MAINLINE_AUTHOR_STORE_NOT_LIVE')
            return True

        def viewing_history_health(self):
            # Anonymous probe, no account or write: the new route is registered (flag on, table verified) and asks for sign-in.
            status, raw = self.https('GET', '/api/me/viewing-history?limit=1', limit=65536)
            require(status == 401, 'MAINLINE_VIEWING_HISTORY_NOT_LIVE')
            return True

        def https_cache(self, method, path):
            connection = self.health_module.LocalHTTPS('staging.fcztcx.com', timeout=15, context=ssl.create_default_context())
            try:
                connection.request(method, '/mobile-candidate/app-api'+path,
                    headers={'Host':'staging.fcztcx.com','Connection':'close','Accept-Encoding':'identity'})
                response = connection.getresponse()
                raw = response.read(65537)
                require(len(raw) <= 65536, 'MAINLINE_HTTP_LIMIT')
                return response.status, response.getheader('cache-control')
            finally:
                connection.close()

        def model_card_edge_health(self):
            # Anonymous probe, no account or image read: the edge now serves a model card under its model content's image
            # policy (private cache header; image byte budget and timeout), and the API asks for sign-in.
            for kind in ('content', 'card'):
                status, cache = self.https_cache('GET', '/api/ai/system-models/00000000-0000-4000-8000-000000000000/' + kind)
                require(status == 401 and cache == 'private, no-store', 'MAINLINE_MODEL_CARD_EDGE_NOT_LIVE')
            return True

        def maintain(self):
            self.lease(); self.verify_delivery()
            require(self.selected() == 'after' and self.health.verify_ready('after', True) is True, 'MAINLINE_RETENTION_RUNTIME_NOT_LIVE')
            complete = json.loads(C.read(self.folder/'complete.json', mode=0o400))
            require(complete == self.complete_record('after'), 'MAINLINE_RETENTION_SWITCH_UNCONFIRMED')
            require(all(not (self.folder/(n+'.json')).exists() and not (self.folder/(n+'.json')).is_symlink()
                for n in ('failure', 'recovered-old', 'recovery-required')), 'MAINLINE_RETENTION_SWITCH_FAILED')
            RETENTION.verify(self, enabled=True)
            return dict(status='account-erasure-retention-complete', retentionDays=30, viewingHistoryRetentionDays=90, **DATABASE.prune(self))

        def complete_record(self, key):
            # Recovery reopens the old API with any committed additive schema retained.
            # This record does not assert that a database rollback occurred.
            return dict(runtime=key, manifestSha256=manifest if key == 'after' else D.PARENT, servicesHealthy=True,
                admissionOpen=True, managementDomainFixLive=True, managementConsoleUxLive=True, mainlineLive=True,
                mainlineWebLive=True, mainlineAiLive=True, compositionLive=True, photosFixLive=True, creationReviewLive=True,
                creationReview3Live=True, creationReview4Live=True, creationReview5Live=True, creationReview6Live=True,
                creationReview7Live=True, creationReview8Live=True, creationReview9Live=True, creationReview10Live=True,
                creationReview12Live=True, creationReview13Live=True, creationReview14Live=True, creationReview15Live=True,
                creationReview16Live=True, creationReview17Live=True, creationReview18Live=True, creationReview19Live=True, creationReview20Live=True, accountErasureApiLive=(key == 'after'), viewingHistoryLive=True,
                retentionOwner='account-erasure' if key == 'after' else 'creation-review20',
                schemaChanges=1 if key == 'after' else None, additiveSchemaMayRemain=True,
                publicErasureAdmissionEnabled=False, erasureWorkerStarted=False,
                automaticDatabaseRestore=False, mobileBuilds=0, paymentTested=False)

        def reopen(self, key):
            self.guard('finish')
            require(self.selected() == key and self.health.verify_ready(key, False) is True)
            require(self.web_health(key) is True)
            require(self.live_review() == self.intent['review'])
            ERASURE.verify_closed(self, required=(key == 'after'))
            if key == 'after':
                self.checkout_health()
                self.material_health()
                self.agent_health()
                require(DATABASE.status(self) is True, 'MAINLINE_RECOMMENDATION_SCHEMA_REQUIRED')
                require(DATABASE.viewing_status(self) is True, 'MAINLINE_VIEWING_HISTORY_REQUIRED')
                self.native = NATIVE.verify(self)
            if key == 'after': ERASURE.api_health(self)
            gate = self.gates[key]
            C.write_new(gate.DIRECTORY/'open.json', gate.RECORD, 0o444)
            require(self.health.verify_ready(key, True) is True)
            if key == 'after':
                self.checkout_health()
                self.material_edge_health()
                self.recommendation_health()
                self.management_domain_health()
                self.mainline_route_health()
                self.customization_health()
                self.photo_route_health()
                self.viewing_history_health()
                self.native.update(NATIVE.route_health(self))
                self.model_card_edge_health()
                RETENTION.take_over(self)
                self.record('retention-initial', DATABASE.prune(self))
            else:
                RETENTION.restore_previous(self)
            self.record('complete' if key == 'after' else 'recovered-old', self.complete_record(key))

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
            RETENTION.disable_own(self)
            self.close_gates()
            self.stop_if_needed()
            self.select(reverse=True)
            self.start('before')
            self.reopen('before')

        def safe_stop(self):
            self.cleanup_mode = True
            try: RETENTION.disable_own(self)
            finally:
                self.close_gates()
                self.stop_if_needed()
            self.record('recovery-required', dict(admissionOpen=False, automaticRetry=False,
                volumesRemoved=False, databasesRestored=False))

        def apply(self):
            self.check()
            self.intent = dict(scope=plan, started=self.window.clock(), review=self.live_review(),
                progressSha256=D.sha(self.initial_raw), state=self.reader.read(), expiredUnpayablePaymentsTolerated=self.stale_payments)
            self.folder.mkdir(mode=0o700)
            C.fsync_directory(self.folder.parent)
            self.record('intent', self.intent)
            stop_claimed = False
            phase = 'close-and-check-idle'
            try:
                print(json.dumps(dict(status='mainline-switch-progress', phase=phase)), flush=True)
                self.guard()
                self.close_gates()
                require(self.health.verify_ready('before', False) is True)
                self.live_database()
                require(self.live_review() == self.intent['review'])
                self.verify_startup_tls()
                phase = 'backup-and-restore-rehearsal'
                print(json.dumps(dict(status='mainline-switch-progress', phase=phase)), flush=True)
                erasure = ERASURE.install(self)
                phase = 'native-auth'
                print(json.dumps(dict(status='mainline-switch-progress', phase=phase)), flush=True)
                native = NATIVE.prepare(self)
                RETENTION.install_own(self)
                self.live_database()
                phase = 'stop-and-select'
                print(json.dumps(dict(status='mainline-switch-progress', phase=phase)), flush=True)
                self.record('stop-claim', dict(units=list(self.units.UNITS)))
                stop_claimed = True
                self.systemctl('stop', *self.units.UNITS, timeout=630)
                self.stopped()
                self.select()
                phase = 'start-new'
                print(json.dumps(dict(status='mainline-switch-progress', phase=phase)), flush=True)
                self.start('after')
                phase = 'verify-and-open'
                self.reopen('after')
                return dict(status='account-erasure-service-live-closed', image=D.IMAGE, previousImage=D.OLD_IMAGE, agentImage=D.AGENT_IMAGE,
                    previousAgentImage=D.OLD_AGENT_IMAGE, imageChanged=True, admissionOpen=True, imageSourceCommit=D.IMAGE_SOURCE,
                    checkoutContract='commerce-checkout-v2', webChanged=False, previousServedWebManifestSha256=D.OLD_WEB,
                    servedWebManifestSha256=plan['afterWeb'], managementDomainFixLive=True, mainlineLive=True, receiptRouteLive=True,
                    customizationLive=True, manufacturingBoundary=True, designZones=True, storeZoneEditor=True, storeProductPhotos=True,
                    edgePhotoMediaRoute=True, creationFix=True, placedDesignReview=True, artworkStyleByProcess=True, darkMotifOnWhite=True,
                    darkSubjectNotCut=True, motifRedrawnOnce=True, standardLabel=True, distinctThreads=True, compositionOffLoop=True,
                    fastThreads=True, aiWorkerNotGating=True, passCausesLogged=True, designerPosition=True, reviewBeforeRender=True,
                    lightCentredLabel=True, interruptedTasksFailed=True, designerSizeLimits=True, unlicensedCharactersDeclined=True,
                    modelCards=True, cardThumbnails=True, designStyles=True, deviationDelivery=True, userColoursKept=True,
                    typesetText=True, designDirections=True, viewingHistory=True, multiCategoryProcesses=True, inkSeparation=True,
                    presentationStores=True, edgeModelCardImagePolicy=True, edgeRoutesChanged=False,
                    orderListBuckets=True, variantNames=True, avatarMaterials=True, storeBackOffice=True, afterSaleReasonFilter=True, platformBackOffice=True,
                    storePasswordSignIn=True, platformOneTimeCodeKept=True, mobileNativeAuth=True, edgeClientAddress=True,
                    phoneDisplayProtected=True, authRetentionLifecycle=True, nativeAuthConfigurationChanged=False, pluginChanged=False,
                    mobileAuthInstalledNow=native['installedNow'], realmReconciled=self.native['realmReconciled'], nativeAvailability=self.native['availability'],
                    agentChanged=False, recommendationVersion='rules-v1',
                    retentionTimer=RETENTION.NAME+'.timer', schemaChanges=1, accountErasure=erasure,
                    publicErasureAdmissionEnabled=False, erasureWorkerStarted=False, legalPublished=False, mobileBuilds=0, paymentTested=False)
            except BaseException as error:
                failure = dict(phase=phase, code=code(error), automaticRetry=False)
                print(json.dumps(dict(status='mainline-switch-recovering', **failure)), flush=True)
                try:
                    self.close_gates()
                    self.record('failure', failure)
                    if stop_claimed: self.restore_old()
                    else:
                        RETENTION.disable_own(self)
                        self.reopen('before')
                    # Additive erasure schema stays installed on API rollback; no account deletion was enabled.
                    return dict(status='mainline-restored-old', admissionOpen=True, failure=failure,
                        additiveSchemaMayRemain=True, publicErasureAdmissionEnabled=False, erasureWorkerStarted=False,
                        mobileAuthClaimed=(self.folder/'mobile-auth-install-claim.json').exists(),
                        mobileAuthVerified=(self.folder/'mobile-auth-verified.json').exists(),
                        automaticDatabaseRestore=False, mobileBuilds=0, paymentTested=False)
                except BaseException as recovery:
                    print(json.dumps(dict(status='mainline-recovery-failed', code=code(recovery))), flush=True)
                    self.safe_stop()
                    raise
    return Host
