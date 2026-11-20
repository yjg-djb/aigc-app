"""First-install deletion journal recovery, bound to the same dual backup.

Only the quiescent empty baseline is accepted. This is not a general journal
restorer: any intent/completion/pending file requires separate reviewed recovery.
Key bytes stay in memory or an authenticated recipient envelope, never reports.
"""
import copy
import json
import os
from pathlib import Path
import re
import stat
import uuid

import maintenance_backup as B
import recovery_recipient as R

ID = R.DEPLOYMENT
SCOPE = B.sha(('ido-account-deletion-recovery-v1:' + ID).encode())
KEY = Path('/etc/ido-account-deletion') / ID / 'key'
JOURNAL = Path('/var/lib/ido-account-deletion') / ID / 'journal'
JOURNAL_FORMAT = 'ido-logical-deletion-journal-v1'
HELPER = 'operations/deletion-journal-control.mjs'


def require(ok, code): B.require(ok, 'JOURNAL_RECOVERY_' + code)

def retained_metadata(key_parent, journal, key_name, uid):
    require(set(os.listdir(key_parent)) == {key_name}
            and set(os.listdir(journal)) == {'baseline.coverage'}, 'RETAINED_MEMBERS')
    rows = []
    for directory, name in ((key_parent,key_name),(journal,'baseline.coverage')):
        s = os.stat(name, dir_fd=directory, follow_symlinks=False)
        require(stat.S_ISREG(s.st_mode) and s.st_nlink==1 and s.st_uid==s.st_gid==uid
                and stat.S_IMODE(s.st_mode)==0o400, 'RETAINED_FILE')
        rows.append([s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_gid,s.st_size,s.st_mtime_ns,s.st_ctime_ns])
    return rows


def baseline(key, ciphertext, expected):
    """Decrypt original TS writer's bytes and independently rebuild checkpoint."""
    require(type(key) is bytes and len(key) == 32 and type(ciphertext) is bytes
            and 29 <= len(ciphertext) <= 32768, 'MATERIAL')
    value = B.coverage(expected, SCOPE)
    require(value['checkpoint']['intents'] == value['checkpoint']['completed'] == 0, 'FIRST_BASELINE_ONLY')
    aad = (JOURNAL_FORMAT + ':' + SCOPE + ':baseline:coverage').encode()
    plain = R.AESGCM(key).decrypt(ciphertext[:12], ciphertext[28:] + ciphertext[12:28], aad)
    coverage = json.loads(plain)
    require(coverage == value['coverage'] and type(coverage) is dict
            and set(coverage) == {'format', 'id', 'scope', 'establishedAt'}, 'COVERAGE_BINDING')
    # Matches deletionJournalCheckpoint([coverage..., []]) in the frozen API.
    digest = B.sha(json.dumps([coverage['format'], coverage['id'], coverage['scope'],
                              coverage['establishedAt'], []], separators=(',', ':')).encode('ascii'))
    require(digest == value['checkpoint']['sha256'], 'CHECKPOINT_MISMATCH')
    return value


