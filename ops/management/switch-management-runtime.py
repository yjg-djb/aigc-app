"""Fixed 203 / 0121 -> management 0123 switch, with final dual backup.

Before commit, recover-before-upgrade may restart the proven 0121 baseline.
After commit, preserve the new database and recover forward; never erase audit
or user writes by automatically restoring an older database.
"""
import argparse
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import types

DELIVERY = Path('/srv/ido-mobile-candidate-v1/management-switch-20260913-v2')
PRIOR = Path('/srv/ido-mobile-candidate-v1/management-restart-control-20260913-v1/switch-restartable-baseline.py')
PRIOR_SHA = 'ed3164cc0262ca1a20b6e4d327bdf3bfdc807aa79054e8d3755d1338968eddfa'
PRIOR_DELIVERY = '3832b80020c7c9a8ca1b0fb193e3f82abf0cafacff9fabe21b2f31a0ee36a559'
SOURCE_PROGRESS = 'abdcc3ecdf036bc7fc3119dc1cda9cee9676a7347a0c6c20620aec6ebf24d718'
BEFORE = Path('/srv/ido-mobile-candidate-v1/management-restartable-20260913-v1')
AFTER = Path('/srv/ido-mobile-candidate-v1/management-20260913-v2')
MANIFEST = 'd814700ff464f393686a180b83a0bd6765cc3c3ee8230eef6f293a73909fb150'
INSTALLER = '24f0e324591576f8eebf5c5cab9b4ccedef35b4aa62e11e2703f360896a97c43'
FIELD = 'managementActivation'
FILES = {'switch-management-runtime.py', 'cutover-databases.py', 'backup-rehearsal.py', 'rehearse-restored-upgrade.py'}


def require(value, code='MANAGEMENT_SWITCH_REFUSED'):
    if not value:
        raise ValueError(code)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def history(value):
    return {key: item for key, item in value.items() if key not in (FIELD, 'phase', 'revision')}


def validate_progress(value, pin):
    entry = value.get(FIELD)
    if entry is None:
        require(value['revision'] == 203 and value['phase'] == 'opened' and sha(canonical(value)) == SOURCE_PROGRESS,
                'MANAGEMENT_SOURCE_PROGRESS_CHANGED')
    else:
        require(entry['deliverySha256'] == pin and entry['sourceProgressSha256'] == SOURCE_PROGRESS
                and entry['parentSha256'] == sha(canonical(history(value))), 'MANAGEMENT_RESUME_CONFLICT')


def assert_start_not_attempted(entry):
    require(not any(e['stage'] == 'start-intent' for e in entry.get('events', [])), 'MANAGEMENT_USE_FINISH_AFTER_START')
    require(entry.get('stage') != 'prior-restored', 'MANAGEMENT_NEW_PLAN_REQUIRED_AFTER_RECOVERY')


def assert_backward_recovery(schema_state):
    require(schema_state == 'pending', 'MANAGEMENT_UPGRADED_DATABASE_FORWARD_RECOVERY_ONLY')


def public(path):
    for parent in (path.parent, *path.parent.parents):
        st = parent.lstat()
        require(stat.S_ISDIR(st.st_mode) and st.st_uid == 0 and not st.st_mode & 0o022)
    st = path.lstat()
    require(stat.S_ISREG(st.st_mode) and st.st_uid == 0 and st.st_nlink == 1 and not st.st_mode & 0o022 and st.st_size < 4 * 1024 * 1024)
    return path.read_bytes()


def load(path, raw):
    module = types.ModuleType('management_switch_' + path.stem.replace('-', '_'))
    module.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), module.__dict__)
    return module


