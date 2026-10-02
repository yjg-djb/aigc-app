"""Prepare a fixed internal TLS successor; do not install it or start any service."""
import contextlib
import ctypes
import fcntl
import hashlib
import importlib.util
import json
import os
import pwd
import resource
import secrets
import socket
import ssl
import stat
import subprocess
from pathlib import Path

D = None  # The sealed launcher supplies the pinned diagnostic module.
ID = '34bcd68236c945dcaa6c181b1d505867'
OLD_PIN = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
BASE = Path('/srv/ido-mobile-candidate-v1/workspace-drafts-20261001-v1')
PRIVATE = Path('/var/lib/ido-ai-deployment-' + ID)
STAGE = PRIVATE / 'tls-renewal-20261002-v1'
OP = PRIVATE / 'workspace-confirmed-switch-20261001-v1'
UNITS = ('ido-mobile-candidate-v1.service', 'ido-mobile-candidate-v1-recovery.service')
TEMPLATE = '5c96c54373e984142a56fce18e820e392911c4ce8bc639a55f03c902d5949bba'
MANIFEST = 'b4a05739284d8b68bc256b920bbdc7f7d18acd9b4d247a88840915ba1625c47f'
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C', 'LC_ALL': 'C'}


def require(value, code):
    if not value:
        raise ValueError(code)


def sha(value):
    return hashlib.sha256(value).hexdigest()


def run(args, raw=b'', fds=()):
    result = subprocess.run(args, input=raw, capture_output=True, pass_fds=fds,
                            env=ENV, timeout=30, check=False)
    require(result.returncode == 0, 'RENEW_COMMAND_FAILED')
    require(len(result.stdout) <= 65536, 'RENEW_OUTPUT_LIMIT')
    return bytearray(result.stdout)


@contextlib.contextmanager
def memory_files(count):
    handles = []
    try:
        for _ in range(count):
            fd = os.memfd_create('ido-tls-renewal', os.MFD_CLOEXEC)
            handles.append(fd)
            os.fchmod(fd, 0o600)
        yield handles
    finally:
        for fd in reversed(handles):
            os.close(fd)


def generate():
    with memory_files(6) as fds:
        ca_key, ca_cert, key, csr, cert, ext = [f'/proc/self/fd/{fd}' for fd in fds]
        run(['/usr/bin/openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
             '-keyout', ca_key, '-out', ca_cert, '-days', '365', '-subj', '/CN=IDO internal renewal ' + ID,
             '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0',
             '-addext', 'keyUsage=critical,keyCertSign,cRLSign'], fds=fds)
        run(['/usr/bin/openssl', 'req', '-new', '-newkey', 'rsa:2048', '-nodes',
             '-keyout', key, '-out', csr, '-subj', '/CN=staging.fcztcx.com'], fds=fds)
        os.write(fds[5], b'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:staging.fcztcx.com\n')
        run(['/usr/bin/openssl', 'x509', '-req', '-in', csr, '-CA', ca_cert, '-CAkey', ca_key,
             '-set_serial', '0x' + secrets.token_hex(16), '-days', '90', '-sha256', '-extfile', ext, '-out', cert], fds=fds)

        def take(fd):
            os.lseek(fd, 0, os.SEEK_SET)
            data = os.read(fd, 16385)
            require(0 < len(data) <= 16384, 'RENEW_MEMORY_SIZE')
            return data.decode('ascii')

        authority = take(fds[1])
        pin = sha(ssl.PEM_cert_to_DER_cert(authority))
        tls = {'format': 'ido-linux-tls-credentials-v1', 'executionId': ID,
                   'keyPem': take(fds[2]), 'certificatePem': take(fds[4]), 'authorityPem': authority}
        issuer = {'format': 'ido-internal-tls-issuer-v1', 'executionId': ID,
                      'authorityPin': pin, 'keyPem': take(fds[0]), 'authorityPem': authority}
        return tls, issuer, pin


def seal(name, value):
    require(name in ('tls', 'tls-issuer'), 'RENEW_CREDENTIAL_NAME')
    plain = bytearray(json.dumps(value, sort_keys=True).encode('ascii'))
    recovered = bytearray()
    try:
        cipher = run(['/usr/bin/systemd-creds', 'encrypt', '--with-key=host', '--name=' + name, '-', '-'], plain)
        recovered = run(['/usr/bin/systemd-creds', 'decrypt', '--name=' + name, '--newline=no', '-', '-'], cipher)
        require(recovered == plain, 'RENEW_ROUNDTRIP_MISMATCH')
        return cipher
    finally:
        plain[:] = b'\0' * len(plain)
        recovered[:] = b'\0' * len(recovered)


