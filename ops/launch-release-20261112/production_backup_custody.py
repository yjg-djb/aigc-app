"""One operation's backup key via the already authenticated owner channel.

Root host-key sealing and signed Windows dump-decryption evidence only. This
does not authorize migration: journal-key/checkpoint recovery and live writer
quiescence remain separate required checks in the final production controller.
No generic decrypt service, shell input, path arguments or plaintext key files.
"""
import base64
import copy
from contextlib import nullcontext
import json
import os
import re
import stat
import subprocess
import uuid
from pathlib import Path

import maintenance_backup as B
import recovery_recipient as R

LIMIT = 128 * 1024 * 1024
HOST_KEY = Path('/var/lib/systemd/credential.secret')


def require(ok, code): B.require(ok, 'BACKUP_CUSTODY_' + code)


def decode(raw, limit=65536):
    require(type(raw) is bytes and 0 < len(raw) <= limit, 'SIZE')
    value = json.loads(raw)
    require(type(value) is dict and B.canonical(value) == raw, 'CANONICAL')
    return value


def host_crypt(mode, raw, name):
    require(os.getuid() == os.geteuid() == os.getgid() == os.getegid() == 0, 'ROOT')
    require(mode in ('seal', 'unseal') and re.fullmatch('ido-launch0149-backup-[a-f0-9]{32}', name) is not None, 'COMMAND')
    require(type(raw) is bytes and (len(raw) == 32 if mode == 'seal' else 0 < len(raw) <= 16384), 'KEY_SIZE')
    # Require an existing host key; encryption must not silently create one.
    info = HOST_KEY.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid == info.st_gid == 0
            and stat.S_IMODE(info.st_mode) in (0o400,0o600) and info.st_nlink == 1, 'HOST_KEY_METADATA')
    args = ['/usr/bin/systemd-creds', 'encrypt' if mode == 'seal' else 'decrypt', '--name=' + name]
    if mode == 'seal': args += ['--with-key=host']
    # Secret input/output use pipes; stderr and process exceptions never include it.
    try:
        value = subprocess.run(args + ['-', '-'], input=raw, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, timeout=8, env={'PATH':'/usr/bin:/bin', 'LC_ALL':'C'})
    except subprocess.TimeoutExpired: raise ValueError('BACKUP_CUSTODY_COMMAND_TIMEOUT') from None
    after = HOST_KEY.lstat()
    fields = ('st_dev','st_ino','st_mode','st_uid','st_gid','st_nlink','st_size','st_mtime_ns','st_ctime_ns')
    require(all(getattr(info,k) == getattr(after,k) for k in fields), 'HOST_KEY_CHANGED')
    require(value.returncode == 0 and (0 < len(value.stdout) <= 16384 if mode == 'seal'
                                     else len(value.stdout) == 32), 'COMMAND_FAILED')
    return value.stdout


def backup_receipt(raw, operation):
    value = decode(raw)
    require(value.get('format') == B.FORMAT and value.get('status') == 'dual-backup-restored'
            and value.get('operationId') == operation and value.get('encryptedFilesReadBack') is True
            and value.get('keyReadBackVerified') is True and value.get('snapshotCoverageBound') is True, 'BACKUP_RECEIPT')
    require(set(value['databases']) == {'app', 'identity'}, 'DATABASE_SET')
    B.coverage(value['journal'], value['backupBinding']['scope'])
    for role, row in value['databases'].items():
        require(row['dumpFile'] == role + '.dump.aesgcm' and row['restoreVerified'] is True
                and type(row['sealedBytes']) is int and 92 <= row['sealedBytes'] <= LIMIT + 28
                and all(re.fullmatch('[a-f0-9]{64}', row[k]) for k in
                    ('sealedSha256','plainDumpSha256','bindingSha256')), 'DATABASE_RECEIPT')
    return value


