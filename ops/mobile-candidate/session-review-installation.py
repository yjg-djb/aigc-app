"""Read-only pinned maintenance-tool installation verifier; no CLI or install.

The outer launcher must independently trust this verifier and its manifest pin.
Verification returns bytes only, never executes them or grants maintenance.
"""
import hashlib
import json
import os
from pathlib import Path
import socket
import stat
import sys

ROOT = Path('/srv/ido-mobile-candidate-v1/session-review-tools-20260920-v1')
MANIFEST = 'session-review-tools-manifest.json'
MANIFEST_PIN = 'b77550941301f8da10830f52ae8f5a7dad8fd0184aa843d6af3015ba9c816670'
ID = '34bcd68236c945dcaa6c181b1d505867'
LIMIT = 262144


def require(value):
    if value is not True:
        raise ValueError('SESSION_INSTALLATION_REFUSED')


def identity(value):
    return (value.st_dev, value.st_ino, value.st_mode, value.st_uid, value.st_gid,
            value.st_nlink, value.st_size, value.st_mtime_ns, value.st_ctime_ns)


def verify_installation():
    require(sys.platform == 'linux' and os.geteuid() == 0
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
    directories, links, snapshots = [], [], {}
    try:
        flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
        parent = os.open('/', flags)
        directories.append(parent)
        for name in ROOT.parts[1:]:
            owner = os.fstat(parent)
            require(owner.st_uid == 0 and not owner.st_mode & 0o022)
            child = os.open(name, flags, dir_fd=parent)
            directories.append(child)
            links.append((parent, name, child))
            parent = child
        owner = os.fstat(parent)
        require(owner.st_uid == 0 and stat.S_IMODE(owner.st_mode) in (0o700, 0o755))
        def read(name):
            fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=parent)
            try:
                before = os.fstat(fd)
                require(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_nlink == 1
                        and stat.S_IMODE(before.st_mode) == 0o444 and 0 < before.st_size <= LIMIT)
                raw = bytearray()
                while len(raw) <= LIMIT:
                    block = os.read(fd, min(4096, LIMIT + 1 - len(raw)))
                    if not block:
                        break
                    raw.extend(block)
                require(len(raw) == before.st_size and identity(before) == identity(os.fstat(fd))
                        == identity(os.stat(name, dir_fd=parent, follow_symlinks=False)))
                snapshots[name] = identity(before)
                return bytes(raw)
            finally:
                os.close(fd)
        raw = read(MANIFEST)
        require(hashlib.sha256(raw).hexdigest() == MANIFEST_PIN)
        manifest = json.loads(raw)
        require(set(manifest) == {'format', 'executionId', 'files'}
                and manifest['format'] == 'ido-session-review-tools-v1' and manifest['executionId'] == ID)
        files = manifest['files']
        require(type(files) is dict and 1 <= len(files) <= 32)
        require(all(type(name) is str and name.endswith('.py') and Path(name).name == name
                    and '/' not in name and '\\' not in name for name in files))
        require(set(os.listdir(parent)) == {*files, MANIFEST})
        result = {}
        for name, expected in files.items():
            content = read(name)
            require(expected == {'bytes': len(content), 'sha256': hashlib.sha256(content).hexdigest()})
            result[name] = content
        require(set(os.listdir(parent)) == {*files, MANIFEST})
        for name, expected in snapshots.items():
            require(identity(os.stat(name, dir_fd=parent, follow_symlinks=False)) == expected)
        for ancestor, name, child in links:
            first, named = os.fstat(child), os.stat(name, dir_fd=ancestor, follow_symlinks=False)
            require(identity(first) == identity(named) and first.st_uid == 0 and not first.st_mode & 0o022)
        return result
    finally:
        for fd in reversed(directories):
            os.close(fd)
