"""Local tests for the daily database backup. Run (needs Docker, the repro container and `cryptography`):
  BACKUP_TEST_REPRO=ido-repro0148-pg <engine-venv python> -I -B ops/database-backup-20261109/test_backup.py RECOVERY_V5_ARCHIVE
1. End to end with Docker: a production-shaped 0148 business database (with its role ido_display_source_eraser_v1) and
   a login-style database as sources; the real backup code (Codex's module + the role step) dumps, encrypts, restores into
   Codex's disposable fixture and compares every table. Host-only parts are substituted: systemd-creds (host key), the
   root-owned directories/lock, statvfs.
2. Retention: which nights are kept.
3. The sealed export compiles and pins Codex's module.
"""
import calendar
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import types

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('prepare_backup', HERE / 'prepare-backup.py'); P = importlib.util.module_from_spec(spec); spec.loader.exec_module(P)
REPRO = os.environ.get('BACKUP_TEST_REPRO', '')
failures = []


def check(name, ok):
    print(('PASS ' if ok else 'FAIL ') + name); ok or failures.append(name)


def sha(raw): return hashlib.sha256(raw).hexdigest()


def tool(archive):
    raw = P.codex_backup_module(archive)
    X = P.module('db_backup', P.seal((HERE / 'backup.py').read_bytes(), raw, '0' * 40), '/test/backup.py')
    return X, raw


def docker(*args, data=None, check_=True):
    r = subprocess.run(['docker', *args], input=data, capture_output=True, timeout=300)
    if check_ and r.returncode: raise AssertionError(r.stderr.decode(errors='replace')[-600:])
    return r.stdout


def start(name, image, user, database):
    docker('rm', '-f', name, check_=False)
    docker('run', '-d', '--name', name, '--label', 'io.ido.mobile-candidate-deployment=34bcd68236c945dcaa6c181b1d505867', '--network', 'none',
           '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_USER=' + user, '-e', 'POSTGRES_DB=' + database, image)
    for _ in range(60):
        if subprocess.run(['docker', 'exec', name, 'pg_isready', '-U', user, '-d', database], capture_output=True).returncode == 0 and \
                subprocess.run(['docker', 'exec', name, '/bin/sh', '-c', 'test "$(cat /proc/1/comm)" = postgres'], capture_output=True).returncode == 0:
            return
        time.sleep(1)
    raise AssertionError('source did not start')


def test_end_to_end(X):
    if not REPRO:
        print('SKIP end-to-end (set BACKUP_TEST_REPRO)'); return
    if not hasattr(os, 'O_NOFOLLOW'): os.O_NOFOLLOW = 0   # Windows test host only
    ID, DB = X.ID, 'ido_mobile_candidate_' + X.ID
    image = docker('inspect', REPRO, '--format', '{{.Image}}').decode().strip()
    B = X.backup_module()
    B.DOCKER, B.ENV = ['docker'], dict(os.environ)
    B.SOURCES = {'app': ('app-db', 'postgres', DB, image), 'identity': ('identity-db', 'keycloak', 'keycloak', image)}
    real = B.command
    def command(args, data=None, timeout=90, limit=B.LIMIT + 4096):
        if args[0] == '/usr/bin/systemd-creds':   # host key stand-in
            return b'SEALED' + data if args[1] == 'encrypt' else data[6:]
        return real(args, data, timeout, limit)
    B.command = command
    if os.name == 'nt':   # Codex's Snapshot selects on a pipe (Linux only); same session semantics with a reader thread.
        import queue, threading
        class Snapshot(B.Snapshot):
            def __enter__(self):
                self.process = subprocess.Popen(self.args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=B.ENV, bufsize=0)
                self.lines = queue.Queue()
                threading.Thread(target=lambda: [self.lines.put(l) for l in iter(self.process.stdout.readline, b'')], daemon=True).start()
                self.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;SET LOCAL statement_timeout='45s';"
                           "SET LOCAL idle_in_transaction_session_timeout='180s';SELECT 1;")
                return self
            def query(self, query):
                self.process.stdin.write((query + '\n').encode())
                return self.lines.get(timeout=60).decode().strip()
            def __exit__(self, *_):
                self.process.stdin.close(); self.process.wait(timeout=8); self.process.stdout.close()
        B.Snapshot = Snapshot
    app, identity = 'ido-mobile-candidate-v1-' + ID + '-app-db', 'ido-mobile-candidate-v1-' + ID + '-identity-db'
    with tempfile.TemporaryDirectory() as t:
        X.ROOT = Path(t) / 'backups'
        X.root_directory = lambda create: (X.ROOT.mkdir(exist_ok=True), X.ROOT)[1]
        X.progress = lambda: dict(revision=289, phase='opened', manifestSha256='m')
        X.free_bytes = lambda path: 10 ** 12
        try:
            dump = docker('exec', REPRO, 'pg_dump', '--no-password', '-U', 'postgres', '-d', DB, '--format=custom')
            start(app, image, 'postgres', DB)
            docker('exec', '-i', app, 'psql', '-X', '-U', 'postgres', '-d', DB, '-qAt', '-v', 'ON_ERROR_STOP=1', data=b'CREATE ROLE ido_display_source_eraser_v1 NOLOGIN;')
            docker('exec', '-i', app, 'pg_restore', '--no-password', '--exit-on-error', '--single-transaction', '-U', 'postgres', '-d', DB, data=dump)
            docker('exec', '-i', app, 'psql', '-X', '-U', 'postgres', '-d', DB, '-qAt', '-v', 'ON_ERROR_STOP=1',
                   data=b"insert into ai_operations.bindings(capability,scope,policy_sha256) values('image','s','" + b'a' * 64 + b"');")
            start(identity, image, 'keycloak', 'keycloak')
            docker('exec', '-i', identity, 'psql', '-X', '-U', 'keycloak', '-d', 'keycloak', '-qAt', '-v', 'ON_ERROR_STOP=1',
                   data=b"create table realm(id text primary key, name text); insert into realm values('1','store'),('2','platform');")
            receipt = X.backup_once(B, now=time.gmtime(calendar.timegm((2026, 11, 9, 19, 40, 0, 0, 0, 0))))
            folder = X.ROOT / receipt['folder']
            check('verified receipt for both databases', receipt['status'] == 'verified' and set(receipt['databases']) == {'app', 'identity'}
                  and all(v['restoreVerified'] for v in receipt['databases'].values()))
            check('app: the 0148 role was created in the fixture first', receipt['databases']['app']['roles'] == ['ido_display_source_eraser_v1'])
            check('identity: no extra role', receipt['databases']['identity']['roles'] == [] and receipt['databases']['identity']['rows'] == 2)
            check('all schemas fingerprinted (ai_operations row counted)', receipt['databases']['app']['tables'] > 50 and receipt['databases']['app']['rows'] >= 2)
            check('files: encrypted dumps, sealed key, receipts', sorted(p.name for p in folder.iterdir()) == sorted(
                ['intent.json', 'key.credential', 'app.dump.aesgcm', 'identity.dump.aesgcm', 'app-verified.json', 'identity-verified.json', 'receipt.json',
                 'app-restore-intent.json', 'identity-restore-intent.json']) and b'PGDMP' not in (folder / 'app.dump.aesgcm').read_bytes()[:64])
            leftover = docker('ps', '-aq', '--filter', 'label=io.ido.management-backup-rehearsal')
            check('no restore fixture left', leftover.strip() == b'')
        finally:
            for name in (app, identity): docker('rm', '-f', name, check_=False)