class BackupKeyCustody:
    def __init__(self, operation, directory, public, *, guard, journal_recovery=None, validation=nullcontext):
        require(str(uuid.UUID(operation)) == operation and callable(guard) and callable(validation), 'CONTEXT')
        require(os.getuid() == os.geteuid() == os.getgid() == os.getegid() == 0, 'ROOT')
        R.public_key(public)
        self.operation, self.public, self.guard = operation, copy.deepcopy(public), guard
        self.name = 'ido-launch0149-backup-' + uuid.UUID(operation).hex
        self.output = B.Directory(directory)
        self.sealed = self.envelope = self.receipt = self.binding = self.proof = None
        self.used = self.failed = self.accepting = False
        self.database_ids = None
        self.validation = validation
        self.journal_recovery = journal_recovery
        if journal_recovery is not None:
            import production_journal_recovery as J
            require(type(journal_recovery) is J.JournalRecovery and journal_recovery.operation == operation
                    and journal_recovery.public == public, 'JOURNAL_CONTEXT')
            journal_recovery.check()

    def check(self):
        # Each side of a durable operation gets a fresh verification.
        with self.validation():
            require(not self.failed and self.guard() is True, 'GUARD')
            self.output.check()
            if self.journal_recovery is not None: self.journal_recovery.check()
            if self.sealed is not None:
                require(self.output.read('key.credential',16384) == self.sealed, 'SEALED_KEY_CHANGED')
            if self.envelope is not None:
                require(self.output.read('recovery-envelope.json',65536) == self.envelope
                        and self.output.read('backup-receipt.json',65536) == self.receipt, 'RECOVERY_CHANGED')
            if self.proof is not None:
                require(self.output.read('recovery-receipt.json',16384) == self.proof, 'PROOF_CHANGED')

    def request(self, payload, database_ids):
        require(type(database_ids) is dict and set(database_ids)=={'app-db','identity-db'}
                and all(type(v) is str and re.fullmatch('[a-f0-9]{64}',v) for v in database_ids.values()), 'DATABASE_IDS')
        require(self.database_ids is None or self.database_ids==database_ids, 'DATABASE_CHANGED')
        require(type(payload) is dict and set(payload) == {'mode','data'}
                and payload['mode'] in ('seal','unseal','export','verify','check','journal-read','recovery-export','recovery-verify','recovery-check','recovery-status'), 'REQUEST')
        mode = payload['mode']; raw = R.un64(payload['data'])
        require(R.b64(raw) == payload['data'], 'ENCODING')
        return mode, raw

    def accept_steps(self, payload, database_ids, *, check_live=None):
        """Keep the signed pair pending until both files and the live scope pass."""
        try:
            self.check()
            mode, raw = self.request(payload, database_ids)
            journal = self.journal_recovery
            require(mode == 'recovery-verify' and journal is not None, 'JOURNAL_REQUIRED')
            require(not self.accepting and self.envelope is not None and self.proof is None
                    and journal.envelope is not None and journal.proof is None, 'VERIFY_ORDER')
            self.accepting = True
            yield 'accept-custody-checked'

            journal.check()
            proof = decode(raw)
            require(set(proof) == {'backup', 'journal'}, 'FULL_PROOF_SCHEMA')
            backup_proof, journal_proof = R.un64(proof['backup']), R.un64(proof['journal'])
            R.verify_receipt(self.public, backup_proof, self.binding, self.envelope)
            yield 'accept-backup-signature-verified'

            require(not self.failed, 'GUARD')
            journal.accept(journal_proof)
            yield 'accept-journal-verified'

            self.check()
            self.output.write('recovery-receipt.json', backup_proof)
            yield 'accept-backup-proof-stored'

            self.check()
            yield 'accept-custody-rechecked'

            if check_live is not None:
                check_live()
            # No socket dispatch between final live verification, file readback
            # and publication. Errors and cancelled generators poison this attempt.
            require(not self.failed and not journal.failed
                    and self.output.read('recovery-receipt.json', 16384) == backup_proof
                    and journal.output.read('journal-receipt.json', 16384) == journal_proof,
                    'PROOF_CHANGED')
            self.proof = backup_proof
            self.accepting = False
            return R.b64(b'VERIFIED')
        except BaseException:
            self.failed = True
            self.accepting = False
            raise

    def handle(self, payload, database_ids):
        """Only call after live PID/UID/state/maintenance checks in RootControl."""
        try:
            if isinstance(payload, dict) and payload.get('mode') == 'recovery-verify':
                steps = self.accept_steps(payload, database_ids)
                while True:
                    try: next(steps)
                    except StopIteration as done: return done.value
            self.check()
            mode, raw = self.request(payload, database_ids)
            require(not self.accepting or mode == 'recovery-status', 'ACCEPTANCE_IN_PROGRESS')
            if mode in ('journal-read','recovery-export','recovery-check','recovery-status'):
                journal = self.journal_recovery
                require(journal is not None, 'JOURNAL_REQUIRED')
                journal.check()
                if mode == 'journal-read':
                    require(raw == b'READ', 'JOURNAL_READ_REQUEST')
                    answer = B.canonical(journal.expected)
                elif mode == 'recovery-export':
                    require(self.envelope is not None and raw == self.receipt, 'RECOVERY_EXPORT_ORDER')
                    answer = journal.export(self.receipt,self.envelope)
                elif mode == 'recovery-status':
                    require(self.envelope is not None and journal.envelope is not None and raw == self.receipt, 'STATUS_ORDER')
                    if self.proof is None:
                        require(self.accepting or journal.proof is None, 'PARTIAL_PROOF')
                        answer=b'PENDING'
                    else:
                        journal.verified(raw);answer=b'VERIFIED'
                else:
                    require(self.proof is not None and raw == self.receipt, 'FULL_RECOVERY_REQUIRED')
                    journal.verified(raw);answer=b'VERIFIED'
            elif mode == 'seal':
                require(not self.used and len(raw) == 32, 'ALREADY_ATTEMPTED_OR_KEY_SIZE')
                self.used = True;self.database_ids=copy.deepcopy(database_ids)
                self.output.write('intent.json',B.canonical(dict(operationId=self.operation,recipientId=self.public['recipientId'],databaseIds=self.database_ids)))
                sealed = host_crypt('seal',raw,self.name)
                require(host_crypt('unseal',sealed,self.name) == raw, 'LOCAL_KEY_READBACK')
                self.output.write('key.credential',sealed); self.sealed = sealed; answer = sealed
            elif mode == 'unseal':
                require(self.sealed is not None and raw == self.sealed, 'UNRELATED_CIPHERTEXT')
                answer = host_crypt('unseal',raw,self.name)
            elif mode == 'export':
                require(self.sealed is not None and self.envelope is None, 'EXPORT_ORDER')
                value = backup_receipt(raw,self.operation)
                require({r+'-db':v['containerId'] for r,v in value['databases'].items()}==self.database_ids,'BACKUP_DATABASE_BINDING')
                self.binding = dict(deploymentId=R.DEPLOYMENT,operationId=self.operation,purpose='backup-key',
                    checkpointSha256=B.sha(B.canonical(value['journal'])),challenge=os.urandom(32).hex())
                key = host_crypt('unseal',self.sealed,self.name)
                material = B.canonical(dict(format='ido-launch0149-backup-key-material-v1',
                    backupReceiptSha256=B.sha(raw),key=R.b64(key)))
                envelope = R.seal(self.public,material,self.binding); key = material = None
                self.output.write('backup-receipt.json',raw)
                self.output.write('recovery-envelope.json',envelope)
                self.receipt, self.envelope = raw, envelope; answer = envelope
            elif mode == 'verify':
                require(self.envelope is not None and self.proof is None, 'VERIFY_ORDER')
                require(R.verify_receipt(self.public,raw,self.binding,self.envelope) is True, 'SIGNATURE')
                self.output.write('recovery-receipt.json',raw); self.proof = raw; answer = b'VERIFIED'
            else:
                require(self.proof is not None and raw == self.receipt, 'RECOVERY_REQUIRED')
                answer = b'VERIFIED'
            self.check()
            return R.b64(answer)
        except BaseException:
            self.failed = True
            raise

    def close(self):
        self.failed=True
        self.output.close()


