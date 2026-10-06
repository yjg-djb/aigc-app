"""Stopped purchase maintenance: owned volumes -> fresh restored backup -> install.

The verified current-release host must close admission and stop all writers first.
It supplies the ORIGINAL stop scope/window, configuration proof and shared Progress.
No legacy 0123 stop adapter, CLI, service restart or implicit live authorization.
"""
import copy
import importlib.util
from pathlib import Path


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


W, J, E, R = (load(name) for name in ('purchase-worker', 'purchase-journal', 'maintenance-backup-engine', 'purchase-readback'))
H, B = W.HOST, W.HOST.B


def require(ok):
    if ok is not True:
        raise ValueError('PURCHASE_FLOW_REFUSED')


class PurchaseFlow:
    def __init__(self, common, progress, scope, *, baseline_sha256, baseline_revision,
                 baseline_phase, configuration_sha256, stopped, environment, previous_worker, report=None):
        require(type(scope) is dict and set(scope) == {'executionId', 'databaseIdentity',
            'identityDatabaseIdentity', 'deliverySha256', 'image', 'stopIntentSha256'})
        require(scope['executionId'] == common.ID and B.valid_hash(scope['identityDatabaseIdentity'])
                and B.valid_hash(scope['stopIntentSha256']) and B.valid_hash(configuration_sha256))
        # Validate all public plan fields before any provisioning or backup.
        seed = {key: scope[key] for key in H.BASE if key != 'backupSha256'}
        H.plan_sha({**seed, 'backupSha256': '0'*64, 'restoreReceiptSha256': '0'*64,
                    'configurationSha256': configuration_sha256})
        require(all(callable(fn) for fn in (stopped, environment, previous_worker)))
        require(report is None or callable(report))
        self.report = report if report is not None else lambda stage: None
        self.C, self.progress, self.scope = common, progress, copy.deepcopy(scope)
        self.options = dict(baseline_sha256=baseline_sha256, baseline_revision=baseline_revision, baseline_phase=baseline_phase)
        self.configuration_sha = configuration_sha256
        self.stopped, self.environment, self.previous_worker = stopped, environment, previous_worker
        self.path = common.PRIVATE / 'purchase-plan.json'
        self.resources = self.backup = self.worker = None
        self.lease()

    def frozen(self):
        if not self.path.exists() and not self.path.is_symlink():
            return None
        import json
        value = json.loads(self.C.read(self.path, mode=0o400))
        require(type(value) is dict and set(value) == {'format', 'scope', 'baseline', 'plan', 'planSha256'})
        require(value['format'] == 'ido-purchase-frozen-plan-v1' and value['scope'] == self.scope
                and value['baseline'] == self.options)
        plan = value['plan']
        require(H.plan_sha(plan) == value['planSha256'])
        require(all(plan[key] == self.scope[key] for key in H.BASE if key != 'backupSha256')
                and plan['configurationSha256'] == self.configuration_sha
                and plan['backupSha256'] == plan['restoreReceiptSha256'])
        return value

    def journal(self, frozen):
        return J.PurchaseJournal(self.C, self.progress, **self.options,
            plan_sha256=frozen['planSha256'] if frozen is not None else '0'*64)

    def lease(self):
        frozen = self.frozen()
        require(frozen is not None or J.FIELD not in self.progress.value)
        require(self.journal(frozen).assert_lease() is True)
        return True

    def boundary(self):
        self.lease()
        # Must verify the original stop claim/window, effective units, closed gates
        # and writers. Reading a supplied boolean receipt is not this provider.
        require(self.stopped(copy.deepcopy(self.scope)) is True)
        require(self.previous_worker(copy.deepcopy(self.scope)) is True)
        require(self.environment(self.scope['image'], self.scope['deliverySha256'], self.configuration_sha) is True)
        self.lease()
        return True

    def prepare(self, resources, backup_module, host_key):
        """Use actual DatabaseTakeover and BackupEngine; resume never creates a new backup."""
        self.boundary()
        scope_sha = B.digest({'format': 'ido-designer-backup-scope-v1', **self.scope})
        require(resources.C is self.C and resources.lease.progress is self.progress and resources.scope_sha == scope_sha)
        frozen = self.frozen()
        self.report('prepare-maintenance-databases')
        if frozen is None:
            resources.ensure()
        else:
            resources.reopen()  # Original ownership only; no new start/create claim.
        self.boundary()
        for role in ('app-db', 'identity-db'):
            resources.source(role)

        def guard(scope):
            require(scope == self.scope)
            return self.boundary()

        engine = E.BackupEngine(self.C, backup_module, self.scope, scope_sha, guard, resources.source, host_key)
        backup = H.backup_evidence(self.C, self.scope, guard, engine.create_and_restore, engine.verify_restore)
        self.report('backup-and-restore-verification')
        proof = backup.ensure() if frozen is None else backup.verify(frozen['plan']['backupSha256'])
        self.report('freeze-verified-purchase-plan')
        plan = {key: self.scope[key] for key in H.BASE if key != 'backupSha256'}
        plan.update(backupSha256=proof['backupSha256'], restoreReceiptSha256=proof['backupSha256'],
                    configurationSha256=self.configuration_sha)
        record = dict(format='ido-purchase-frozen-plan-v1', scope=self.scope, baseline=self.options,
                      plan=plan, planSha256=H.plan_sha(plan))
        self.boundary()
        if frozen is None:
            self.C.write_new(self.path, B.canonical(record), 0o400)
        require(self.frozen() == record)
        self.resources, self.backup = resources, backup
        self.boundary()
        return copy.deepcopy(plan)

    def install(self, source_directory, verify_sources, credentials, *, recover=False):
        """Same frozen plan, backup and DB for worker dispatch and independent readback."""
        require(type(recover) is bool and self.resources is not None and self.backup is not None)
        self.report('verify-purchase-installation-boundary')
        self.boundary()
        frozen = self.frozen()
        require(frozen is not None)
        plan, journal = frozen['plan'], self.journal(frozen)

        def environment(selected):
            require(selected == plan and self.frozen() == frozen)
            return self.boundary()

        def previous_worker(selected):
            require(selected == plan)
            return self.previous_worker(copy.deepcopy(self.scope))

        evidence = H.PurchaseEvidence(plan, journal, self.backup,
            environment=environment, previous_worker=previous_worker)

        def guard():
            evidence.inspect()
            self.resources.source('app-db')
            return True

        evidence.inspect()
        worker = W.PurchaseWorker(self.C, journal, plan, self.resources.source('app-db'),
                                  source_directory, verify_sources, guard)
        self.worker = worker
        readback = R.PurchaseReadback(worker, self.resources.source, credentials)
        self.report('recover-purchase-installation' if recover else 'install-and-check-purchase-schema')
        result = worker.recover(evidence.inspect, readback) if recover else worker.run_once(evidence.inspect, readback, credentials)
        evidence.inspect()
        require(result == {'status': 'purchase-complete', 'admissionOpened': False}
                and result['admissionOpened'] is False)
        return {**result, 'releaseReady': False, 'businessFlowsTested': False}