def operator(pin):
    old_source = public(PRIOR)
    require(sha(old_source) == PRIOR_SHA)
    prior = load(PRIOR, old_source).operator(PRIOR_DELIVERY)
    raw = public(DELIVERY / 'delivery.json')
    require(sha(raw) == pin)
    descriptor = json.loads(raw)
    require(descriptor['format'] == 'ido-management-switch-v1' and set(descriptor['files']) == FILES)
    modules = {}
    for name, spec in descriptor['files'].items():
        source = public(DELIVERY / name)
        require(spec == {'bytes': len(source), 'sha256': sha(source)})
        if name != 'switch-management-runtime.py':
            modules[name] = load(DELIVERY / name, source)

    class Switch(type(prior)):
        def __init__(self):
            self.__dict__.update(prior.__dict__)
            self.before, self.after = BEFORE, AFTER
            self.d, self.previous = prior.n, prior.following
            self.R.BEFORE, self.R.AFTER = BEFORE, AFTER
            self.R.SOURCE_SCHEMA, self.R.TARGET_SCHEMA = '0121_display_try_on_v2_candidate', '0123_management_account_domains'
            self.n, self.following = self.R.load_runtime(AFTER, MANIFEST, INSTALLER)
            self.C, self.pin, self.progress = self.d.C, pin, None
            self.C.target()

        def acquire(self):
            self.progress = self.C.Progress(self.parent.control.ROOT_PIN)
            validate_progress(self.progress.value, pin)
            self.baseline = copy.deepcopy(history(self.progress.value))
            self.assert_lease()

        def assert_lease(self):
            import fcntl
            require(self.progress.fd is not None)
            fcntl.flock(self.progress.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            a, b = os.fstat(self.progress.fd), (self.C.PRIVATE / 'lock').lstat()
            require((a.st_dev, a.st_ino) == (b.st_dev, b.st_ino), 'MANAGEMENT_LOCK_CHANGED')
            actual = json.loads(self.C.read(self.progress.path, mode=0o600))
            require(actual == self.progress.value and history(actual) == self.baseline)
            validate_progress(actual, pin)
            self.R.verify_units(self.d, self.n, self.old, self.authority)

        def update(self, stage, **values):
            self.assert_lease()
            entry = self.progress.value.get(FIELD, {})
            entry = {**entry, **values, 'stage': stage, 'deliverySha256': pin, 'sourceProgressSha256': SOURCE_PROGRESS,
                'parentSha256': sha(canonical(self.baseline)), 'manifestSha256': MANIFEST,
                'events': [*entry.get('events', []), {'stage': stage, 'revision': self.progress.value['revision'] + 1}]}
            self.progress.set('opened' if stage in ('opened', 'prior-restored') else 'runtime-installed', **{FIELD: entry})

        def maintenance(self):
            return modules['cutover-databases.py'].Maintenance(self, modules['backup-rehearsal.py'], modules['rehearse-restored-upgrade.py'])

        def check(self):
            self.assert_lease()
            state, folder = self.state()
            require(state['status'] == 'ready')
            self.ready(folder, self.C.module(folder / 'runtime/linux-admission.py').verify())
            self.queue_idle()
            self.review_fresh()
            quota = self.inspect()
            initial = self.progress.value.get(FIELD, {}).get('initialQuota')
            require(initial is None or initial == quota, 'MANAGEMENT_MODEL_BUDGET_CHANGED')
            if folder == AFTER:
                self.management_ready()
            return {'status': 'management-switch-verified', 'runtime': str(folder),
                'schema': self.following['schema'] if folder == AFTER else self.previous['schema'], 'modelCalls': 0}

        def management_ready(self):
            state, folder = self.state()
            require(folder == AFTER)
            cid = state['resources']['container']['identity-db']
            raw = self.C.docker(['exec', '-i', cid, 'psql', '-X', '--no-password', '-U', 'keycloak', '-d', 'keycloak', '-qAt', '-v', 'ON_ERROR_STOP=1'],
                b"BEGIN READ ONLY; SELECT count(*) FROM realm WHERE name IN ('ido-store','ido-platform');ROLLBACK;")
            require(raw.strip() == b'2', 'MANAGEMENT_REALMS_NOT_READY')
            import ssl
            for path, realm in [('/manage/', None),
                ('/mobile-candidate/auth/realms/ido-store/.well-known/openid-configuration', 'ido-store'),
                ('/mobile-candidate/auth/realms/ido-platform/.well-known/openid-configuration', 'ido-platform')]:
                connection = self.old.LocalHTTPS('staging.fcztcx.com', timeout=15, context=ssl.create_default_context())
                try:
                    connection.request('GET', path, headers={'Host': 'staging.fcztcx.com', 'Connection': 'close'})
                    response = connection.getresponse()
                    body = response.read(65537)
                    require(response.status == 200 and len(body) <= 65536, 'MANAGEMENT_HTTPS_NOT_READY')
                    if realm:
                        require(json.loads(body)['issuer'] == 'https://staging.fcztcx.com/mobile-candidate/auth/realms/' + realm)
                    else:
                        require(b'<html' in body.lower())
                finally:
                    connection.close()

        def finish(self):
            require(any(e['stage'] == 'start-intent' for e in self.progress.value.get(FIELD, {}).get('events', [])))
            require(self.state()[1] == AFTER)
            self.check()
            if not self.C.module(AFTER / 'runtime/linux-admission.py').verify():
                self.update('verified')
                self.R.open_admission(self.C, AFTER)
            result = self.check()
            if self.progress.value[FIELD]['stage'] != 'opened':
                self.update('opened')
            return {**result, 'status': 'management-runtime-opened', 'independentRealms': 2, 'platformAdminCreated': False}

        def apply(self):
            entry = self.progress.value.get(FIELD, {})
            assert_start_not_attempted(entry)
            if not entry:
                self.check()
                require(self.state()[1] == BEFORE)
                self.update('prepared', initialQuota=self.inspect())
            maintenance = None
            try:
                self.close()
                if self.state()[0]['status'] == 'ready':
                    self.queue_idle()
                    self.review_fresh()
                    self.update('stopping')
                    self.old.stop_owned()
                self.R.stopped(self.state()[0])
                maintenance = self.maintenance()
                for role in ('app-db', 'identity-db'):
                    maintenance.start(role)
                receipt = self.progress.value[FIELD].get('database')
                schema = maintenance.migrate('inspect')
                if receipt is None:
                    require(schema['state'] == 'pending', 'MANAGEMENT_BACKUP_REQUIRED_BEFORE_UPGRADE')
                    receipt = maintenance.backup()
                    self.update('backup-ready', database=receipt)
                columns = maintenance.verify_backup(receipt)
                if schema['state'] == 'pending':
                    require(maintenance.snapshot('app-db') == receipt['databases']['app-db']['fingerprint'])
                    self.update('migration-intent')
                    require(maintenance.migrate('rehearse')['state'] == 'rehearsed_and_rolled_back')
                    require(maintenance.snapshot('app-db') == receipt['databases']['app-db']['fingerprint'])
                    require(maintenance.migrate('apply')['state'] == 'applied')
                require(maintenance.migrate('inspect')['state'] == 'current')
                require(maintenance.snapshot('app-db', columns) == receipt['originalProjection'], 'MANAGEMENT_ORIGINAL_DATA_CHANGED')
                require(maintenance.snapshot('identity-db') == receipt['databases']['identity-db']['fingerprint'])
                self.update('schema-current')
                maintenance.close()
                maintenance = None
                if self.state()[1] != AFTER:
                    self.transition(True)
                self.R.set_units(self.C, self.d, self.n, self.old, self.authority, True)
                self.update('start-intent')
                self.old.reset_failed_owned()
                self.old.systemctl('start', self.d.MAIN, timeout=630)
                self.update('started')
                return self.finish()
            except Exception:
                if maintenance:
                    maintenance.close()
                self.close()
                self.update('repair-required')
                raise

        def recover_before_upgrade(self):
            entry = self.progress.value.get(FIELD, {})
            require(entry and not any(e['stage'] in ('start-intent', 'recovery-start-intent') for e in entry.get('events', [])))
            self.R.stopped(self.state()[0])
            maintenance = self.maintenance()
            try:
                maintenance.start('app-db')
                assert_backward_recovery(maintenance.migrate('inspect')['state'])
            finally:
                maintenance.close()
            if self.state()[1] != BEFORE:
                self.transition(False)
            self.R.set_units(self.C, self.d, self.n, self.old, self.authority, False)
            self.update('recovery-start-intent')
            self.old.reset_failed_owned()
            self.old.systemctl('start', self.d.MAIN, timeout=630)
            self.check()
            self.R.open_admission(self.C, BEFORE)
            self.update('prior-restored')
            return self.check()
    return Switch()


def main():
    require(os.geteuid() == 0 and Path(__file__).absolute() == DELIVERY / 'switch-management-runtime.py')
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['check', 'apply', 'finish', 'recover-before-upgrade'])
    parser.add_argument('--delivery-sha256', required=True)
    args = parser.parse_args()
    require(re.fullmatch('[a-f0-9]{64}', args.delivery_sha256))
    op = operator(args.delivery_sha256)
    try:
        op.acquire()
        print(json.dumps(getattr(op, args.mode.replace('-', '_'))()), flush=True)
    finally:
        if op.progress:
            op.progress.close()


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        code = str(error)
        print(json.dumps({'status': 'management-switch-stopped', 'code': code if re.fullmatch('[A-Z][A-Z0-9_]{1,100}', code) else 'MANAGEMENT_SWITCH_FAILED'}))
        raise SystemExit(1)
