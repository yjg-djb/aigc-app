"""Daily encrypted backup of both live databases with an automatic restore drill (2026-11-09).

Until now the server had no scheduled backup: only each switch took one, inside its own folder. This job runs every night
(03:40 Asia/Shanghai, before the 04:20 retention prune) and, for the business database (app-db) and the login database
(identity-db):
  1. reads one exported read-only snapshot: size, the roles the dump names, an all-schema table fingerprint, pg_dump;
  2. encrypts the dump (AES-256-GCM, a fresh key per night sealed with the host key via systemd-creds);
  3. reads the file and the key back from disk, restores them into a disposable network-less container (the source's
     roles created first: 0148's dump names ido_display_source_eraser_v1) and compares every table fingerprint;
  4. records a receipt; keeps the 7 newest verified nights plus the newest of each of the last 4 weeks.
It never writes to a live database, never mounts a business volume and never runs during a maintenance operation (it
takes the deployment lock and skips the night if a switch holds it).

It reuses Codex's backup module (management/backup-rehearsal.py of the sealed review33 controller): Snapshot, command,
encrypt/decrypt, private_file and the disposable restore fixture, with one added step (create the source roles).

Actions:
  install           install the timer (enabled), then run the first backup now.
  backup            one night's backup (what the timer runs).
  status            read-only: the backups on disk, their verification, the timer.
"""
import base64
import calendar
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import stat
import sys
import time
import types
import uuid

BACKUP_MODULE = None       # Codex management/backup-rehearsal.py (b85 gzip), sealed by prepare-backup.py
BACKUP_MODULE_SHA = None
SOURCE_COMMIT = None

ID = '34bcd68236c945dcaa6c181b1d505867'
HOST = 'ido-staging-app-01'
ROOT = Path('/var/lib/ido-db-backups-' + ID)
PRIVATE = Path('/var/lib/ido-ai-deployment-' + ID)
SYSTEMD = Path('/etc/systemd/system')
UNIT = 'ido-db-backup-' + ID
FORMAT = 'ido-db-daily-backup-v1'
KEEP_DAILY, KEEP_WEEKLY = 7, 4
ACTIONS = ('install', 'backup', 'status')
RUN_NAME = re.compile(r'^\d{8}T\d{6}Z-[0-9a-f]{8}$')
ROLES_SQL = ("SELECT json_build_object('roles',(SELECT coalesce(json_agg(rolname ORDER BY rolname),'[]'::json) FROM pg_roles "
             "WHERE rolname !~ '^pg_' AND rolname <> current_user))::text;")
RESTORE_ANCHOR = b"        command(DOCKER + ['exec', '-i', name, 'pg_restore', '--no-password', '--exit-on-error',"
RESTORE_ROLES = rb"""        for role in SOURCE_ROLES:   # the source's roles, before pg_restore (the fixture has only its superuser)
            command(DOCKER + ['exec', '-i', name, 'psql', '-X', '--no-password', '-v', 'ON_ERROR_STOP=1', '-qAt', '-U', user, '-d', database],
                    ('CREATE ROLE "' + role + '" NOLOGIN;\n').encode(), limit=4096)
"""


def require(ok, code='DB_BACKUP_REFUSED'):
    if ok is not True: raise ValueError(code)


def sha(raw): return hashlib.sha256(raw).hexdigest()


def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def code(error):
    value = str(error)
    return value if re.fullmatch('[A-Z0-9_]{1,100}', value) else type(error).__name__


def backup_module():
    raw = gzip.decompress(base64.b85decode(BACKUP_MODULE))
    require(sha(raw) == BACKUP_MODULE_SHA, 'DB_BACKUP_MODULE_CHANGED')
    require(raw.count(RESTORE_ANCHOR) == 1, 'DB_BACKUP_MODULE_ANCHOR')
    raw = raw.replace(RESTORE_ANCHOR, RESTORE_ROLES + RESTORE_ANCHOR)
    B = types.ModuleType('ido_backup'); B.__file__ = '/sealed-db-backup/backup-rehearsal.py'
    exec(compile(raw, B.__file__, 'exec'), B.__dict__)
    require(B.ID == ID and set(B.SOURCES) == {'app', 'identity'}, 'DB_BACKUP_MODULE_SCOPE')
    B.SOURCE_ROLES = ()
    B.fingerprint = lambda snapshot: fingerprint(B, snapshot)   # every schema, as Codex's switch backups (database.py)
    return B


