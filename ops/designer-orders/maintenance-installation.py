"""Verify the fixed maintenance bundle before importing any of its algorithms.

The launcher independently pins this verifier and the manifest digest. Neither
the manifest nor a successful check grants permission to mutate live services.
"""
import hashlib
import io
import json
import os
from pathlib import Path
import re
import socket
import stat
import sys
import tarfile

ROOT = Path('/srv/ido-mobile-candidate-v1/designer-maintenance-tools-review-20260922-v1')
MANIFEST = 'designer-maintenance-tools-manifest.json'
FORMAT = 'ido-designer-maintenance-tools-v1'
DESIGNER = ('installation', 'host-entry', 'common', 'flow', 'stop-guard', 'backup', 'backup-engine',
            'host-key', 'journal', 'database', 'worker', 'channel', 'selection', 'service-control',
            'runtime-binding', 'successor-database', 'transition-worker', 'state-transition', 'review')
MOBILE = ('transition-worker', 'transition-channel', 'host', 'database', 'service-control', 'unit-switch', 'runtime-binding', 'proof-window')
FILES = frozenset(['designer-orders/maintenance-' + name + '.py' for name in DESIGNER] +
    ['designer-orders/' + name + '.ts' for name in ('maintenance-entry', 'maintenance-input',
        'maintenance-channel', 'maintenance-migration', 'maintenance-readback', 'atomic-migration')] +
    ['mobile-candidate/session-review-' + name + '.py' for name in MOBILE] +
    ['designer-orders/' + name for name in ('renew-review.py', 'renew-review.mjs', 'renew-review-host.py',
                                         'stage-reviewed-delivery.py')])


def require(ok):
    if ok is not True:
        raise ValueError('DESIGNER_HOST_INSTALLATION_REFUSED')


def identity(meta):
    return (meta.st_dev, meta.st_ino, meta.st_mode, meta.st_uid, meta.st_gid,
            meta.st_nlink, meta.st_size, meta.st_mtime_ns, meta.st_ctime_ns)


def read(path, limit=262144):
    path = Path(path)
    require(path.is_absolute())
    parents = {}
    for parent in path.parents:
        meta = parent.lstat()
        require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == 0 and not meta.st_mode & 0o022)
        parents[parent] = identity(meta)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        meta = os.fstat(fd)
        require(stat.S_ISREG(meta.st_mode) and meta.st_uid == 0 and meta.st_nlink == 1
                and stat.S_IMODE(meta.st_mode) == 0o444 and 0 < meta.st_size <= limit)
        with os.fdopen(fd, 'rb', closefd=False) as stream:
            raw = stream.read(limit + 1)
        require(len(raw) == meta.st_size and identity(meta) == identity(os.fstat(fd)) == identity(path.lstat()))
        require(all(identity(parent.lstat()) == value for parent, value in parents.items()))
        return raw
    finally:
        os.close(fd)


def decode(raw):
    def pairs(items):
        value = {}
        for key, item in items:
            require(key not in value)
            value[key] = item
        return value
    def invalid(_):
        raise ValueError('DESIGNER_HOST_JSON_INVALID')
    return json.loads(raw, object_pairs_hook=pairs, parse_constant=invalid)


def verify(expected_sha):
    return verify_at(ROOT, expected_sha)


