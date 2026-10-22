"""R11 one-attempt release controller. Library: no CLI and no ambient host access.

The authenticated entry supplies the real host and pinned component modules.
All production factories below are the real POSIX, Docker, SQL and backup
components. Tests replace that explicit module boundary; their results are not
live release evidence. Recovery never restores a database or resumes a claim.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
import time

ID = '34bcd68236c945dcaa6c181b1d505867'
SOURCE = '631f201c90eafcd9560931a756e0b5f4a7f4556c'
V4_SHA = '043c289bb4695be198dff7bf26d0dfb99208cb51803cab84af8f6666b21ff1ba'
V4_BYTES = 378913
BEFORE = '/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1'
DATABASE_LAUNCHER = 'release/' + ID + '/service-start.sh'
WINDOW_NS = 1_800_000_000_000
HEX = re.compile('[a-f0-9]{64}\\Z')
ROLES = ('app-db', 'identity-db')
MODULES = frozenset(('journal', 'actions', 'lifecycle', 'boundary', 'observation', 'backup', 'runtime', 'v4'))
FILES = ('plan.json', 'live-observation.json', 'fresh-observation.json', 'backup-proof.json',
         'database-returned.json', 'stage-complete.json', 'completion.json', 'final-receipt.json',
         'failure-receipt.json', 'recovery-plan.json', 'recovery-observation.json',
         'recovery-returned.json', 'recovery-receipt.json', 'recovery-containment-plan.json',
         'recovery-containment-receipt.json')


class ControllerRefused(Exception):
    def __init__(self):
        super().__init__('REVIEW11_CONTROLLER_REFUSED')


def require(ok):
    if ok is not True:
        raise ControllerRefused()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('ascii')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def digest(value):
    return sha(canonical(value))


def maintenance_runtime(boundary, files, pins, scope_sha256, execution_id):
    """Bind the deployed launcher, never its repository source-directory name.

    This is pure validation and is also run before any stop action. The already
    authenticated manifest and runtime template must independently name and pin
    the same public launcher; no filesystem or Docker operation occurs here.
    """
    manifest_raw = files['ai-deployment-manifest.json']
    template = files['runtime/linux-runtime-template.json']
    launcher = files[DATABASE_LAUNCHER]
    require(sha(manifest_raw) == pins['manifestSha256']
            and sha(template) == pins['templateSha256'])
    manifest = json.loads(manifest_raw)
    require(manifest['executionId'] == ID and manifest['destination'] == BEFORE
            and manifest['newTemplateSha256'] == pins['templateSha256'])
    for key, raw in (('runtime/linux-runtime-template.json', template), (DATABASE_LAUNCHER, launcher)):
        require(manifest['files'].get(key) == {'bytes': len(raw), 'sha256': sha(raw)})
    value = json.loads(template)
    entries = value['launchers']
    require(type(entries) is list)
    matches = [row for row in entries if type(row) is dict and row.get('name') == 'service-start.sh']
    require(len(matches) == 1 and matches[0].get('bytes') == len(launcher)
            and matches[0].get('sha256') == sha(launcher))
    return boundary.FixedRuntime.from_bytes(template, pins['templateSha256'], launcher, sha(launcher),
        BEFORE + '/' + DATABASE_LAUNCHER, scope_sha256, execution_id)


def binding(J, plan):
    return J.Binding(deployment_id=ID, execution_id=plan['executionId'], lease_id=plan['leaseId'],
        window_id=plan['windowId'], stop_claim_id=plan['stopClaimId'], plan_sha256=digest(plan))


def read_public(host, name):
    require(name in FILES)
    raw = host.C.read(host.folder / name, 2 * 1024 * 1024, mode=0o400)
    value = json.loads(raw)
    require(type(value) is dict and canonical(value) == raw)
    return value


def checked_scan(value, *, maintenance=False):
    """Only the agreed added-process/catalog/idle scope gates release."""
    require(type(value) is dict and value.get('sourceCommit') == SOURCE
        and value.get('blockerCodes') == [] and value.get('blockingCountsPresent') is False
        and value.get('databaseWrites') == 0 and value.get('rawDatabaseRowsEmitted') is False)
    for name in ('processDatabaseEnumerationVerified', 'processNecessaryCatalogVerified',
                 'processModuleSourcesVerified', 'allProcessStatusesIncluded',
                 'databaseSnapshotCoversProcessInputs', 'addedProcessScopeCompleteAtSnapshot',
                 'addedProcessRollbackCompatibleOnlyAtSnapshot',
                 'fileAndDatabaseBindingsRecheckedAfterClassification'):
        require(value.get(name) is True)
    scan = value['processScan']
    require(type(scan) is dict and scan.get('incompatibleRows') == 0 and scan.get('unknownRows') == 0
            and scan.get('processBlockersPresent') is False and scan.get('suppliedRowCountsAccounted') is True)
    transactions = value['transactionCounts']
    require(type(transactions) is dict and set(transactions) ==
            {'activeClients', 'idleInTransaction', 'idleInTransactionAborted', 'preparedTransactions'}
            and all(type(n) is int and n == 0 for n in transactions.values()))
    counts = value['activityCounts']
    require(type(counts) is dict and bool(counts) and all(type(n) is int and n >= 0 for n in counts.values())
            and all(n == 0 for k, n in counts.items() if k != 'pendingPayments'))
    payments = value['paymentCounts']
    require(type(payments) is dict and type(payments.get('pending')) is int
            and payments.get('pending') == counts.get('pendingPayments')
            and payments.get('matchesPriorExpiryFilter') == payments['pending']
            and value.get('remainingPending') == 0)
    require(value.get('ledger', {}).get('matched') is True
            and set(value.get('catalogs', {})) == {'recommendation', 'viewingHistory'}
            and all(x.get('matched') is True for x in value['catalogs'].values()))
    if maintenance:
        require(value.get('status') == 'creation-review11-maintenance-process-observed'
                and value.get('maintenanceBindingVerifiedBeforeAndAfter') is True
                and value.get('collectorSha256') == V4_SHA)
    # fullDatabaseIntegrityAudited/sharedDto/referenceIntegrity are deliberately
    # not prerequisites: those broader audits are outside the accepted scope.
    return True


def verify_completion(host, entry_bytes, modules, require_retention=True):
    """Read-only completion guard, also usable in a later daily timer process.

    Opens fixed journals read-only in meaning (their API never reauthorizes old
    claims). No expired cutover window is renewed, no action is appended here.
    A currently held matching journal is reused to avoid self-lock contention.
    """
    opened = []
    try:
        require(host.lease() is True and type(require_retention) is bool)
        plan = read_public(host, 'plan.json')
        scope = dict(plan); expected_scope = scope.pop('scopeSha256')
        require(digest(scope) == expected_scope and plan['sourceCommit'] == SOURCE
                and plan['entrySha256'] == sha(entry_bytes) and plan['v4Sha256'] == V4_SHA)
        completion = read_public(host, 'completion.json')
        runtime = modules['runtime']
        require(completion == {
            'format': 'ido-review11-controller-completion-v1', 'executionId': plan['executionId'],
            'scopeSha256': expected_scope, 'sourceCommit': SOURCE, 'selected': 'after',
            'candidateManifestSha256': runtime.PINS['after']['manifestSha256'],
            'candidateTemplateSha256': runtime.PINS['after']['templateSha256'],
            'entrySha256': sha(entry_bytes), 'backupReceiptSha256': digest(read_public(host, 'backup-proof.json')),
            'freshScanSha256': digest(read_public(host, 'fresh-observation.json')),
            'admissionOpen': True, 'retentionInstalledDisabled': True, 'rolloutReady': False})
        scan, backup = read_public(host, 'fresh-observation.json'), read_public(host, 'backup-proof.json')
        checked_scan(scan, maintenance=True)
        require(scan['executionId'] == backup['executionId'] == plan['executionId']
                and scan['scopeSha256'] == backup['scopeSha256'] == expected_scope
                and scan['leaseId'] == backup['leaseId'] == plan['leaseId']
                and scan['windowId'] == backup['windowId'] == plan['windowId']
                and scan['stoppedTemplateSha256'] == plan['parentTemplateSha256'])
        actions = getattr(host, 'actions', None)
        if actions is None or getattr(actions, 'execution_id', None) != plan['executionId']:
            J = modules['journal']
            main = J.ReleaseJournal(str(host.folder / 'journal'), binding(J, plan))
            opened.append(main)
            actions = modules['actions'].DurableActionLog(main, J, host.lease)
            opened.append(actions)
        main = actions.main
        require(main.binding == binding(modules['journal'], plan).__dict__)
        state, action_state = main.read_state(), actions.read_state()
        require(state['events'] == list(modules['journal'].EVENTS) and not state['uncertain']
                and action_state['uncertain'] is False)
        required = {'candidate-start', 'open-candidate', 'retention-install', 'backup-complete'}
        if require_retention:
            required.add('retention-enable')
        require(required <= set(action_state['results'])
                and all(action_state['results'][name]['verified'] is True for name in required))
        require(action_state['results']['backup-complete']['resultSha256'] == digest(backup))
        # During enable, its fresh claim is pending and this is the last guard
        # before the systemctl dispatch. Nothing else may remain uncompleted.
        require(action_state['pending'] in ((None,) if require_retention else (None, 'retention-enable')))
        stage = read_public(host, 'stage-complete.json')
        require(stage['executionId'] == plan['executionId'] and stage['scopeSha256'] == expected_scope
                and stage['freshScanSha256'] == digest(scan) and stage['backupReceiptSha256'] == digest(backup)
                and stage['databaseReturnSha256'] == digest(read_public(host, 'database-returned.json')))
        for index, name, proof in ((6, 'scan-verified', scan), (7, 'backup-encrypted', backup),
            (8, 'restore-verified', backup), (9, 'restore-cleaned', backup),
            (10, 'database-returned', read_public(host, 'database-returned.json')), (11, 'stage-complete', stage)):
            event_raw = host.C.read(host.folder / 'journal' / f'event-{index:06d}.json', 8192, mode=0o400)
            require(json.loads(event_raw)['payload'] == {'event': name, 'evidenceSha256': digest(proof)})
        if require_retention:
            final = read_public(host, 'final-receipt.json')
            require(final == {'format': 'ido-review11-controller-final-v1',
                'status': 'creation-review11-runtime-switched-retention-enabled', 'executionId': plan['executionId'],
                'scopeSha256': expected_scope, 'completionSha256': digest(completion),
                'retentionResultSha256': action_state['results']['retention-enable']['resultSha256'],
                'automaticDatabaseRestore': False, 'automaticRetry': False, 'rolloutReady': False,
                'manualProductAcceptancePending': True})
        require(host.selected() == 'after' and host.lease() is True)
        return True
    except BaseException:
        raise ControllerRefused() from None
    finally:
        for handle in reversed(opened):
            handle.close()


class Controller:
    def __init__(self, host, modules, sealed_v4, entry_bytes):
        require(type(modules) is dict and MODULES <= set(modules)
                and type(sealed_v4) is bytes and len(sealed_v4) == V4_BYTES and sha(sealed_v4) == V4_SHA
                and type(entry_bytes) is bytes and 0 < len(entry_bytes) <= 8 * 1024 * 1024)
        self.host, self.m, self.sealed_v4, self.entry = host, dict(modules), sealed_v4, entry_bytes
        self.used, self.phase, self.stop_attempted, self.returned = False, 'initial', False, False
        self.journal = self.actions = self.databases = self.backup = self.boundary = None
        self.completed, self.current_stopped = [], None
        self.plan = None
        self.clock_ns = time.monotonic_ns
        self.handles = []
        self.folder_owned, self.folder_identity, self.maintenance_handles = False, None, []

    def _check_folder(self):
        require(self.folder_owned is True)
        self.host.C.directory(self.host.folder)
        meta = self.host.folder.lstat()
        require(stat.S_ISDIR(meta.st_mode) and
                (meta.st_dev, meta.st_ino, meta.st_mode, meta.st_uid, meta.st_gid) == self.folder_identity)
        return True

    def _create_folder(self):
        self.host.C.directory(self.host.folder.parent)
        os.mkdir(self.host.folder, 0o700)  # Fixed name, fail even for an empty prior attempt.
        self.host.C.fsync_directory(self.host.folder.parent)
        meta = self.host.folder.lstat()
        require(stat.S_ISDIR(meta.st_mode))
        self.folder_identity = (meta.st_dev, meta.st_ino, meta.st_mode, meta.st_uid, meta.st_gid)
        self.folder_owned = True
        self._check_folder()

    def _external_guard(self):
        require(self.host.lease() is True)
        self._check_folder()
        self.host.prepared.recheck()
        self.host.verify_delivery(staged=False)
        now = self.clock_ns()
        require(type(now) is int and now >= self.last_clock
                and (self.host.cleanup_mode or now < self.host.deadline_ns))
        self.last_clock = now
        return True

    def _context_guard(self, context):
        self._external_guard()
        require(context.execution_id == self.plan['executionId'] and context.scope_sha256 == self.plan['scopeSha256']
                and context.lease_id == self.plan['leaseId'] and context.window_id == self.plan['windowId']
                and context.deadline_ns == self.host.deadline_ns and not self.host.cleanup_mode)
        require(self.host.stopped() is True)
        return True

    def _write(self, name, value):
        require(name in FILES and self.host.lease() is True)
        self._check_folder()
        # These independent attempt plans and the bounded failure receipt are
        # bookkeeping, not authority to replay any action. An older journal may
        # be poisoned after an uncertain fsync; it must not veto a NEW fixed
        # containment claim. All mutation authorization still uses its own log.
        if self.journal is not None and name not in (
                'recovery-plan.json', 'recovery-containment-plan.json', 'failure-receipt.json'):
            self.journal.recheck()
        raw = canonical(value)
        self.host.C.write_new(self.host.folder / name, raw, 0o400)
        require(read_public(self.host, name) == value)
        return value

    def _mkdir(self, name):
        require(name in ('journal', 'journal-actions', 'backups', 'recovery-journal', 'recovery-journal-actions',
                        'recovery-containment-journal', 'recovery-containment-journal-actions'))
        self.host.C.directory(self.host.folder)
        os.mkdir(self.host.folder / name, 0o700)
        self.host.C.fsync_directory(self.host.folder)
        self.host.C.directory(self.host.folder / name)

    def _open_journal(self, recovery=False, containment=False):
        prefix = 'recovery-containment-journal' if containment else 'recovery-journal' if recovery else 'journal'
        self._mkdir(prefix); self._mkdir(prefix + '-actions')
        J = self.m['journal']
        self.journal = J.ReleaseJournal(str(self.host.folder / prefix), binding(J, self.plan))
        self.handles.append(self.journal)
        self.journal.persist_intent()
        # A claim may have reached storage even if acknowledgement is lost.
        self.claim_attempted = True
        claim = self.journal.consume_stop_claim()
        require(claim['freshDispatchClaim'] is True and claim['executionId'] == self.plan['executionId'])
        self.actions = self.m['actions'].DurableActionLog(self.journal, J, self._external_guard)
        self.handles.append(self.actions)
        self.host.actions = self.host.actionlog = self.actions

    def _event(self, name, value):
        self._external_guard()
        require(self.journal.append_event(name, digest(value))['durableAcknowledged'] is True)
        self.completed.append(name)

    def _action(self, name, operation):
        self.phase = name
        self._external_guard()
        claim = self.actions.claim(name, {'scopeSha256': digest({'scope': self.plan['scopeSha256'], 'action': name})})
        require(claim['freshDispatchClaim'] is True)
        result = operation()
        require(result is True or type(result) is dict)
        self._external_guard()
        require(self.actions.record(name, {'verified': True, 'resultSha256': digest(result)})['durableAcknowledged'] is True)
        return result

    def _live(self):
        self.phase = 'live-health'
        require(self.host.lease() is True and self.host.selected() == 'before'
                and self.host.health.verify_ready('before', True) is True)
        self.phase = 'public-runtime'
        self.host.verify_delivery(staged=False)
        # Pure constructor check: catch source/deployed path mismatches while
        # the old service is still running, without issuing a DB operation.
        maintenance_runtime(self.m['boundary'], self.host.prepared.parent_files,
            self.m['runtime'].PINS['before'], '0' * 64, '0' * 32)
        self.phase = 'retention'
        require(self.host.verify_retention() is True)
        self.phase = 'tls'
        self.host.preflight_tls()
        self.phase = 'credentials'
        require(self.host.preflight_credentials() is True)
        self.phase = 'backup-dependencies'
        self.m['backup'].preflight_backup_dependencies(self.host.lease)
        # Configure a new namespace each time; no cached prior screen receipt.
        self.phase = 'live-process-scan'
        ns = self.m['v4'].configure(self.m['v4'].PACK)
        with ns['Snapshot']() as snapshot:
            report = ns['collect'](snapshot, ns['Docker'](snapshot), ns['EXPECTED'])
            snapshot.verify()
        checked_scan(report)
        self.phase = 'final-live-health'
        require(self.host.lease() is True and self.host.health.verify_ready('before', True) is True)
        return report

    def preflight(self):
        """Fresh read-only preparation. Does not create the controller directory."""
        require(not self.used)
        self.used = True
        try:
            report = self._live()
            self.phase = 'capture-identities'
            identities = self.host.capture_database_identities()
            require(set(identities) == set(ROLES)
                    and identities['app-db']['database'] == 'ido_mobile_candidate_' + ID
                    and identities['identity-db']['database'] == 'keycloak'
                    and self.host.lease() is True)
            return {'format': 'ido-review11-controller-preflight-v1',
                'status': 'creation-review11-controller-preflight-passed', 'sourceCommit': SOURCE,
                'phase': 'complete',
                'v4Sha256': V4_SHA, 'entrySha256': sha(self.entry), 'liveObservationSha256': digest(report),
                'databaseIdentitiesSha256': digest(identities), 'candidatePins': self.m['runtime'].PINS['after'],
                'controllerDirectoryCreated': False, 'businessStopDispatched': False,
                'writerBarrierEstablished': False, 'formalPreflightPassed': False,
                'servicesChanged': False, 'databaseWrites': 0, 'rolloutReady': False}
        except BaseException:
            return {'status': 'creation-review11-controller-preflight-refused',
                'failedPhase': self.phase,
                'code': 'REVIEW11_CONTROLLER_REFUSED', 'controllerDirectoryCreated': False,
                'businessStopDispatched': False, 'writerBarrierEstablished': False,
                'formalPreflightPassed': False, 'rolloutReady': False}

    def _new_plan(self, live, identities, recovery=False, original_scope=None, containment=False):
        self.last_clock = self.clock_ns()
        pins = self.m['runtime'].PINS
        self.host.execution_id = secrets.token_hex(16)
        self.host.deadline_ns = self.last_clock + WINDOW_NS
        self.host.controller_entry_sha256 = sha(self.entry)
        core = {'format': 'ido-review11-controller-plan-v1', 'executionId': self.host.execution_id,
            'leaseId': secrets.token_hex(16), 'windowId': secrets.token_hex(16), 'stopClaimId': secrets.token_hex(16),
            'deadlineMonotonicNs': self.host.deadline_ns, 'sourceCommit': SOURCE, 'entrySha256': sha(self.entry),
            'v4Sha256': V4_SHA, 'parentManifestSha256': pins['before']['manifestSha256'],
            'parentTemplateSha256': pins['before']['templateSha256'],
            'candidateManifestSha256': pins['after']['manifestSha256'],
            'candidateTemplateSha256': pins['after']['templateSha256'],
            'databaseIdentities': identities, 'liveObservationSha256': digest(live)}
        if recovery or containment:
            core.update(recoveryOfScopeSha256=original_scope, recoveryAttempt=1,
                        containmentOnly=containment)
        self.plan = {**core, 'scopeSha256': digest(core)}
        self._write('recovery-containment-plan.json' if containment else 'recovery-plan.json' if recovery else 'plan.json', self.plan)

    def _construct_databases(self):
        boundary = self.m['boundary']
        runtime = maintenance_runtime(boundary, self.host.prepared.parent_files,
            {'manifestSha256': self.plan['parentManifestSha256'],
             'templateSha256': self.plan['parentTemplateSha256']},
            self.plan['scopeSha256'], self.plan['executionId'])
        self.boundary = boundary.DatabaseBoundary(runtime, boundary.DockerReadOnly(),
            self._external_guard, lambda: self.host.verify_delivery(), self.host.stopped)
        require(self.boundary.verify_released() is True)
        docker = self.m['lifecycle'].DockerLifecycle(runtime)
        self.databases = self.m['lifecycle'].MaintenanceDatabases(self.boundary, self.actions, docker,
            self.host.credentials, self._external_guard)
        self.maintenance_handles.append(self.databases)
        return self.databases

    def _fresh_scan(self, owned, template, recovery=False):
        self.phase = 'recovery-fresh-scan' if recovery else 'fresh-scan'
        self._external_guard()
        O = self.m['observation']
        issued = self.clock_ns()
        context = O.ObservationContext(self.plan['executionId'], self.plan['leaseId'], self.plan['windowId'],
            self.plan['scopeSha256'], secrets.token_hex(32), issued, self.host.deadline_ns)
        # The original descriptor Snapshot is created AFTER stopped ownerstate.
        ns = self.m['v4'].configure(self.m['v4'].PACK)
        with ns['Snapshot']() as snapshot:
            collector = O.MaintenanceObservation(self.sealed_v4, self.boundary, owned, snapshot, context,
                self._context_guard, stopped_template_sha256=template)
            result = collector.observe()
            snapshot.verify()
        checked_scan(result, maintenance=True)
        require(all(result[key] == expected for key, expected in (
            ('executionId', context.execution_id), ('leaseId', context.lease_id), ('windowId', context.window_id),
            ('scopeSha256', context.scope_sha256), ('requestNonce', context.request_nonce),
            ('stoppedTemplateSha256', template))))
        require(owned.recheck() is True and self._context_guard(context) is True)
        self._write('recovery-observation.json' if recovery else 'fresh-observation.json', result)
        return result

    def _backup_run(self, owned):
        self.phase = 'encrypted-backup-and-restore'
        self._mkdir('backups')
        B = self.m['backup']
        context = B.BackupContext(self.plan['executionId'], self.plan['scopeSha256'], self.plan['leaseId'],
            self.plan['windowId'], secrets.token_hex(32), self.host.deadline_ns)
        identities = {role: {key: value[key] for key in ('systemIdentifier', 'databaseOid')}
                      for role, value in self.plan['databaseIdentities'].items()}
        self.backup = B.MaintenanceBackup(boundary=self.boundary, owned=owned, context=context,
            expected_identities=identities, folder=self.host.folder / 'backups', guard=self._context_guard,
            claim=self.actions.claim, record=self.actions.record)
        result = self.backup.run()
        require(result['status'] == 'backup-and-restore-verified' and result['executionId'] == self.plan['executionId']
                and result['scopeSha256'] == self.plan['scopeSha256'] and result['sourceDatabaseWrites'] == 0
                and result['restorationTargetsIsolated'] is True and set(result['databases']) == set(ROLES)
                and all(result.get(k) is True for k in ('hostKeySealerUsed', 'realLinuxTransportUsed', 'privatePosixStoreUsed')))
        require(all(row.get(k) is True for row in result['databases'].values()
                    for k in ('encrypted', 'restoreVerified', 'restoreContainerRemoved', 'sourceUnchangedAfterCleanup')))
        require(owned.recheck() is True and self._context_guard(context) is True)
        return self._write('backup-proof.json', result)

    def run(self):
        require(not self.used)
        self.used = True
        try:
            live = self._live()
            self.phase = 'capture-identities'
            identities = self.host.capture_database_identities()
            require(set(identities) == set(ROLES) and identities['app-db']['database'] == 'ido_mobile_candidate_' + ID
                    and identities['identity-db']['database'] == 'keycloak')
            self._create_folder()
            require(all(not (self.host.folder / name).exists() and not (self.host.folder / name).is_symlink()
                for name in (*FILES, 'journal', 'journal-actions', 'backups', 'recovery-journal', 'recovery-journal-actions',
                             'recovery-containment-journal', 'recovery-containment-journal-actions')))
            self._new_plan(live, identities)
            self._write('live-observation.json', live)
            self.phase = 'durable-intent'
            self._open_journal()
            self.phase = 'candidate-stage'
            self.m['runtime'].stage(self.host, self.host.prepared)
            self.host.verify_release_inputs(); self.host.verify_startup_tls()
            require(self.host.preflight_credentials() is True)
            self.m['backup'].preflight_backup_dependencies(self.host.lease)
            self.stop_attempted = True
            self._event('entry-closed', self._action('close-entry', self.host.close_gates))
            self._event('maintenance-stopped', self._action('stop-timer', self.host.stop_retention))
            self._event('runtime-stopped', self._action('stop-runtime', self.host.stop_runtime))
            require(self.host.stopped() is True)
            self.current_stopped = True
            self._event('writers-stopped', {'ownerStateSha256': digest(self.host.reader.read())})
            self.phase = 'maintenance-takeover'
            owned = self._construct_databases().takeover()
            self._event('database-taken-over', {'bindings': dict(owned.bindings), 'signature': owned.signature})
            scan = self._fresh_scan(owned, self.plan['parentTemplateSha256'])
            self._event('scan-verified', scan)
            backup = self._backup_run(owned)
            for event in ('backup-encrypted', 'restore-verified', 'restore-cleaned'):
                self._event(event, backup)
            self.phase = 'maintenance-release'
            returned = self.databases.release()
            require(returned['volumesPreserved'] is True and self.boundary.verify_released() is True)
            self.returned = True
            self._write('database-returned.json', returned)
            self._event('database-returned', returned)
            stage = self._write('stage-complete.json', {'executionId': self.plan['executionId'],
                'scopeSha256': self.plan['scopeSha256'], 'freshScanSha256': digest(scan),
                'backupReceiptSha256': digest(backup), 'databaseReturnSha256': digest(returned)})
            self._event('stage-complete', stage)
            self.phase = 'candidate-select-start'; self.current_stopped = None
            self.m['runtime'].select_and_start(self.host, self.host.prepared)
            self.phase = 'retention-install'
            self.m['runtime'].install_retention(self.host, self.entry)
            self._action('open-candidate', lambda: self.host.open_entry('after'))
            self.m['runtime'].verify_artifacts(self.host, 'after', True)
            self.phase = 'runtime-ready-receipt'
            completion = self._write('completion.json', {'format': 'ido-review11-controller-completion-v1',
                'executionId': self.plan['executionId'], 'scopeSha256': self.plan['scopeSha256'], 'sourceCommit': SOURCE,
                'selected': 'after', 'candidateManifestSha256': self.plan['candidateManifestSha256'],
                'candidateTemplateSha256': self.plan['candidateTemplateSha256'], 'entrySha256': sha(self.entry),
                'backupReceiptSha256': digest(backup), 'freshScanSha256': digest(scan), 'admissionOpen': True,
                'retentionInstalledDisabled': True, 'rolloutReady': False})
            self.host.retention_handoff_guard = lambda: verify_completion(self.host, self.entry, self.m, False)
            self.host.daily_completion_guard = lambda: verify_completion(self.host, self.entry, self.m)
            self.phase = 'retention-enable'
            self.m['runtime'].enable_retention(self.host, self.entry)
            action_state = self.actions.read_state()
            final = self._write('final-receipt.json', {'format': 'ido-review11-controller-final-v1',
                'status': 'creation-review11-runtime-switched-retention-enabled', 'executionId': self.plan['executionId'],
                'scopeSha256': self.plan['scopeSha256'], 'completionSha256': digest(completion),
                'retentionResultSha256': action_state['results']['retention-enable']['resultSha256'],
                'automaticDatabaseRestore': False, 'automaticRetry': False, 'rolloutReady': False,
                'manualProductAcceptancePending': True})
            require(self.host.daily_completion_guard() is True)
            self.phase = 'complete'
            return final
        except BaseException:
            return self._failed()
        finally:
            # Closing local handles does not claim to stop a container.
            if self.databases is not None:
                try: self.databases.close_clients()
                except BaseException: pass
            if self.backup is not None:
                try: self.backup.store.close()
                except BaseException: pass

    def _failed(self):
        failed_phase, recovery = self.phase, None
        original = self.actions
        original_plan = self.plan
        original_databases = self.databases
        known = False
        try:
            state = original.read_state() if original is not None else None
            known = state is not None and state['uncertain'] is False and state['pending'] is None
        except BaseException:
            state = None
        if self.stop_attempted:
            recovery = self._recover(known and self.returned)
        receipt = {'format': 'ido-review11-controller-failure-v1', 'status': 'recovery-required'
            if self.stop_attempted else 'refused-before-business-stop', 'code': 'REVIEW11_CONTROLLER_REFUSED',
            'failedPhase': failed_phase, 'originalActionOutcomeKnown': known, 'automaticRetry': False,
            'automaticDatabaseRestore': False, 'rawDatabaseRowsEmitted': False, 'rolloutReady': False,
            'writersCurrentlyStoppedVerified': self.current_stopped, 'recovery': recovery}
        if original_plan is not None:
            receipt['executionId'] = original_plan['executionId']
            receipt['scopeSha256'] = original_plan['scopeSha256']
        if recovery and recovery.get('status') == 'previous-runtime-restored':
            receipt['status'] = 'candidate-release-failed-previous-runtime-restored'
        if state is not None:
            receipt['pendingOriginalAction'] = state['pending']
        if original_databases is not None:
            try: receipt['maintenance'] = original_databases.snapshot()
            except BaseException: receipt['maintenance'] = {'status': 'unknown'}
        if self.databases is not None and self.databases is not original_databases:
            try: receipt['recoveryMaintenance'] = self.databases.snapshot()
            except BaseException: receipt['recoveryMaintenance'] = {'status': 'unknown'}
        try:
            self._write('failure-receipt.json', receipt)
        except BaseException:
            receipt['failureReceiptDurable'] = False
        else:
            receipt['failureReceiptDurable'] = True
        return receipt

    def _recover(self, may_restart):
        """One independent containment attempt; restart only from unambiguous release.

        Partial DB/restore mutations deliberately require operator review. No
        adoption or guessed IDs are used to turn an unknown outcome into success.
        """
        previous_plan = self.plan
        forward_databases = self.databases
        self.current_stopped = None
        try:
            require(previous_plan is not None and self.host.lease() is True)
            self.host.cleanup_mode = True
            self._new_plan({}, previous_plan['databaseIdentities'], True, previous_plan['scopeSha256'])
            self._open_journal(recovery=True)
            self._action('emergency-close', self.host.emergency_close)
            self._action('emergency-stop', self.host.emergency_stop)
            require(self.host.stopped() is True)
            self.current_stopped = True
            if not may_restart:
                return {'status': 'closed-stopped-recovery-required', 'oldRuntimeReopened': False,
                        'reason': 'ORIGINAL_MUTATION_OR_VOLUME_RELEASE_NOT_PROVEN'}
            # No old/new business writer has started in this recovery window.
            self.host.cleanup_mode = False
            self._external_guard()
            stopped_template = self.host.reader.read()['runtimeTemplateSha256']
            require(stopped_template in (self.plan['parentTemplateSha256'], self.plan['candidateTemplateSha256']))
            owned = self._construct_databases().takeover()
            scan = self._fresh_scan(owned, stopped_template, recovery=True)
            returned = self.databases.release()
            require(returned['volumesPreserved'] is True and self.boundary.verify_released() is True)
            self._write('recovery-returned.json', returned)
            scan_pin, return_pin = digest(scan), digest(returned)
            def fresh_guard():
                self._external_guard()
                require(not self.host.cleanup_mode
                    and digest(read_public(self.host, 'recovery-observation.json')) == scan_pin
                    and digest(read_public(self.host, 'recovery-returned.json')) == return_pin)
                return True
            self.phase = 'recovery-select-start'; self.current_stopped = None
            self.m['runtime'].select_and_start(self.host, self.host.prepared, target='previous',
                fresh_recovery_guard=fresh_guard)
            self._action('recovery-open', lambda: self.host.open_entry('before'))
            self.m['runtime'].restore_retention(self.host, self.entry, fresh_guard)
            receipt = {'status': 'previous-runtime-restored', 'executionId': self.plan['executionId'],
                'scopeSha256': self.plan['scopeSha256'], 'freshRecoveryScanSha256': scan_pin,
                'databaseReturnSha256': return_pin, 'automaticDatabaseRestore': False, 'rolloutReady': False}
            self._write('recovery-receipt.json', receipt)
            return receipt
        except BaseException:
            failed_phase = self.phase
            containment = self._contain_recovery_failure(previous_plan)
            return {'status': 'recovery-required', 'failedPhase': self.phase, 'oldRuntimeReopened': None,
                    'recoveryFailedPhase': failed_phase, 'containment': containment,
                    'automaticRetry': False, 'automaticDatabaseRestore': False}
        finally:
            if forward_databases is not None:
                try: forward_databases.close_clients()
                except BaseException: pass

    def _contain_recovery_failure(self, original_plan):
        """Final fixed independent stop claim, never start or invoke recovery.

        A pending recovery-start/open cannot authorize cleanup in its poisoned
        log. This separate, fixed, single-use directory exists solely to close
        admission and stop timers/runtime after that ambiguous outcome.
        """
        self.current_stopped = None
        try:
            require(original_plan is not None and self.host.lease() is True)
            self.host.cleanup_mode = True
            self._new_plan({}, original_plan['databaseIdentities'], original_scope=original_plan['scopeSha256'],
                           containment=True)
            self._open_journal(containment=True)
            self._action('emergency-close', self.host.emergency_close)
            self._action('emergency-stop', self.host.emergency_stop)
            require(self.host.stopped() is True)
            self.current_stopped = True
            return self._write('recovery-containment-receipt.json', {'status': 'closed-stopped-recovery-required',
                'executionId': self.plan['executionId'], 'scopeSha256': self.plan['scopeSha256'],
                'runtimeRestartedByThisAttempt': False, 'automaticRetry': False, 'rolloutReady': False})
        except BaseException:
            return {'status': 'containment-outcome-unknown', 'writersCurrentlyStoppedVerified': None,
                    'automaticRetry': False, 'rolloutReady': False}

    def close(self):
        """Release local journal handles only, after the caller has saved result."""
        for databases in self.maintenance_handles:
            try: databases.close_clients()
            except BaseException: pass
        for handle in reversed(self.handles):
            handle.close()
        self.handles.clear()


if __name__ == '__main__':
    raise SystemExit('REVIEW11_AUTHENTICATED_CONTROLLER_ENTRY_REQUIRED')
