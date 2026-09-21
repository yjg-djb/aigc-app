"""Read-only bundle verifier. Manifest digest must come from trusted delivery.

The caller must independently verify this file before executing it. No install,
module execution, image loading, maintenance lease or service commands here.
"""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import socket
import stat
import sys

ROOT = Path('/srv/ido-mobile-candidate-v1/order-expiry-tools-20260921-v1')
MANIFEST = 'order-expiry-tools-manifest.json'


def require(value):
    if value is not True:
        raise ValueError('ORDER_EXPIRY_INSTALLATION_REFUSED')


def identity(value):
    return (value.st_dev, value.st_ino, value.st_mode, value.st_uid, value.st_gid,
            value.st_nlink, value.st_size, value.st_mtime_ns, value.st_ctime_ns)


def verify(expected_sha):
    require(sys.platform == 'linux' and os.geteuid() == 0
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
    require(type(expected_sha) is str and re.fullmatch('[a-f0-9]{64}', expected_sha) is not None)
    snapshots = {}
    def directory(path):
        for parent in (path, *path.parents):
            value = parent.lstat()
            require(stat.S_ISDIR(value.st_mode) and value.st_uid == 0 and not value.st_mode & 0o022)
            if parent in snapshots:
                require(snapshots[parent] == identity(value))
            else:
                snapshots[parent] = identity(value)
    def read(path):
        directory(path.parent)
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
        try:
            value = os.fstat(fd)
            require(stat.S_ISREG(value.st_mode) and value.st_uid == 0 and value.st_nlink == 1
                    and stat.S_IMODE(value.st_mode) == 0o444 and 0 < value.st_size <= 262144)
            with os.fdopen(fd, 'rb', closefd=False) as stream:
                raw = stream.read(262145)
            require(len(raw) == value.st_size and identity(value) == identity(os.fstat(fd)) == identity(path.lstat()))
            snapshots[path] = identity(value)
            return raw
        finally:
            os.close(fd)
    raw = read(ROOT / MANIFEST)
    require(hashlib.sha256(raw).hexdigest() == expected_sha)
    manifest = json.loads(raw)
    require(set(manifest) == {'format', 'files'} and manifest['format'] == 'ido-order-expiry-tools-v1')
    files = manifest['files']
    require(type(files) is dict and 1 <= len(files) <= 64)
    for name in files:
        p = PurePosixPath(name)
        require(type(name) is str and len(p.parts) == 2 and p.parts[0] in ('mobile-candidate', 'management')
                and p.suffix == '.py' and '..' not in p.parts and '\\' not in name and str(p) == name)
    expected_names = {MANIFEST, *files}
    def inventory():
        found = set()
        for parent, dirs, names in os.walk(ROOT, followlinks=False):
            directory(Path(parent))
            for child in dirs:
                path = Path(parent) / child
                require(str(path.relative_to(ROOT)) in ('mobile-candidate', 'management'))
                directory(path)
            found.update(str((Path(parent) / name).relative_to(ROOT)).replace('\\', '/') for name in names)
        return found
    require(inventory() == expected_names)
    result = {}
    for name, wanted in files.items():
        content = read(ROOT / name)
        require(wanted == {'bytes': len(content), 'sha256': hashlib.sha256(content).hexdigest()})
        result[name] = content
    require(inventory() == expected_names)
    require(all(identity(path.lstat()) == snapshot for path, snapshot in snapshots.items()))
    return result
