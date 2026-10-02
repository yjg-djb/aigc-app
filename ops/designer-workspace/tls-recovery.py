"""Fixed receipt-bound internal TLS rotation and one old-runtime recovery attempt."""
import contextlib
import copy
import ctypes
import fcntl
import importlib.util
import json
import os
import pwd
import re
import resource
import secrets
import signal
import socket
import ssl
import stat
import subprocess
import time
from pathlib import Path

# All modules below are supplied by the source-pinned sealed launcher.
D = S = H = U = B = DB = W = FLOW = None
PIN = '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
RECEIPT = 'c7b442f431341b98d48c3d20c7d6cdc0a56fa468011b98c9e0bb531dc0d83414'
EXPIRES = 1798679384
STATE_PATH = Path('/var/lib/ido-mobile-candidate-v1/state.json')
CONFIG = Path('/etc/ido-mobile-candidate-v1')
CA = Path('/etc/nginx/ido-mobile-candidate/authority.pem')
SYSTEMD = Path('/etc/systemd/system')
FOLDER_NAME = 'tls-recovery-20261002-v1'


def require(ok, code='TLS_RECOVERY_REFUSED'):
    if not ok:
        raise ValueError(code)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode('ascii') + b'\n'


def directory(path, owner=0):
    for i, part in enumerate((path, *path.parents)):
        info = part.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == (owner if i == 0 else 0)
                and not info.st_mode & 0o022, 'TLS_RECOVERY_DIRECTORY_UNSAFE')


def sync(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def replace(path, before, after, owner=0):
    """Compare-and-replace only a caller's fixed destination, preserving metadata."""
    directory(path.parent, owner)
    require(bytes(D.read(path, 65536, owner)) == before, 'TLS_RECOVERY_FILE_DRIFT')
    info = path.lstat()
    folder = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
    name = '.tls-recovery-' + secrets.token_hex(16)
    created = False
    try:
        fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600, dir_fd=folder)
        created = True
        with os.fdopen(fd, 'wb') as stream:
            stream.write(after)
            os.fchown(stream.fileno(), info.st_uid, info.st_gid)
            os.fchmod(stream.fileno(), stat.S_IMODE(info.st_mode))
            stream.flush()
            os.fsync(stream.fileno())
        require(bytes(D.read(path, 65536, owner)) == before, 'TLS_RECOVERY_FILE_DRIFT')
        directory(path.parent, owner)
        require((os.fstat(folder).st_dev, os.fstat(folder).st_ino) ==
                (path.parent.lstat().st_dev, path.parent.lstat().st_ino), 'TLS_RECOVERY_DIRECTORY_CHANGED')
        os.replace(name, path.name, src_dir_fd=folder, dst_dir_fd=folder)
        created = False
        os.fsync(folder)
        require(bytes(D.read(path, 65536, owner)) == after, 'TLS_RECOVERY_WRITE_UNCONFIRMED')
    finally:
        if created:
            os.unlink(name, dir_fd=folder)
        os.close(folder)


@contextlib.contextmanager
def lock(path, owner):
    directory(path.parent, owner)
    fd = os.open(path, os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_uid == owner and info.st_nlink == 1
                and stat.S_IMODE(info.st_mode) == 0o600, 'TLS_RECOVERY_LOCK_UNSAFE')
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        require((info.st_dev, info.st_ino) == (path.lstat().st_dev, path.lstat().st_ino), 'TLS_RECOVERY_LOCK_CHANGED')
        yield
    finally:
        os.close(fd)


def rotate_state(module, value, before_pin, after_pin):
    original = module.validate(value, S.ID, before_pin)
    require(original['status'] == 'stopped' and original['pending'] is None
            and original['resources']['container'] == {} and original['resources']['network'] == {}
            and original['resources']['volume'] == {k: 'ido-mobile-candidate-v1-' + S.ID + '-' + k
                                                    for k in ('app-db', 'identity-db')}, 'TLS_RECOVERY_STATE_NOT_STOPPED')
    result = copy.deepcopy(original)
    result['authoritySha256'] = after_pin
    result['revision'] += 1
    return module.validate(result, S.ID, after_pin)