class JournalFiles:
    """Root-held descriptors; only the fixed first-install file set is read.

    Internal constructor paths support isolated Linux fixtures. The public
    context factory below fixes both host paths and UID; there is no CLI intake.
    """
    def __init__(self, key_path, journal_path, *, uid=1000, retained_metadata=None):
        require(os.getuid() == os.geteuid() == os.getgid() == os.getegid() == 0, 'ROOT')
        self.uid, self.key_path, self.path = uid, Path(key_path), Path(journal_path)
        self.handles, self.files, self.closed = [], {}, False
        self.retained_metadata = copy.deepcopy(retained_metadata)
        try:
            self.key_parent = self.walk(self.key_path.parent)
            self.journal = self.walk(self.path, final_owner=uid)
            self._key = self.read(self.key_parent, self.key_path.name, 44)
            require(len(self._key) == 44 and len(R.un64(self._key)) == 32
                    and R.b64(R.un64(self._key)).encode() == self._key, 'KEY_ENCODING')
            self.check(empty=self.retained_metadata is None)
        except BaseException:
            self.close(); raise

    def walk(self, path, final_owner=0):
        require(path.is_absolute() and '..' not in path.parts, 'PATH')
        parent = None
        for index, name in enumerate(path.parts):
            fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=parent)
            s = os.fstat(fd); self.handles.append((fd, parent, name, self.identity(s)))
            final = index == len(path.parts) - 1
            require(stat.S_ISDIR(s.st_mode) and s.st_uid == (final_owner if final else 0)
                    and s.st_gid == (final_owner if final else 0) and not s.st_mode & 0o022
                    and (not final or stat.S_IMODE(s.st_mode) == 0o700), 'DIRECTORY')
            parent = fd
        return parent

    @staticmethod
    def identity(s): return (s.st_dev, s.st_ino, s.st_mode, s.st_uid, s.st_gid)

    def read(self, parent, name, limit):
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=parent)
        try:
            before = os.fstat(fd)
            require(stat.S_ISREG(before.st_mode) and before.st_uid == before.st_gid == self.uid
                    and stat.S_IMODE(before.st_mode) == 0o400 and before.st_nlink == 1
                    and 0 < before.st_size <= limit, 'FILE')
            raw = os.read(fd, limit + 1); after = os.fstat(fd)
            def identity(s): return (*self.identity(s), s.st_size, s.st_nlink, s.st_mtime_ns, s.st_ctime_ns)
            require(len(raw) == before.st_size and identity(before) == identity(after)
                    == identity(os.stat(name, dir_fd=parent, follow_symlinks=False)), 'FILE_CHANGED')
            record = (identity(after), B.sha(raw))
            require((parent, name) not in self.files or self.files[(parent, name)] == record, 'REPLACED')
            self.files[(parent, name)] = record
            return raw
        finally: os.close(fd)

    def check(self, *, empty=False):
        require(not self.closed, 'CLOSED')
        for fd, parent, name, identity in self.handles:
            require(self.identity(os.fstat(fd)) == identity
                    == self.identity(os.stat(name, dir_fd=parent, follow_symlinks=False)), 'DIRECTORY_CHANGED')
        require(set(os.listdir(self.journal)) == (set() if empty else {'baseline.coverage'}), 'FIRST_BASELINE_FILES')
        if self.retained_metadata is not None:
            require(not empty and retained_metadata(self.key_parent,self.journal,self.key_path.name,self.uid)
                    == self.retained_metadata, 'RETAINED_IDENTITY')
        require(self.read(self.key_parent, self.key_path.name, 44) == self._key, 'KEY_CHANGED')
        return True

    def material(self, expected):
        self.check()
        raw = self.read(self.journal, 'baseline.coverage', 32768)
        key = R.un64(self._key)
        baseline(key, raw, expected); self.check()
        return key, raw

    def close(self):
        self.closed = True; self._key = None
        for fd, _, _, _ in reversed(self.handles): os.close(fd)
        self.handles = []


