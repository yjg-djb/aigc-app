"""Production v2 same-owner continuation; recovery evidence is mandatory.

Loaded only by the pinned service capsule. The root controller transports the
encrypted request to Windows and accepts both signatures on the live channel.
After independent root DB acceptance, the same owner performs policy publication,
HTTP acceptance and runtime handoff through the authenticated root controller.
Fixture sources and backup-key fallbacks are never accepted.
"""
import importlib
import json
import os
from pathlib import Path
import re
import sys
import time
import uuid


RECOVERY_RECEIPT_WAIT_SECONDS = 40 * 60


def require(ok, code):
    if ok is not True: raise ValueError('PRODUCTION_CONTINUATION_' + code)


def prepare(package, client, inputs, plan):
    package.recheck()
    require(package.maintenance == 'selected_maintenance.py'
            and package.sources[package.maintenance] == Path(__file__).read_bytes(), 'SELECTED_SOURCE')
    required = {'production_business_continuation.py', 'production_backup_custody.py',
        'maintenance_backup.py', 'maintenance_migration.py', 'recovery_recipient.py',
        'daily-engine.py', 'backup-engine.py', 'migration-control.mjs', 'production_release_finish.py',
        'production_http_acceptance.py', 'release_activation.py', 'root_runtime_control.py',
        'deployment_lease.py', 'staged-protocol.py', 'daily30-control.mjs', 'sealed-route-checks.py'}
    require(required <= set(package.sources) and not any(n.startswith(('test_', 'fixture'))
            for n in package.sources), 'PRODUCTION_SOURCES')
    s = package.s
    require(s['operationId'] == plan['operationId'] and s['executionId'] == plan['executionId']
            and s['authoritySha256'] == plan['authoritySha256'] and s['runtimePins'] == inputs.pins
            and s['runtimeDirectory'] == str(inputs.root), 'PLAN_BINDING')
    # Only this authenticated exact-member directory enters the import path.
    sys.path.insert(0, str(package.path.parent))
    modules = {}
    for name in ('maintenance_backup', 'maintenance_migration', 'recovery_recipient',
                 'production_backup_custody', 'production_business_continuation', 'deployment_lease',
                 'release_activation', 'root_runtime_control', 'production_http_acceptance', 'production_release_finish'):
        existing = sys.modules.get(name)
        if existing is not None:
            require(Path(existing.__file__).resolve() == package.path.parent / (name + '.py'), 'IMPORT_ORIGIN')
        value = importlib.import_module(name)
        require(Path(value.__file__).resolve() == package.path.parent / (name + '.py'), 'IMPORT_ORIGIN')
        modules[name] = value
    package.recheck()
    return Continuation(package, client, inputs, plan, modules)


class Continuation:
    def __init__(self, package, client, inputs, plan, modules):
        self.package, self.client, self.inputs, self.plan = package, client, inputs, plan
        self.B = modules['maintenance_backup']
        self.Q = modules['production_backup_custody']
        self.C = modules['production_business_continuation']
        self.used = self.closed = False
        self.owner = self.release_root = None
        self.F = modules['production_release_finish']

    def recover(self, owner, keys, directory, backup):
        B = self.B
        output = B.Directory(directory, fresh=False)
        try:
            raw = B.canonical(backup)
            require(output.read('receipt.json', 65536) == raw, 'BACKUP_RECEIPT')
            envelope = keys.export_recovery(backup)
            journal = keys.export_full(backup)
            output.write('backup-envelope.json', envelope)
            output.write('journal-envelope.json', journal)
            output.write('recovery-request.json', B.canonical(dict(
                format='ido-launch0149-recovery-request-v1', operationId=self.plan['operationId'],
                backupReceiptSha256=B.sha(raw), backupEnvelopeSha256=B.sha(envelope),
                journalEnvelopeSha256=B.sha(journal))))
            deadline = time.monotonic() + RECOVERY_RECEIPT_WAIT_SECONDS
            while True:
                self.package.recheck()
                # Includes real health, stop/cancellation, the original bounded
                # maintenance lease and the runner's watchdog notification.
                owner.check()
                require(output.read('receipt.json', 65536) == raw, 'BACKUP_CHANGED')
                ready = keys.recovery_status(backup)
                require(time.monotonic() < deadline, 'RECOVERY_WAIT_TIMEOUT')
                if ready:
                    require(keys.check_full(backup) is True, 'RECOVERY_UNVERIFIED')
                    require(time.monotonic() < deadline, 'RECOVERY_WAIT_TIMEOUT')
                    return True
                time.sleep(.5)
        finally: output.close()

    def __call__(self, owner):
        require(not self.used and not self.closed, 'ALREADY_ATTEMPTED')
        self.used = True
        self.owner = owner
        self.package.recheck()
        require(owner.inputs is self.inputs and owner.phase.operation == self.plan['operationId']
                and owner.phase.value['phase'] == 'db-ready', 'OWNER_BINDING')
        def check_waiting_owner():
            if owner._cancelled():
                raise ValueError('STAGED_CANCELLED')
            owner.guard()

        endpoint = self.F.endpoint(self.plan['operationId'])
        self.client.wait_for_guardian(endpoint, owner.phase.value['expiresAt'], check_waiting_owner)
        self.client.request('continue', owner.journal.snapshot)
        B, C = self.B, self.C
        token = str(uuid.UUID(self.plan['operationId']))
        parent = owner.phase.directory
        state = Path('/proc/self/fd/' + str(parent)).resolve(strict=True)
        name = 'launch0149-backup-' + token
        os.mkdir(name, mode=0o700, dir_fd=parent); os.fsync(parent)
        directory = state / name
        keys = self.Q.OwnerKeys(self.client, owner)
        sources = {n:self.package.sources[n] for n in ('daily-engine.py', 'backup-engine.py')}
        capsule = json.loads(self.package.raw)
        engine = C.engine_from_sources(owner, sources, {n:capsule['sources'][n]['sha256'] for n in sources})
        execute = C.migration_executor(owner, engine, self.package.sources['migration-control.mjs'],
            capsule['sources']['migration-control.mjs']['sha256'])
        flow = C.BusinessContinuation(owner, engine, directory,
            read_journal=keys.read_journal, seal_key=keys.seal_key, unseal_key=keys.unseal_key,
            verify_recovery=lambda backup:self.recover(owner, keys, directory, backup),
            authenticate_preconditions=keys.authenticate_preconditions, execute=execute,
            installation='install-missing')
        result = flow.run()
        self.package.recheck(); owner.check()
        record = B.Directory(state, fresh=False)
        try:
            record.write('launch0149-business-' + token + '.json', B.canonical(dict(
                format='ido-launch0149-business-result-v1', operationId=token, ownerPid=os.getpid(),
                runtimePins=dict(self.inputs.pins), result=result)))
        finally: record.close()
        # The root verifies stored bytes, both recovery signatures, the actual
        # six containers and the live database ledger before acknowledging.
        self.client.request('completed', owner.journal.snapshot, expires_at=owner.phase.value['expiresAt'])
        self.F.finish(self, owner, engine, result)

    def runtime_guard(self,state):
        self.package.recheck();owner=self.owner
        if owner is None or owner.activation is None or owner.activation.runtime is None:return False
        require(state==owner.journal.snapshot and owner.phase.operation==self.plan['operationId'],'RUNTIME_STATE')
        owner.activation.runtime.guard();return True

    def close(self):
        self.closed = True
        if self.release_root is not None:self.release_root.close()


if __name__ == '__main__': raise SystemExit('LAUNCH0149_SEALED_OWNER_ENTRY_REQUIRED')
