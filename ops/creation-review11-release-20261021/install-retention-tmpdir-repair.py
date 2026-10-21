"""Install or restore a pinned maintenance file; never execute maintenance or cleanup."""
import ast
import base64
import fcntl
import gzip
import hashlib
import json
import os
import socket
import stat
import subprocess
import sys
import tempfile
from pathlib import Path

OLD = 'f7f11637eac493efae0b4ce069423479252d707a3f3df7fa07f263cae6deac4b'
NEW = 'c13bd118a90cdd809a5b602c22899931608e474d454fe6776004237b5185b8c2'
SOURCE = '39b09227d344c52cfb43e08d7da7980337dfce3c'
ID = '34bcd68236c945dcaa6c181b1d505867'
ROOT = Path('/var/lib/ido-ai-deployment-' + ID)
FOLDER = ROOT / 'creation-review10-switch-20261020-v1'
TARGET = FOLDER / 'maintenance.py'
BACKUP = FOLDER / 'maintenance.before-tmpdir-repair-20261021.py'
NAME = 'ido-creation-review10-retention-' + ID
UNITS = Path('/etc/systemd/system')
PINS = {'service': 'c06699056c392fd6ac67f23e24996a870571b5292adaa8f738e9fc6d14f7fbc8',
        'timer': 'bc9fa470cd2e668f626bd39d52a986f69b31d0c60744f7c0a06ba6d64812e46a'}


def check(ok, code):
    if not ok:
        raise SystemExit(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def identity(m):
    return (m.st_dev, m.st_ino, m.st_mode, m.st_uid, m.st_gid, m.st_nlink,
            m.st_size, m.st_mtime_ns, m.st_ctime_ns)


def read(path, mode=0o400):
    for parent in reversed(path.parents):
        m = parent.lstat()
        check(stat.S_ISDIR(m.st_mode) and m.st_uid == 0 and not m.st_mode & 0o022,
              'UNSAFE_PARENT')
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    with os.fdopen(fd, 'rb') as stream:
        m = os.fstat(stream.fileno())
        check(stat.S_ISREG(m.st_mode) and m.st_uid == 0 and m.st_nlink == 1
              and stat.S_IMODE(m.st_mode) == mode and m.st_size < 2000000, 'UNSAFE_FILE')
        raw = stream.read(2000000)
        check(len(raw) == m.st_size and identity(m) == identity(os.fstat(stream.fileno()))
              == identity(path.lstat()),
              'FILE_CHANGED')
    return raw


def transform(raw):
    check(sha(raw) == OLD, 'ORIGINAL_CHANGED')
    nodes = {n.targets[0].id: n.value for n in ast.parse(raw).body
             if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name)
             and n.targets[0].id in ('BUNDLE', 'BUNDLE_SHA', 'SOURCE_COMMIT')}
    payload = json.loads(gzip.decompress(base64.b85decode(ast.literal_eval(nodes['BUNDLE']))))
    key = 'deployment-common.py'
    common = base64.b64decode(payload['files'][key])
    before = b"TemporaryDirectory(prefix='ido-ai-docker-', dir='/run')"
    check(common.count(before) == 1, 'COMMON_CHANGED')
    common = common.replace(before, b"TemporaryDirectory(prefix='ido-ai-docker-', dir=PRIVATE)")
    payload['files'][key] = base64.b64encode(common).decode('ascii')
    payload['pins'][key] = sha(common)
    bundle = json.dumps(payload, sort_keys=True, separators=(',', ':')).encode('ascii')
    packed = bytearray(gzip.compress(bundle, compresslevel=9, mtime=0))
    packed[9] = 255
    values = {'BUNDLE': base64.b85encode(packed).decode('ascii'),
              'BUNDLE_SHA': sha(bundle), 'SOURCE_COMMIT': SOURCE}
    lines = raw.splitlines(keepends=True)
    for name, value in values.items():
        n = nodes[name]
        check(n.lineno == n.end_lineno, 'LITERAL_CHANGED')
        line = lines[n.lineno - 1]
        lines[n.lineno - 1] = line[:n.col_offset] + repr(value).encode() + line[n.end_col_offset:]
    result = b''.join(lines)
    check(sha(result) == NEW, 'CANDIDATE_HASH_MISMATCH_NO_INSTALL')
    compile(result, '<candidate-not-executed>', 'exec')
    return result