def fingerprint(B, snapshot):
    """Codex database.py fingerprint: row count and aggregate row hash of every table outside the catalogs."""
    tables = json.loads(snapshot.query("SELECT coalesce(json_agg(json_build_array(schemaname,tablename) ORDER BY schemaname,tablename),'[]') FROM pg_tables WHERE schemaname NOT IN('pg_catalog','information_schema') AND schemaname NOT LIKE 'pg_toast%';"))
    require(0 < len(tables) <= 500 and all(len(t) == 2 and all(re.fullmatch('[a-z_][a-z0-9_]*', n) for n in t) for t in tables), 'DB_BACKUP_TABLE_SET_INVALID')
    parts = []
    for schema, table in tables:
        parts.append("SELECT '" + schema + "." + table + "' name,count(*) n,encode(sha256(convert_to(coalesce(string_agg(h,'' ORDER BY h),''),'UTF8')),'hex') h FROM (SELECT encode(sha256(convert_to(row_to_json(r)::text,'UTF8')),'hex') h FROM " + schema + '."' + table + '" r) rows')
    rows = json.loads(snapshot.query("SELECT replace(json_agg(t ORDER BY name)::text,chr(10),'') FROM (" + ' UNION ALL '.join(parts) + ') t;'))
    return dict(tables=len(rows), rows=sum(r['n'] for r in rows), sha256=hashlib.sha256(B.canonical(rows)).hexdigest())


def target():
    require(os.geteuid() == 0 and socket.gethostname().split('.')[0] == HOST, 'DB_BACKUP_WRONG_TARGET')
    os.umask(0o077)
    import resource
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def root_directory(create):
    if create and not ROOT.exists():
        ROOT.mkdir(mode=0o700)
    meta = ROOT.lstat()
    require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == 0 and stat.S_IMODE(meta.st_mode) == 0o700, 'DB_BACKUP_DIRECTORY_INVALID')
    return ROOT


def deployment_lock():
    """The lock every switch and the retention prune hold: never back up during a maintenance operation."""
    import fcntl
    fd = os.open(PRIVATE / 'lock', os.O_RDWR | os.O_NOFOLLOW | os.O_CLOEXEC)
    meta = os.fstat(fd)
    if not (stat.S_ISREG(meta.st_mode) and meta.st_uid == 0 and stat.S_IMODE(meta.st_mode) == 0o600):
        os.close(fd); raise ValueError('DB_BACKUP_LOCK_INVALID')
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        os.close(fd); raise
    return fd


def progress():
    path = PRIVATE / 'progress.json'
    meta = path.lstat()
    require(stat.S_ISREG(meta.st_mode) and meta.st_uid == 0 and stat.S_IMODE(meta.st_mode) == 0o600, 'DB_BACKUP_PROGRESS_INVALID')
    value = json.loads(path.read_bytes())
    return dict(revision=value['revision'], phase=value['phase'], manifestSha256=value['manifestSha256'])


def source_container(B, role):
    suffix, user, database, image = B.SOURCES[role]
    name = 'ido-mobile-candidate-v1-' + ID + '-' + suffix
    info = B.inspect_container(name)
    require(info['Name'] == '/' + name and info['Image'] == image and info['State']['Running'] is True
            and info['Config']['Labels'].get('io.ido.mobile-candidate-deployment') == ID, 'DB_BACKUP_SOURCE_CHANGED')
    return name, user, database


def free_bytes(path):
    disk = os.statvfs(path)
    return disk.f_bavail * disk.f_frsize


