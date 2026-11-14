"""Fixed-target deployment utilities. Private inputs remain in memory or sealed files."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess
import sys
import tempfile

ID = '34bcd68236c945dcaa6c181b1d505867'
BASE = Path('/srv/ido-mobile-candidate-v1')
OLD = BASE / 'login-theme-20260909-v2'
DEST = BASE / 'order-expiry-20260921-v1'
PRIVATE = Path('/var/lib/ido-ai-deployment-' + ID)
DATABASE = 'ido_mobile_candidate_' + ID
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C', 'LC_ALL': 'C'}
API = 'sha256:7a8117250553f56a24ece39aa3cfb72f1303a72f2317392cffa7173681947e3e'
AGENT = 'sha256:738cd158bb519eaca684daf6745db44d7165995f579d38df403e36ef8f44fc84'
POSTGRES = 'sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b'


class DeployError(Exception):
    """Only fixed codes may leave this process."""


def require(value, code):
    if not value:
        raise DeployError(code)


def target(root=True):
    import pwd
    require(sys.platform == 'linux' and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'AI_DEPLOY_WRONG_HOST')
    require(os.geteuid() == 0 if root else pwd.getpwuid(os.geteuid()).pw_name == 'ecs-user', 'AI_DEPLOY_WRONG_USER')
    os.umask(0o022)  # Public launchers must be readable by ecs-user; private files set explicit stricter modes.
    import resource
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    import ctypes
    require(ctypes.CDLL(None).prctl(4, 0, 0, 0, 0) == 0, 'AI_DEPLOY_DUMP_PROTECTION_REQUIRED')


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode('ascii')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def directory(path, owners=(0,)):
    require(path.is_absolute(), 'AI_DEPLOY_ABSOLUTE_PATH_REQUIRED')
    for item in (path, *path.parents):
        meta = item.lstat()
        require(stat.S_ISDIR(meta.st_mode) and meta.st_uid in owners and not meta.st_mode & 0o022, 'AI_DEPLOY_UNSAFE_DIRECTORY')


def read(path, limit=4 * 1024 * 1024, owners=(0,), mode=None):
    directory(path.parent, owners)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid in owners and before.st_nlink == 1
                and not before.st_mode & 0o022 and 0 < before.st_size <= limit
                and (mode is None or stat.S_IMODE(before.st_mode) == mode), 'AI_DEPLOY_UNSAFE_FILE')
        with os.fdopen(fd, 'rb', closefd=False) as stream:
            raw = stream.read(limit + 1)
        identity = lambda m: (m.st_dev, m.st_ino, m.st_mode, m.st_uid, m.st_gid, m.st_size, m.st_nlink, m.st_mtime_ns, m.st_ctime_ns)
        require(len(raw) == before.st_size and identity(before) == identity(os.fstat(fd)) == identity(path.lstat()), 'AI_DEPLOY_FILE_CHANGED')
        return raw
    finally:
        os.close(fd)


def fsync_directory(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def write_new(path, raw, mode=0o644):
    directory(path.parent)
    if path.exists() or path.is_symlink():
        require(read(path, len(raw), mode=mode) == raw, 'AI_DEPLOY_EXISTING_FILE_PRESERVED')
        return
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, mode)
    with os.fdopen(fd, 'wb') as stream:
        stream.write(raw)
        os.fchmod(stream.fileno(), mode)
        stream.flush()
        os.fsync(stream.fileno())
    fsync_directory(path.parent)


def module(path):
    spec = importlib.util.spec_from_file_location('ido_deployment_' + path.stem.replace('-', '_'), path)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


def command(args, raw=None, timeout=60, limit=65536):
    # Capture stdout only in memory: database dumps and credentials must never use a temp file.
    process = subprocess.run(args, input=raw, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=ENV, timeout=timeout)
    require(process.returncode == 0, 'AI_DEPLOY_COMMAND_FAILED')
    require(len(process.stdout) <= limit, 'AI_DEPLOY_COMMAND_OUTPUT_LIMIT')
    return process.stdout


def docker(args, raw=None, timeout=60, limit=65536):
    with tempfile.TemporaryDirectory(prefix='ido-ai-docker-', dir='/run') as config:
        return command(['/usr/bin/docker', '--config', config, '--host', 'unix:///var/run/docker.sock', *args], raw, timeout, limit)


def inspect(kind, name):
    result = json.loads(docker([kind, 'inspect', name], limit=2 * 1024 * 1024))
    require(isinstance(result, list) and len(result) == 1, 'AI_DEPLOY_RESOURCE_NOT_UNIQUE')
    return result[0]


def transient(args, image, raw=None, timeout=180, limit=262144):
    name = 'ido-ai-operation-' + ID + '-' + os.urandom(8).hex()
    require(args[:2] == ['run', '--rm'], 'AI_DEPLOY_TRANSIENT_ARGUMENTS')
    try:
        return docker([*args[:2], '--name', name, *args[2:]], raw, timeout, limit)
    finally:
        # A killed Docker CLI does not stop its container. Reconcile only this exact owned helper.
        exists = docker(['container', 'ls', '--all', '--filter', 'name=^/' + name + '$', '--format', '{{.ID}}']).strip()
        if exists:
            value = inspect('container', name)
            require(value['Name'] == '/' + name and value['Image'] == image
                    and value['Config']['Labels'].get('io.ido.ai-maintenance-execution') == ID,
                    'AI_DEPLOY_TRANSIENT_OWNERSHIP_MISMATCH')
            if value['State']['Running']:
                docker(['container', 'stop', '--time', '5', value['Id']], timeout=15)
            if docker(['container', 'ls', '--all', '--filter', 'name=^/' + name + '$', '--format', '{{.ID}}']).strip():
                current = inspect('container', name)
                require(current['Id'] == value['Id'] and not current['State']['Running'], 'AI_DEPLOY_TRANSIENT_STOP_UNCONFIRMED')
                docker(['container', 'rm', current['Id']])


def systemd_secret(name, operation, raw):
    require(name in ('runtime', 'ai', 'ido-ai-backup-34bcd682') and operation in ('encrypt', 'decrypt'), 'AI_DEPLOY_CREDENTIAL_NAME')
    options = ['--with-key=host'] if operation == 'encrypt' else ['--newline=no']
    return command(['/usr/bin/systemd-creds', operation, '--name=' + name, *options, '-', '-'], raw, timeout=30, limit=16384)


def credentials():
    original_raw = bytearray(systemd_secret('runtime', 'decrypt', read(Path('/etc/ido-mobile-candidate-v1/runtime.cred'), 16384, mode=0o400)))
    ai_raw = bytearray()
    base = None
    try:
        base = module(OLD / 'runtime/linux-credentials.py').parse_credentials(original_raw, ID)
        ai_raw.extend(systemd_secret('ai', 'decrypt', read(Path('/etc/ido-mobile-candidate-v1/ai.cred'), 16384, mode=0o400)))
        result = module(DEST / 'runtime/linux-ai-credentials.py').AiCredentials(base, ai_raw)
        base = None
        return result
    finally:
        original_raw[:] = b'\0' * len(original_raw)
        ai_raw[:] = b'\0' * len(ai_raw)
        if base is not None:
            base.close()


def schema_frame(secret):
    password = secret.frame('app-db')
    try:
        return bytearray(canonical({'format': 'ido-ai-schema-input-v1', 'executionId': ID, 'databasePassword': password[:-1].decode('ascii')}) + b'\n')
    finally:
        password[:] = b'\0' * len(password)


class Progress:
    """One root-owned journal and lock; retries preserve the original backup and cloud audit boundary."""
    PHASES = ('prepared', 'stopped', 'backup-ready', 'migrating', 'upgraded', 'cloud-committed', 'runtime-installed', 'ready', 'opened', 'rolled-back')

    def __init__(self, manifest_pin):
        import fcntl
        if not PRIVATE.exists():
            PRIVATE.mkdir(mode=0o700)
        directory(PRIVATE)
        require(stat.S_IMODE(PRIVATE.lstat().st_mode) == 0o700, 'AI_DEPLOY_PRIVATE_DIRECTORY_MODE')
        self.fd = os.open(PRIVATE / 'lock', os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
        try:
            metadata = os.fstat(self.fd)
            require(stat.S_ISREG(metadata.st_mode) and metadata.st_uid == 0 and metadata.st_nlink == 1 and stat.S_IMODE(metadata.st_mode) == 0o600, 'AI_DEPLOY_LOCK_UNSAFE')
            fcntl.flock(self.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.path = PRIVATE / 'progress.json'
            self.value = json.loads(read(self.path, mode=0o600)) if self.path.exists() else {
                'format': 'ido-ai-deployment-progress-v1', 'executionId': ID, 'manifestSha256': manifest_pin, 'phase': 'prepared', 'revision': 0}
            require(self.value.get('format') == 'ido-ai-deployment-progress-v1' and self.value.get('executionId') == ID
                    and self.value.get('manifestSha256') == manifest_pin and self.value.get('phase') in self.PHASES, 'AI_DEPLOY_PROGRESS_MISMATCH')
        except Exception:
            self.close()
            raise

    def set(self, phase, **fields):
        require(phase in self.PHASES and not set(fields) & {'phase', 'revision', 'format', 'executionId', 'manifestSha256'}, 'AI_DEPLOY_PROGRESS_FIELDS')
        require(not self.cloud_committed or phase in ('cloud-committed', 'runtime-installed', 'ready', 'opened'), 'AI_DEPLOY_CLOUD_AUDIT_REGRESSION_REFUSED')
        value = {**self.value, **fields, 'phase': phase, 'revision': self.value['revision'] + 1}
        temporary = PRIVATE / ('.progress-' + os.urandom(16).hex())
        write_new(temporary, canonical(value) + b'\n', 0o600)
        os.replace(temporary, self.path)
        fsync_directory(PRIVATE)
        self.value = value
        print(json.dumps({'status': 'ai-deployment-progress', 'phase': phase, 'revision': value['revision']}), flush=True)

    @property
    def cloud_committed(self):
        return self.value['phase'] in ('cloud-committed', 'runtime-installed', 'ready', 'opened')

    def close(self):
        if self.fd is not None:
            os.close(self.fd)
            self.fd = None
