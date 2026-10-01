"""Extract the sealed server build inputs once and build; never deploy or migrate."""
import hashlib
import io
import os
import re
import socket
import subprocess
import sys
import tarfile
from pathlib import Path, PurePosixPath


def main():
    if os.geteuid() != 0 or socket.gethostname().split('.')[0] != 'ido-staging-app-01':
        raise ValueError('WRONG_HOST')
    source = Path('/home/ecs-user/ido-workspace-images-20261001.tar.gz')
    target = Path('/srv/ido-mobile-candidate-v1/workspace-images-20261001-v1')
    if any(p.is_symlink() for p in [source, *source.parents]) or not source.is_file():
        raise ValueError('ARCHIVE_PATH')
    with source.open('rb') as stream:
        raw = stream.read(4 * 1024**2 + 1)
    if hashlib.sha256(raw).hexdigest() != '__ARCHIVE_SHA__':
        raise ValueError('ARCHIVE_DIGEST')
    for parent in [target.parent, *target.parent.parents]:
        stat = parent.lstat()
        if parent.is_symlink() or not parent.is_dir() or stat.st_uid != 0 or stat.st_mode & 0o022:
            raise ValueError('BUILD_PARENT_PROTECTION')
    if target.exists() or target.is_symlink():
        raise ValueError('BUILD_DIRECTORY_EXISTS_PRESERVE_RECEIPTS')
    with tarfile.open(fileobj=io.BytesIO(raw), mode='r:gz') as tar:
        items = tar.getmembers()
        if len(items) > 128 or sum(item.size for item in items) > 4 * 1024**2:
            raise ValueError('ARCHIVE_LIMIT')
        names = set()
        for item in items:
            p = PurePosixPath(item.name)
            if (not item.isfile() or p.is_absolute() or '..' in p.parts or '\\' in item.name
                    or str(p) != item.name or item.name in names or not 0 < item.size <= 2 * 1024**2):
                raise ValueError('ARCHIVE_MEMBER')
            names.add(item.name)
        target.mkdir(mode=0o700)
        for item in items:
            path = target / 'source' / item.name
            path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with path.open('xb') as stream:
                stream.write(tar.extractfile(item).read())
            path.chmod(0o444)
    print('Build inputs verified. Building API and Agent; running services remain unchanged.', flush=True)
    result = subprocess.run([sys.executable, '-I', '-B', str(target / 'source/offline-build.py'),
                             '--delivery-sha256', '__DELIVERY_SHA__'], check=False)
    if result.returncode:
        raise SystemExit(result.returncode)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, tarfile.TarError) as error:
        code = str(error)
        if not re.fullmatch('[A-Z_]{1,100}', code):
            code = type(error).__name__
        raise SystemExit('WORKSPACE_BUILD_LAUNCH_STOPPED: ' + code + '; preserve files; no deployment was attempted') from None
