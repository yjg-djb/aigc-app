"""Stop -> verified backup -> frozen migration plan, using one caller-owned Progress.

Verified loader supplies context, pinned baseline, authorization and backup engine.
No CLI or default authorization. Does not select/start a release or open admission.
"""
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


S, B, J = load('maintenance-stop-guard'), load('maintenance-backup'), load('maintenance-journal')
E = load('maintenance-backup-engine')
U = load('maintenance-selection')
V = load('maintenance-service-control')
D = load('maintenance-database')
W = load('maintenance-worker')


def require(ok):
    if ok is not True:
        raise ValueError('DESIGNER_MAINTENANCE_FLOW_REFUSED')


class MaintenanceFlow:
    def __init__(self, context, progress, scope, *, baseline_sha256, authorize, sample=None,
                 baseline_phase='runtime-installed'):
        require(isinstance(scope, dict) and set(scope) == {'executionId', 'databaseIdentity',
                'identityDatabaseIdentity', 'deliverySha256', 'image'})
        require(scope['executionId'] == context['common'].ID)
        require(all(B.valid_hash(scope[key]) for key in ('databaseIdentity', 'identityDatabaseIdentity', 'deliverySha256')))
        require(isinstance(scope['image'], str) and re.fullmatch('sha256:[a-f0-9]{64}', scope['image']) is not None)
        require(B.valid_hash(baseline_sha256) and callable(authorize))
        require(baseline_phase in ('runtime-installed', 'opened'))
        self.C, self.context, self.progress = context['common'], context, progress
        self.scope, self.baseline_sha, self.authorize = copy.deepcopy(scope), baseline_sha256, authorize
        self.baseline_phase = baseline_phase
        self.stop_guard = S.RuntimeStopGuard(context, progress)
        self.clock = context['modules']['window']
        self.sample = self.clock.clock if sample is None else sample
        self.intent = self.C.PRIVATE / 'designer-stop-intent.json'
        self.dispatch = self.C.PRIVATE / 'designer-stop-dispatch.json'
        self.frozen = self.C.PRIVATE / 'designer-migration-plan.json'

    def read(self, path):
        return json.loads(self.C.read(path, mode=0o400))

    def lease(self):
        require(self.stop_guard.assert_lease() is True)
        if self.frozen.exists() or self.frozen.is_symlink():
            frozen = self.read(self.frozen)
            require(set(frozen) == {'format', 'plan', 'baselineSha256', 'baselineRevision', 'planSha256'})
            require(frozen['format'] == 'ido-designer-frozen-plan-v1' and frozen['baselineSha256'] == self.baseline_sha)
            plan = frozen['plan']
            require(set(plan) == {'executionId', 'databaseIdentity', 'deliverySha256', 'image', 'backupSha256'})
            require(all(plan[key] == self.scope[key] for key in ('executionId', 'databaseIdentity', 'deliverySha256', 'image')))
            require(B.valid_hash(plan['backupSha256']) and frozen['planSha256'] == self.plan_sha(plan))
            self.journal(frozen).assert_lease()
        else:
            require(B.digest(self.progress.value) == self.baseline_sha and self.progress.value['phase'] == self.baseline_phase)
        return True

    def journal(self, frozen):
        return J.MaintenanceJournal(self.C, self.progress, baseline_sha256=self.baseline_sha,
            baseline_revision=frozen['baselineRevision'], baseline_phase=self.baseline_phase, plan_sha256=frozen['planSha256'])

    @staticmethod
    def plan_sha(plan):
        return hashlib.sha256(json.dumps([plan[k] for k in ('executionId', 'databaseIdentity', 'deliverySha256', 'image', 'backupSha256')],
                                        separators=(',', ':')).encode()).hexdigest()

    def _boundary(self, action):
        # Shared immutable scope checks, also usable for explicitly authorized
        # owned cleanup after expiry. This does not authorize another start.
        self.lease()
        require(self.authorize(action, copy.deepcopy(self.scope)) is True)
        record = self.read(self.intent)
        require(set(record) == {'format', 'scope', 'baselineSha256', 'started', 'windowSeconds'})
        require(record['format'] == 'ido-designer-stop-intent-v1' and record['scope'] == self.scope
                and record['baselineSha256'] == self.baseline_sha
                and type(record['windowSeconds']) is int and 0 < record['windowSeconds'] <= 1800)
        self.clock.validate_clock(record['started'])
        self.lease()
        return record

    def _window(self, action):
        record = self._boundary(action)
        require(self.clock.elapsed(record['started'], self.sample()) < record['windowSeconds'])
        self.lease()
        return record

    def guard(self, action):
        record = self._window(action)
        require(self.context['binding'].verify_effective_units('after') is True)
        self.lease()
        return record

    def prepare(self, window_seconds):
        require(type(window_seconds) is int and 0 < window_seconds <= 1800)
        self.lease()
        require(self.authorize('prepare', copy.deepcopy(self.scope)) is True)
        if self.intent.exists() or self.intent.is_symlink():
            require(self.read(self.intent)['windowSeconds'] == window_seconds)
            return self.guard('stop')
        require(not self.dispatch.exists() and not self.dispatch.is_symlink() and not self.frozen.exists())
        require(self.stop_guard.observe()['runtimeStatus'] == 'ready')
        require(self.context['binding'].verify_effective_units('after') is True)
        started = self.sample()
        self.clock.validate_clock(started)
        record = dict(format='ido-designer-stop-intent-v1', scope=self.scope, baselineSha256=self.baseline_sha,
                      started=started, windowSeconds=window_seconds)
        self.C.write_new(self.intent, B.canonical(record), 0o400)
        require(self.read(self.intent) == record)
        return self.guard('stop')

    def stop(self):
        record = self.guard('stop')
        admission = self.context['modules']['admission'].Admission(self.C, self.context['gates'], lambda: 'after',
            lambda opened, which: not opened and which == 'after' and bool(self.guard('stop')))
        require(admission.set_admission(False) is True and self.stop_guard.admission() is False)
        claim = {'format': 'ido-designer-stop-dispatch-v1', 'stopIntentSha256': B.digest(record)}
        if self.dispatch.exists() or self.dispatch.is_symlink():
            # An interrupted dispatch is observation-only. Never guess that it was not sent.
            require(self.read(self.dispatch) == claim)
        else:
            self.guard('stop')
            require(self.stop_guard.state()['status'] == 'ready')
            fd = os.open(self.dispatch, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o400)
            with os.fdopen(fd, 'wb') as stream:
                stream.write(B.canonical(claim)); stream.flush(); os.fsync(stream.fileno())
            self.C.fsync_directory(self.C.PRIVATE)
            require(self.read(self.dispatch) == claim)
            self.guard('stop')
            health = self.context['modules']['health']
            self.C.command(['/usr/bin/systemctl', 'stop', health.MAIN, health.RECOVERY], timeout=520, limit=16384)
        self.guard('backup')
        require(self.stop_guard.verify() is True)
        return {**copy.deepcopy(self.scope), 'stopIntentSha256': B.digest(record)}

    def prepare_migration(self, backup_factory):
        scope = self.stop()

        def backup_guard(value):
            require(value == scope)
            record = self.guard('backup')
            require(B.digest(record) == scope['stopIntentSha256'] and self.stop_guard.verify() is True)
            return True

        backup = backup_factory(copy.deepcopy(scope), backup_guard)
        require(isinstance(backup, B.BackupEvidence) and backup.scope == scope)
        result = backup.ensure()
        plan = {key: scope[key] for key in ('executionId', 'databaseIdentity', 'deliverySha256', 'image')}
        plan['backupSha256'] = result['backupSha256']
        self.guard('migration')
        if self.frozen.exists() or self.frozen.is_symlink():
            frozen = self.read(self.frozen)
            require(frozen['plan'] == plan)
        else:
            frozen = dict(format='ido-designer-frozen-plan-v1', plan=plan, baselineSha256=self.baseline_sha,
                          baselineRevision=self.progress.value['revision'], planSha256=self.plan_sha(plan))
            self.C.write_new(self.frozen, B.canonical(frozen), 0o400)
            require(self.read(self.frozen) == frozen)
        journal = self.journal(frozen)

        def inspect():
            self.guard('migration')
            journal.assert_lease()
            require(self.stop_guard.verify() is True)
            proof = backup.verify_plan(plan)
            return dict(planSha256=frozen['planSha256'], leaseHeld=True, windowValid=True, admissionClosed=True,
                        allWritersStopped=True, databaseIdentity=plan['databaseIdentity'], **proof)

        inspect()
        return copy.deepcopy(plan), journal, inspect

    def _engine_factory(self, backup, source, host_key):
        def factory(scope, guard):
            scope_sha = B.digest({'format': 'ido-designer-backup-scope-v1', **scope})
            engine = E.BackupEngine(self.C, backup, scope, scope_sha, guard, source, host_key)
            return B.BackupEvidence(self.C, scope, guard, engine.create_and_restore, engine.verify_restore)
        return factory

    def prepare_with_engine(self, backup, source, host_key):
        """Loader verifies backup module, stopped source containment and host key."""
        return self.prepare_migration(self._engine_factory(backup, source, host_key))

    def prepare_with_takeover(self, backup, host_key, *, observer, template, launcher, launcher_sha256,
                              attachment, credentials):
        """Stop once, bind real old volumes, privately start DBs, then dump/restore.

        Outer loader verifies the dual-template observer, old template/launcher/
        Attachment and credential provider. Resources stay owned until retirement;
        failure never restarts business writers or deletes either volume.
        """
        require(observer.C is self.C and observer.progress is self.progress)
        scope = self.stop()
        scope_sha = B.digest({'format': 'ido-designer-backup-scope-v1', **scope})

        def guard():
            # Containment remains usable after unit/template selection. The
            # migration/backup boundary separately requires the old units; a
            # readonly source observation must not impose them after selection.
            require(B.digest(self._window('backup')) == scope['stopIntentSha256'])
            return True

        resources = D.DatabaseTakeover(self.C, observer, observer.verify, guard,
            template, launcher, launcher_sha256, scope_sha, attachment, credentials)
        try:
            handoff = resources.ensure()
            plan, journal, inspect = self.prepare_with_engine(backup, resources.source, host_key)
            return plan, journal, inspect, resources, handoff
        except BaseException:
            resources.close()
            raise

    def prepare_selection(self, stopped, backup_factory, baseline, *, readback, delivery):
        """Reopen existing evidence under the original stop boundary; never ensure.

        Caller supplies the verified dual-template stop guard. UnitSelection owns
        strict old/new/mixed unit validation while this phase checks the same
        lease, authorization, original deadline and completed migration journal.
        """
        require(stopped.C is self.C and stopped.progress is self.progress)
        record = self._window('selection')
        frozen = self.read(self.frozen)
        journal = self.journal(frozen)
        scope = {**copy.deepcopy(self.scope), 'stopIntentSha256': B.digest(record)}

        def window():
            current = self._window('selection')
            require(current == record and self.read(self.frozen) == frozen)
            require(self.read(self.dispatch) == {'format': 'ido-designer-stop-dispatch-v1',
                                               'stopIntentSha256': scope['stopIntentSha256']})
            require(journal.read() == {'planSha256': frozen['planSha256'], 'stage': 'migration-complete'})
            require(stopped.verify() is True)
            return True

        def backup_guard(value):
            require(value == scope and window() is True)
            return True

        window()
        backup = backup_factory(copy.deepcopy(scope), backup_guard)
        require(isinstance(backup, B.BackupEvidence) and backup.scope == scope)
        selection = U.UnitSelection(self.C, journal, frozen['plan'], baseline,
            window=window, stopped=stopped.verify, backup=backup.verify_plan,
            readback=readback, delivery=delivery)
        # verify_plan refuses absent/incomplete receipts; no new backup, stop,
        # migration, clock reset or journal write can be dispatched from here.
        selection.prerequisites()
        return selection

    def select_with_engine(self, stopped, backup, source, host_key, baseline, *, readback, delivery):
        """Prepare a selector using actual sealed-archive/key/restore-proof checks."""
        return self.prepare_selection(stopped, self._engine_factory(backup, source, host_key), baseline,
                                      readback=readback, delivery=delivery)

    def prepare_service_control(self, observer, retirement, backup_factory, *, selected, ready, readback, delivery):
        """Bind phase-aware start/cleanup to existing evidence; no old-DB query.

        selected verifies effective target units even while active. ready uses
        actual runtime health; readback queries the successor DB, only after
        ready passes. Observer is the verified dual-template stop/state reader.
        """
        require(observer.C is self.C and observer.progress is self.progress and retirement.C is self.C)
        require(retirement.journal.progress is self.progress)
        require(all(callable(fn) for fn in (selected, ready, readback, delivery)))
        self.lease()
        record, frozen = self.read(self.intent), self.read(self.frozen)
        require(retirement.plan == frozen['plan'])
        scope = {**copy.deepcopy(self.scope), 'stopIntentSha256': B.digest(record)}
        scope_sha = B.digest({'format': 'ido-designer-backup-scope-v1', **scope})
        require(all(source.binding['scopeSha256'] == scope_sha for source in retirement.handoff.sources.values()))
        journal = self.journal(frozen)

        def boundary(action):
            require(action in ('start', 'stop'))
            current = self._window('start') if action == 'start' else self._boundary('cleanup')
            require(current == record and self.read(self.frozen) == frozen)
            require(self.read(self.dispatch) == {'format': 'ido-designer-stop-dispatch-v1',
                                               'stopIntentSha256': scope['stopIntentSha256']})
            require(retirement.verify_receipt() is True)
            require(observer.admission() is False and selected() is True)
            require(observer.state()['runtimeTemplateSha256'] ==
                    '2f10cc8d26e25def6d89d9a39abdb1460e82e64f8c260e54a400a0571ec38886')
            require(journal.assert_lease() is True)
            return True

        def backup_guard(value):
            require(value == scope and boundary('start') is True)
            return True

        backup = backup_factory(copy.deepcopy(scope), backup_guard)
        require(isinstance(backup, B.BackupEvidence) and backup.scope == scope)

        def guard(action):
            boundary(action)
            if action == 'start':
                require(delivery(U.AFTER, U.MANIFEST, U.IMAGE) is True)
                require(backup.verify_plan(frozen['plan']) == {'backupSha256': frozen['plan']['backupSha256'],
                        'backupAfterStop': True, 'backupRestoreVerified': True})
            return boundary(action)

        def ready_after_start():
            guard('start')
            require(ready() is True)
            require(readback() == {'state': 'target', 'schema': '0138_designer_order_intents',
                    'databaseIdentity': frozen['plan']['databaseIdentity'], 'admissionOpened': False})
            return guard('start')

        return V.ServiceControl(self.C, journal, frozen['plan'], guard=guard, ready=ready_after_start,
            stopped=observer.verify, released=retirement.handoff.verify_released)

    def services_with_engine(self, observer, retirement, backup, source, host_key, *, selected, ready, readback, delivery):
        return self.prepare_service_control(observer, retirement, self._engine_factory(backup, source, host_key),
            selected=selected, ready=ready, readback=readback, delivery=delivery)

    def services_with_binding(self, observer, retirement, binding, backup, source, host_key, *, ready, readback):
        """Use verified RuntimeBinding's real file/image/effective-unit checks.

        Host still supplies actual runtime health and successor-DB readback.
        This constructor does not dispatch or adopt live observations as pins.
        """
        require(binding.C is self.C)
        return self.services_with_engine(observer, retirement, backup, source, host_key,
            selected=lambda: binding.verify_effective_units('after'), ready=ready, readback=readback,
            delivery=binding.verify_image_delivery)

    def services_with_successor(self, observer, retirement, binding, backup, source, host_key, *, ready):
        """Use the bound successor's fixed read-only query after ready succeeds."""
        require(binding.C is self.C and observer.C is self.C)
        def query_guard():
            self._window('start')
            require(observer.admission() is False and binding.verify_effective_units('after') is True)
            return True
        database = binding.successor_database(observer, query_guard, self.scope['databaseIdentity'])
        return self.services_with_binding(observer, retirement, binding, backup, source, host_key,
                                          ready=ready, readback=database.readback)

    def services_for_candidate(self, observer, retirement, binding, backup, source, host_key):
        """Production wiring: neither readiness nor DB success is caller supplied."""
        return self.services_with_successor(observer, retirement, binding, backup, source, host_key,
                                            ready=binding.successor_health(observer))

    def migrate_with_worker(self, resources, backup, host_key, source_directory, verify_sources, credentials, *, recover=False):
        """Dispatch the fixed entry from the same stopped/backup/frozen-plan boundary."""
        require(resources.C is self.C and type(recover) is bool)
        plan, journal, evidence = self.prepare_with_engine(backup, resources.source, host_key)
        def guard():
            evidence()
            resources.source('app-db')
            return True
        worker = W.OwnedWorker(self.C, journal, plan, resources.source('app-db'),
                              source_directory, verify_sources, guard)
        readback = lambda: resources.readback(plan['databaseIdentity'])
        return worker.recover(evidence, readback) if recover else worker.run_once(evidence, readback, credentials)

    def cleanup_worker(self, resources, source_directory, verify_sources):
        """Original owned-worker cleanup, including expiry; never resume migration."""
        require(resources.C is self.C and resources.lease.progress is self.progress)
        record, frozen = self._boundary('cleanup'), self.read(self.frozen)
        plan, journal = frozen['plan'], self.journal(frozen)
        scope = {**copy.deepcopy(self.scope), 'stopIntentSha256': B.digest(record)}
        require(resources.scope_sha == B.digest({'format': 'ido-designer-backup-scope-v1', **scope}))
        def guard():
            require(self._boundary('cleanup') == record and self.read(self.frozen) == frozen)
            require(self.read(self.dispatch) == {'format': 'ido-designer-stop-dispatch-v1',
                    'stopIntentSha256': scope['stopIntentSha256']})
            require(self.context['binding'].verify_effective_units('after') is True)
            require(self.stop_guard.admission() is False and self.stop_guard.verify() is True)
            return True
        guard()
        resources.reopen()
        for source in resources.sources.values():
            source.verify()
        bound = resources.sources['app-db'].binding
        env = dict(item.split('=', 1) for item in bound['environment'])
        source = dict(containerId=bound['containerId'], image=bound['image'],
                      user=env['POSTGRES_USER'], database=env['POSTGRES_DB'])
        worker = W.OwnedWorker(self.C, journal, plan, source, source_directory, verify_sources, guard)
        before = copy.deepcopy(self.progress.value)
        result = worker.stop_only(lambda: resources.readback_for_cleanup(plan['databaseIdentity'], guard))
        require(self.progress.value == before and self.read(self.intent) == record and guard() is True)
        return result

    def finish_candidate(self, observer, resources, handoff, binding, transition_worker, backup, host_key, *, recover=False, cleanup_only=False):
        """One phase-aware entry: select -> transition -> retire -> ready/cleanup.

        The verified loader reopens durable resources WITHOUT starting them on
        recovery. Once retirement has begun, neither selection nor maintenance
        SQL can be replayed: its database may already be gone. A service dispatch
        receipt similarly permits observation/owned cleanup, never a second start.
        """
        require(type(recover) is bool and type(cleanup_only) is bool and not (recover and cleanup_only)
                and observer.C is self.C and observer.progress is self.progress
                and resources.C is self.C and binding.C is self.C and handoff.C is self.C)
        self.lease()
        record, frozen = self.read(self.intent), self.read(self.frozen)
        plan, journal = frozen['plan'], self.journal(frozen)
        scope = {**copy.deepcopy(self.scope), 'stopIntentSha256': B.digest(record)}
        scope_sha = B.digest({'format': 'ido-designer-backup-scope-v1', **scope})
        require(resources.scope_sha == scope_sha and set(handoff.sources) == {'app-db', 'identity-db'})
        require({role: source.binding for role, source in resources.sources.items()} ==
                {role: source.binding for role, source in handoff.sources.items()})
        require(all(source.binding['scopeSha256'] == scope_sha for source in handoff.sources.values()))
        require(journal.read() == {'planSha256': journal.plan_sha, 'stage': 'migration-complete'})

        def selected():
            self.lease()
            require(self.read(self.frozen) == frozen and self.read(self.intent) == record)
            require(self.read(self.dispatch) == {'format': 'ido-designer-stop-dispatch-v1',
                                                'stopIntentSha256': scope['stopIntentSha256']})
            require(binding.verify_effective_units('after') is True and observer.admission() is False)
            require(observer.state()['runtimeTemplateSha256'] ==
                    '2f10cc8d26e25def6d89d9a39abdb1460e82e64f8c260e54a400a0571ec38886')
            return True

        def retirement_boundary(value):
            require(value == scope)
            # An immutable target-preflight receipt permits completing owned
            # stop/removal after expiry; it does not permit another service start.
            if retirement.intent.exists() or retirement.intent.is_symlink():
                self._boundary('cleanup')
                retirement.verify_receipt()
            else:
                self._window('selection')
            require(selected() is True and observer.verify() is True)
            return True

        evidence = self._engine_factory(backup, resources.source, host_key)(scope, retirement_boundary)
        def retire_guard():
            retirement_boundary(scope)
            require(evidence.verify_plan(plan) == {'backupSha256': plan['backupSha256'],
                    'backupAfterStop': True, 'backupRestoreVerified': True})
            return True

        retirement = D.DatabaseRetirement(handoff, journal, plan, guard=retire_guard,
                                          target=lambda: resources.readback(plan['databaseIdentity']))
        if cleanup_only:
            require(retirement.verify_receipt() is True and selected() is True)
            control = self.services_for_candidate(observer, retirement, binding, backup, resources.source, host_key)
            if control.receipt('start'):
                return control.recover_candidate()
            retirement.retire()
            return dict(status='maintenance-databases-retired', admissionOpened=False, servicesStarted=False)
        if recover:
            require(retirement.verify_receipt() is True and selected() is True)
            control = self.services_for_candidate(observer, retirement, binding, backup, resources.source, host_key)
            return control.recover_candidate()

        if not retirement.intent.exists() and not retirement.intent.is_symlink():
            # These calls require live maintenance DB ownership. They must only
            # run before retirement, including partial unit/template recovery.
            selection = self.select_with_engine(observer, backup, resources.source, host_key,
                binding.baseline_units(), readback=lambda: resources.readback(plan['databaseIdentity']),
                delivery=binding.verify_image_delivery)
            selection.select_and_transition(transition_worker)
        require(selected() is True)
        control = self.services_for_candidate(observer, retirement, binding, backup, resources.source, host_key)
        if not control.receipt('start'):
            retirement.retire()
        else:
            require(retirement.verify_receipt() is True)
        # ServiceControl owns a new dispatch's failure recovery. A previous
        # uncertain dispatch is also cleaned up if its fresh readiness fails.
        try:
            return control.start()
        except Exception:
            if control.receipt('start') and not control.receipt('stop'):
                control.recover_candidate()
            raise
