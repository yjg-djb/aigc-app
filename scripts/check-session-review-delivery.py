"""Read-only archive and optional fixed server target check. Never extract/install."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import socket
import stat
import sys
import tarfile

ARCHIVE_PIN = '2ef97737d504d779a37d23fe2ea1ccfa59671254a6d12d48d65d3ae099dbe536'
INVENTORY_PIN = '116232acc099a7526d0a8a2599be0f006d28db67d79dcbfe3a95031824dff7b2'
BASE = Path('/srv/ido-mobile-candidate-v1')
TARGETS = ('management-session-review-20260920-v1', 'session-review-tools-20260920-v1',
           'session-review-preflight-20260921-v1')


def require(value):
    if value is not True:
        raise ValueError('SESSION_DELIVERY_CHECK_REFUSED')


def bounded(path, limit):
    with path.open('rb') as stream:
        raw = stream.read(limit + 1)
    require(0 < len(raw) <= limit)
    return raw


def verify(archive, inventory):
    require(hashlib.sha256(inventory).hexdigest() == INVENTORY_PIN)
    record = json.loads(inventory)
    require(hashlib.sha256(archive).hexdigest() == record['archiveSha256'] == ARCHIVE_PIN
            and len(archive) == record['archiveBytes'])
    expected = set(record['directories']) | set(record['files'])
    with tarfile.open(fileobj=io.BytesIO(archive), mode='r:') as tar:
        members = tar.getmembers()
        require(len(members) == len(expected) and {m.name for m in members} == expected)
        for member in members:
            path = PurePosixPath(member.name)
            require(not path.is_absolute() and '..' not in path.parts and path.parts[0] in TARGETS
                    and '\\' not in member.name and str(path) == member.name)
            require(member.uid == member.gid == member.mtime == 0 and not member.pax_headers)
            if member.name in record['directories']:
                require(member.isdir() and member.mode == 0o755)
            else:
                require(member.isfile() and member.mode == 0o444)
                raw = tar.extractfile(member).read()
                require(record['files'][member.name] == {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest(), 'mode': '0444'})
    return record


def check_target():
    require(sys.platform == 'linux' and os.geteuid() == 0
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
    for path in (BASE, *BASE.parents):
        value = path.lstat()
        require(stat.S_ISDIR(value.st_mode) and value.st_uid == 0 and not value.st_mode & 0o022)
    for name in TARGETS:
        try:
            (BASE / name).lstat()
        except FileNotFoundError:
            continue
        raise ValueError('SESSION_DELIVERY_TARGET_EXISTS')
    # Point-in-time evidence, not a reservation; installer must recheck atomically.
    return {'targetDirectoriesAbsent': True, 'targetReserved': False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', type=Path, required=True)
    parser.add_argument('--inventory', type=Path, required=True)
    parser.add_argument('--check-target', action='store_true')
    args = parser.parse_args()
    record = verify(bounded(args.archive, 8 * 1024 * 1024), bounded(args.inventory, 128 * 1024))
    result = {'status': 'delivery-verified-not-installed', 'files': len(record['files']), 'archiveSha256': ARCHIVE_PIN}
    if args.check_target:
        result.update(check_target())
    print(json.dumps(result, sort_keys=True))


if __name__ == '__main__':
    main()