class OwnerKeys:
    """Same selected owner client; no independent socket or local key store."""
    def __init__(self, client, owner): self.client, self.owner = client, owner
    def call(self, mode, raw):
        self.owner.external_guard('run')
        from maintenance_owner_channel import RECOVERY_REPLY_MODES
        if mode in RECOVERY_REPLY_MODES:
            return self.client.custody(mode, raw, self.owner.journal.snapshot,
                                       expires_at=self.owner.phase.value['expiresAt'])
        return self.client.custody(mode,raw,self.owner.journal.snapshot)
    def seal_key(self, raw): return self.call('seal',raw)
    def unseal_key(self, raw): return self.call('unseal',raw)
    def export_recovery(self, backup): return self.call('export',B.canonical(backup))
    def accept_recovery(self, signed): return self.call('verify',signed) == b'VERIFIED'
    def check_recovery(self, backup): return self.call('check',B.canonical(backup)) == b'VERIFIED'
    def recovery_status(self, backup):
        answer=self.call('recovery-status',B.canonical(backup))
        require(answer in (b'PENDING',b'VERIFIED'),'RECOVERY_STATUS')
        return answer == b'VERIFIED'
    def read_journal(self): return decode(self.call('journal-read',b'READ'))
    def export_full(self, backup): return self.call('recovery-export',B.canonical(backup))
    def accept_full(self, signed): return self.call('recovery-verify',signed) == b'VERIFIED'
    def check_full(self, backup): return self.call('recovery-check',B.canonical(backup)) == b'VERIFIED'
    def authenticate_preconditions(self, raw, observation):
        value=backup_receipt(raw,self.owner.phase.operation)
        require(self.owner.phase.value['phase']=='db-ready'
                and {r+'-db':v['containerId'] for r,v in value['databases'].items()}
                    == {r:v['containerId'] for r,v in observation['databases'].items()}, 'MIGRATION_DATABASE_BINDING')
        return self.call('recovery-check',raw) == b'VERIFIED'


