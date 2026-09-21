"""Load the exact existing Progress implementation from a protected public file.

No target authorization, credential loading, Progress construction or CLI here.
The maintenance entry point must still verify its host and pinned baseline.
"""
import hashlib
import os
from pathlib import Path
import stat
import types

COMMON_SHA256 = '087c757c62e93992b041b44af16ebe4730d073e9900d6f4d0dd48fb1972c7e07'


def require(ok):
    if not ok:
        raise ValueError('DESIGNER_MAINTENANCE_COMMON_REFUSED')


def load_common(path):
    path = Path(path)
    require(path.is_absolute())
    for parent in path.parents:
        meta = parent.lstat()
        require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == 0 and not meta.st_mode & 0o022)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_nlink == 1
                and not before.st_mode & 0o022 and 0 < before.st_size <= 65536)
        with os.fdopen(fd, 'rb', closefd=False) as stream:
            raw = stream.read(65537)
        identity = lambda m: (m.st_dev, m.st_ino, m.st_mode, m.st_uid, m.st_gid,
                              m.st_size, m.st_nlink, m.st_mtime_ns, m.st_ctime_ns)
        require(len(raw) == before.st_size and identity(before) == identity(os.fstat(fd)) == identity(path.lstat()))
        require(hashlib.sha256(raw).hexdigest() == COMMON_SHA256)
    finally:
        os.close(fd)
    result = types.ModuleType('verified_designer_deployment_common')
    result.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), result.__dict__)
    return result
