"""Current-runtime identity maintenance: --check, --apply, --recover.

Uses the installed v3 control chain's one deployment lease and progress record.
Does not invoke that chain's migrations, switch, rollback or restore methods.
An immutable public delivery and its SHA are required for every invocation.
"""
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import socket
import stat
import sys

DELIVERY = Path('/srv/ido-mobile-candidate-v1/identity-alipay-maintenance-20260911-v3')
PREVIOUS_DELIVERY = Path('/srv/ido-mobile-candidate-v1/identity-alipay-maintenance-20260911-v2')
PREVIOUS_PIN = '4619db1a61edfe948a75a0eb07c82c03684a5ae8efd8715cf64844b5e046d6b5'
FIELD = 'identityAlipayMaintenance'
FILES = (
    'ops/mobile-candidate/identity-server-maintenance.py',
    'ops/mobile-candidate/identity-private-resources.py',
    'ops/mobile-candidate/identity-database-audit.py',
    'ops/mobile-candidate/identity-maintenance-flow.py',
    'ops/mobile-candidate/inspect-alipay-maintenance-runtime.py',
    'ops/mobile-candidate/identity-backup-cipher.mjs',
    'ops/mobile-candidate/identity-postgres-start.sh',
    'ops/mobile-candidate/keycloak-maintenance-start.sh',
    'ops/mobile-candidate/keycloak-private-server-start.sh',
    'ops/mobile-candidate/keycloak-private-registration.mjs',
    'apps/mobile/spikes/alipay-app-sdk/registration/oidcRegistration.cjs',
    'apps/mobile/spikes/alipay-app-sdk/configuration.cjs',
)


def require(value):
    if not value: raise ValueError('IDENTITY_SERVER_CHECK_FAILED')


def safe_read(path, limit=262144):
    for folder in (path.parent, *path.parent.parents):
        info = folder.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022)
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as stream:
        info = os.fstat(stream.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_nlink == 1 and not info.st_mode & 0o022 and 0 < info.st_size <= limit)
        raw = stream.read(limit + 1)
        identity = lambda s: (s.st_dev, s.st_ino, s.st_size, s.st_mode, s.st_mtime_ns, s.st_ctime_ns)
        require(len(raw) == info.st_size and identity(info) == identity(os.fstat(stream.fileno())) == identity(path.lstat()))
        return raw


def module(path, raw=None):
    result = importlib.util.module_from_spec(importlib.util.spec_from_file_location(path.stem.replace('-', '_'), path))
    exec(compile(safe_read(path) if raw is None else raw, str(path), 'exec'), result.__dict__)
    return result


