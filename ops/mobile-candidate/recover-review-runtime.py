"""One fixed real review renewal, followed by a same-image staging restart.

Only the immutable installed delivery may execute. Uses the existing deployment
lease and supervisor transition primitives; no migration, database restore,
quota reset, receipt rewrite, login registration, or payment command is invoked.
"""
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import socket
import sys

BASE = Path('/srv/ido-mobile-candidate-v1')
DELIVERY = BASE / 'review-recovery-20260912-v2'
PREVIOUS_DELIVERY_PIN = 'bb8ed62f94c55dfc476202c53a8fb7e2aca1b7cdb58a67f4319484dcb8f694c4'
IDENTITY = BASE / 'identity-alipay-maintenance-20260911-v3'
IDENTITY_PIN = 'e05e05e36b3521583d35c2f80a22e645308b540ee5b8c4f6e6c9640ec5031022'
FIELD = 'reviewAcceptanceRenewal'
IDENTITY_FIELD = 'identityAlipayMaintenance'
FILES = ('recover-review-runtime.py', 'derive-review-renewal-runtime.py')
NEW_MANIFEST = '02bca2304040546906373e6e9dbe0e276a06017934975ebc1580c7b0cd1a04b5'
NEW_INSTALLER = '30c01bf077d4d2bf4f0c693aacde6d75b2f9cce9884554b747ffba88c4cf3343'


def require(ok, code='REVIEW_RECOVERY_REFUSED'):
    if not ok:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def import_public(path):
    spec = importlib.util.spec_from_file_location(path.stem.replace('-', '_'), path)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


def preserved(value):
    return {key: item for key, item in value.items() if key not in (FIELD, 'revision')}


def review_identity(scope, probe):
    require(re.fullmatch('[a-f0-9]{64}', scope))
    return sha(json.dumps({'scopeHash': scope, 'probeId': probe}, separators=(',', ':')).encode())


def validate_snapshot(value, after=False):
    require(value['maxCalls'] == 18 and value['oldAccepted'] is True, 'REVIEW_BUDGET_OR_PRIOR_PROOF_CHANGED')
    require(value['otherCount'] == 4 and value['count'] in (4, 5), 'REVIEW_UNEXPECTED_CONSUMPTION')
    require(value['newState'] in (None, 'completed'), 'REVIEW_UNKNOWN_RESULT_REQUIRES_RECONCILIATION')
    if value['newState'] is None:
        require(value['count'] == 4 and not after, 'REVIEW_NEW_PROOF_REQUIRED')
    else:
        require(value['count'] == 5 and value['newAllowed'] is True and value['newFresh'] is True,
                'REVIEW_NEW_PROOF_NOT_FRESH_ALLOW')
    for key in ('historySha256', 'budgetsSha256'):
        require(re.fullmatch('[a-f0-9]{64}', value[key]))


def validate_preservation(before, after):
    validate_snapshot(before)
    validate_snapshot(after, after=True)
    require(all(before[k] == after[k] for k in ('historySha256', 'budgetsSha256', 'otherCount', 'maxCalls')),
            'REVIEW_HISTORICAL_AUDIT_CHANGED')
    require(after['count'] - before['count'] == (1 if before['newState'] is None else 0),
            'REVIEW_ADDITIONAL_CALL_LIMIT')