def state():
    for kind, pin in PINS.items():
        path = UNITS / (NAME + '.' + kind)
        check(sha(read(path, 0o644)) == pin, 'UNIT_CHANGED')
        props = ('LoadState,ActiveState,MainPID,FragmentPath,DropInPaths,'
                 'NeedDaemonReload,UnitFileState')
        result = subprocess.run(['/usr/bin/systemctl', 'show', NAME + '.' + kind,
                                 '--no-pager', '--property=' + props],
                                capture_output=True, timeout=15, check=True)
        values = dict(line.split('=', 1) for line in result.stdout.decode().splitlines())
        check(values['LoadState'] == 'loaded' and values['FragmentPath'] == str(path)
              and values['DropInPaths'] == '' and values['NeedDaemonReload'] == 'no',
              'UNIT_STATE_CHANGED')
        if kind == 'service':
            check(values['ActiveState'] in ('failed', 'inactive') and values['MainPID'] == '0',
                  'MAINTENANCE_RUNNING')
        else:
            check(values['ActiveState'] == 'active' and values['UnitFileState'] == 'enabled',
                  'TIMER_CHANGED')


def sync_folder():
    fd = os.open(FOLDER, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def save(raw, path=None, replace=False):
    fd, name = tempfile.mkstemp(prefix='.retention-tmpdir-', dir=FOLDER)
    temporary = Path(name)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(raw)
            os.fchmod(stream.fileno(), 0o400)
            stream.flush()
            os.fsync(stream.fileno())
        if path is None:
            sync_folder()
            return temporary
        if replace:
            os.replace(temporary, path)
        else:
            os.link(temporary, path, follow_symlinks=False)
    finally:
        if path is not None and temporary.exists():
            temporary.unlink()
    sync_folder()
    return path


def main(restore=False):
    check(os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01',
          'WRONG_HOST')
    os.umask(0o077)
    check(stat.S_IMODE(ROOT.lstat().st_mode) == 0o700, 'PRIVATE_MODE_CHANGED')
    check(read(ROOT / 'lock', 0o600) == b'', 'LOCK_CHANGED')
    fd = os.open(ROOT / 'lock', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    with os.fdopen(fd, 'rb') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        def lease():
            check(read(ROOT / 'lock', 0o600) == b''
                  and identity(os.fstat(lock.fileno())) == identity((ROOT / 'lock').lstat()),
                  'LOCK_CHANGED')
        lease()
        state()
        current = read(TARGET)
        check(sha(current) in (OLD, NEW), 'MAINTENANCE_CHANGED')
        original = current if sha(current) == OLD else read(BACKUP)
        check(sha(original) == OLD, 'BACKUP_CHANGED')
        candidate = original if restore else transform(original)
        if BACKUP.exists() or BACKUP.is_symlink():
            check(read(BACKUP) == original, 'BACKUP_CHANGED')
        else:
            save(original, BACKUP)
        receipt = dict(action='restore' if restore else 'install', beforeSha256=sha(current),
                       afterSha256=sha(candidate), backup=BACKUP.name, sourceCommit=SOURCE,
                       phase='prepared', cleanupTriggered=False, rolloutReady=False)
        audit = save((json.dumps(receipt, sort_keys=True) + '\n').encode())
        lease()
        state()
        check(read(TARGET) == current, 'MAINTENANCE_CHANGED')
        if current != candidate:
            save(candidate, TARGET, replace=True)
        check(read(TARGET) == candidate, 'VERIFY_FAILED')
        receipt['phase'] = 'restored' if restore else 'installed'
        save((json.dumps(receipt, sort_keys=True) + '\n').encode(), audit, replace=True)
        print(json.dumps(dict(receipt, receiptFile=audit.name), indent=2))


if __name__ == '__main__':
    check(sys.argv[1:] in ([], ['restore']), 'ACTION_REQUIRED')
    try:
        main(restore=sys.argv[1:] == ['restore'])
    except Exception as error:
        raise SystemExit('RETENTION_REPAIR_STOPPED_' + type(error).__name__) from None