def initialize(files, image, source, operation, command, guard):
    """Run the pinned API helper without network, DB mounts or secret env.

    The caller authenticates image/source first. Exact container ID is captured
    before start; stop/remove runs even when start loses its reply. A lost create
    reply remains an explicit failure, never automatically retried.
    """
    require(type(files) is JournalFiles and callable(command) and callable(guard), 'INITIALIZE_ADAPTERS')
    require(re.fullmatch('sha256:[a-f0-9]{64}', image) is not None and type(source) is bytes
            and 0 < len(source) <= 16384 and str(uuid.UUID(operation)) == operation, 'INITIALIZE_INPUT')
    retained = files.retained_metadata is not None
    require(guard() is True, 'GUARD'); files.check(empty=not retained)
    name = 'ido-launch0149-journal-' + uuid.UUID(operation).hex
    environment = {'ACCOUNT_DELETION_RECOVERY_REQUIRED': 'true',
        'ACCOUNT_DELETION_JOURNAL_DIRECTORY': '/var/lib/ido-account-deletion/journal',
        'ACCOUNT_DELETION_JOURNAL_KEY_PATH': '/run/ido-account-deletion/key',
        'ACCOUNT_DELETION_JOURNAL_SCOPE': SCOPE}
    # -e is public reviewed code. Its automatic CLI guard is false under node -e.
    mode = '--check' if retained else '--initialize-baseline'
    program = source.decode('utf8') + '\nconsole.log(JSON.stringify(await controlJournal(' + json.dumps(mode) + ')));'
    args = ['create', '--pull=never', '--name', name, '--label', 'io.ido.launch0149.journal=' + operation,
        '--network=none', '--read-only', '--user=1000:1000', '--cap-drop=ALL', '--security-opt=no-new-privileges',
        '--memory=256m', '--pids-limit=64', '--log-driver=none', '--stop-timeout=10',
        '--mount', 'type=bind,source=' + str(files.path) + ',target=/var/lib/ido-account-deletion/journal' + (',readonly' if retained else ''),
        '--mount', 'type=bind,source=' + str(files.key_path) + ',target=/run/ido-account-deletion/key,readonly']
    for key, value in environment.items(): args += ['--env', key + '=' + value]
    args += ['--entrypoint=node', image, '--input-type=module', '-e', program]
    identifier = command(args, seconds=30, limit=4096).decode('ascii').strip()
    require(re.fullmatch('[a-f0-9]{64}', identifier) is not None, 'CREATE_UNCONFIRMED')
    try:
        require(guard() is True, 'GUARD'); files.check(empty=not retained)
        raw = command(['start', '--attach', identifier], seconds=45, limit=65536)
        state = json.loads(command(['inspect', '--type=container', identifier], seconds=10, limit=65536))
        require(len(state) == 1 and state[0]['Id'] == identifier and state[0]['Image'] == image
                and state[0]['State']['Running'] is False and state[0]['State']['ExitCode'] == 0, 'INITIALIZE_EXIT')
        result = json.loads(raw)
        status = 'deletion-journal-verified' if retained else 'deletion-journal-coverage-initialized'
        require(result['deploymentId'] == ID and result['initialized'] is (not retained)
                and result['status'] == status, 'INITIALIZE_RESULT')
        expected = dict(coverage=result['coverage'], checkpoint=result['checkpoint'])
        files.material(expected); require(guard() is True, 'GUARD')
        return expected
    finally:
        # Address the immutable ID from our create response, never an existing name.
        command(['stop', '--time=10', identifier], seconds=20, limit=4096)
        command(['rm', identifier], seconds=20, limit=4096)