def accept_backup(directory, envelope, receipt, files):
    """Windows DPAPI readback plus decrypt BOTH exact encrypted dumps in memory.

    This verifies recoverable backup key material and dump hashes. PostgreSQL
    restore is the separate existing Linux drill; journal key is not covered.
    """
    value = json.loads(envelope); binding = value['context']; R.context(binding)
    require(binding['purpose'] == 'backup-key', 'RECOVERY_PURPOSE')
    backup = backup_receipt(receipt,binding['operationId'])
    require(binding['checkpointSha256'] == B.sha(B.canonical(backup['journal'])), 'CHECKPOINT')
    expected = {role + suffix for role in ('app','identity') for suffix in ('.binding.json','.dump.aesgcm')}
    require(set(files) == expected, 'RECOVERY_FILES')
    frozen = dict(files)
    def validate(payload):
        material = decode(payload,16384)
        require(set(material) == {'format','backupReceiptSha256','key'}
                and material['format'] == 'ido-launch0149-backup-key-material-v1'
                and material['backupReceiptSha256'] == B.sha(receipt), 'MATERIAL_BINDING')
        key = R.un64(material['key']); require(len(key) == 32, 'MATERIAL_KEY')
        try:
            for role,row in backup['databases'].items():
                aad,sealed = frozen[role+'.binding.json'],frozen[role+'.dump.aesgcm']
                require(type(aad) is bytes and type(sealed) is bytes and 0 < len(aad) <= 65536
                    and len(sealed) == row['sealedBytes'] and B.sha(sealed) == row['sealedSha256']
                    and B.sha(aad) == row['bindingSha256'], 'RECOVERY_FILE_BINDING')
                metadata = decode(aad)
                require(metadata['format'] == B.FORMAT and metadata['operationId'] == binding['operationId']
                    and metadata['run'] == backup['run'] and metadata['role'] == role+'-db'
                    and metadata['journal'] == backup['journal']
                    and all(metadata[k] == row[k] for k in ('containerId','systemIdentifier','databaseOid','plainDumpSha256')), 'DUMP_BINDING')
                plain = R.AESGCM(key).decrypt(sealed[:12],sealed[12:],aad)
                require(64 <= len(plain) <= LIMIT and plain[:5] == b'PGDMP'
                        and B.sha(plain) == row['plainDumpSha256'], 'DUMP_RECOVERY')
                plain = None
            return True
        finally: key = None
    return R.accept(directory,envelope,binding,verify_payload=validate)


if __name__ == '__main__': raise SystemExit('LAUNCH0149_COMPLETE_SEALED_CONTROLLER_REQUIRED')