def verify_at(root, expected_sha):
    require(root in (ROOT, ROOT.with_name('.' + ROOT.name + '.staging')))
    require(sys.platform == 'linux' and os.geteuid() == 0
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
    require(type(expected_sha) is str and re.fullmatch('[a-f0-9]{64}', expected_sha) is not None)
    raw = read(root / MANIFEST)
    require(hashlib.sha256(raw).hexdigest() == expected_sha)
    manifest = decode(raw)
    require(set(manifest) == {'format', 'sourceCommit', 'files'}
            and manifest['format'] == FORMAT
            and re.fullmatch('[a-f0-9]{40}', manifest['sourceCommit']) is not None
            and type(manifest['files']) is dict and set(manifest['files']) == FILES)
    directories={str(parent) for name in FILES for parent in Path(name).parents if str(parent)!='.'}
    def inventory():
        found = set()
        for parent, folders, names in os.walk(root, followlinks=False):
            for folder in folders:
                path = Path(parent) / folder
                meta = path.lstat()
                require(path.relative_to(root).as_posix() in directories
                        and stat.S_ISDIR(meta.st_mode) and meta.st_uid == 0 and not meta.st_mode & 0o022)
            found.update((Path(parent) / name).relative_to(root).as_posix() for name in names)
        return found
    require(inventory() == FILES | {MANIFEST})
    sources = {}
    for name, pin in manifest['files'].items():
        content = read(root / name)
        require(pin == {'bytes': len(content), 'sha256': hashlib.sha256(content).hexdigest()})
        sources[name] = content
    require(read(root / MANIFEST) == raw and inventory() == FILES | {MANIFEST})
    # Catch same-size replacement between individual reads before module import.
    require(all(read(root / name) == content for name, content in sources.items()))
    return sources


def install(raw, archive_sha, manifest_sha):
    """Public code only; bounded extraction, immutable stage, atomic directory rename.

    Does not execute bundle code, load images, stop services, read credentials or
    acquire the deployment lock. An existing different destination is preserved.
    """
    require(sys.platform == 'linux' and os.geteuid() == 0
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
    require(type(raw) is bytes and 0 < len(raw) <= 2 * 1024 * 1024
            and hashlib.sha256(raw).hexdigest() == archive_sha)
    files = {}
    with tarfile.open(fileobj=io.BytesIO(raw), mode='r:gz') as archive:
        for member in archive:
            require(member.name in FILES | {MANIFEST} and member.name not in files
                    and member.isfile() and not member.issparse() and not member.linkname
                    and member.mode == 0o444 and 0 < member.size <= 262144)
            with archive.extractfile(member) as stream:
                content = stream.read(262145)
            require(len(content) == member.size)
            files[member.name] = content
            require(sum(len(value) for value in files.values()) <= 2 * 1024 * 1024)
    require(set(files) == FILES | {MANIFEST} and hashlib.sha256(files[MANIFEST]).hexdigest() == manifest_sha)
    manifest = decode(files[MANIFEST])
    require(manifest['files'] == {name: {'bytes': len(files[name]), 'sha256': hashlib.sha256(files[name]).hexdigest()}
                                 for name in FILES})
    if ROOT.exists() or ROOT.is_symlink():
        require(verify(manifest_sha) == {name: files[name] for name in FILES})
        return {'status': 'maintenance-tools-already-installed', 'files': len(FILES)}
    def directory(path):
        for parent in (path, *path.parents):
            meta = parent.lstat()
            require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == 0 and not meta.st_mode & 0o022)
    def sync(path):
        fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    stage = ROOT.with_name('.' + ROOT.name + '.staging')
    directory(ROOT.parent)
    if not stage.exists() and not stage.is_symlink():
        stage.mkdir(mode=0o755)
        sync(stage.parent)
    directory(stage)
    directories={parent.as_posix() for name in FILES for parent in Path(name).parents if str(parent)!='.'}
    for folder in sorted(directories,key=lambda name:(name.count('/'),name)):
        path = stage / folder
        if not path.exists() and not path.is_symlink():
            path.mkdir(mode=0o755)
            sync(stage)
        directory(path)
    for name, content in sorted(files.items()):
        path = stage / name
        if path.exists() or path.is_symlink():
            require(read(path) == content)
        else:
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o444)
            with os.fdopen(fd, 'wb') as stream:
                stream.write(content)
                stream.flush()
                os.fsync(stream.fileno())
            sync(path.parent)
    require(verify_at(stage, manifest_sha) == {name: files[name] for name in FILES})
    require(not ROOT.exists() and not ROOT.is_symlink())
    os.rename(stage, ROOT)
    sync(ROOT.parent)
    require(verify(manifest_sha) == {name: files[name] for name in FILES})
    return {'status': 'maintenance-tools-installed', 'files': len(FILES)}
