"""Purchase plan/backup binding for a source-verified supervisor; no live defaults.

The caller owns the shared Progress lease, stopped-writer boundary, actual effective
configuration verifier and previous-worker reaping. This module does not dispatch
workers, stop/start services, create backups or invent those missing host facts.
"""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import re


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + '.py'))
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


B = load('maintenance-backup')
BASE = ('executionId', 'databaseIdentity', 'deliverySha256', 'image', 'backupSha256')
EXTRA = ('configurationSha256', 'restoreReceiptSha256')


def require(ok):
    if ok is not True:
        raise ValueError('PURCHASE_HOST_REFUSED')


def backup_evidence(common, scope, guard, create_and_restore, verify_restore):
    """Reuse the verified protocol without consuming prior designer receipts."""
    evidence = B.BackupEvidence(common, scope, guard, create_and_restore, verify_restore)
    evidence.intent = common.PRIVATE / 'purchase-backup-intent.json'
    evidence.complete = common.PRIVATE / 'purchase-backup-complete.json'
    return evidence


def plan_sha(plan):
    require(isinstance(plan, dict) and set(plan) == set(BASE + EXTRA))
    require(isinstance(plan['executionId'], str) and re.fullmatch('[a-f0-9]{32}', plan['executionId']) is not None)
    require(isinstance(plan['image'], str) and re.fullmatch('sha256:[a-f0-9]{64}', plan['image']) is not None)
    require(all(B.valid_hash(plan[key]) for key in BASE + EXTRA if key not in ('executionId', 'image')))
    encode = lambda value: json.dumps(value, separators=(',', ':'), allow_nan=False).encode()
    base = hashlib.sha256(encode([plan[key] for key in BASE])).hexdigest()
    return hashlib.sha256(encode(['ido-purchase-overlays-v1', base, plan['configurationSha256'],
        plan['restoreReceiptSha256'], ['saved_work_purchase', 'designer_cart', 'designer_order_invalidation']])).hexdigest()


class PurchaseEvidence:
    """Reopen actual BackupEvidence receipts on every inspection, never call ensure.

    BackupEvidence.guard must check the original stopped-writer/window boundary.
    environment(plan) must independently verify actual source/image/configuration
    and that same boundary; previous_worker(plan) must verify prior worker reaping.
    Both callbacks must return exactly True, not a receipt supplied by the child.
    Only a source-verified host loader may supply these providers.
    """
    def __init__(self, plan, journal, backup, *, environment, previous_worker):
        self.plan = copy.deepcopy(plan)
        self.sha = plan_sha(self.plan)
        require(journal.plan_sha == self.sha and isinstance(backup, B.BackupEvidence))
        require(backup.intent == backup.C.PRIVATE / 'purchase-backup-intent.json'
                and backup.complete == backup.C.PRIVATE / 'purchase-backup-complete.json')
        require(callable(environment) and callable(previous_worker))
        self.journal, self.backup = journal, backup
        self.environment, self.previous_worker = environment, previous_worker
        require(journal.C is backup.C)

    def inspect(self):
        require(self.journal.assert_lease() is True)
        require(self.environment(copy.deepcopy(self.plan)) is True)
        require(self.previous_worker(copy.deepcopy(self.plan)) is True)
        base = {key: self.plan[key] for key in BASE}
        proof = self.backup.verify_plan(base)
        require(proof == dict(backupSha256=self.plan['backupSha256'], backupAfterStop=True, backupRestoreVerified=True))
        # verify_plan reopens archives/restore proof through the bound engine.
        # Bind the separately pinned restore receipt too, not just a boolean.
        record = self.backup.read(self.backup.complete)
        require(set(record) == {'boundary', 'receipt'})
        require(record['boundary'] == self.backup.boundary())
        require(B.digest(record['receipt']) == self.plan['restoreReceiptSha256'] == self.plan['backupSha256'])
        require(self.environment(copy.deepcopy(self.plan)) is True)
        require(self.previous_worker(copy.deepcopy(self.plan)) is True)
        require(self.journal.assert_lease() is True)
        return dict(planSha256=self.sha, leaseHeld=True, windowValid=True, admissionClosed=True,
            allWritersStopped=True, databaseIdentity=self.plan['databaseIdentity'],
            configurationSha256=self.plan['configurationSha256'], restoreReceiptSha256=self.plan['restoreReceiptSha256'],
            previousWorkerReaped=True, **proof)
