"""Short-lived maintenance transport; only public operator receipts leave stdout."""
import hashlib
import json
import os
import re
import stat
import subprocess
import sys
import types
from pathlib import Path

ID = '34bcd68236c945dcaa6c181b1d505867'
READER = Path('/srv/ido-mobile-candidate-v1/saved-work-20261002-v1/runtime/linux-credentials.py')
READER_SHA = '124b4fc5c371dcf479d4c7993454bea7f3289bae561ad3d39e89c4d77e5376e3'
CIPHER = Path('/etc/ido-mobile-candidate-v1/runtime.cred')
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C', 'LC_ALL': 'C'}


def require(ok):
    if ok is not True:
        raise ValueError('SAVED_WORK_MAINTENANCE_REFUSED')


def protect():
    import ctypes
    import resource
    require(sys.platform == 'linux' and os.geteuid() == 0)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    require(ctypes.CDLL(None).prctl(4, 0, 0, 0, 0) == 0)


def read(path, limit):
    for parent in path.parents:
        info = parent.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_nlink == 1
                and not before.st_mode & 0o022 and 0 < before.st_size <= limit)
        signature = lambda s: (s.st_dev, s.st_ino, s.st_mode, s.st_uid, s.st_nlink,
                               s.st_size, s.st_mtime_ns, s.st_ctime_ns)
        raw = bytearray()
        while len(raw) <= limit:
            part = os.read(fd, min(4096, limit + 1 - len(raw)))
            if not part:
                break
            raw.extend(part)
        require(len(raw) == before.st_size and signature(before) == signature(os.fstat(fd))
                == signature(path.lstat()))
        return raw
    finally:
        os.close(fd)


def operate(container, program):
    require(re.fullmatch('[a-f0-9]{64}', container) is not None
            and 0 < len(program.encode('utf-8')) <= 65536)
    source = read(READER, 65536)
    require(hashlib.sha256(source).hexdigest() == READER_SHA)
    cipher = read(CIPHER, 16384)
    require(stat.S_IMODE(CIPHER.lstat().st_mode) == 0o400)
    raw, frame, material = bytearray(), bytearray(), None
    try:
        result = subprocess.run(['/usr/bin/systemd-creds', 'decrypt', '--name=runtime',
            '--newline=no', '-', '-'], input=cipher, capture_output=True, check=False,
            timeout=20, env=ENV)
        require(result.returncode == 0 and 0 < len(result.stdout) <= 4096)
        raw = bytearray(result.stdout)
        del result
        reader = types.ModuleType('pinned_runtime_credentials')
        exec(compile(source, str(READER), 'exec'), reader.__dict__)  # noqa: S102 - exact pinned reader
        material = reader.parse_credentials(raw, ID)
        frame = material.frame('app-db')
        require(re.fullmatch(b'[a-f0-9]{64}\n', frame) is not None)
        require(read(CIPHER, 16384) == cipher and read(READER, 65536) == source)
        # Only the app DB password crosses stdin. Identity passwords and model
        # credentials never enter Docker argv, env options, files or output.
        result = subprocess.run(['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock',
            'exec', '-i', container, 'node', '--input-type=module', '-e', program],
            input=frame, capture_output=True, check=False, timeout=55, env=ENV)
        require(result.returncode == 0 and 0 < len(result.stdout) <= 4096)
        proof = json.loads(result.stdout)
        require(read(CIPHER, 16384) == cipher and read(READER, 65536) == source)
        return proof
    finally:
        raw[:] = b'\0' * len(raw)
        frame[:] = b'\0' * len(frame)
        if material is not None:
            material.close()


def main():
    try:
        protect()
        require(len(sys.argv) == 3)
        proof = operate(sys.argv[1], sys.argv[2])
        print(json.dumps(proof, sort_keys=True), flush=True)
        return 0
    except BaseException:  # noqa: BLE001 - private stderr and exceptions never cross this child boundary
        print(json.dumps({'status': 'saved-work-maintenance-failed',
                          'code': 'SAVED_WORK_MAINTENANCE_REFUSED'}), flush=True)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