class Recovery:
    def __init__(self, pin):
        require(sys.platform == 'linux' and os.geteuid() == 0
                and socket.gethostname().split('.')[0] == 'ido-staging-app-01'
                and Path(__file__).absolute() == DELIVERY / FILES[0], 'REVIEW_INSTALLED_TARGET_REQUIRED')
        # Root-controlled parent is checked before any imported code executes.
        import stat
        for path in (IDENTITY, *IDENTITY.parents):
            info = path.lstat()
            require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022)
        source = IDENTITY / 'ops/mobile-candidate/identity-server-maintenance.py'
        for path in (source.parent, source.parent.parent):
            info = path.lstat()
            require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022)
        raw = source.read_bytes()
        descriptor_raw = (IDENTITY / 'delivery.json').read_bytes()
        require(sha(descriptor_raw) == IDENTITY_PIN)
        spec = json.loads(descriptor_raw)['files']['ops/mobile-candidate/identity-server-maintenance.py']
        require(spec == {'bytes': len(raw), 'sha256': sha(raw)})
        self.m = import_public(source)
        self.i, self.control, self.ctx = self.m.load(IDENTITY_PIN)
        self.C = self.ctx.C
        public = self.control.public
        descriptor = json.loads(public(DELIVERY / 'delivery.json', pin))
        require(set(descriptor) == {'format', 'files'} and descriptor['format'] == 'ido-review-recovery-v1'
                and set(descriptor['files']) == set(FILES))
        for name, item in descriptor['files'].items():
            require(len(public(DELIVERY / name, item['sha256'])) == item['bytes'])
        self.derivation = import_public(DELIVERY / FILES[1])
        self.before, self.after = Path(self.derivation.BEFORE), Path(self.derivation.AFTER)
        generated = self.derivation.derive(lambda name: public(self.before / name))
        require(sha(generated['ai-deployment-manifest.json']) == NEW_MANIFEST
                and sha(generated['deploy.py']) == NEW_INSTALLER)
        for name, content in generated.items():
            require(public(self.after / name) == content, 'REVIEW_RUNTIME_DERIVATION_MISMATCH')
        self.R = self.ctx.R
        self.R.BEFORE, self.R.AFTER = self.before, self.after
        self.R.SOURCE_SCHEMA = self.R.TARGET_SCHEMA = self.derivation.SCHEMA
        self.d, self.previous = self.ctx.n, self.ctx.following
        self.n, self.following = self.R.load_runtime(self.after, NEW_MANIFEST, NEW_INSTALLER)
        self.old, self.live = self.d.live_source()
        require(self.old.pin() == self.i.AUTHORITY)
        self.pin, self.progress = pin, None
        self.parent, self.entry = None, None

    def acquire(self):
        self.progress = self.C.Progress(self.control.ROOT_PIN)
        self.parent = copy.deepcopy(preserved(self.progress.value))
        self.entry = copy.deepcopy(self.progress.value.get(FIELD))
        identity = self.parent.get(IDENTITY_FIELD, {})
        require(identity.get('deliverySha256') == IDENTITY_PIN and identity.get('identityPreserved') is True
                and identity.get('backupVerified') is True and identity.get('gateOwned') is True
                and identity.get('originalAdmissionOpen') is True, 'REVIEW_IDENTITY_RECOVERY_INCOMPLETE')
        management = identity.get('management', {})
        require(all(management.get(key) is True for key in ('adminRevoked', 'clientRegistered', 'clientSafe',
                'newAdminTokensRejected', 'oldAdminTokenRejected')), 'REVIEW_IDENTITY_REVOKE_REQUIRED')
        require(identity.get('parentSha256') == self.C.sha(self.C.canonical(self.m.history(self.parent))),
                'REVIEW_PARENT_AUDIT_CHANGED')
        self.control.check_progress(self.ctx, self.progress)
        if self.entry is None:
            require(self.progress.value['revision'] == 138 and identity['status'] == 'handoff-required',
                    'REVIEW_INITIAL_REVISION_CHANGED')
        else:
            require(self.entry.get('deliverySha256') in (self.pin, PREVIOUS_DELIVERY_PIN) and self.entry.get('manifestSha256') == NEW_MANIFEST
                    and self.entry.get('parentSha256') == self.C.sha(self.C.canonical(self.parent)), 'REVIEW_RESUME_BINDING')
            if self.entry['deliverySha256'] == PREVIOUS_DELIVERY_PIN:
                require(self.entry.get('stage') == 'forward-recovery-required'
                        and self.entry.get('receipt', {}).get('decision') == 'allow', 'REVIEW_PRIOR_RECOVERY_REQUIRED')
        self.assert_lease()

    def assert_lease(self):
        import fcntl
        require(self.progress.fd is not None)
        fcntl.flock(self.progress.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        before, actual = os.fstat(self.progress.fd), (self.C.PRIVATE / 'lock').lstat()
        require(before.st_ino == actual.st_ino and before.st_dev == actual.st_dev)
        current = json.loads(self.C.read(self.progress.path, mode=0o600))
        require(current == self.progress.value and preserved(current) == self.parent, 'REVIEW_DEPLOYMENT_CHANGED')
        self.R.verify_units(self.d, self.n, self.old, self.i.AUTHORITY)

    def state(self):
        return self.R.read_state(self.C, self.i.AUTHORITY, self.previous, self.following)

    def update(self, stage, **fields):
        self.assert_lease()
        self.entry = {**(self.entry or {}), 'deliverySha256': self.pin, 'manifestSha256': NEW_MANIFEST,
                      'parentSha256': self.C.sha(self.C.canonical(self.parent)), 'stage': stage, **fields}
        self.progress.set(self.progress.value['phase'], **{FIELD: self.entry})

    def closed_stopped(self):
        self.assert_lease()
        for folder in (self.before, self.after):
            require(not self.C.module(folder / 'runtime/linux-admission.py').verify(), 'REVIEW_ADMISSION_OPEN')
        self.R.stopped(self.state()[0])
        self.ctx.A.active_units_stopped(self.old, self.d)
        identity = self.parent[IDENTITY_FIELD]
        require(not self.C.docker(['container', 'ls', '-aq', '--filter',
                'label=io.ido.identity-maintenance=' + identity['run']]).strip(), 'REVIEW_IDENTITY_HELPER_EXISTS')
        require(not self.C.docker(['container', 'ls', '-aq', '--filter',
                'volume=' + identity['identityVolume']]).strip(), 'REVIEW_IDENTITY_DATABASE_IN_USE')

    def snapshot(self, maintenance):
        original = self.parent['review']
        scope, prior = original['scopeHash'], original['acceptanceId']
        fresh = review_identity(scope, self.derivation.NEW_PROBE)
        require(prior == review_identity(scope, self.derivation.OLD_PROBE))
        sql = f"""BEGIN READ ONLY;
SET LOCAL statement_timeout='10s';
SELECT json_build_object(
 'maxCalls',(SELECT max_calls FROM ai_agent_safety_budgets WHERE scope_hash='{scope}'),
 'count',(SELECT count(*) FROM ai_agent_safety_reviews WHERE scope_hash='{scope}'),
 'otherCount',(SELECT count(*) FROM ai_agent_safety_reviews WHERE scope_hash='{scope}' AND data_id<>'{fresh}'),
 'oldAccepted',EXISTS(SELECT 1 FROM ai_agent_safety_reviews WHERE data_id='{prior}' AND scope_hash='{scope}' AND state='completed' AND purpose='probe' AND decision='allow'),
 'newState',(SELECT state FROM ai_agent_safety_reviews WHERE data_id='{fresh}'),
 'newAllowed',EXISTS(SELECT 1 FROM ai_agent_safety_reviews WHERE data_id='{fresh}' AND scope_hash='{scope}' AND state='completed' AND purpose='probe' AND decision='allow'),
 'newFresh',EXISTS(SELECT 1 FROM ai_agent_safety_reviews WHERE data_id='{fresh}' AND completed_at>clock_timestamp()-interval '24 hours' AND completed_at<=clock_timestamp()),
 'historySha256',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(r) ORDER BY data_id),'[]'::jsonb)::text,'UTF8')),'hex') FROM ai_agent_safety_reviews r WHERE data_id<>'{fresh}'),
 'budgetsSha256',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(b) ORDER BY scope_hash),'[]'::jsonb)::text,'UTF8')),'hex') FROM ai_agent_safety_budgets b));
ROLLBACK;"""
        cid = maintenance.verify('primary')['Id']
        raw = self.C.docker(['exec', '-i', cid, 'psql', '-X', '--no-password', '-U', 'postgres',
            '-d', self.C.DATABASE, '-qAt', '-v', 'ON_ERROR_STOP=1'], sql.encode(), timeout=15)
        require(len(raw) < 8192)
        return json.loads(raw)

    def renew(self, check_only=False):
        self.closed_stopped()
        # Reuse the pinned maintenance lifecycle, but bind image constants to the
        # exact current template (historical deployment constants are older).
        db = self.C.module(self.after / 'operations/deployment-database.py')
        template = json.loads(self.C.read(self.after / 'runtime/linux-runtime-template.json'))
        db.C.API = template['compose']['services']['api']['image']
        db.C.POSTGRES = template['compose']['services']['app-db']['image']
        secret = self.n.C.credentials()
        maintenance = db.Maintenance(self.following, secret, self.progress)
        try:
            maintenance.start('primary')
            before = self.snapshot(maintenance)
            validate_snapshot(before)
            if self.entry and self.entry.get('before'):
                baseline = self.entry['before']
                require(all(before[k] == baseline[k] for k in ('historySha256', 'budgetsSha256', 'otherCount', 'maxCalls')))
            if check_only:
                return {'status': 'review-recovery-preflight-passed', 'observation': before, 'moderationPosts': 0}
            self.update('fixed-probe-intent', before=(self.entry or {}).get('before', before))
            if before['newState'] == 'completed':
                # Successful v1 probe is retained verbatim. Do not invoke the
                # probe helper or provider again while completing the restart.
                receipt = self.entry.get('receipt', {})
            else:
                receipt = maintenance.operator('primary', 'api-review-probe', 'probe')
            require(receipt.get('status') == 'ai-server-review-accepted' and receipt.get('modelCalls') == 0
                    and receipt.get('moderationPosts') in (0, 1)
                    and receipt.get('scopeHash') == self.parent['review']['scopeHash']
                    and receipt.get('acceptanceId') == review_identity(self.parent['review']['scopeHash'], self.derivation.NEW_PROBE),
                    'REVIEW_PROBE_FAILED')
            after = self.snapshot(maintenance)
            validate_preservation(before, after)
            self.update('fresh-proof-verified', receipt=receipt, after=after)
        finally:
            try:
                maintenance.stop_all()
            finally:
                secret.close()
        self.closed_stopped()

    def transition(self):
        self.closed_stopped()
        if self.state()[1] == self.after:
            return
        # Fork only after maintenance and credential objects are closed. Child
        # inherits the global lease while the original supervisor journal provides
        # its own independent atomic transition lock.
        pid = os.fork()
        if pid == 0:
            try:
                import pwd
                account = pwd.getpwnam('ecs-user')
                os.initgroups(account.pw_name, account.pw_gid)
                os.setgid(account.pw_gid)
                os.setuid(account.pw_uid)
                self.R.transition(self.C, self.i.AUTHORITY, True)
            except BaseException:
                os._exit(1)
            os._exit(0)
        _, status = os.waitpid(pid, 0)
        require(os.waitstatus_to_exitcode(status) == 0 and self.state()[1] == self.after, 'REVIEW_TRANSITION_FAILED')

    def ready(self, opened):
        self.ctx.A.ready(self.R, self.n, self.old, self.live, self.following, self.i.AUTHORITY, opened=opened)
        current = self.state()[0]
        require(current['runtimeTemplateSha256'] == self.following['newTemplateSha256'], 'REVIEW_READY_TEMPLATE_MISMATCH')
        # The v3 quota validator derives its schema from the verified manifest.
        # Bind its target to this same-schema successor; retain the original
        # read-only SQL, schema check, grant hash and every consumption predicate.
        quota_ctx = copy.copy(self.ctx)
        quota_ctx.following = self.following
        self.control.quota(quota_ctx, current)

    def apply(self):
        current, folder = self.state()
        if folder == self.after and current['status'] == 'ready':
            require(self.entry and self.entry.get('receipt'), 'REVIEW_READY_WITHOUT_PROOF')
            if self.C.module(self.after / 'runtime/linux-admission.py').verify():
                self.ready(True)
                return {'status': 'review-runtime-recovered', 'runtimeRestored': True,
                        'receipt': self.entry['receipt'], 'paymentCalls': 0, 'modelCalls': 0}
        else:
            self.renew()
            self.update('runtime-transition-intent')
            self.transition()
            self.R.set_units(self.C, self.d, self.n, self.old, self.i.AUTHORITY, True)
            self.update('service-start-intent')
            self.old.reset_failed_owned()
            self.old.systemctl('start', self.n.MAIN, timeout=630)
        self.ready(False)
        self.update('runtime-ready-closed')
        self.R.open_admission(self.C, self.after)
        self.ready(True)
        self.update('opened', runtimeRestored=True, identityMaintenanceRecovered=True)
        return {'status': 'review-runtime-recovered', 'runtimeRestored': True,
                'newTemplateSha256': self.following['newTemplateSha256'], 'receipt': self.entry['receipt'],
                'paymentCalls': 0, 'modelCalls': 0}

    def hold_closed(self):
        # Never roll back into the expired old proof or restore a business DB.
        # On an interrupted start, stop only the bound shared lifecycle and keep
        # its durable forward-recovery record available for the next invocation.
        for folder in (self.before, self.after):
            self.R.close_admission(self.C, folder)
        self.old.stop_owned()
        self.closed_stopped()
        self.update('forward-recovery-required', runtimeRestored=False)


def main():
    require(len(sys.argv) == 4 and sys.argv[1] in ('--check', '--apply')
            and sys.argv[2] == '--delivery-sha256' and re.fullmatch('[a-f0-9]{64}', sys.argv[3]))
    operation = Recovery(sys.argv[3])
    try:
        operation.acquire()
        result = operation.renew(check_only=True) if sys.argv[1] == '--check' else operation.apply()
        print(json.dumps(result), flush=True)
    except Exception:
        if sys.argv[1] == '--apply' and operation.entry is not None:
            operation.hold_closed()
        raise
    finally:
        if operation.progress is not None:
            operation.progress.close()


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        code = str(error)
        print(json.dumps({'status': 'review-recovery-stopped',
            'code': code if re.fullmatch('[A-Z][A-Z0-9_]{1,100}', code) else 'REVIEW_OPERATION_FAILED',
            'errorType': type(error).__name__}), flush=True)
        sys.exit(1)
