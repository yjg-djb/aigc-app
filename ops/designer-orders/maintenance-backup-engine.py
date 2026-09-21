"""Actual pg_dump/AES-GCM/isolated-restore adapter for BackupEvidence.

Caller hash-verifies common, backup-rehearsal and source/stop guards. No CLI.
No changes to historical backup module globals or its live run() entry point.
"""
import copy
import hashlib
import json
import os
import re
import uuid


def require(ok):
    if ok is not True:
        raise ValueError('DESIGNER_BACKUP_ENGINE_REFUSED')


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


class BackupEngine:
    def __init__(self, common, backup, scope, scope_sha, guard, source):
        self.C, self.B = common, backup
        self.scope, self.scope_sha = copy.deepcopy(scope), scope_sha
        require(sha(canonical({'format': 'ido-designer-backup-scope-v1', **scope})) == scope_sha)
        self.guard, self.source = guard, source
        self.base = common.PRIVATE / 'designer-backups'

    def check(self):
        require(self.guard(copy.deepcopy(self.scope)) is True)

    def location(self, run):
        require(isinstance(run, str) and re.fullmatch('[a-f0-9]{32}', run) is not None)
        folder = self.base / run
        self.C.directory(folder)
        require(folder.stat().st_mode & 0o777 == 0o700)
        return folder

    def aad(self, run, role):
        return canonical({'format': 'ido-designer-backup-envelope-v1', 'scopeSha256': self.scope_sha, 'run': run, 'role': role})

    def restore_boundary(self, run, short):
        return {'name': 'ido-management-restore-' + run + '-' + short,
                'image': self.B.SOURCES[short][3], 'run': run, 'scopeSha256': self.scope_sha}

    def restore_removed(self, boundary):
        # Also detects a restore target left by an uncertain Docker create/cleanup result.
        raw = self.B.command(self.B.DOCKER + ['container', 'ls', '-aq', '--filter', 'name=^/' + boundary['name'] + '$'], limit=4096)
        require(raw.strip() == b'')

    def checked_source(self, role):
        self.check()
        result = self.source(role)
        require(set(result) == {'containerId', 'image', 'user', 'database'})
        require(re.fullmatch('[a-f0-9]{64}', result['containerId']) is not None)
        short = 'app' if role == 'app-db' else 'identity'
        _, user, database, image = self.B.SOURCES[short]
        require((result['image'], result['user'], result['database']) == (image, user, database))
        return result

    def identity(self, snapshot, role):
        parts = json.loads(snapshot.query("SELECT json_build_array('ido-designer-maintenance-database-v1',"
                                         "c.system_identifier::text,d.oid::text,d.datname) FROM pg_control_system() c "
                                         "CROSS JOIN pg_database d WHERE d.datname=current_database();"))
        expected = self.scope['databaseIdentity' if role == 'app-db' else 'identityDatabaseIdentity']
        require(sha(json.dumps(parts, separators=(',', ':'), ensure_ascii=False).encode()) == expected)

    def create_and_restore(self, scope, scope_sha):
        require(scope == self.scope and scope_sha == self.scope_sha)
        self.check()
        if not self.base.exists():
            self.base.mkdir(mode=0o700)
            self.C.fsync_directory(self.base.parent)
        self.C.directory(self.base)
        run = uuid.uuid4().hex
        folder = self.base / run
        folder.mkdir(mode=0o700)
        self.C.fsync_directory(self.base)
        folder = self.location(run)
        self.C.write_new(folder / 'scope.json', canonical({'scope': self.scope, 'scopeSha256': scope_sha}), 0o400)
        key = os.urandom(32)
        sealed_key = self.C.command(['/usr/bin/systemd-creds', 'encrypt', '--with-key=host',
                                     '--name=designer-backup-key', '-', '-'], key, limit=16384)
        self.C.write_new(folder / 'key.credential', sealed_key, 0o400)
        recovered = self.key(folder)
        require(recovered == key)
        receipt = {'format': 'ido-designer-restored-backup-v1', 'scopeSha256': scope_sha, 'run': run, 'databases': {}}
        for role, short in [('app-db', 'app'), ('identity-db', 'identity')]:
            source = self.checked_source(role)
            with self.B.Snapshot(source['containerId'], source['user'], source['database']) as snapshot:
                self.identity(snapshot, role)
                size = int(snapshot.query('SELECT pg_database_size(current_database());'))
                require(0 < size <= self.B.LIMIT)
                exported = snapshot.query('SELECT pg_export_snapshot();')
                require(re.fullmatch('[0-9A-F]+-[0-9A-F]+-[0-9]+', exported) is not None)
                before = self.B.fingerprint(snapshot)
                require(self.checked_source(role) == source)
                dump = self.B.command(self.B.DOCKER + ['exec', source['containerId'], 'pg_dump', '--no-password',
                                      '-U', source['user'], '-d', source['database'], '--format=custom', '--snapshot=' + exported])
            self.check()
            envelope = self.B.encrypt(dump, key, self.aad(run, role))
            del dump
            path = folder / (short + '.dump.aesgcm')
            self.C.write_new(path, envelope, 0o400)
            envelope = self.C.read(path, self.B.LIMIT + 28, mode=0o400)
            boundary = self.restore_boundary(run, short)
            # Durable name/image/scope exists before the historical restore helper creates a container.
            self.C.write_new(folder / (short + '-restore-boundary.json'), canonical(boundary), 0o400)
            restored = self.B.restore(envelope, self.key(folder), self.aad(run, role), short, run, folder)
            self.restore_removed(boundary)
            self.C.fsync_directory(folder)
            require(self.checked_source(role) == source)
            with self.B.Snapshot(source['containerId'], source['user'], source['database']) as snapshot:
                self.identity(snapshot, role)
                after = self.B.fingerprint(snapshot)
            require(before == restored == after)
            row = {'databaseIdentity': scope['databaseIdentity' if role == 'app-db' else 'identityDatabaseIdentity'],
                   'archiveSha256': sha(envelope), 'archiveBytes': len(envelope),
                   'sourceFingerprint': sha(canonical(before)), 'restoredFingerprint': sha(canonical(restored)),
                   'afterFingerprint': sha(canonical(after))}
            self.C.write_new(folder / (short + '-verified.json'), canonical({'scopeSha256': scope_sha, 'run': run,
                                                                          'role': role, 'proof': row}), 0o400)
            receipt['databases'][role] = row
        self.check()
        self.C.write_new(folder / 'receipt.json', canonical(receipt), 0o400)
        require(self.verify_restore(receipt) is True)
        return receipt

    def key(self, folder):
        key = self.C.command(['/usr/bin/systemd-creds', 'decrypt', '--name=designer-backup-key', '-', '-'],
                             self.C.read(folder / 'key.credential', 16384, mode=0o400), limit=64)
        require(len(key) == 32)
        return key

    def verify_restore(self, receipt):
        self.check()
        require(receipt['format'] == 'ido-designer-restored-backup-v1' and receipt['scopeSha256'] == self.scope_sha)
        require(set(receipt['databases']) == {'app-db', 'identity-db'})
        folder = self.location(receipt['run'])
        require(json.loads(self.C.read(folder / 'scope.json', mode=0o400)) == {'scope': self.scope, 'scopeSha256': self.scope_sha})
        require(json.loads(self.C.read(folder / 'receipt.json', mode=0o400)) == receipt)
        key = self.key(folder)
        for role, short in [('app-db', 'app'), ('identity-db', 'identity')]:
            row = receipt['databases'][role]
            boundary = self.restore_boundary(receipt['run'], short)
            require(json.loads(self.C.read(folder / (short + '-restore-boundary.json'), mode=0o400)) == boundary)
            self.restore_removed(boundary)
            proof = json.loads(self.C.read(folder / (short + '-verified.json'), mode=0o400))
            require(proof == {'scopeSha256': self.scope_sha, 'run': receipt['run'], 'role': role, 'proof': row})
            raw = self.C.read(folder / (short + '.dump.aesgcm'), self.B.LIMIT + 28, mode=0o400)
            require(len(raw) == row['archiveBytes'] and sha(raw) == row['archiveSha256'])
            # Authenticate the archive under this exact stop scope, role and run.
            plain = self.B.decrypt(raw, key, self.aad(receipt['run'], role))
            del plain
        self.check()
        return True