def load_tls():
    for name, pin in D.PINS.items():
        require(sha(D.read(D.ROOT / name)) == pin, 'RENEW_VALIDATOR_CHANGED')
    spec = importlib.util.spec_from_file_location('renewal_validator', D.ROOT / 'linux-tls.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def preflight(tls):
    # Both gates remain closed; the failed operation and original backups are untouched.
    require(json.loads(D.read(OP / 'cleanup-complete.json')) ==
            {'admissionOpen': False, 'automaticRetry': False, 'volumesRemoved': False, 'automaticDatabaseRestore': False},
            'RENEW_CLEANUP_UNCONFIRMED')
    state = D.public_state()
    require(state == {'status': 'stopped', 'template': TEMPLATE, 'pendingPresent': False,
                         'resourceCounts': {'container': 0, 'network': 0, 'volume': 2}}, 'RENEW_RUNTIME_NOT_STOPPED')
    require(sha(D.read(BASE / 'ai-deployment-manifest.json')) == MANIFEST, 'RENEW_RUNTIME_CHANGED')
    require(sha(D.read(BASE / 'runtime/linux-runtime-template.json')) == TEMPLATE, 'RENEW_TEMPLATE_CHANGED')
    for version in ('drafts', 'confirmed'):
        gate = Path('/srv/ido-mobile-candidate-v1') / ('workspace-' + version + '-20261001-v1/admission')
        require(gate.is_dir() and not gate.is_symlink() and list(gate.iterdir()) == [], 'RENEW_ADMISSION_NOT_CLOSED')
    for unit in UNITS:
        status = run(['/usr/bin/systemctl', 'show', unit, '--property=ActiveState', '--value']).strip()
        require(status in (b'inactive', b'failed'), 'RENEW_SERVICE_RUNNING')
        dropin = D.read(Path('/etc/systemd/system') / (unit + '.d/90-ido-ai-experience.conf'))
        require(str(BASE).encode() in dropin and OLD_PIN.encode() in dropin, 'RENEW_WRONG_UNIT_BINDING')
    docker = ['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock']
    for kind in ('container', 'network'):
        args = [kind, 'ls'] + (['--all'] if kind == 'container' else [])
        require(not run(docker + args + ['--filter', 'label=io.ido.mobile-candidate-deployment=' + ID, '--format', '{{.ID}}']).strip(),
                'RENEW_OWNED_RESOURCE_RUNNING')
    raw = bytearray()
    try:
        raw = run(['/usr/bin/systemd-creds', 'decrypt', '--name=tls', '--newline=no', '-', '-'],
                  D.read(Path('/etc/ido-mobile-candidate-v1/tls.cred')))
        prior = D.inspect_tls(tls, raw)
        require(prior['status'] == 'tls-invalid' and prior['code'] == 'TLS_LEAF_VALIDITY_WINDOW'
                and 0 < prior['leaf']['remainingDays'] < 7, 'RENEW_CAUSE_CHANGED')
        ca = D.read(Path('/etc/nginx/ido-mobile-candidate/authority.pem')).decode('ascii')
        require(sha(ssl.PEM_cert_to_DER_cert(ca)) == OLD_PIN, 'RENEW_NGINX_AUTHORITY_CHANGED')
        return prior
    finally:
        raw[:] = b'\0' * len(raw)


def protected_parent():
    for path in (PRIVATE, *PRIVATE.parents):
        info = path.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022, 'RENEW_PARENT_UNSAFE')


def write_new(path, raw):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o400)
    try:
        view = memoryview(raw)
        while view:
            count = os.write(fd, view)
            require(count > 0, 'RENEW_SHORT_WRITE')
            view = view[count:]
        os.fsync(fd)
    finally:
        os.close(fd)


