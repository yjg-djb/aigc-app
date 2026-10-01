"""Read fixed TLS material in memory and emit public diagnostics; never restart services."""
import ctypes
import datetime
import hashlib
import importlib.util
import json
import os
import re
import resource
import socket
import stat
import subprocess
import time
from pathlib import Path

ID = '34bcd68236c945dcaa6c181b1d505867'
PIN = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
ROOT = Path('/srv/ido-mobile-candidate-v1/workspace-drafts-20261001-v1/runtime')
PINS = {
    'linux-tls.py': '3cce2835f9a18f6ce4d8b38720e9c764d550b472aab856994793ac469954d033',
    'linux-credentials.py': '124b4fc5c371dcf479d4c7993454bea7f3289bae561ad3d39e89c4d77e5376e3',
}
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C', 'LC_ALL': 'C'}


def require(ok, code):
    if not ok:
        raise ValueError(code)


def read(path, limit=65536, owner=0):
    require(not any(p.is_symlink() for p in [path, *path.parents]), 'DIAG_LINK_REFUSED')
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_uid == owner
                and not info.st_mode & 0o022 and info.st_nlink == 1
                and 0 < info.st_size <= limit, 'DIAG_FILE_METADATA')
        raw = bytearray()
        while len(raw) <= limit:
            block = os.read(fd, min(4096, limit + 1 - len(raw)))
            if not block:
                break
            raw.extend(block)
        after = os.fstat(fd)
        named = path.lstat()
        identity = lambda s: (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns)
        require(len(raw) == info.st_size and identity(info) == identity(after)
                and identity(after) == identity(named), 'DIAG_FILE_CHANGED')
        return raw
    finally:
        os.close(fd)


def command(args, data):
    result = subprocess.run(args, input=data, capture_output=True, timeout=20, env=ENV, check=False)
    if result.returncode != 0:
        raise ValueError('TLS_DECRYPT_FAILED' if args[0].endswith('systemd-creds') else 'TLS_PUBLIC_CERT_PARSE_FAILED')
    require(len(result.stdout) <= 65536, 'DIAG_OUTPUT_LIMIT')
    return bytearray(result.stdout)


def public_dates(pem, tls):
    output = command(['/usr/bin/openssl', 'x509', '-noout', '-dates'], pem.encode('ascii')).decode('ascii')
    fields = dict(line.split('=', 1) for line in output.splitlines())
    before = tls.ssl.cert_time_to_seconds(fields['notBefore'])
    after = tls.ssl.cert_time_to_seconds(fields['notAfter'])
    utc = datetime.timezone.utc
    return {'notBeforeUtc': datetime.datetime.fromtimestamp(before, utc).isoformat(),
            'notAfterUtc': datetime.datetime.fromtimestamp(after, utc).isoformat(),
            'remainingDays': round((after - time.time()) / 86400, 3)}


def inspect_tls(tls, raw):
    value = tls.parse_tls(raw, ID, PIN)
    leaf = tls.certificates(value['certificatePem'], 4)[0][0]
    report = {'leaf': public_dates(leaf, tls), 'authority': public_dates(value['authorityPem'], tls),
              'minimumRemainingDays': tls.MIN_LEAF_REMAINING / 86400,
              'checkedAtUtc': datetime.datetime.now(datetime.timezone.utc).isoformat()}
    material = None
    try:
        material = tls.validate_tls(raw, ID, PIN)
        report.update(status='tls-valid', code=None)
    except tls.Error as error:
        code = str(error)
        report.update(status='tls-invalid', code=code if re.fullmatch(r'(TLS|CREDENTIAL)_[A-Z0-9_]{1,90}', code) else 'TLS_ERROR')
    finally:
        if material is not None:
            material.close()
    return report


def public_state():
    import pwd
    path = Path('/var/lib/ido-mobile-candidate-v1/state.json')
    value = json.loads(read(path, 16384, pwd.getpwnam('ecs-user').pw_uid))
    require(value.get('executionId') == ID and value.get('authoritySha256') == PIN, 'DIAG_STATE_BINDING')
    require(value.get('status') in ('prepared', 'starting', 'ready', 'stopped', 'recovery-required'), 'DIAG_STATE_STATUS')
    template = value.get('runtimeTemplateSha256')
    require(isinstance(template, str) and re.fullmatch('[a-f0-9]{64}', template), 'DIAG_STATE_TEMPLATE')
    return {'status': value['status'], 'template': template, 'pendingPresent': value.get('pending') is not None,
            'resourceCounts': {k: len(value['resources'][k]) for k in ('container', 'network', 'volume')}}


def main():
    raw = bytearray()
    try:
        require(os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'DIAG_TARGET')
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        libc = ctypes.CDLL(None)
        require(libc.prctl(4, 0, 0, 0, 0) == 0, 'DIAG_PROCESS_PROTECTION')
        with open('/proc/self/coredump_filter', 'w', encoding='ascii') as stream:
            stream.write('0\n')
        for name, pin in PINS.items():
            require(hashlib.sha256(read(ROOT / name)).hexdigest() == pin, 'DIAG_SOURCE_CHANGED')
        spec = importlib.util.spec_from_file_location('fixed_tls', ROOT / 'linux-tls.py')
        tls = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(tls)
        cipher = read(Path('/etc/ido-mobile-candidate-v1/tls.cred'))
        raw = command(['/usr/bin/systemd-creds', 'decrypt', '--name=tls', '--newline=no', '-', '-'], cipher)
        print('TLS_RESULT ' + json.dumps(inspect_tls(tls, raw), sort_keys=True), flush=True)
        print('RUNTIME ' + json.dumps(public_state(), sort_keys=True), flush=True)
        folder = Path('/var/lib/ido-ai-deployment-' + ID) / 'workspace-confirmed-switch-20261001-v1'
        names = ('new-selected', 'after-start-claim', 'old-selected', 'before-start-claim', 'recovered-old', 'cleanup-complete', 'complete')
        print('STEP_FILES ' + json.dumps({name: (folder / (name + '.json')).is_file() for name in names}), flush=True)
        print('TLS_READONLY_DONE servicesRestarted=0 databaseWrites=0')
    except Exception as error:  # noqa: BLE001 - CLI boundary emits only a code and exits nonzero; never private exception text
        code = str(error)
        if not re.fullmatch(r'(DIAG|TLS|CREDENTIAL)_[A-Z0-9_]{1,90}', code):
            code = type(error).__name__
        print('TLS_DIAG_FAILED ' + json.dumps({'code': code}), flush=True)
        return 1
    finally:
        raw[:] = b'\0' * len(raw)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
