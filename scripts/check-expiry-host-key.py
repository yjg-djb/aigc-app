"""Check existing host-key wrapping with random test bytes; never print secrets.

No service commands, database access, file writes or host-key setup. Requires an
existing protected systemd host key. Does not prove off-host disaster recovery.
"""
import base64
import json
import os
from pathlib import Path
import resource
import socket
import stat
import subprocess
import sys

KEY = Path('/var/lib/systemd/credential.secret')
CREDS = '/usr/bin/systemd-creds'
NAME = 'management-backup-key'
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C', 'LC_ALL': 'C'}


def require(value, code):
    if not value:
        raise ValueError(code)


def identity(s):
    return (s.st_dev, s.st_ino, s.st_mode, s.st_uid, s.st_gid,
            s.st_nlink, s.st_size, s.st_mtime_ns, s.st_ctime_ns)


def host_key_state():
    for p in KEY.parents:
        s = p.lstat()
        require(stat.S_ISDIR(s.st_mode) and s.st_uid == 0 and not s.st_mode & 0o022,
                'UNTRUSTED_HOST_KEY_PARENT')
    s = KEY.lstat()
    require(stat.S_ISREG(s.st_mode) and s.st_uid == 0 and s.st_nlink == 1
            and stat.S_IMODE(s.st_mode) in (0o400, 0o600) and 0 < s.st_size <= 65536,
            'EXISTING_PROTECTED_HOST_KEY_REQUIRED')
    return identity(s)


def command(args, data):
    return subprocess.run([CREDS, *args], input=data, capture_output=True,
                          timeout=15, env=ENV, check=False)


def check(snapshot=host_key_state, run=command):
    before = snapshot()  # Fail before encrypt could implicitly create a host key.
    key = os.urandom(32)
    sealed = run(['encrypt', '--with-key=host', '--name=' + NAME, '-', '-'], key)
    require(sealed.returncode == 0 and 0 < len(sealed.stdout) <= 16384, 'HOST_WRAP_FAILED')
    blob = sealed.stdout
    recovered = run(['decrypt', '--name=' + NAME, '-', '-'], blob)
    require(recovered.returncode == 0 and recovered.stdout == key, 'HOST_UNWRAP_MISMATCH')
    # systemd-creds envelopes are base64. Damage decoded authenticated bytes,
    # keeping valid transport encoding, so rejection is not just a parse test.
    raw = base64.b64decode(b''.join(blob.split()), validate=True)
    require(len(raw) >= 32, 'HOST_ENVELOPE_INVALID')
    damaged = base64.b64encode(raw[:-1] + bytes([raw[-1] ^ 1])) + b'\n'
    for args, content in ((['decrypt', '--name=expiry-wrong-name', '-', '-'], blob),
                          (['decrypt', '--name=' + NAME, '-', '-'], damaged)):
        result = run(args, content)
        require(result.returncode != 0 and not result.stdout, 'UNAUTHENTICATED_KEY_OUTPUT')
    require(snapshot() == before, 'HOST_KEY_CHANGED')
    return {'status': 'existing-host-key-check-passed', 'roundTripMatched': True,
            'wrongNameRejected': True, 'tamperedEnvelopeRejected': True,
            'hostKeyMetadataUnchanged': True, 'serviceSwitches': 0,
            'liveDatabaseAccess': False, 'offHostRecoveryVerified': False}


if __name__ == '__main__':
    try:
        require(sys.argv[1:] == ['--check-existing-host-key'] and sys.platform == 'linux'
                and os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01',
                'EXPLICIT_TARGET_REQUIRED')
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        print(json.dumps(check(), sort_keys=True))
    except Exception as error:
        print(json.dumps({'status': 'host-key-check-refused', 'type': type(error).__name__}))
        raise SystemExit(1)
