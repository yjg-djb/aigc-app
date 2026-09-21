"""Real Docker dump/encrypt/restore; Windows pipe/file and host-key test adapters are explicit."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import queue
import subprocess
import tempfile
import threading
import time
import types
import unittest
import uuid
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ROOT = Path(__file__).parents[2]


def module(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


source = ROOT / 'ops/management/backup-rehearsal.py'
assert hashlib.sha256(source.read_bytes().replace(b'\r\n', b'\n')).hexdigest() == 'cac750b6dacd6afc3211a1ea693f87445a5713e4b1a5d8503eef643e61846107'
B = module(source)
E = module(ROOT / 'ops/designer-orders/maintenance-backup-engine.py')
P = module(ROOT / 'ops/designer-orders/maintenance-backup.py')
B.DOCKER = ['docker']
B.ENV = {key: os.environ[key] for key in ('PATH', 'SystemRoot', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP') if key in os.environ}
IMAGE = 'sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94'
B.SOURCES = {short: (role, 'synthetic_user', database, IMAGE) for short, role, database in
             [('app', 'app-db', 'app_test'), ('identity', 'identity-db', 'identity_test')]}


class PortableSnapshot(B.Snapshot):
    # Only transport differs: Windows selectors cannot watch subprocess pipes.
    def __enter__(self):
        self.process = subprocess.Popen(self.args, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        stderr=subprocess.DEVNULL, env=B.ENV, bufsize=0)
        self.lines = queue.Queue()

        def read():
            while True:
                line = self.process.stdout.readline()
                self.lines.put(line)
                if not line:
                    return

        self.reader = threading.Thread(target=read, daemon=True)
        self.reader.start()
        self.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='45s'; SELECT 1;")
        return self

    def query(self, sql):
        self.process.stdin.write((sql + '\n').encode())
        line = self.lines.get(timeout=60)
        if not line:
            raise ValueError('TEST_SQL_FAILED')
        return line.decode().strip()

    def __exit__(self, *_):
        self.process.stdin.close()
        try:
            self.process.wait(timeout=8)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait(timeout=8)
        self.reader.join(timeout=5)
        self.process.stdout.close()


B.Snapshot = PortableSnapshot


def write_new(path, raw, mode=0o400):
    with path.open('xb') as stream:
        stream.write(raw)
        stream.flush()
        os.fsync(stream.fileno())


B.private_file = write_new  # POSIX ownership is covered by separate Linux common tests.


class EngineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(dir=ROOT / '.tmp')
        cls.private = Path(cls.temp.name)
        cls.container = None
        cls.master = os.urandom(32)
        try:
            cls.container = B.command(['docker', 'run', '-d', '--name', 'ido-designer-backup-test-' + uuid.uuid4().hex[:12],
                                       '--network', 'none', '--log-driver', 'none', '--tmpfs', '/var/lib/postgresql/data:rw',
                                       '-e', 'POSTGRES_USER=synthetic_user', '-e', 'POSTGRES_DB=app_test',
                                       '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', IMAGE]).decode().strip()
            for _ in range(40):
                result = subprocess.run(['docker', 'exec', cls.container, 'pg_isready', '-U', 'synthetic_user'], capture_output=True)
                settled = subprocess.run(['docker', 'exec', cls.container, 'sh', '-c', 'test "$(cat /proc/1/comm)" = postgres'], capture_output=True)
                if result.returncode == settled.returncode == 0:
                    break
                time.sleep(0.2)
            else:
                raise ValueError('TEST_DATABASE_NOT_READY')

            def sql(database, text):
                return B.command(['docker', 'exec', '-i', cls.container, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1',
                                  '-U', 'synthetic_user', '-d', database], text.encode())

            sql('app_test', 'CREATE DATABASE identity_test;')
            for database in ('app_test', 'identity_test'):
                sql(database, "CREATE TABLE fixture(id integer primary key, value text); INSERT INTO fixture VALUES(1,'synthetic');")
            identities = {}
            for role, database in [('app-db', 'app_test'), ('identity-db', 'identity_test')]:
                raw = sql(database, "SELECT json_build_array('ido-designer-maintenance-database-v1',c.system_identifier::text,d.oid::text,d.datname) FROM pg_control_system() c CROSS JOIN pg_database d WHERE d.datname=current_database();")
                identities[role] = E.sha(json.dumps(json.loads(raw), separators=(',', ':')).encode())
            cls.scope = dict(executionId='a' * 32, databaseIdentity=identities['app-db'], identityDatabaseIdentity=identities['identity-db'],
                             deliverySha256='b' * 64, image='sha256:' + 'c' * 64, stopIntentSha256='d' * 64)

            def host_key(args, raw, **_):
                # Actual AES-GCM fixture sealing; does NOT claim systemd host-key validation.
                if args[1] == 'encrypt':
                    nonce = os.urandom(12)
                    return nonce + AESGCM(cls.master).encrypt(nonce, raw, b'test-host-key')
                return AESGCM(cls.master).decrypt(raw[:12], raw[12:], b'test-host-key')

            cls.common = types.SimpleNamespace(PRIVATE=cls.private, directory=lambda path: None,
                fsync_directory=lambda path: None, write_new=write_new,
                read=lambda path, *args, **kwargs: path.read_bytes(), command=host_key)
            scope_sha = P.digest({'format': 'ido-designer-backup-scope-v1', **cls.scope})

            def source(role):
                return dict(containerId=cls.container, image=IMAGE, user='synthetic_user',
                            database='app_test' if role == 'app-db' else 'identity_test')

            key_adapter = types.SimpleNamespace(encrypt=lambda raw: host_key(['systemd-creds', 'encrypt'], raw),
                                                decrypt=lambda raw: host_key(['systemd-creds', 'decrypt'], raw))
            cls.engine = E.BackupEngine(cls.common, B, cls.scope, scope_sha, lambda _: True, source, key_adapter)
            # Windows does not expose POSIX directory mode. Only this assertion is adapted.
            cls.engine.location = lambda run: cls.engine.base / run
            cls.evidence = P.BackupEvidence(cls.common, cls.scope, lambda _: True, cls.engine.create_and_restore, cls.engine.verify_restore)
            cls.result = cls.evidence.ensure()
            cls.receipt = cls.evidence.read(cls.evidence.complete)['receipt']
        except BaseException:
            cls.tearDownClass()
            raise

    @classmethod
    def tearDownClass(cls):
        if cls.container:
            B.command(['docker', 'rm', '-f', cls.container])
        cls.temp.cleanup()

    def test_two_real_dumps_restored_and_bound_into_final_evidence(self):
        self.assertEqual(self.result, self.evidence.verify(self.result['backupSha256']))
        for role in ('app-db', 'identity-db'):
            row = self.receipt['databases'][role]
            self.assertGreater(row['archiveBytes'], 100)
            self.assertEqual(row['sourceFingerprint'], row['restoredFingerprint'])
            self.assertEqual(row['sourceFingerprint'], row['afterFingerprint'])

    def test_ciphertext_tamper_refused(self):
        path = self.engine.base / self.receipt['run'] / 'app.dump.aesgcm'
        original = path.read_bytes()
        try:
            path.write_bytes(bytes([original[0] ^ 1]) + original[1:])
            with self.assertRaises(ValueError):
                self.evidence.verify(self.result['backupSha256'])
        finally:
            path.write_bytes(original)

    def test_wrong_scope_cannot_authenticate_real_archive(self):
        folder = self.engine.base / self.receipt['run']
        raw = (folder / 'app.dump.aesgcm').read_bytes()
        from cryptography.exceptions import InvalidTag
        with self.assertRaises(InvalidTag):
            B.decrypt(raw, self.engine.key(folder), b'wrong-stop-scope')

    def test_restore_containers_are_removed(self):
        raw = B.command(['docker', 'ps', '-aq', '--filter', 'label=' + B.LABEL + '=' + self.receipt['run']])
        self.assertEqual(raw.strip(), b'')

    def test_leftover_restore_target_prevents_acceptance(self):
        name = self.engine.restore_boundary(self.receipt['run'], 'app')['name']
        identifier = B.command(['docker', 'create', '--name', name, '--network', 'none', IMAGE]).decode().strip()
        try:
            with self.assertRaises(ValueError):
                self.evidence.verify(self.result['backupSha256'])
        finally:
            B.command(['docker', 'rm', '-v', identifier])


if __name__ == '__main__':
    unittest.main()