class JournalRecovery:
    def __init__(self, operation, files, expected, output, public, *, guard):
        require(type(files) is JournalFiles and callable(guard) and str(uuid.UUID(operation)) == operation, 'CONTEXT')
        R.public_key(public)
        self.operation, self.files, self.expected = operation, files, copy.deepcopy(expected)
        self.public, self.guard = copy.deepcopy(public), guard
        self.output = B.Directory(output)
        self.envelope = self.binding = self.receipt = self.proof = None
        self.failed = False
        self.check()

    def check(self):
        require(not self.failed and self.guard() is True, 'GUARD')
        self.files.material(self.expected); self.output.check()
        if self.envelope is not None:
            require(self.output.read('journal-envelope.json',65536) == self.envelope
                    and self.output.read('backup-receipt.json',65536) == self.receipt, 'EXPORT_CHANGED')
        if self.proof is not None:
            require(self.output.read('journal-receipt.json',16384) == self.proof, 'PROOF_CHANGED')
        return True

    def export(self, receipt, backup_envelope):
        try:
            self.check(); require(self.envelope is None, 'ALREADY_EXPORTED')
            from production_backup_custody import backup_receipt
            value = backup_receipt(receipt, self.operation)
            require(value['journal'] == self.expected, 'BACKUP_CHECKPOINT')
            require(json.loads(backup_envelope)['context']['operationId'] == self.operation, 'BACKUP_OPERATION')
            key, ciphertext = self.files.material(self.expected)
            self.binding = dict(deploymentId=ID, operationId=self.operation, purpose='journal-key',
                checkpointSha256=B.sha(B.canonical(self.expected)), challenge=os.urandom(32).hex())
            material = B.canonical(dict(format='ido-launch0149-first-journal-material-v1', key=R.b64(key),
                baseline=R.b64(ciphertext), journal=self.expected, backupReceiptSha256=B.sha(receipt),
                backupEnvelopeSha256=B.sha(backup_envelope)))
            envelope = R.seal(self.public, material, self.binding); key = material = None
            self.output.write('journal-envelope.json', envelope); self.output.write('backup-receipt.json', receipt)
            self.envelope, self.receipt = envelope, receipt
            self.check(); return envelope
        except BaseException: self.failed=True; raise

    def accept(self, proof):
        try:
            self.check(); require(self.envelope is not None and self.proof is None, 'ACCEPT_ORDER')
            R.verify_receipt(self.public,proof,self.binding,self.envelope)
            self.output.write('journal-receipt.json',proof); self.proof=proof
            return self.check()
        except BaseException: self.failed=True; raise

    def verified(self, receipt):
        self.check(); require(self.proof is not None and receipt == self.receipt, 'PROOF_REQUIRED'); return True

    def close(self):
        self.failed=True; self.files.close(); self.output.close()


def accept_full(directory, journal_envelope, backup_envelope, receipt, files):
    """Actual Windows acceptance: both dumps AND matching encrypted baseline.

    A journal failure can leave the first receipt persisted; this is a failed
    attempt requiring review, not an automatically resumable success.
    """
    from production_backup_custody import accept_backup, backup_receipt
    binding=json.loads(journal_envelope)['context']; R.context(binding)
    require(binding['purpose']=='journal-key','PURPOSE')
    backup=backup_receipt(receipt,binding['operationId'])
    require(binding['checkpointSha256']==B.sha(B.canonical(backup['journal'])),'CHECKPOINT_BINDING')
    other=json.loads(backup_envelope)['context']
    require(other['operationId']==binding['operationId'] and other['purpose']=='backup-key'
            and other['checkpointSha256']==binding['checkpointSha256'],'BACKUP_BINDING')
    def validate(payload):
        value=json.loads(payload)
        require(B.canonical(value)==payload and set(value)=={'format','key','baseline','journal','backupReceiptSha256','backupEnvelopeSha256'}
            and value['format']=='ido-launch0149-first-journal-material-v1'
            and value['backupReceiptSha256']==B.sha(receipt) and value['backupEnvelopeSha256']==B.sha(backup_envelope)
            and value['journal']==backup['journal'],'MATERIAL_BINDING')
        baseline(R.un64(value['key']),R.un64(value['baseline']),backup['journal'])
        return True
    # Reject journal corruption before persisting either acceptance receipt.
    validate(R.unseal(R.load_private(directory),journal_envelope,binding))
    backup_proof=accept_backup(directory,backup_envelope,receipt,files)
    journal_proof=R.accept(directory,journal_envelope,binding,verify_payload=validate)
    return B.canonical(dict(backup=R.b64(backup_proof),journal=R.b64(journal_proof)))