def backup_once(B, now=None):
    root_directory(True)
    before = progress()
    now = now or time.gmtime()
    run = uuid.uuid4().hex
    folder = ROOT / (time.strftime('%Y%m%dT%H%M%SZ', now) + '-' + run[:8])
    folder.mkdir(mode=0o700)
    B.private_file(folder / 'intent.json', canonical(dict(format=FORMAT, run=run, progress=before, sourceCommit=SOURCE_COMMIT)))
    key = os.urandom(32)
    sealed_key = B.command(['/usr/bin/systemd-creds', 'encrypt', '--with-key=host', '--name=ido-db-backup-key', '-', '-'], key, limit=16384)
    B.private_file(folder / 'key.credential', sealed_key)
    databases = {}
    for role in ('app', 'identity'):
        name, user, database = source_container(B, role)
        with B.Snapshot(name, user, database) as snapshot:
            size = int(snapshot.query('SELECT pg_database_size(current_database());'))
            require(0 < size <= B.LIMIT, 'DB_BACKUP_DATABASE_SIZE_REVIEW_REQUIRED')
            require(free_bytes(folder) >= 2 * size + 1024 ** 3, 'DB_BACKUP_SPACE_REQUIRED')
            roles = json.loads(snapshot.query(ROLES_SQL))['roles']
            require(type(roles) is list and len(roles) <= 50 and all(type(r) is str and re.fullmatch('[a-z_][a-z0-9_]{0,62}', r) for r in roles),
                    'DB_BACKUP_ROLE_NAMES')
            exported = snapshot.query('SELECT pg_export_snapshot();')
            require(re.fullmatch('[0-9A-F]+-[0-9A-F]+-[0-9]+', exported) is not None, 'DB_BACKUP_SNAPSHOT_INVALID')
            source = B.fingerprint(snapshot)
            dump = B.command(B.DOCKER + ['exec', name, 'pg_dump', '--no-password', '-U', user, '-d', database, '--format=custom',
                                         '--snapshot=' + exported])
        aad = canonical(dict(format=FORMAT, deployment=ID, run=run, role=role))
        sealed = B.encrypt(dump, key, aad)
        del dump
        B.private_file(folder / (role + '.dump.aesgcm'), sealed)
        # The drill uses what is on disk: the file and the host-sealed key read back.
        recovered = B.command(['/usr/bin/systemd-creds', 'decrypt', '--name=ido-db-backup-key', '-', '-'], (folder / 'key.credential').read_bytes(), limit=64)
        require(recovered == key, 'DB_BACKUP_KEY_UNCONFIRMED')
        B.SOURCE_ROLES = tuple(roles)
        restored = B.restore((folder / (role + '.dump.aesgcm')).read_bytes(), recovered, aad, role, run, folder)
        B.SOURCE_ROLES = ()
        require(restored == source, 'DB_BACKUP_RESTORE_FINGERPRINT_MISMATCH')
        require(not B.command(B.DOCKER + ['container', 'ls', '-aq', '--filter', 'name=^/ido-management-restore-' + run + '-' + role + '$'], limit=4096).strip(),
                'DB_BACKUP_RESTORE_CLEANUP_REQUIRED')
        databases[role] = dict(file=role + '.dump.aesgcm', bytes=len(sealed), sha256=sha(sealed), databaseBytes=size, tables=source['tables'],
                               rows=source['rows'], fingerprint=source['sha256'], roles=roles, restoreVerified=True)
        B.private_file(folder / (role + '-verified.json'), canonical(databases[role]))
    require(progress() == before, 'DB_BACKUP_MAINTENANCE_CHANGED_STATE')
    receipt = dict(format=FORMAT, run=run, folder=folder.name, status='verified', created=time.strftime('%Y-%m-%dT%H:%M:%SZ', now),
                   databases=databases, progress=before, encrypted=True, keySealedWithHostKey=True, restoreContainersRemoved=True,
                   databasesSnapshotSeparately=True, liveDatabaseWrites=0, sourceCommit=SOURCE_COMMIT)
    B.private_file(folder / 'receipt.json', canonical(receipt))
    return receipt


def runs():
    """(name, receipt or None) for this tool's run folders, newest first. Anything else in ROOT is never touched."""
    result = []
    for path in ROOT.iterdir():
        if not RUN_NAME.fullmatch(path.name) or path.is_symlink() or not path.is_dir(): continue
        receipt = path / 'receipt.json'
        value = json.loads(receipt.read_bytes()) if receipt.is_file() and not receipt.is_symlink() else None
        result.append((path.name, value if type(value) is dict and value.get('format') == FORMAT and value.get('status') == 'verified' else None))
    return sorted(result, reverse=True)


def retention(now=None):
    """Keep the KEEP_DAILY newest verified nights and the newest verified night of each of the last KEEP_WEEKLY ISO weeks.
    Unverified folders (a failed night) are kept 14 days for inspection. Returns the removed folder names."""
    now = now or time.time()
    listed = runs()
    verified = [n for n, r in listed if r]
    keep = set(verified[:KEEP_DAILY])
    weeks = {}
    for name in verified:
        stamp = time.strptime(name[:16], '%Y%m%dT%H%M%SZ')
        week = time.strftime('%G-%V', stamp)
        weeks.setdefault(week, name)
    keep |= set(sorted(weeks.values(), reverse=True)[:KEEP_WEEKLY])
    removed = []
    for name, receipt in listed:
        age = now - calendar.timegm(time.strptime(name[:16], '%Y%m%dT%H%M%SZ'))   # folder names are UTC
        if name in keep or (receipt is None and age < 14 * 86400): continue
        folder = ROOT / name
        for item in folder.iterdir():
            require(item.is_file() and not item.is_symlink(), 'DB_BACKUP_RETENTION_UNEXPECTED_ENTRY')
        for item in folder.iterdir(): item.unlink()
        folder.rmdir()
        removed.append(name)
    return removed