def prepare():
    require(D is not None and os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'RENEW_TARGET')
    os.umask(0o077)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    require(ctypes.CDLL(None).prctl(4, 0, 0, 0, 0) == 0, 'RENEW_PROCESS_PROTECTION')
    with open('/proc/self/coredump_filter', 'w', encoding='ascii') as stream:
        stream.write('0\n')
    protected_parent()
    require(not STAGE.exists() and not STAGE.is_symlink(), 'RENEW_STAGE_EXISTS_PRESERVE')
    locks = []
    try:
        owner = pwd.getpwnam('ecs-user').pw_uid
        for path, uid in ((PRIVATE / 'lock', 0), (Path('/var/lib/ido-mobile-candidate-v1/owner.lock'), owner)):
            fd = os.open(path, os.O_RDWR | os.O_NOFOLLOW)
            locks.append(fd)
            info = os.fstat(fd)
            require(stat.S_ISREG(info.st_mode) and info.st_uid == uid and stat.S_IMODE(info.st_mode) == 0o600
                    and info.st_nlink == 1, 'RENEW_LOCK_METADATA')
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        host_key = Path('/var/lib/systemd/credential.secret').lstat()
        require(stat.S_ISREG(host_key.st_mode) and host_key.st_uid == 0 and stat.S_IMODE(host_key.st_mode) == 0o400
                and host_key.st_nlink == 1, 'RENEW_HOST_KEY_METADATA')
        tls = load_tls()
        prior = preflight(tls)
        active = [Path('/etc/ido-mobile-candidate-v1') / n for n in ('tls.cred', 'runtime.cred', 'ai.cred', 'receipt.json')]
        active.append(Path('/etc/nginx/ido-mobile-candidate/authority.pem'))
        active += [Path('/etc/systemd/system') / name for unit in UNITS
                   for name in (unit, unit + '.d/90-ido-ai-experience.conf', unit + '.d/80-ido-login-theme.conf')]
        state_path = Path('/var/lib/ido-mobile-candidate-v1/state.json')
        state_raw = D.read(state_path, 16384, owner)
        before = {str(p): bytes(D.read(p)) for p in active}
        new, issuer, pin = generate()
        material = tls.validate_tls(json.dumps(new).encode('ascii'), ID, pin)
        try:
            report = material.report
            require(report['notAfterEpoch'] - report['notBeforeEpoch'] >= 89 * 86400, 'RENEW_VALIDITY_SHORT')
        finally:
            material.close()
        ciphers = {'tls.cred': seal('tls', new), 'issuer.cred': seal('tls-issuer', issuer)}
        require(all(bytes(D.read(Path(p))) == raw for p, raw in before.items()), 'RENEW_ACTIVE_INPUT_CHANGED')
        preflight(tls)
        require(D.read(state_path, 16384, owner) == state_raw, 'RENEW_STATE_CHANGED')
        current_host_key = Path('/var/lib/systemd/credential.secret').lstat()
        require((current_host_key.st_dev, current_host_key.st_ino, current_host_key.st_mtime_ns) ==
                (host_key.st_dev, host_key.st_ino, host_key.st_mtime_ns), 'RENEW_HOST_KEY_CHANGED')
        STAGE.mkdir(mode=0o700)
        for name, raw in ciphers.items():
            write_new(STAGE / name, raw)
        write_new(STAGE / 'authority.pem', new['authorityPem'].encode('ascii'))
        write_new(STAGE / 'before-state.json', state_raw)
        backups = STAGE / 'before'
        backups.mkdir(mode=0o700)
        for index, (path, raw) in enumerate(before.items()):
            write_new(backups / str(index), raw)
        receipt = {'format': 'ido-internal-tls-renewal-stage-v1', 'status': 'tls-renewal-staged-not-installed',
                       'executionId': ID, 'previousAuthority': OLD_PIN, 'authorityPin': pin, 'tlsReport': report, 'previousTls': prior,
                       'runtimeTemplate': TEMPLATE, 'runtimeManifest': MANIFEST, 'beforeStateSha256': sha(state_raw),
                       'before': {p: {'backup': 'before/' + str(i), 'bytes': len(raw), 'sha256': sha(raw)}
                               for i, (p, raw) in enumerate(before.items())},
                       'files': {name: {'bytes': len(raw), 'sha256': sha(raw)} for name, raw in ciphers.items()},
                       'servicesStarted': 0, 'activeFilesChanged': 0, 'mobileBuilds': 0, 'databaseWrites': 0}
        raw = json.dumps(receipt, sort_keys=True, separators=(',', ':')).encode('ascii') + b'\n'
        write_new(STAGE / 'receipt.json', raw)
        for path in (backups, STAGE, PRIVATE):
            fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)
        return {'status': receipt['status'], 'authorityPin': pin, 'leafExpiresEpoch': report['notAfterEpoch'],
                    'receiptSha256': sha(raw), 'servicesStarted': 0, 'activeFilesChanged': 0, 'databaseWrites': 0}
    finally:
        for fd in reversed(locks):
            os.close(fd)


def main():
    try:
        print(json.dumps(prepare(), sort_keys=True), flush=True)
        return 0
    except Exception as error:  # noqa: BLE001 - terminal boundary redacts private child/crypto data and fails
        import re
        code = str(error)
        if not re.fullmatch(r'(RENEW|TLS|DIAG|CREDENTIAL)_[A-Z0-9_]{1,100}', code):
            code = type(error).__name__
        print(json.dumps({'status': 'tls-renewal-preparation-stopped', 'code': code,
                              'servicesStarted': 0, 'activeFilesChanged': 0, 'preserveStageIfPresent': True}), flush=True)
        return 1