def test_retention(X):
    with tempfile.TemporaryDirectory() as t:
        X.ROOT = Path(t)
        day = 86400
        base = calendar.timegm((2026, 12, 31, 19, 40, 0, 0, 0, 0))
        names = []
        for i in range(40):   # 40 nights, newest first
            stamp = time.gmtime(base - i * day)
            name = time.strftime('%Y%m%dT%H%M%SZ', stamp) + '-%08x' % i
            folder = X.ROOT / name; folder.mkdir()
            (folder / 'app.dump.aesgcm').write_bytes(b'x')
            if i != 2: (folder / 'receipt.json').write_text(json.dumps(dict(format=X.FORMAT, status='verified')))
            names.append(name)
        (X.ROOT / 'backup.py').write_bytes(b'runner'); (X.ROOT / 'other').mkdir()
        removed = X.retention(now=base + 3600)
        kept = sorted((p.name for p in X.ROOT.iterdir() if X.RUN_NAME.fullmatch(p.name)), reverse=True)
        verified_kept = [n for n in kept if (X.ROOT / n / 'receipt.json').exists()]
        check('retention: 7 newest verified nights kept', all(n in kept for n in [x for i, x in enumerate(names) if i != 2][:7]))
        check('retention: one per week for the last 4 weeks, at most 11 verified', 7 <= len(verified_kept) <= 11
              and len({time.strftime('%G-%V', time.strptime(n[:16], '%Y%m%dT%H%M%SZ')) for n in verified_kept}) >= 4)
        check('retention: the failed night (2 days old) is kept for inspection', names[2] in kept)
        check('retention: runner and foreign folders untouched', (X.ROOT / 'backup.py').exists() and (X.ROOT / 'other').is_dir())
        check('retention: older nights removed', len(removed) == 40 - len(kept) and names[-1] in removed)


def test_export(archive, X, raw):
    check('sealed: Codex module pinned and unpacks', X.BACKUP_MODULE_SHA == sha(raw) and X.SOURCE_COMMIT == '0' * 40)
    B = X.backup_module()
    check('sealed: the role step is in the restore', 'SOURCE_ROLES' in B.restore.__code__.co_names)


if __name__ == '__main__':
    X, raw = tool(sys.argv[1])
    test_export(sys.argv[1], X, raw)
    test_end_to_end(X)
    test_retention(X)
    print('FAILED' if failures else 'ALL PASSED', len(failures)); sys.exit(1 if failures else 0)