class Recovery:
    def __init__(self):
        self.owner = pwd.getpwnam('ecs-user').pw_uid
        self.folder = S.PRIVATE / FOLDER_NAME
        self.before, self.changes = {}, {}
        self.started = time.monotonic()
        self.claimed = False
        self.pin = S.OLD_PIN
        self.phase = 'preflight'

    def command(self, args, data=b'', timeout=30, limit=65536):
        result = subprocess.run(args, input=data, capture_output=True, env=S.ENV, timeout=timeout, check=False)
        require(result.returncode == 0, 'TLS_RECOVERY_COMMAND_FAILED')
        require(len(result.stdout) <= limit, 'TLS_RECOVERY_OUTPUT_LIMIT')
        return result.stdout

    def docker(self, args, data=b'', timeout=30, limit=65536):
        return self.command(['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock', *args], data, timeout, limit)

    def inspect(self, kind, identifier):
        if kind == 'container':
            require(re.fullmatch('[a-f0-9]{64}', identifier), 'TLS_RECOVERY_CONTAINER_ID')
            form = ('{"Id":{{json .Id}},"Image":{{json .Image}},"State":{{json .State}},'
                    '"Config":{"Labels":{{json .Config.Labels}}},"RestartCount":{{json .RestartCount}},"Mounts":{{json .Mounts}}}')
        else:
            require(kind == 'volume' and identifier in self.volumes.values(), 'TLS_RECOVERY_VOLUME_ID')
            form = '{"Name":{{json .Name}},"Driver":{{json .Driver}},"Labels":{{json .Labels}},"Options":{{json .Options}},"Scope":{{json .Scope}}}'
        return json.loads(self.docker(['inspect', '--type', kind, '--format', form, identifier]))

    def read(self, path, mode=None):
        raw = bytes(D.read(path, 2097152))
        if mode is not None:
            require(stat.S_IMODE(path.lstat().st_mode) == mode, 'TLS_RECOVERY_FILE_MODE')
        return raw

    def directory(self, path):
        directory(path)

    def systemctl(self, *args, timeout=30):
        return self.command(['/usr/bin/systemctl', *args], timeout=timeout)

    def bind_pin(self, pin):
        require(pin in (S.OLD_PIN, PIN), 'TLS_RECOVERY_AUTHORITY')
        self.pin = pin
        H.AUTHORITY = U.AUTHORITY = DB.AUTHORITY = pin

    def state(self):
        return self.state_module.validate(json.loads(D.read(STATE_PATH, 16384, self.owner)), S.ID, self.pin)

    def admission(self):
        require(self.gate_module.verify(S.BASE.parent / 'workspace-confirmed-20261001-v1/admission') is False,
                'TLS_RECOVERY_OTHER_GATE_OPEN')
        return self.gate_module.verify()

    def guard(self):
        require(time.monotonic() - self.started < 1800, 'TLS_RECOVERY_WINDOW_EXPIRED')
        require(self.admission() is False, 'TLS_RECOVERY_GATE_OPEN')
        return True

    def record(self, name, value):
        S.write_new(self.folder / (name + '.json'), canonical(value))
        sync(self.folder)

    def report(self, phase):
        self.phase = phase
        print(json.dumps({'status': 'tls-recovery-progress', 'phase': phase}), flush=True)

    def load_runtime(self):
        raw = self.read(S.BASE / 'ai-deployment-manifest.json')
        require(S.sha(raw) == S.MANIFEST, 'TLS_RECOVERY_MANIFEST_DRIFT')
        manifest = json.loads(raw)
        for name, row in manifest['files'].items():
            require(not Path(name).is_absolute() and '..' not in Path(name).parts, 'TLS_RECOVERY_RUNTIME_PATH')
            content = self.read(S.BASE / name)
            require(len(content) == row['bytes'] and S.sha(content) == row['sha256'], 'TLS_RECOVERY_RUNTIME_DRIFT')
        def load(name):
            spec = importlib.util.spec_from_file_location('tls_recovery_' + name, S.BASE / 'runtime' / (name + '.py'))
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            return module
        self.state_module, self.gate_module = load('linux-state'), load('linux-admission')
        self.tls = load('linux-tls')
        template = self.state_module.RUNTIME.render_template(S.ID, PIN)
        self.runtime = {'manifest': manifest, 'template': template, 'state': self.state_module}
        self.volumes = {k: 'ido-mobile-candidate-v1-' + S.ID + '-' + k for k in ('app-db', 'identity-db')}
        U.BEFORE = U.AFTER = str(S.BASE)
        self.binding = B.RuntimeBinding(self, None, U)
        self.health = H.RuntimeHealth(self, self.binding, {'before': self.runtime}, self.state, self.admission)
        self.bind_pin(S.OLD_PIN)

    def verify_material(self):
        directory(S.STAGE)
        receipt_raw = self.read(S.STAGE / 'receipt.json', 0o400)
        require(S.sha(receipt_raw) == RECEIPT, 'TLS_RECOVERY_RECEIPT_MISMATCH')
        value = json.loads(receipt_raw)
        require(value['executionId'] == S.ID and value['authorityPin'] == PIN
                and value['previousAuthority'] == S.OLD_PIN and value['status'] == 'tls-renewal-staged-not-installed'
                and value['runtimeTemplate'] == S.TEMPLATE and value['runtimeManifest'] == S.MANIFEST,
                'TLS_RECOVERY_RECEIPT_BINDING')
        expected = [CONFIG / n for n in ('tls.cred', 'runtime.cred', 'ai.cred', 'receipt.json')] + [CA]
        expected += [SYSTEMD / name for unit in S.UNITS
                     for name in (unit, unit + '.d/90-ido-ai-experience.conf', unit + '.d/80-ido-login-theme.conf')]
        require(set(value['before']) == {str(p) for p in expected}, 'TLS_RECOVERY_BACKUP_PATHS')
        for index, path in enumerate(expected):
            row = value['before'][str(path)]
            require(row['backup'] == 'before/' + str(index), 'TLS_RECOVERY_BACKUP_PATH')
            raw = self.read(S.STAGE / row['backup'], 0o400)
            require(len(raw) == row['bytes'] and S.sha(raw) == row['sha256'] and self.read(path) == raw,
                    'TLS_RECOVERY_BASELINE_CHANGED')
            self.before[path] = raw
        require(set(value['files']) == {'tls.cred', 'issuer.cred'}, 'TLS_RECOVERY_MATERIAL_FILES')
        material = {}
        for name, row in value['files'].items():
            raw = self.read(S.STAGE / name, 0o400)
            require(len(raw) == row['bytes'] and S.sha(raw) == row['sha256'], 'TLS_RECOVERY_CIPHER_CHANGED')
            material[name] = raw
        raw = bytearray(self.command(['/usr/bin/systemd-creds', 'decrypt', '--name=tls', '--newline=no', '-', '-'], material['tls.cred']))
        checked = None
        try:
            checked = self.tls.validate_tls(raw, S.ID, PIN)
            require(checked.report['notAfterEpoch'] == EXPIRES, 'TLS_RECOVERY_CERT_DATE')
            authority = json.loads(raw)['authorityPem'].encode('ascii')
            require(self.read(S.STAGE / 'authority.pem', 0o400) == authority
                    and S.sha(ssl.PEM_cert_to_DER_cert(authority.decode())) == PIN, 'TLS_RECOVERY_CA_CHANGED')
        finally:
            if checked is not None:
                checked.close()
            raw[:] = b'\0' * len(raw)
        state = self.read(S.STAGE / 'before-state.json', 0o400)
        require(S.sha(state) == value['beforeStateSha256'] and bytes(D.read(STATE_PATH, 16384, self.owner)) == state,
                'TLS_RECOVERY_STATE_DRIFT')
        self.original_state = self.state_module.validate(json.loads(state), S.ID, S.OLD_PIN)
        self.changes = {CONFIG / 'tls.cred': material['tls.cred'], CA: authority}
        for unit in S.UNITS:
            path = SYSTEMD / (unit + '.d/90-ido-ai-experience.conf')
            require(self.before[path] == U.dropins(str(S.BASE))[unit], 'TLS_RECOVERY_OLD_UNIT_DRIFT')
        self.bind_pin(PIN)
        self.changes.update({SYSTEMD / (u + '.d/90-ido-ai-experience.conf'): raw for u, raw in U.dropins(str(S.BASE)).items()})
        self.bind_pin(S.OLD_PIN)
        self.before[STATE_PATH] = state
        self.changes[STATE_PATH] = canonical(rotate_state(self.state_module, self.original_state, S.OLD_PIN, PIN))

    def verify_volumes(self, stopped):
        for role, name in self.volumes.items():
            info = self.inspect('volume', name)
            require(info['Name'] == name and info['Driver'] == info['Scope'] == 'local'
                    and info['Labels'] == self.runtime['template']['volumes'][role]['labels']
                    and info['Options'] in (None, {}), 'TLS_RECOVERY_VOLUME_CHANGED')
            if stopped:
                require(not self.docker(['container', 'ls', '-aq', '--filter', 'volume=' + name]).strip(),
                        'TLS_RECOVERY_VOLUME_IN_USE')

    def preflight(self):
        require(not self.folder.exists() and not self.folder.is_symlink(), 'TLS_RECOVERY_ALREADY_ATTEMPTED')
        self.load_runtime()
        self.verify_material()
        S.preflight(self.tls)
        require(self.health.verify_all_stopped() and self.binding.verify_effective_units('before'))
        self.verify_volumes(True)
        for service in ('nginx.service', 'docker.service', 'ido-alipay-signer.service'):
            self.systemctl('is-active', '--quiet', service)
        self.command(['/usr/sbin/nginx', '-t'])
        self.guard()

    def install(self):
        self.report('install-trust')
        for path, raw in self.changes.items():
            self.guard()
            replace(path, self.before[path], raw, self.owner if path == STATE_PATH else 0)
        self.bind_pin(PIN)
        self.systemctl('daemon-reload')
        self.command(['/usr/sbin/nginx', '-t'])
        self.systemctl('reload', 'nginx.service')
        require(self.binding.verify_effective_units('before') and self.health.verify_all_stopped())
        self.record('trust-installed', {'authorityPin': PIN, 'stateRevision': self.state()['revision']})

    def start(self):
        self.guard()
        require(self.health.verify_all_stopped() and self.binding.verify_effective_units('before'))
        for unit in S.UNITS:
            if self.systemctl('show', unit, '--property=ActiveState', '--value').strip() == b'failed':
                self.systemctl('reset-failed', unit)
        self.record('start-claim', {'unit': S.UNITS[0], 'runtime': str(S.BASE), 'authorityPin': PIN, 'retry': False})
        self.claimed = True
        self.report('start-old-runtime')
        self.systemctl('start', S.UNITS[0], timeout=630)

    def business_health(self):
        self.report('verify-database-and-templates')
        host = self
        class Database(DB.Database):
            def __init__(self):
                self.C, self.runtimes, self.read_state, self.guard = host, {'before': host.runtime}, host.state, host.guard
                self.allowed = {sql: 'json' for sql in (DB.IDLE_SQL, W.IDENTITY, W.PENDING, W.PRESENT, W.VERSION, W.STRUCTURE)}
        self.db = Database()
        require(W.status(self) is True, 'TLS_RECOVERY_WORKSPACE_SCHEMA')
        W.idle(self)
        require(self.db.verify_idle(self.state()))
        self.verify_volumes(False)
        state = self.state()
        identifier = state['resources']['container']['api']
        bound = self.inspect('container', identifier)
        proof = json.loads(self.docker(['exec', identifier, 'node', '--input-type=module', '-e', FLOW.PROBE], timeout=20, limit=4096))
        require(proof.get('status') == 'workspace-templates-read-verified' and proof.get('paidCalls') == 0
                and type(proof.get('items')) is int and 1 <= proof['items'] <= 20, 'TLS_RECOVERY_TEMPLATES_FAILED')
        after = self.inspect('container', identifier)
        require(self.state() == state and all(after[k] == bound[k] for k in ('Id', 'Image', 'RestartCount'))
                and after['State']['StartedAt'] == bound['State']['StartedAt'] and after['State']['Running'] is True,
                'TLS_RECOVERY_API_RESTARTED')
        self.record('business-readonly-verified', {'templates': proof['items'], 'databaseIdentityVerified': True,
                                                 'schemaChanged': False, 'businessWrites': 0})

    def verify(self):
        self.guard()
        self.report('verify-ready')
        require(self.health.verify_ready('before', False))
        self.business_health()
        self.guard()

    def open(self):
        self.guard()
        self.report('reopen-admission')
        self.record('open-intent', {'authorityPin': PIN, 'runtimeManifest': S.MANIFEST})
        path = self.gate_module.DIRECTORY / 'open.json'
        require(self.admission() is False)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o444)
        with os.fdopen(fd, 'wb') as stream:
            os.fchmod(stream.fileno(), 0o444)
            stream.write(self.gate_module.RECORD)
            stream.flush()
            os.fsync(stream.fileno())
        sync(path.parent)
        require(self.health.verify_ready('before', True))
        self.record('complete', {'status': 'tls-renewal-old-runtime-live', 'admissionOpen': True,
                                'authorityPin': PIN, 'runtimeManifest': S.MANIFEST, 'databaseRestored': False})
        return {'status': 'tls-renewal-old-runtime-live', 'admissionOpen': True, 'authorityPin': PIN,
                'runtimeManifest': S.MANIFEST, 'images': self.runtime['manifest']['workspaceDelivery']['images'],
                'schemaChanged': False, 'mobileBuilds': 0, 'deviceAccepted': False}

    def close_gate(self):
        path = self.gate_module.DIRECTORY / 'open.json'
        if self.gate_module.verify():
            require(self.read(path, 0o444) == self.gate_module.RECORD)
            path.unlink()
            sync(path.parent)
        require(self.admission() is False)

    def fail_closed(self):
        self.report('stop-and-restore-configuration')
        self.close_gate()
        if self.claimed:
            self.systemctl('stop', *S.UNITS, timeout=630)
        with lock(STATE_PATH.parent / 'owner.lock', self.owner):
            # Config may be partially installed; validate actual stopped state before rollback.
            raw = bytes(D.read(STATE_PATH, 16384, self.owner))
            observed = json.loads(raw)
            require(observed['authoritySha256'] in (S.OLD_PIN, PIN), 'TLS_RECOVERY_ROLLBACK_STATE')
            self.bind_pin(observed['authoritySha256'])
            require(self.health.verify_all_stopped())
            self.verify_volumes(True)
            for path, after in self.changes.items():
                if path == STATE_PATH:
                    continue
                current = self.read(path)
                require(current in (self.before[path], after), 'TLS_RECOVERY_ROLLBACK_DRIFT')
                if current == after:
                    replace(path, current, self.before[path])
            if self.pin == PIN:
                old = rotate_state(self.state_module, observed, PIN, S.OLD_PIN)
                replace(STATE_PATH, raw, canonical(old), self.owner)
            self.bind_pin(S.OLD_PIN)
            self.systemctl('daemon-reload')
            self.command(['/usr/sbin/nginx', '-t'])
            self.systemctl('reload', 'nginx.service')
            require(self.health.verify_all_stopped() and self.binding.verify_effective_units('before'))
            self.record('failure-stopped', {'admissionOpen': False, 'originalConfigurationRestored': True,
                                          'volumesRemoved': False, 'automaticRetry': False})

    def run(self):
        with lock(S.PRIVATE / 'lock', 0):
            with lock(STATE_PATH.parent / 'owner.lock', self.owner):
                self.preflight()
                self.folder.mkdir(mode=0o700)
                sync(self.folder.parent)
                self.record('intent', {'stageReceiptSha256': RECEIPT, 'authorityPin': PIN,
                                       'runtimeManifest': S.MANIFEST, 'windowSeconds': 1800,
                                       'singleStart': True, 'schemaChanges': False})
            try:
                with lock(STATE_PATH.parent / 'owner.lock', self.owner):
                    self.preinstall_recheck()
                    self.install()
                self.start()
                self.verify()
                return self.open()
            except BaseException:  # noqa: BLE001 - fail closed on cancellation as well as operational errors
                failed_phase = self.phase
                try:
                    self.fail_closed()
                except BaseException:  # noqa: BLE001 - preserve failed cleanup for manual recovery; never retry
                    raise ValueError('TLS_RECOVERY_CLEANUP_NEEDS_OPERATOR') from None
                raise ValueError('TLS_RECOVERY_STOPPED_AT_' + failed_phase.upper().replace('-', '_')) from None

    def preinstall_recheck(self):
        S.preflight(self.tls)
        require(all(bytes(D.read(p, 65536, self.owner if p == STATE_PATH else 0)) == raw
                    for p, raw in self.before.items()), 'TLS_RECOVERY_PREINSTALL_DRIFT')
        require(self.binding.verify_effective_units('before'))


def main():
    try:
        require(os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'TLS_RECOVERY_TARGET')
        os.umask(0o077)
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        require(ctypes.CDLL(None).prctl(4, 0, 0, 0, 0) == 0, 'TLS_RECOVERY_PROCESS_PROTECTION')
        with open('/proc/self/coredump_filter', 'w', encoding='ascii') as stream:
            stream.write('0\n')
        def interrupted(_number, _frame):
            raise InterruptedError('TLS_RECOVERY_INTERRUPTED')
        for number in (signal.SIGTERM, signal.SIGINT):
            signal.signal(number, interrupted)
        result = Recovery().run()
        print(json.dumps(result, sort_keys=True), flush=True)
        return 0
    except Exception as error:  # noqa: BLE001 - CLI reports fixed categories, never decrypted material
        code = str(error)
        if not re.fullmatch(r'(TLS_RECOVERY|RENEW|TLS|DIAG|STATE|SESSION|WORKSPACE|CREDENTIAL)_[A-Z0-9_]{1,100}', code):
            code = type(error).__name__
        print(json.dumps({'status': 'tls-recovery-not-completed', 'code': code,
                          'automaticRetry': False, 'preserveEvidence': True}), flush=True)
        return 1
