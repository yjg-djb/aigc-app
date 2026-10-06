"""One current-release stop/backup/purchase session on a caller-owned Progress.

The sealed loader supplies pinned inputs and actual authorization/environment/
writer/previous-worker providers. No CLI, lock acquisition, baseline adoption,
service restart, reopening or automatic database rollback. Recovery requires the
original window and prior workers reaped by their separately verified owner.
"""
import copy
import importlib.util
import json
from pathlib import Path


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + '.py'))
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


S, F, D = (load(name) for name in ('purchase-stop', 'purchase-flow', 'maintenance-database'))
R = load('purchase-retirement')


def require(ok):
    if ok is not True:
        raise ValueError('PURCHASE_SESSION_REFUSED')


class PurchaseDatabaseTakeover(D.DatabaseTakeover):
    """Same containment, separate claims and container names from prior upgrades."""
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        for role, spec in self.specs.items():
            spec['name'] = 'ido-purchase-maintenance-' + self.C.ID + '-' + role

    def path(self, role, suffix):
        require(role in self.ROLES and suffix in ('create', 'binding', 'start'))
        return self.C.PRIVATE / ('purchase-database-' + role + '-' + suffix + '.json')


class PurchaseSession:
    def __init__(self, common, progress, scope, *, baseline_sha256, baseline_revision,
                 baseline_phase, configuration_sha256, source_directory, verify_sources,
                 authorize, environment, other_writers, previous_worker, window_seconds=1800,
                 host_inputs=None, report=None, completion_window=None):
        require(F.B.valid_hash(configuration_sha256) and type(window_seconds) is int
                and 0 < window_seconds <= 1800)
        require(isinstance(source_directory, str) and Path(source_directory).is_absolute()
                and ',' not in source_directory and '..' not in Path(source_directory).parts)
        actual_writers = other_writers is None
        if actual_writers:
            require(host_inputs is not None)
            other_writers = self.verify_stopped_writers
        require(all(callable(fn) for fn in (verify_sources, authorize, environment, other_writers, previous_worker)))
        require(report is None or callable(report))
        self.report = report if report is not None else lambda stage: None
        self.C, self.progress, self.flow = common, progress, None
        self.resources = None
        self.writer_boundary = None
        self.baseline = dict(baseline_sha256=baseline_sha256, baseline_revision=baseline_revision,
                             baseline_phase=baseline_phase)
        self.scope, self.configuration_sha = copy.deepcopy(scope), configuration_sha256
        self.directory, self.verify_sources = source_directory, verify_sources
        self.authorize, self.environment, self.previous_worker = authorize, environment, previous_worker
        self.window = window_seconds
        self.completion_window = completion_window
        self.runtime = S.R.CurrentRuntime(common)
        self.stop = S.PurchaseStop(self.runtime, scope, lease=self.assert_lease,
                                  authorize=authorize, other_writers=other_writers, completion_window=completion_window)
        self.path = common.PRIVATE / 'purchase-session.json'
        self.record = dict(format='ido-purchase-session-v1', scope=self.scope, baseline=self.baseline,
            configurationSha256=configuration_sha256, sourceDirectory=source_directory, windowSeconds=window_seconds)
        if self.exists(self.path):
            require(self.read(self.path) == self.record)
            if self.exists(self.stop.intent):
                # A resumed Progress may already contain purchase-intent/complete.
                # Bind its frozen plan BEFORE asking Stop.guard to check the lease.
                self.attach_flow(self.read(self.stop.intent))
        else:
            require(not any(self.exists(common.PRIVATE / name) for name in
                ('purchase-stop-intent.json', 'purchase-stop-dispatch.json', 'purchase-plan.json',
                 'purchase-worker-create.json', 'purchase-worker-binding.json', 'purchase-worker-dispatch.json')))
        self.assert_lease()
        if host_inputs is not None:
            require(host_inputs.bind_session(self) is True)
        if actual_writers:
            self.writer_boundary = load('purchase-stopped-writers').StoppedWriters(self, host_inputs)

    def verify_stopped_writers(self, scope):
        require(self.writer_boundary is not None)
        return self.writer_boundary.verify(scope)

    @staticmethod
    def exists(path):
        return path.exists() or path.is_symlink()

    def read(self, path):
        return json.loads(self.C.read(path, mode=0o400))

    def assert_lease(self):
        if self.flow is not None:
            return self.flow.lease()
        require(not self.exists(self.C.PRIVATE / 'purchase-plan.json')
                and F.J.FIELD not in self.progress.value)
        return F.J.PurchaseJournal(self.C, self.progress, **self.baseline, plan_sha256='0'*64).assert_lease()

    def preflight(self):
        self.assert_lease()
        require(self.authorize(copy.deepcopy(self.scope)) is True)
        require(self.runtime.configuration() == self.configuration_sha)
        require(self.verify_sources() is True)
        require(self.environment(self.scope['image'], self.scope['deliverySha256'], self.configuration_sha) is True)
        if self.exists(self.path):
            require(self.read(self.path) == self.record)
        if self.flow is not None:
            self.stop.guard()
        self.assert_lease()
        return True

    def attach_flow(self, intent):
        require(self.flow is None and type(intent) is dict
                and intent.get('format') == 'ido-purchase-stop-intent-v1' and intent.get('scope') == self.scope
                and intent.get('configurationSha256') == self.configuration_sha
                and intent.get('windowSeconds') == self.window)
        scope = {**self.scope, 'stopIntentSha256': F.B.digest(intent)}
        self.flow = F.PurchaseFlow(self.C, self.progress, scope, **self.baseline,
            configuration_sha256=self.configuration_sha, stopped=self.stop.verify,
            environment=self.environment, previous_worker=self.previous_worker, report=self.report)
        # Bind the journal before choosing the old-runtime or successor check.
        # This construction never writes a stop claim or admission gate.
        switch_path = self.C.PRIVATE / 'purchase-switch.json'
        if self.exists(switch_path):
            # A selected successor cannot satisfy the old effective-unit guard.
            # Only bind records here; completion/switch performs stage checks
            # before any action, including separately authorized expired stop.
            frozen = self.flow.frozen()
            require(frozen is not None)
            journal = self.flow.journal(frozen)
            require(journal.read() == dict(planSha256=frozen['planSha256'], stage='purchase-complete'))
            require(self.read(switch_path)['planSha256'] == frozen['planSha256']
                    and self.read(self.C.PRIVATE / 'purchase-database-retirement.json')['planSha256'] == frozen['planSha256'])
        else:
            require(self.stop.guard() == intent)

    def prepare(self, backup_module, host_key, attachment, credentials):
        require(self.completion_window is None)
        require(not self.exists(self.C.PRIVATE / 'purchase-database-retirement.json')
                and not self.exists(self.C.PRIVATE / 'purchase-switch.json'))
        require(callable(attachment) and callable(credentials)
                and callable(getattr(host_key, 'encrypt', None)) and callable(getattr(host_key, 'decrypt', None)))
        self.report('verify-purchase-preflight')
        self.preflight()  # Missing image/source/configuration cannot take the APP offline.
        if not self.exists(self.path):
            self.C.write_new(self.path, F.B.canonical(self.record), 0o400)
        require(self.read(self.path) == self.record)
        intent = self.stop.prepare(self.window)
        if self.flow is None:
            self.attach_flow(intent)
        self.report('drain-and-stop-original-service')
        require(self.stop.stop() == self.flow.scope)
        self.report('verify-stopped-service')
        self.flow.boundary()
        self.resources = self.database_resources(attachment, credentials)
        try:
            return self.flow.prepare(self.resources, backup_module, host_key)
        except BaseException:
            self.resources.close()  # Attachments only; do not claim the DB containers stopped.
            raise

    def database_resources(self, attachment, credentials):
        require(self.flow is not None)
        runtime, files = self.runtime.public_files()
        launcher_name = 'release/' + S.R.ID + '/service-start.sh'
        return PurchaseDatabaseTakeover(self.C, self,
            lambda: self.stop.verify(copy.deepcopy(self.flow.scope)), self.flow.boundary,
            runtime['template'], str(S.R.ROOT / launcher_name), S.R.sha(files[launcher_name]),
            F.B.digest({'format': 'ido-designer-backup-scope-v1', **self.flow.scope}), attachment, credentials)

    def retire(self, backup_module, host_key, credentials):
        """Release original DB owners; resume never re-provisions stopped databases."""
        self.report('release-maintenance-databases')
        self.preflight()
        require(self.flow is not None and callable(credentials))
        frozen = self.flow.frozen()
        require(frozen is not None)
        plan, journal = frozen['plan'], self.flow.journal(frozen)
        require(journal.read() == dict(planSha256=frozen['planSha256'], stage='purchase-complete'))
        self.flow.boundary()
        def never_attach(identifier):
            raise ValueError('PURCHASE_RETIREMENT_CANNOT_START_DATABASE')
        resources = self.database_resources(never_attach, credentials)
        try:
            handoff = resources.reopen()  # Reads original ownership only; no ensure/start.
            def boundary(scope):
                require(scope == self.flow.scope)
                return self.flow.boundary()
            engine = F.E.BackupEngine(self.C, backup_module, self.flow.scope, resources.scope_sha,
                                     boundary, resources.source, host_key)
            backup = F.H.backup_evidence(self.C, self.flow.scope, boundary,
                                       engine.create_and_restore, engine.verify_restore)
            def guard():
                self.flow.boundary()
                require(backup.verify(plan['backupSha256']) == dict(backupSha256=plan['backupSha256'],
                    backupAfterStop=True, backupRestoreVerified=True))
                require(plan['restoreReceiptSha256'] == plan['backupSha256'])
                return True
            guard()
            binding = handoff.sources['app-db'].binding
            env = dict(item.split('=', 1) for item in binding['environment'])
            source = dict(containerId=binding['containerId'], image=binding['image'],
                          user=env['POSTGRES_USER'], database=env['POSTGRES_DB'])
            worker = F.W.PurchaseWorker(self.C, journal, plan, source, self.directory, self.verify_sources, guard)
            worker.binding = json.loads(self.C.read(worker.path('binding'), mode=0o400))
            require(R.stopped_worker(worker) is True)
            target = F.R.PurchaseReadback(worker, resources.source, credentials)
            retirement = R.PurchaseRetirement(handoff, journal, plan, guard=guard, target=target,
                workers_stopped=lambda: R.stopped_worker(worker), worker_binding=worker.binding)
            return retirement.retire()
        finally:
            resources.close()

    def run(self, backup_module, host_key, attachment, credentials, *, recover=False):
        require(self.completion_window is None and type(recover) is bool)
        # Explicit recovery must never fall through to a fresh stop or install.
        if recover:
            require(self.flow is not None and self.flow.frozen() is not None
                    and self.exists(self.C.PRIVATE / 'purchase-worker-dispatch.json'))
        try:
            self.prepare(backup_module, host_key, attachment, credentials)
            return self.flow.install(self.directory, self.verify_sources, credentials, recover=recover)
        finally:
            if self.resources is not None:
                self.resources.close()