def units(runner):
    service = f"""[Unit]
Description=IDO daily encrypted database backup with restore drill (app-db, identity-db)
After=docker.service
[Service]
Type=oneshot
User=root
UMask=0077
Restart=no
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths={ROOT} {PRIVATE}
TimeoutStartSec=1800
ExecStart=/usr/bin/python3 -I -B {runner} backup
StandardOutput=journal
StandardError=journal
""".encode()
    timer = f"""[Unit]
Description=Daily IDO database backup
[Timer]
OnCalendar=*-*-* 03:40:00 Asia/Shanghai
RandomizedDelaySec=300
Persistent=true
Unit={UNIT}.service
[Install]
WantedBy=timers.target
""".encode()
    return {SYSTEMD / (UNIT + '.service'): service, SYSTEMD / (UNIT + '.timer'): timer}


def systemctl(B, *args):
    return B.command(['/usr/bin/systemctl', *args], limit=16384)


def install(B, entry):
    """Runner and units (new files only), timer enabled, then the first backup now."""
    root_directory(True)
    runner = ROOT / 'backup.py'
    files = units(runner)
    for path in (runner, *files):
        require(not path.exists() and not path.is_symlink(), 'DB_BACKUP_ALREADY_INSTALLED')
    B.private_file(runner, entry)
    for path, raw in files.items():
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o644)
        with os.fdopen(fd, 'wb') as stream: stream.write(raw); stream.flush(); os.fsync(stream.fileno())
    B.command(['/usr/bin/systemd-analyze', 'verify', *map(str, files)], limit=16384)
    systemctl(B, 'daemon-reload')
    systemctl(B, 'enable', '--now', UNIT + '.timer')
    state = systemctl(B, 'show', UNIT + '.timer', '--property=UnitFileState,ActiveState').decode().split()
    require(sorted(state) == ['ActiveState=active', 'UnitFileState=enabled'], 'DB_BACKUP_TIMER_NOT_ACTIVE')
    return dict(timer=UNIT + '.timer', schedule='03:40 Asia/Shanghai', runner=str(runner))


def status(B):
    root_directory(False)
    listed = [dict(folder=n, verified=bool(r), **({k: {x: r['databases'][k][x] for x in ('bytes', 'tables', 'rows', 'roles')} for k in r['databases']} if r else {}))
              for n, r in runs()]
    timer = systemctl(B, 'show', UNIT + '.timer', '--property=UnitFileState,ActiveState,NextElapseUSecRealtime,LastTriggerUSec').decode().strip().splitlines()
    service = systemctl(B, 'show', UNIT + '.service', '--property=Result,ExecMainStatus,ActiveState').decode().strip().splitlines()
    return dict(status='db-backup-status', backups=listed, verifiedCount=sum(1 for b in listed if b['verified']), timer=timer, lastRun=service,
                freeBytes=free_bytes(ROOT))


def main(action):
    require(action in ACTIONS, 'DB_BACKUP_ACTION_REQUIRED')
    target()
    B = backup_module()
    if action == 'status':
        result = status(B)
    else:
        lock = deployment_lock()
        try:
            installed = install(B, Path(__file__).read_bytes()) if action == 'install' else None
            receipt = backup_once(B)
            removed = retention()
            result = dict(status='db-backup-verified', folder=receipt['folder'], databases={k: {x: v[x] for x in ('bytes', 'tables', 'rows', 'roles', 'restoreVerified')}
                          for k, v in receipt['databases'].items()}, removedOldBackups=removed, installed=installed, sourceCommit=SOURCE_COMMIT)
        finally:
            os.close(lock)
    print(json.dumps(result, sort_keys=True, ensure_ascii=False), flush=True)
    return 0


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 2, 'DB_BACKUP_ARGUMENTS')
        sys.exit(main(sys.argv[1]))
    except BlockingIOError:
        print(json.dumps(dict(status='db-backup-skipped-maintenance-busy')), flush=True); sys.exit(0)
    except Exception as error:
        print(json.dumps(dict(status='db-backup-failed', code=code(error))), flush=True); sys.exit(1)
