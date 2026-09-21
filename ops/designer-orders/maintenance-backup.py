"""Durable stop-bound backup evidence; no backup engine, credentials or CLI defaults.

Verified host supplies guard, create_and_restore and verify_restore. Guard checks
the same held lease, original durable stop boundary and maintenance window each time.
"""
import copy
import hashlib
import json
import re


def require(ok):
    if ok is not True:
        raise ValueError('DESIGNER_MAINTENANCE_BACKUP_REFUSED')


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def digest(value):
    return hashlib.sha256(canonical(value)).hexdigest()


def valid_hash(value):
    return isinstance(value, str) and re.fullmatch('[a-f0-9]{64}', value) is not None


class BackupEvidence:
    def __init__(self, common, scope, guard, create_and_restore, verify_restore):
        require(isinstance(scope, dict) and set(scope) == {'executionId', 'databaseIdentity', 'identityDatabaseIdentity',
                                                        'deliverySha256', 'image', 'stopIntentSha256'})
        require(isinstance(scope['executionId'], str) and re.fullmatch('[a-f0-9]{32}', scope['executionId']) is not None)
        require(all(valid_hash(scope[key]) for key in ('databaseIdentity', 'identityDatabaseIdentity', 'deliverySha256', 'stopIntentSha256')))
        require(isinstance(scope['image'], str) and re.fullmatch('sha256:[a-f0-9]{64}', scope['image']) is not None)
        self.C, self.scope = common, copy.deepcopy(scope)
        self.guard, self.create_and_restore, self.verify_restore = guard, create_and_restore, verify_restore
        self.scope_sha = digest({'format': 'ido-designer-backup-scope-v1', **self.scope})
        self.intent = common.PRIVATE / 'designer-backup-intent.json'
        self.complete = common.PRIVATE / 'designer-backup-complete.json'

    def boundary(self):
        require(self.guard(copy.deepcopy(self.scope)) is True)
        return {'format': 'ido-designer-backup-intent-v1', 'scopeSha256': self.scope_sha, 'scope': copy.deepcopy(self.scope)}

    def read(self, path):
        return json.loads(self.C.read(path, mode=0o400))

    def check_receipt(self, receipt):
        require(isinstance(receipt, dict) and set(receipt) == {'format', 'scopeSha256', 'run', 'databases'})
        require(receipt['format'] == 'ido-designer-restored-backup-v1' and receipt['scopeSha256'] == self.scope_sha)
        require(isinstance(receipt['run'], str) and re.fullmatch('[a-f0-9]{32}', receipt['run']) is not None)
        require(isinstance(receipt['databases'], dict) and set(receipt['databases']) == {'app-db', 'identity-db'})
        for role, identity in [('app-db', self.scope['databaseIdentity']), ('identity-db', self.scope['identityDatabaseIdentity'])]:
            row = receipt['databases'][role]
            require(isinstance(row, dict) and set(row) == {'databaseIdentity', 'archiveSha256', 'archiveBytes',
                                                         'sourceFingerprint', 'restoredFingerprint', 'afterFingerprint'})
            require(row['databaseIdentity'] == identity and valid_hash(row['archiveSha256'])
                    and type(row['archiveBytes']) is int and 92 <= row['archiveBytes'] <= 128 * 1024 * 1024 + 28)
            require(valid_hash(row['sourceFingerprint'])
                    and row['sourceFingerprint'] == row['restoredFingerprint'] == row['afterFingerprint'])
        # Must reopen/hash sealed archives, verify their trusted restore proof and scope.
        # Merely reading a receipt's "restored: true" is not an implementation of this callback.
        require(self.verify_restore(copy.deepcopy(receipt)) is True)

    def verify(self, expected_sha=None):
        boundary = self.boundary()
        require(self.read(self.intent) == boundary)
        record = self.read(self.complete)
        require(isinstance(record, dict) and set(record) == {'boundary', 'receipt'} and record['boundary'] == boundary)
        receipt = record['receipt']
        if expected_sha is not None:
            require(valid_hash(expected_sha) and digest(receipt) == expected_sha)
        self.check_receipt(receipt)
        require(self.boundary() == boundary)
        require(self.read(self.intent) == boundary and self.read(self.complete) == record)
        return {'backupSha256': digest(receipt), 'backupAfterStop': True, 'backupRestoreVerified': True}

    def ensure(self):
        boundary = self.boundary()
        if self.complete.exists() or self.complete.is_symlink():
            return self.verify()
        # An interrupted attempt needs explicit recovery, never another silently created backup.
        require(not self.intent.exists() and not self.intent.is_symlink())
        self.C.write_new(self.intent, canonical(boundary), 0o400)
        require(self.read(self.intent) == boundary and self.boundary() == boundary)
        receipt = self.create_and_restore(copy.deepcopy(self.scope), self.scope_sha)
        self.check_receipt(receipt)
        require(self.boundary() == boundary)
        self.C.write_new(self.complete, canonical({'boundary': boundary, 'receipt': receipt}), 0o400)
        return self.verify()

    def verify_plan(self, plan):
        require(isinstance(plan, dict) and set(plan) == {'executionId', 'databaseIdentity', 'deliverySha256', 'image', 'backupSha256'})
        require(all(plan[key] == self.scope[key] for key in ('executionId', 'databaseIdentity', 'deliverySha256', 'image')))
        return self.verify(plan['backupSha256'])