def prepare(context, public_raw, authenticate_recipient, command, provision_source):
    """Fixed production context; called after handoff and before DB startup.

    Caller supplies the source pinned by the sealed package, checked again here.
    A sealed predecessor binding selects the existing, authenticated empty baseline.
    """
    import production_release_context as A
    require(type(context) is A.ReleaseContext and not hasattr(context,'journal_recovery')
            and callable(authenticate_recipient) and callable(command),'PREPARE_CONTEXT')
    require(type(provision_source) is bytes and B.sha(provision_source)==PROVISION_SHA,'PROVISION_SOURCE')
    require(context.journal.snapshot()['revision']==10,'HANDOFF_REQUIRED')
    previous = getattr(context, 'retained_handoff', None)
    def guard():
        context.verify(); context.prefix.gate.closed()
        if previous is not None:
            previous.verify(context.journal.plan['operationId'])
        require(authenticate_recipient(public_raw) is True,'RECIPIENT_AUTHENTICATION'); return True
    guard(); context.prefix.quiescence(successor=True)
    public=json.loads(public_raw); R.public_key(public)
    inputs=context.newer; inputs.recheck()
    source=inputs.files[HELPER]
    full=inputs.modules['linux-docker'].RUNTIME.render_template(context.journal.plan['executionId'],context.journal.plan['authoritySha256'])
    spec=full['compose']['services']['api']; image=spec['image']
    environment={'ACCOUNT_DELETION_RECOVERY_REQUIRED':'true',
        'ACCOUNT_DELETION_JOURNAL_DIRECTORY':'/var/lib/ido-account-deletion/journal',
        'ACCOUNT_DELETION_JOURNAL_KEY_PATH':'/run/ido-account-deletion/key',
        'ACCOUNT_DELETION_JOURNAL_SCOPE':SCOPE}
    require(all(spec['environment'].get(k)==v for k,v in environment.items()),'SCOPE')
    mounts=spec['volumes']
    for path,target,readonly in ((JOURNAL,environment['ACCOUNT_DELETION_JOURNAL_DIRECTORY'],False),
                                (KEY,environment['ACCOUNT_DELETION_JOURNAL_KEY_PATH'],True)):
        selected=[v for v in mounts if v.get('target')==target]
        require(selected==[dict(type='bind',source=str(path),target=target,read_only=readonly,
                               bind=dict(create_host_path=False))],'RUNTIME_MOUNT')
    # Verify the exact image against the prepared runtime before creating files.
    require(re.fullmatch('sha256:[a-f0-9]{64}',image) is not None,'API_IMAGE')
    inspected=json.loads(command(['image','inspect',image],seconds=10,limit=65536))
    require(type(inspected) is list and len(inspected)==1 and inspected[0]['Id']==image
            and inspected[0]['Os']=='linux' and inspected[0]['Architecture']=='amd64','API_IMAGE')
    guard();context.prefix.quiescence(successor=True)
    if previous is None:
        import types
        module=types.ModuleType('sealed_journal_provision');exec(compile(provision_source,'sealed-journal-provision.py','exec'),module.__dict__)
        module.Provision().run()
    metadata = None if previous is None else previous.verify(context.journal.plan['operationId'])
    owned=JournalFiles(KEY,JOURNAL,retained_metadata=metadata)
    try:
        def initialize_guard(): guard();context.prefix.quiescence(successor=True);return True
        expected=initialize(owned,image,source,context.journal.plan['operationId'],command,initialize_guard)
        directory=context.journal.lease.private/'launch0149-maintenance'/'journal-recovery'
        import host_unit_control as H
        parent=H.directory(directory.parent)
        try:os.mkdir(directory.name,0o700,dir_fd=parent);os.fsync(parent)
        finally:os.close(parent)
        work=JournalRecovery(context.journal.plan['operationId'],owned,expected,directory,public,guard=guard)
        context.journal_recovery=work;return work
    except BaseException:owned.close();raise


PROVISION_SHA = 'b20831f636a712f5b6803131d37071993257b7b69cd33c523318253680cd1318'

if __name__ == '__main__': raise SystemExit('LAUNCH0149_COMPLETE_SEALED_CONTROLLER_REQUIRED')