def load(pin):
    require(sys.platform == 'linux' and os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
    require(Path(__file__).absolute() == DELIVERY / FILES[0] and re.fullmatch('[a-f0-9]{64}', pin))
    descriptor_raw = safe_read(DELIVERY / 'delivery.json')
    require(hashlib.sha256(descriptor_raw).hexdigest() == pin)
    descriptor = json.loads(descriptor_raw)
    require(set(descriptor) == {'format', 'files'} and descriptor['format'] == 'ido-identity-maintenance-v1' and set(descriptor['files']) == set(FILES))
    entries = list(DELIVERY.rglob('*'))
    require(all(not p.is_symlink() for p in entries))
    require({str(p.relative_to(DELIVERY)) for p in entries if p.is_file()} == set(FILES) | {'delivery.json'})
    for name, spec in descriptor['files'].items():
        raw = safe_read(DELIVERY / name)
        require(spec == {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()})
    inspector = module(DELIVERY / FILES[4])
    control = module(inspector.CONTROL / 'switch-try-on-runtime.py', inspector.trusted(inspector.CONTROL / 'switch-try-on-runtime.py', inspector.CONTROL_SHA))
    ctx = control.load(inspector.DELIVERY_SHA)
    ctx.C.target(root=True)
    return inspector, control, ctx


def history(value):
    return {key: item for key, item in value.items() if key not in (FIELD, 'revision')}


class HostAdapter:
    def __init__(self, inspector, control, ctx, pin, progress):
        self.inspector, self.control, self.ctx, self.C = inspector, control, ctx, ctx.C
        self.pin, self.progress, self.delivery = pin, progress, DELIVERY
        self.old, self.live = ctx.d.live_source()
        self.parent = copy.deepcopy(history(progress.value))
        self.record = copy.deepcopy(progress.value.get(FIELD))
        self.audit = module(DELIVERY / FILES[2])
        self.secret = None
        self.private = None

    def assert_owned_lease(self):
        require(self.progress.fd is not None)
        import fcntl
        fcntl.flock(self.progress.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        before, actual = os.fstat(self.progress.fd), (self.C.PRIVATE / 'lock').lstat()
        require(before.st_ino == actual.st_ino and before.st_dev == actual.st_dev and before.st_nlink == 1
            and stat.S_ISREG(actual.st_mode) and actual.st_uid == 0 and stat.S_IMODE(actual.st_mode) == 0o600)
        current = json.loads(self.C.read(self.progress.path, mode=0o600))
        require(current == self.progress.value and history(current) == self.parent)

    def assert_lease_and_binding(self, entry=None):
        self.assert_owned_lease()
        require(self.old.pin() == self.inspector.AUTHORITY and self.ctx.n.verify_units(self.old, self.inspector.AUTHORITY))
        self.control.check_progress(self.ctx, self.progress)
        current, folder = self.control.state(self.ctx, self.inspector.AUTHORITY)
        require(folder == self.inspector.RUNTIME and current['runtimeTemplateSha256'] == self.inspector.TEMPLATE)
        if self.record:
            require(self.record['deliverySha256'] == self.pin and self.record['manifestSha256'] == self.inspector.MANIFEST_SHA
                and self.record['parentSha256'] == self.C.sha(self.C.canonical(self.parent)))
        return current

    def mutate(self, stage, **fields):
        self.assert_lease_and_binding()
        require(isinstance(self.record, dict))
        self.record = {**self.record, **fields, 'stage': stage}
        self.progress.set(self.progress.value['phase'], **{FIELD: self.record})

    def inspect_entry(self):
        current = self.assert_lease_and_binding()
        opened = self.control.admission(self.ctx, self.inspector.RUNTIME)
        require(current['status'] == 'ready' and current['pending'] is None)
        if self.record is None:
            self.record = {'run': secrets.token_hex(12), 'status': 'running', 'deliverySha256': self.pin,
                'manifestSha256': self.inspector.MANIFEST_SHA, 'parentSha256': self.C.sha(self.C.canonical(self.parent)),
                'originalAdmissionOpen': opened, 'identityVolume': current['resources']['volume']['identity-db'],
                'resources': {}, 'adminAttempted': False, 'stopAttempted': False}
            self.mutate('entry-recorded')
        else:
            require(self.record['status'] == 'running' and self.record['stage'] == 'entry-recorded')
        return {'admissionOpen': opened}

    def prepare_private(self):
        if self.private is None:
            self.private = module(DELIVERY / FILES[1]).PrivateResources(self, self.audit)
        if not self.private.private.exists():
            self.mutate('private-directory-create')
            self.private.private.mkdir(mode=0o700)
            self.C.fsync_directory(self.C.PRIVATE)
        self.C.directory(self.private.private)
        require(stat.S_IMODE(self.private.private.lstat().st_mode) == 0o700)

    def db_frame(self):
        self.assert_lease_and_binding()
        if self.secret is None: self.secret = self.ctx.R.runtime_credentials(self.C)
        return self.secret.frame('identity-db')

    def run_attached(self, identifier, frame, timeout):
        import subprocess
        self.assert_lease_and_binding()
        require(re.fullmatch('[a-f0-9]{64}', identifier))
        return subprocess.run(['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock',
            'container', 'start', '-a', '-i', identifier], input=frame, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, timeout=timeout, env=self.C.ENV)

    def verify_ready(self, opened):
        current = self.assert_lease_and_binding()
        require(current['status'] == 'ready' and current['pending'] is None)
        self.control.ready(self.ctx, self.old, self.live, self.inspector.AUTHORITY, self.inspector.RUNTIME, opened)
        self.control.quota(self.ctx, current)

    def verify_idle(self):
        current = self.assert_lease_and_binding()
        self.control.queue_idle(self.ctx, current, self.inspector.RUNTIME)
        cid = current['resources']['container']['app-db']
        self.ctx.grant.database_container(cid)
        result = self.C.docker(['exec', '-i', '--user', 'postgres', cid, 'psql', '-X', '--no-password',
            '-U', 'postgres', '-d', 'ido_mobile_candidate_' + self.inspector.ID, '-qAt', '-v', 'ON_ERROR_STOP=1'],
            self.audit.PAYMENT_IDLE_SQL.encode(), timeout=15)
        require(self.audit.payment_idle(json.loads(result)))

    def close_admission(self):
        self.mutate('close-admission-intent', gateOwned=True)
        self.ctx.R.close_admission(self.C, self.inspector.RUNTIME)
        self.mutate('admission-closed')

    def open_admission(self):
        require(self.record['originalAdmissionOpen'] and self.record.get('gateOwned'))
        self.mutate('open-admission-intent')
        self.ctx.R.open_admission(self.C, self.inspector.RUNTIME)

    def close_owned_admission_on_failure(self):
        if self.record and self.record.get('gateOwned'):
            self.mutate('failure-close-admission')
            self.ctx.R.close_admission(self.C, self.inspector.RUNTIME)

    def stop_current_runtime(self):
        require(not self.control.admission(self.ctx, self.inspector.RUNTIME))
        self.mutate('stop-current-runtime-intent', stopAttempted=True)
        self.old.stop_owned()

    def verify_all_stopped(self):
        current = self.assert_lease_and_binding()
        require(not self.control.admission(self.ctx, self.inspector.RUNTIME))
        self.ctx.R.stopped(current)
        self.ctx.A.active_units_stopped(self.old, self.ctx.d)

    def verify_identity_volume(self):
        self.verify_all_stopped()
        template = json.loads(self.C.read(self.inspector.RUNTIME / 'runtime/linux-runtime-template.json'))
        spec = template['volumes']['identity-db']
        require(spec['name'] == self.record['identityVolume'])
        self.C.module(self.inspector.RUNTIME / 'runtime/linux-docker.py').verify_volume(self.C.inspect('volume', spec['name']), spec)

    def start_identity_database(self):
        self.verify_identity_volume()
        self.prepare_private()
        self.private.start_database()

    def backup_and_verify_restore(self): self.private.backup()
    def register_and_revoke(self): return self.private.manage()
    def verify_original_identity_preserved(self): self.private.preserve()
    def stop_offline_resources(self):
        if self.private is not None: self.private.cleanup()

    def verify_no_offline_writers(self):
        self.assert_lease_and_binding()
        require(not self.C.docker(['container', 'ls', '-aq', '--filter', 'label=io.ido.identity-maintenance=' + self.record['run']]).strip())
        require(not self.C.docker(['container', 'ls', '-aq', '--filter', 'volume=' + self.record['identityVolume']]).strip())

    def start_current_runtime(self):
        self.verify_all_stopped()
        self.verify_no_offline_writers()
        if self.record.get('adminAttempted'):
            require(self.record.get('management', {}).get('adminRevoked') is True and self.record.get('identityPreserved') is True)
        self.mutate('start-current-runtime-intent')
        self.old.reset_failed_owned()
        self.old.systemctl('start', self.ctx.d.MAIN, timeout=630)

    def reconcile_registration_and_revocation(self):
        result = self.private.manage(reconcile=True)
        self.private.preserve()
        return result

    def recover_current_runtime_closed(self):
        current = self.assert_lease_and_binding()
        if current['status'] == 'ready':
            self.verify_ready(False)
            return
        self.stop_current_runtime()
        self.start_current_runtime()

    def recover(self):
        require(self.record is not None and self.record['status'] in ('running', 'handoff-required'))
        self.assert_lease_and_binding()
        if self.record.get('gateOwned'): self.close_owned_admission_on_failure()
        if not self.record.get('stopAttempted'):
            self.verify_ready(False if self.record.get('gateOwned') else self.record['originalAdmissionOpen'])
        else:
            # A delayed recovery may find that the current runtime already came
            # back. Drain it again before stopping; the earlier idle check is stale.
            if self.assert_lease_and_binding()['status'] == 'ready':
                self.verify_ready(False)
                self.verify_idle()
            self.stop_current_runtime()
            self.verify_all_stopped()
            self.prepare_private()
            # All resource intents were persisted before creation. A restarted
            # executor removes only matching owned instances, then reconciles.
            self.private.cleanup()
            if self.record.get('adminAttempted'):
                require(self.record.get('backupVerified') is True)
                self.private.start_database()
                self.private.restore_fixture()
                if not self.record.get('registrationAttempted', False):
                    # The v2 readiness failure occurred before any target-client
                    # HTTP mutation. Resume that first attempt, never an unknown create.
                    self.private.manage(resume_before_registration=True)
                    self.private.preserve()
                else:
                    self.reconcile_registration_and_revocation()
                self.private.cleanup()
            self.start_current_runtime()
            self.verify_ready(False)
        if self.record.get('gateOwned'):
            self.open_admission()
        self.verify_ready(self.record['originalAdmissionOpen'])
        self.mutate('recovery-complete', status='recovered')
        return {'status': 'current-runtime-recovered', 'clientRegistered': self.record.get('management', {}).get('clientRegistered', False), 'paymentAccepted': False}

    def close(self):
        if self.secret is not None: self.secret.close()

    def adopt_verified_recovery_delivery(self):
        """Exactly the failed v2 attempt; retain its sealed inputs and audit history."""
        self.assert_owned_lease()
        require(self.record is not None and self.record['status'] == 'handoff-required'
            and self.record['deliverySha256'] == PREVIOUS_PIN and self.record.get('backupVerified') is True)
        descriptor = safe_read(PREVIOUS_DELIVERY / 'delivery.json')
        require(hashlib.sha256(descriptor).hexdigest() == PREVIOUS_PIN)
        previous = json.loads(descriptor)
        require(set(previous['files']) == set(FILES))
        for name, spec in previous['files'].items():
            raw = safe_read(PREVIOUS_DELIVERY / name)
            require(spec == {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()})
        state = self.C.command(['/usr/bin/systemctl', 'show', 'ido-identity-alipay-maintenance-20260911-v2.service', '-p', 'ActiveState', '--value']).strip()
        require(state in (b'failed', b'inactive'))
        self.control.check_progress(self.ctx, self.progress)
        require(self.old.pin() == self.inspector.AUTHORITY and self.ctx.n.verify_units(self.old, self.inspector.AUTHORITY))
        self.record = {**self.record, 'previousDeliverySha256': PREVIOUS_PIN, 'deliverySha256': self.pin,
            'stage': 'verified-recovery-delivery-adopted'}
        self.progress.set(self.progress.value['phase'], **{FIELD: self.record})


def main():
    require(len(sys.argv) == 4 and sys.argv[1] in ('--check', '--apply', '--recover') and sys.argv[2] == '--delivery-sha256')
    inspector, control, ctx = load(sys.argv[3])
    if sys.argv[1] == '--check':
        # Deliberately no lock/journal construction or decrypted credential here.
        result = inspector.inspect()
        value = json.loads(ctx.C.read(ctx.C.PRIVATE / 'progress.json', mode=0o600))
        require(FIELD not in value)
        current, _ = control.state(ctx, inspector.AUTHORITY)
        audit = module(DELIVERY / FILES[2])
        cid = current['resources']['container']['app-db']
        ctx.grant.database_container(cid)
        raw = ctx.C.docker(['exec', '-i', '--user', 'postgres', cid, 'psql', '-X', '--no-password', '-U', 'postgres',
            '-d', 'ido_mobile_candidate_' + inspector.ID, '-qAt', '-v', 'ON_ERROR_STOP=1'], audit.PAYMENT_IDLE_SQL.encode(), timeout=15)
        require(audit.payment_idle(json.loads(raw)))
        identity = current['resources']['container']['identity-db']
        identity_query = "BEGIN READ ONLY; SELECT json_build_object('targetAbsent',not exists(SELECT 1 FROM client WHERE client_id='ido-alipay-spike-release' AND realm_id=(SELECT id FROM realm WHERE name='ido-candidate-" + inspector.ID + "')),'database',current_database(),'version',current_setting('server_version_num')); ROLLBACK;"
        identity_value = json.loads(ctx.C.docker(['exec', '-i', identity, 'psql', '-X', '--no-password', '-U', 'keycloak', '-d', 'keycloak', '-qAt', '-v', 'ON_ERROR_STOP=1'], identity_query.encode(), timeout=15))
        require(identity_value == {'targetAbsent': True, 'database': 'keycloak', 'version': '160015'})
        require(json.loads(ctx.C.read(ctx.C.PRIVATE / 'progress.json', mode=0o600)) == value and control.state(ctx, inspector.AUTHORITY)[0] == current)
        result.update(status='identity-server-preflight-passed', paymentIdle=True, targetClientAbsent=True,
            identityDatabaseCompatible=True, deliverySha256=sys.argv[3], maintenanceExecuted=False)
        print(json.dumps(result)); return
    progress = ctx.C.Progress(control.ROOT_PIN)
    host = HostAdapter(inspector, control, ctx, sys.argv[3], progress)
    try:
        if sys.argv[1] == '--recover':
            if host.record and host.record.get('deliverySha256') == PREVIOUS_PIN:
                host.adopt_verified_recovery_delivery()
            result = host.recover()
        else:
            require(host.record is None)  # An interrupted attempt MUST use --recover.
            flow = module(DELIVERY / FILES[3])
            result = flow.execute(host)
            host.mutate('complete', status='complete', result=result)
        print(json.dumps(result))
    except Exception as error:
        if host.record is not None:
            try:
                report = getattr(error, 'report', None)
                if isinstance(report, dict) and report.get('admissionRestored') is True and report.get('handoffRequired') is False:
                    host.mutate('failed-attempt-recovered', status='recovered', result=report)
                else:
                    host.close_owned_admission_on_failure()
                    host.mutate('handoff-required', status='handoff-required')
            except Exception:
                pass  # Always return failure; loss of lease forbids further mutation.
        raise
    finally:
        host.close()
        progress.close()


if __name__ == '__main__':
    try: main()
    except Exception as error:
        print(json.dumps({'status': 'identity-server-command-stopped', 'errorType': type(error).__name__, 'paymentAccepted': False}))
        sys.exit(1)
