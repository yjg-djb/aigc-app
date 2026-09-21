"""Install the fixed public bundle into three NEW directories; never activate it."""
import argparse
import ctypes
import hashlib
import io
import json
import os
from pathlib import Path
import stat
import tarfile
import types
import uuid

CHECKER_PIN = '3040ff7c230164f8b9a06159d1ce04f770cce0c58dbd0ee4125ff284513b433b'


def checker(path):
    with path.open('rb') as stream:
        source = stream.read(32769)
    if len(source) > 32768 or hashlib.sha256(source).hexdigest() != CHECKER_PIN:
        raise ValueError('INSTALL_CHECKER_PIN_MISMATCH')
    module = types.ModuleType('fixed_delivery_checker')
    exec(compile(source, '<fixed-delivery-checker>', 'exec'), module.__dict__)
    return module


def rename_function():
    fn = ctypes.CDLL(None, use_errno=True).renameat2
    fn.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    fn.restype = ctypes.c_int

    def publish(source_fd, name, target_fd):
        encoded = name.encode('ascii')
        if fn(source_fd, encoded, target_fd, encoded, 1) != 0:  # RENAME_NOREPLACE
            error = ctypes.get_errno()
            raise OSError(error, 'INSTALL_PUBLISH_REFUSED')
    return publish


def install(k, archive, inventory):
    record = k.verify(archive, inventory)
    k.check_target()
    publish = rename_function()  # Reject unsupported OS before creating anything.
    directory_flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    base_fd = os.open(k.BASE, directory_flags)
    stage_fd = None
    stage = '.session-review-stage-' + uuid.uuid4().hex
    published = []
    try:
        current = k.BASE.lstat()
        opened = os.fstat(base_fd)
        k.require((current.st_dev, current.st_ino) == (opened.st_dev, opened.st_ino)
                  and stat.S_ISDIR(opened.st_mode) and opened.st_uid == 0 and not opened.st_mode & 0o022)
        # Preserve any older partial attempt for explicit inspection; never clean it up here.
        k.require(not any(name.startswith('.session-review-stage-') for name in os.listdir(base_fd)))
        os.mkdir(stage, 0o700, dir_fd=base_fd)
        os.fsync(base_fd)
        stage_fd = os.open(stage, directory_flags, dir_fd=base_fd)
        with tarfile.open(fileobj=io.BytesIO(archive), mode='r:') as tar:
            for name in sorted(record['directories'], key=lambda value: (value.count('/'), value)):
                os.mkdir(name, 0o755, dir_fd=stage_fd)
                os.chmod(name, 0o755, dir_fd=stage_fd, follow_symlinks=False)
            for name, expected in record['files'].items():
                raw = tar.extractfile(name).read()
                fd = os.open(name, os.O_RDWR | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=stage_fd)
                try:
                    remaining = memoryview(raw)
                    while remaining:
                        written = os.write(fd, remaining)
                        k.require(written > 0)
                        remaining = remaining[written:]
                    os.fchmod(fd, 0o444)
                    os.fsync(fd)
                    os.lseek(fd, 0, os.SEEK_SET)
                    with os.fdopen(os.dup(fd), 'rb') as stream:
                        saved = stream.read(expected['bytes'] + 1)
                    info = os.fstat(fd)
                    k.require(info.st_uid == info.st_gid == 0 and info.st_nlink == 1
                              and stat.S_IMODE(info.st_mode) == 0o444 and len(saved) == expected['bytes']
                              and hashlib.sha256(saved).hexdigest() == expected['sha256'])
                finally:
                    os.close(fd)
        for name in sorted(record['directories'], key=lambda value: -value.count('/')):
            fd = os.open(name, directory_flags, dir_fd=stage_fd)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)
        os.fsync(stage_fd)
        k.check_target()  # Still only an observation; each publication is atomic NOREPLACE.
        for name in k.TARGETS:
            publish(stage_fd, name, base_fd)
            published.append(name)
            os.fsync(stage_fd)
            os.fsync(base_fd)
        # Only remove this empty staging directory, with identity confirmed.
        info = os.stat(stage, dir_fd=base_fd, follow_symlinks=False)
        k.require((info.st_dev, info.st_ino) == (os.fstat(stage_fd).st_dev, os.fstat(stage_fd).st_ino))
        os.rmdir(stage, dir_fd=base_fd)
        os.fsync(base_fd)
        return {'status': 'files-installed-not-activated', 'files': len(record['files']),
                'published': published, 'serviceOperations': [], 'preflightExecuted': False}
    except Exception:
        # No rollback, retry or deletion after an uncertain/partial publication.
        print(json.dumps({'status': 'installation-stopped-inspect-before-retry', 'stage': stage,
                          'publicationCallsReturned': published, 'serviceOperations': []}), flush=True)
        raise
    finally:
        if stage_fd is not None:
            os.close(stage_fd)
        os.close(base_fd)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--install', action='store_true', required=True)
    parser.add_argument('--archive', type=Path, required=True)
    parser.add_argument('--inventory', type=Path, required=True)
    parser.add_argument('--checker', type=Path, required=True)
    args = parser.parse_args()
    k = checker(args.checker)
    try:
        result = install(k, k.bounded(args.archive, 8 * 1024 * 1024), k.bounded(args.inventory, 128 * 1024))
    except Exception:
        raise SystemExit('SESSION_DELIVERY_INSTALL_REFUSED') from None
    print(json.dumps(result, sort_keys=True))


if __name__ == '__main__':
    main()
