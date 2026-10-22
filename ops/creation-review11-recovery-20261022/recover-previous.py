"""Explicit once-only recovery of the pre-takeover 6bec579 failure.

Authenticated entry only; no CLI, ambient import of repository code, replay of
the forward controller, database restore, candidate installation, or prune.
Dependencies are the original authenticated production modules, not synthetic
proof producers. Original incident evidence is read without opening its journals.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import selectors
import stat
import subprocess
import time

ID = '34bcd68236c945dcaa6c181b1d505867'
SOURCE = '631f201c90eafcd9560931a756e0b5f4a7f4556c'
TOOL = '6bec579a3f0ebb09450847bf64748338dd6d170f'
ORIGINAL_ENTRY_BYTES = 1047342
ORIGINAL_ENTRY_SHA = '9d9a38c7350fc28ee378454b2e2a648f7b38bb5b89fa9898405680a287ce24ec'
PRIVATE = '/var/lib/ido-ai-deployment-' + ID
BEFORE = '/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1'
ORIGINAL = Path(PRIVATE) / 'creation-review11-switch-20261022-v1'
RECOVERY = Path(PRIVATE) / 'creation-review11-recover-previous-20261022-v1'
V4_SHA = '043c289bb4695be198dff7bf26d0dfb99208cb51803cab84af8f6666b21ff1ba'
V4_BYTES = 378913
WINDOW_NS = 1_800_000_000_000
ROLES = ('app-db', 'identity-db')
HEX = re.compile(r'[a-f0-9]{64}\Z')
TOKEN = re.compile(r'[a-f0-9]{32}\Z')
MAIN_EVENTS = ('entry-closed', 'maintenance-stopped', 'runtime-stopped', 'writers-stopped')
FORWARD_ACTIONS = ('candidate-stage', 'close-entry', 'stop-timer', 'stop-runtime')
STOP_ACTIONS = ('emergency-close', 'emergency-stop')
ORIGINAL_NAMES = frozenset(('plan.json', 'live-observation.json', 'failure-receipt.json',
    'recovery-plan.json', 'journal', 'journal-actions', 'recovery-journal', 'recovery-journal-actions'))
FILES = frozenset(('plan.json', 'incident-evidence.json', 'database-identities.json',
    'fresh-observation.json', 'database-returned.json', 'recovery-receipt.json',
    'containment-plan.json', 'containment-receipt.json', 'failure-receipt.json'))
PHASES = frozenset(('initial', 'authenticate-original-incident', 'verify-original-stopped-and-released',
    'create-recovery-intent', 'recovery-maintenance-takeover', 'recovery-database-identities',
    'recovery-fresh-scan', 'recovery-maintenance-release', 'recovery-select-start', 'recovery-select',
    'recovery-start', 'recovery-open', 'restore-old-retention', 'retention-restore', 'complete', 'emergency-close', 'emergency-stop'))
IDENTITY_SQL = ("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='10s'; "
    "SELECT json_build_object('database',current_database(),'systemIdentifier',"
    "(SELECT system_identifier::text FROM pg_control_system()),'databaseOid',"
    "(SELECT oid::text FROM pg_database WHERE datname=current_database())); ROLLBACK;").encode()


class RecoveryRefused(Exception):
    def __init__(self):
        super().__init__('REVIEW11_PREVIOUS_ONLY_RECOVERY_REFUSED')


def require(ok):
    if ok is not True:
        raise RecoveryRefused()


def absent_unit_probe(name, kind, lease):
    """Bounded, read-only systemd query; exit 4 is accepted only with exact absence."""
    require(name == 'ido-creation-review11-retention-' + ID and kind in ('service', 'timer'))
    fields = {'LoadState', 'UnitFileState', 'ActiveState', 'SubState', 'FragmentPath',
        'DropInPaths', 'NeedDaemonReload'}
    requested = fields | ({'MainPID', 'ControlPID'} if kind == 'service' else set())
    process, selector = None, None
    try:
        require(lease() is True)
        process = subprocess.Popen(['/usr/bin/systemctl', 'show', name + '.' + kind,
            '--all', '--no-pager', '--property=' + ','.join(sorted(requested))],
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            close_fds=True, env={'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C', 'LC_ALL': 'C'})
        selector = selectors.DefaultSelector()
        selector.register(process.stdout, selectors.EVENT_READ)
        until, raw = time.monotonic() + 10, bytearray()
        while selector.get_map():
            remaining = until - time.monotonic()
            require(remaining > 0)
            for key, _ in selector.select(min(remaining, 0.2)):
                part = os.read(key.fd, min(4096, 16385 - len(raw)))
                if not part:
                    selector.unregister(key.fileobj)
                else:
                    raw.extend(part)
                    require(len(raw) <= 16384)
        remaining = until - time.monotonic()
        require(remaining > 0 and process.wait(timeout=remaining) in (0, 4))
        require(lease() is True)
        rows = [row.split('=', 1) for row in bytes(raw).decode('ascii').splitlines()]
        require(all(len(row) == 2 for row in rows))
        value = dict(rows)
        require(len(value) == len(rows) and fields <= set(value) <= requested)
        require({key: value[key] for key in fields} == dict(LoadState='not-found', UnitFileState='',
            ActiveState='inactive', SubState='dead', FragmentPath='', DropInPaths='', NeedDaemonReload='no'))
        require(all(value.get(key, '0') == '0' for key in ('MainPID', 'ControlPID')))
        return value
    except BaseException:
        raise RecoveryRefused() from None
    finally:
        try:
            if selector is not None:
                selector.close()
            if process is not None:
                if process.poll() is None:
                    process.kill()
                process.wait(timeout=2)
                if process.stdout is not None:
                    process.stdout.close()
        except BaseException:
            raise RecoveryRefused() from None


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('ascii')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def digest(value):
    return sha(canonical(value))


def decode(raw, limit=2 * 1024 * 1024, newline=False):
    require(type(raw) is bytes and 0 < len(raw) <= limit)
    def pairs(items):
        result = {}
        for key, value in items:
            require(key not in result)
            result[key] = value
        return result
    value = json.loads(raw, object_pairs_hook=pairs)
    require(type(value) is dict and canonical(value) + (b'\n' if newline else b'') == raw)
    return value


def directory_identity(meta):
    return (meta.st_dev, meta.st_ino, meta.st_mode, meta.st_uid, meta.st_gid)


def file_identity(meta):
    return (*directory_identity(meta), meta.st_nlink, meta.st_size, meta.st_mtime_ns, meta.st_ctime_ns)


def plan_binding(plan):
    return dict(deployment_id=ID, execution_id=plan['executionId'], lease_id=plan['leaseId'],
        window_id=plan['windowId'], stop_claim_id=plan['stopClaimId'], plan_sha256=digest(plan))


def verify_plan(plan, entry_sha, pins, original=None):
    base = {'format', 'executionId', 'leaseId', 'windowId', 'stopClaimId', 'deadlineMonotonicNs',
        'sourceCommit', 'entrySha256', 'v4Sha256', 'parentManifestSha256', 'parentTemplateSha256',
        'candidateManifestSha256', 'candidateTemplateSha256', 'databaseIdentities',
        'liveObservationSha256', 'scopeSha256'}
    require(type(plan) is dict and set(plan) == base | (
        {'recoveryOfScopeSha256', 'recoveryAttempt', 'containmentOnly'} if original is not None else set()))
    core = {key: value for key, value in plan.items() if key != 'scopeSha256'}
    require(plan['scopeSha256'] == digest(core) and plan['format'] == 'ido-review11-controller-plan-v1'
        and plan['sourceCommit'] == SOURCE and plan['entrySha256'] == entry_sha and plan['v4Sha256'] == V4_SHA
        and type(plan['deadlineMonotonicNs']) is int and plan['deadlineMonotonicNs'] > 0)
    require(all(type(plan[key]) is str and TOKEN.fullmatch(plan[key]) is not None
                for key in ('executionId', 'leaseId', 'windowId', 'stopClaimId')))
    for key, target in (('parent', 'before'), ('candidate', 'after')):
        require(plan[key + 'ManifestSha256'] == pins[target]['manifestSha256']
            and plan[key + 'TemplateSha256'] == pins[target]['templateSha256'])
    require(type(plan['liveObservationSha256']) is str and HEX.fullmatch(plan['liveObservationSha256']) is not None)
    identities = plan['databaseIdentities']
    require(type(identities) is dict and set(identities) == set(ROLES))
    for role in ROLES:
        value = identities[role]
        require(type(value) is dict and set(value) == {'database', 'databaseOid', 'systemIdentifier'}
            and value['database'] == ('ido_mobile_candidate_' + ID if role == 'app-db' else 'keycloak')
            and all(type(value[key]) is str and re.fullmatch('[0-9]{1,20}', value[key]) is not None
                    for key in ('databaseOid', 'systemIdentifier')))
    require(identities['app-db']['systemIdentifier'] == '7683155203019587622'
        and identities['app-db']['databaseOid'] == '16384')
    if original is not None:
        require(plan['recoveryOfScopeSha256'] == original['scopeSha256'] and plan['recoveryAttempt'] == 1
            and type(plan['recoveryAttempt']) is int and plan['containmentOnly'] is False
            and identities == original['databaseIdentities'] and plan['liveObservationSha256'] == digest({})
            and all(plan[key] != original[key] for key in ('executionId', 'leaseId', 'windowId', 'stopClaimId')))


def verify_chain(image, plan, events=None, actions=None, main_image=None, pins=None):
    """Pure validation of descriptor-captured bytes; never opens or repairs a journal."""
    require(type(image) is dict and set(image) == {'root', 'identity', 'files'})
    root, identity, files = image['root'], image['identity'], image['files']
    require(type(root) is str and type(identity) is tuple and len(identity) == 5
        and all(type(v) is int for v in identity) and identity[2] == stat.S_IFDIR | 0o700
        and identity[3:] == (0, 0) and type(files) is dict and files.get('owner.lock') == b'')
    binding = plan_binding(plan)
    root_pin = digest({'root': root, 'identity': identity})
    if events is not None:
        names = ['intent.json', 'stop-claim.json', *[f'event-{n:06d}.json' for n in range(1, len(events) + 1)]]
    else:
        require(type(actions) is tuple and main_image is not None and pins is not None)
        names = [f'action-{n:06d}.json' for n in range(1, 2 * len(actions) + 1)]
    require(set(files) == set(names) | {'owner.lock'})
    previous, payloads = '0' * 64, []
    for index, name in enumerate(names):
        raw = files[name]
        row = decode(raw, 8192, True)
        kind = ('intent' if index == 0 else 'stop-claim' if index == 1 else 'event') if events is not None else 'action'
        require(set(row) == {'format', 'binding', 'rootBindingSha256', 'kind', 'previousSha256', 'payload'}
            and row['format'] == 'ido-review11-posix-journal-v1' and row['binding'] == binding
            and row['rootBindingSha256'] == root_pin and row['kind'] == kind and row['previousSha256'] == previous)
        payload, previous = row['payload'], sha(raw)
        if kind == 'intent':
            require(payload == {'planSha256': digest(plan)})
        elif kind == 'stop-claim':
            require(payload == {'claimId': plan['stopClaimId'], 'dispatch': 'stop-once'})
        elif kind == 'event':
            require(type(payload) is dict and set(payload) == {'event', 'evidenceSha256'}
                and payload['event'] == events[index - 2] and type(payload['evidenceSha256']) is str
                and HEX.fullmatch(payload['evidenceSha256']) is not None)
        else:
            main_pin = digest({'root': main_image['root'], 'binding': binding,
                'rootBindingSha256': digest({'root': main_image['root'], 'identity': main_image['identity']})})
            action, stage = actions[index // 2], 'claim' if index % 2 == 0 else 'result'
            require(type(payload) is dict and set(payload) == {'mainPin', 'kind', 'action', 'metadata'}
                and payload['mainPin'] == main_pin and payload['kind'] == stage and payload['action'] == action)
            meta = payload['metadata']
            if stage == 'claim':
                scope = digest({'scope': plan['scopeSha256'], 'action': action})
                if action == 'candidate-stage':
                    scope = digest(dict(action=action, executionId=plan['executionId'], sourceCommit=SOURCE,
                        candidate=pins['after'], previous=pins['before'], extra={}))
                require(meta == {'scopeSha256': scope})
            else:
                require(type(meta) is dict and set(meta) == {'verified', 'resultSha256'} and meta['verified'] is True
                    and type(meta['resultSha256']) is str and HEX.fullmatch(meta['resultSha256']) is not None)
        payloads.append(payload)
    return {'lastSha256': previous, 'payloads': payloads}


class IncidentEvidence:
    """Only fixed original public files; records all inode identities and bytes."""
    def __init__(self, common, lease, entry_sha, pins):
        self.C, self.lease = common, lease
        self.directories, self.records = {}, {}
        self._directory(ORIGINAL, ORIGINAL_NAMES)
        raw = {name: self._read(ORIGINAL / name, 0o400, 2 * 1024 * 1024)
            for name in ('plan.json', 'live-observation.json', 'recovery-plan.json', 'failure-receipt.json')}
        self.plan, self.recovery_plan = decode(raw['plan.json']), decode(raw['recovery-plan.json'])
        verify_plan(self.plan, entry_sha, pins)
        verify_plan(self.recovery_plan, entry_sha, pins, self.plan)
        require(sha(raw['live-observation.json']) == self.plan['liveObservationSha256'])
        self.failure = decode(raw['failure-receipt.json'])
        required = {'format', 'status', 'code', 'failedPhase', 'originalActionOutcomeKnown', 'automaticRetry',
            'automaticDatabaseRestore', 'rawDatabaseRowsEmitted', 'rolloutReady', 'writersCurrentlyStoppedVerified',
            'recovery', 'executionId', 'scopeSha256', 'pendingOriginalAction'}
        require(set(self.failure) in (required, required | {'failureReceiptDurable'}))
        expected = dict(format='ido-review11-controller-failure-v1', status='recovery-required',
            code='REVIEW11_CONTROLLER_REFUSED', failedPhase='maintenance-takeover', originalActionOutcomeKnown=True,
            automaticRetry=False, automaticDatabaseRestore=False, rawDatabaseRowsEmitted=False, rolloutReady=False,
            writersCurrentlyStoppedVerified=True, executionId=self.plan['executionId'], scopeSha256=self.plan['scopeSha256'],
            pendingOriginalAction=None, recovery={'status': 'closed-stopped-recovery-required', 'oldRuntimeReopened': False,
                'reason': 'ORIGINAL_MUTATION_OR_VOLUME_RELEASE_NOT_PROVEN'})
        require(all(canonical(self.failure[key]) == canonical(value) for key, value in expected.items())
            and self.failure.get('failureReceiptDurable', True) is True)
        self.images, self.chains = {}, {}
        for prefix, plan, events, actions in (('journal', self.plan, MAIN_EVENTS, FORWARD_ACTIONS),
                ('recovery-journal', self.recovery_plan, (), STOP_ACTIONS)):
            main = self._image(prefix, ['intent.json', 'stop-claim.json',
                *[f'event-{n:06d}.json' for n in range(1, len(events) + 1)]])
            action = self._image(prefix + '-actions', [f'action-{n:06d}.json' for n in range(1, 2 * len(actions) + 1)])
            self.images[prefix], self.images[prefix + '-actions'] = main, action
            self.chains[prefix] = verify_chain(main, plan, events=events)
            self.chains[prefix + '-actions'] = verify_chain(action, plan, actions=actions, main_image=main, pins=pins)
        main_payloads, action_payloads = self.chains['journal']['payloads'], self.chains['journal-actions']['payloads']
        require(all(main_payloads[n + 2]['evidenceSha256'] == action_payloads[3 + 2 * n]['metadata']['resultSha256']
                    for n in range(3)))
        self.summary = {'format': 'ido-review11-before-takeover-evidence-v1', 'toolCommit': TOOL,
            'originalExecutionId': self.plan['executionId'], 'originalScopeSha256': self.plan['scopeSha256'],
            'originalEntrySha256': entry_sha, 'failureReceiptSha256': sha(raw['failure-receipt.json']),
            'planSha256': sha(raw['plan.json']), 'automaticRecoveryPlanSha256': sha(raw['recovery-plan.json']),
            'chainHeads': {key: value['lastSha256'] for key, value in self.chains.items()},
            'databaseMutationClaimed': False, 'oldRuntimeStartAuthorized': False}
        self.recheck()

    def _directory(self, path, names):
        require(self.lease() is True)
        self.C.directory(path)
        meta = path.lstat()
        require(stat.S_ISDIR(meta.st_mode) and stat.S_IMODE(meta.st_mode) == 0o700 and meta.st_uid == meta.st_gid == 0)
        require(set(os.listdir(path)) == set(names))
        self.directories[path] = (directory_identity(meta), frozenset(names))

    def _read(self, path, mode, limit):
        require(self.lease() is True)
        before = path.lstat()
        require(stat.S_ISREG(before.st_mode) and stat.S_IMODE(before.st_mode) == mode
            and before.st_uid == before.st_gid == 0 and before.st_nlink == 1 and 0 <= before.st_size <= limit)
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
        with os.fdopen(fd, 'rb') as stream:
            require(file_identity(os.fstat(stream.fileno())) == file_identity(before))
            raw = stream.read(limit + 1)
            require(len(raw) == before.st_size and file_identity(os.fstat(stream.fileno())) == file_identity(before)
                and file_identity(path.lstat()) == file_identity(before))
        self.records[path] = (file_identity(before), sha(raw), mode, limit)
        return raw

    def _image(self, name, names):
        root = ORIGINAL / name
        self._directory(root, set(names) | {'owner.lock'})
        files = {'owner.lock': self._read(root / 'owner.lock', 0o600, 0)}
        files.update({name: self._read(root / name, 0o400, 8192) for name in names})
        return {'root': str(root), 'identity': self.directories[root][0], 'files': files}

    def recheck(self):
        require(self.lease() is True)
        for path, (identity, names) in self.directories.items():
            self.C.directory(path)
            require(directory_identity(path.lstat()) == identity and set(os.listdir(path)) == set(names))
        expected = dict(self.records)
        for path, (identity, pin, mode, limit) in expected.items():
            require(file_identity(path.lstat()) == identity and sha(self._read(path, mode, limit)) == pin)
        require(self.records == expected and self.lease() is True)
        return True


class RecoveryOnly:
    def __init__(self, host, modules, sealed_v4, original_entry, recovery_entry):
        require(type(modules) is dict and {'journal', 'actions', 'boundary', 'lifecycle', 'observation',
            'runtime', 'v4', 'controller'} <= set(modules))
        require(type(sealed_v4) is bytes and len(sealed_v4) == V4_BYTES and sha(sealed_v4) == V4_SHA
            and all(type(raw) is bytes and 0 < len(raw) <= 8 * 1024 * 1024 for raw in (original_entry, recovery_entry)))
        require(len(original_entry) == ORIGINAL_ENTRY_BYTES and sha(original_entry) == ORIGINAL_ENTRY_SHA)
        require(str(host.C.PRIVATE) == PRIVATE and host.folder == ORIGINAL
            and host.controller_entry_sha256 == sha(original_entry) and host.controller_entry == original_entry)
        self.host, self.m, self.v4, self.original_entry, self.entry = host, dict(modules), sealed_v4, original_entry, recovery_entry
        self.root, self.used, self.phase = RECOVERY, False, 'initial'
        self.evidence = self.plan = self.active_plan = self.journal = self.actions = self.boundary = self.databases = None
        self.root_identity = None
        self.root_owned = self.mutation_attempted = self.started = self.opened = self.returned = False
        self.handles, self.proof_pins, self.durable_files = [], {}, {}
        self.clock_ns, self.last_clock = time.monotonic_ns, time.monotonic_ns()

    def _pre_guard(self):
        require(self.host.lease() is True and self.host.prepared.recheck() is True
            and self.host.verify_delivery() is True)
        if self.evidence is not None:
            require(self.evidence.recheck() is True)
        return True

    def _phase(self, value):
        require(value in PHASES)
        self.phase = value
        # Broken progress output may stop forward work. It must not prevent the
        # independent stop-only containment attempt from reaching its guards.
        if not self.host.cleanup_mode:
            print(json.dumps({'status': 'previous-recovery-progress', 'phase': value,
                'rolloutReady': False}, sort_keys=True), flush=True)

    def _root_guard(self):
        require(self.root_owned and self.host.lease() is True)
        self.host.C.directory(self.root)
        require(directory_identity(self.root.lstat()) == self.root_identity)
        if not self.host.cleanup_mode:
            for path, (identity, pin, size) in self.durable_files.items():
                require(file_identity(path.lstat()) == identity
                    and sha(self.host.C.read(path, size + 1, mode=0o400)) == pin
                    and file_identity(path.lstat()) == identity)
        return True

    def _guard(self):
        if not self.host.cleanup_mode:
            self._pre_guard()
        # Stop-only containment must not be blocked by the same damaged forward
        # evidence that caused recovery to fail. Its new action log validates its
        # own records; the fixed host emergency methods validate actual targets.
        self._root_guard()
        now = self.clock_ns()
        require(type(now) is int and now >= self.last_clock and self.active_plan is not None
            and (self.host.cleanup_mode or now < self.active_plan['deadlineMonotonicNs']))
        self.last_clock = now
        return True

    def _stopped(self):
        self._pre_guard()
        require(self.host.selected() == 'before' and all(gate.verify() is False for gate in self.host.gates.values())
            and self.host.verify_retention(stopped=True) is True and self.host.health.verify_all_stopped() is True)
        self._new_retention_absent()
        return True

    def _new_retention_absent(self):
        """This exact incident never reached retention-install; accept no new assets."""
        R = self.m['runtime']
        for path in R._retention_assets(self.host, self.original_entry):
            self.host.C.directory(path.parent)
            require(R._asset_present(path) is False)
        for kind in ('service', 'timer'):
            absent_unit_probe(R.RETENTION, kind, self.host.lease)
        for path in R._retention_assets(self.host, self.original_entry):
            self.host.C.directory(path.parent)
            require(R._asset_present(path) is False)
        require(self.host.lease() is True)
        return True

    def _containment_stopped(self):
        require(self.host.cleanup_mode and self.host.lease() is True
            and all(gate.verify() is False for gate in self.host.gates.values())
            and self.host.health.verify_all_stopped() is True)
        require(self.host._emergency_runtime_binding() is True)
        require(self._new_retention_absent() is True and self.host.verify_retention(stopped=True) is True)
        require(self.host.guard() is True)
        return True

    def _emergency_stop(self):
        """This recovery never installs R11 retention; stop only the pinned old targets."""
        R = self.m['runtime']
        def target_guard():
            require(self.host.cleanup_mode and self._guard() is True
                and all(gate.verify() is False for gate in self.host.gates.values())
                and self.host._emergency_runtime_binding() is True)
            self._new_retention_absent()
            R._verify_old_retention(self.host)
            for kind in ('timer', 'service'):
                R._unit(self.host, R.PREVIOUS_RETENTION, kind)
        target_guard()
        for args in (('disable', R.PREVIOUS_RETENTION + '.timer'),
                     ('stop', R.PREVIOUS_RETENTION + '.timer'),
                     ('stop', R.PREVIOUS_RETENTION + '.service'), ('stop', *R.UNITS)):
            target_guard()
            self.host.systemctl(*args, timeout=650 if args == ('stop', *R.UNITS) else 30)
        require(self._containment_stopped() is True)
        return True

    def _write(self, name, value):
        require(name in FILES and self._root_guard() is True)
        raw = canonical(value)
        self.host.C.write_new(self.root / name, raw, 0o400)
        require(self.host.C.read(self.root / name, 2 * 1024 * 1024, mode=0o400) == raw)
        self.durable_files[self.root / name] = (file_identity((self.root / name).lstat()), sha(raw), len(raw))
        return value

    def _read(self, name):
        require(name in FILES and self._root_guard() is True)
        return decode(self.host.C.read(self.root / name, 2 * 1024 * 1024, mode=0o400))

    def _runtime(self, plan):
        files = self.host.prepared.parent_files
        raw = files['runtime/linux-runtime-template.json']
        template = json.loads(raw)
        path = BEFORE + '/release/' + ID + '/service-start.sh'
        for role in ROLES:
            rows = template['compose']['services'][role]['volumes']
            launcher = [row for row in rows if row.get('target') == '/candidate-start.sh']
            require(len(launcher) == 1 and launcher[0].get('type') == 'bind'
                and launcher[0].get('source') == path and launcher[0].get('read_only') is True)
        key = path[len(BEFORE) + 1:]
        launcher = files[key]
        return self.m['boundary'].FixedRuntime.from_bytes(raw, plan['parentTemplateSha256'], launcher,
            sha(launcher), path, plan['scopeSha256'], plan['executionId'])

    def _boundary(self, plan, guard):
        B = self.m['boundary']
        return B.DatabaseBoundary(self._runtime(plan), B.DockerReadOnly(), guard,
            lambda: self.host.verify_delivery(), self._stopped)

    def _new_plan(self, containment=False):
        now = self.clock_ns()
        core = dict(format='ido-review11-previous-only-plan-v1', executionId=secrets.token_hex(16),
            leaseId=secrets.token_hex(16), windowId=secrets.token_hex(16), stopClaimId=secrets.token_hex(16),
            deadlineMonotonicNs=now + WINDOW_NS, sourceCommit=SOURCE, originalToolCommit=TOOL,
            originalExecutionId=self.evidence.plan['executionId'], originalScopeSha256=self.evidence.plan['scopeSha256'],
            originalEntrySha256=sha(self.original_entry), recoveryEntrySha256=sha(self.entry), v4Sha256=V4_SHA,
            incidentEvidenceSha256=digest(self.evidence.summary), containmentOnly=containment,
            parentTemplateSha256=self.evidence.plan['parentTemplateSha256'],
            parentManifestSha256=self.evidence.plan['parentManifestSha256'],
            candidateTemplateSha256=self.evidence.plan['candidateTemplateSha256'],
            candidateManifestSha256=self.evidence.plan['candidateManifestSha256'],
            databaseIdentities=self.evidence.plan['databaseIdentities'])
        plan = {**core, 'scopeSha256': digest(core)}
        self.active_plan = plan
        self.host.execution_id, self.host.deadline_ns = plan['executionId'], plan['deadlineMonotonicNs']
        self.last_clock = now
        self._write('containment-plan.json' if containment else 'plan.json', plan)
        return plan

    def _open_log(self, containment=False):
        prefix = 'containment-journal' if containment else 'journal'
        for name in (prefix, prefix + '-actions'):
            self._root_guard()
            os.mkdir(self.root / name, 0o700)
            self.host.C.fsync_directory(self.root)
        J = self.m['journal']
        journal = J.ReleaseJournal(str(self.root / prefix), J.Binding(**plan_binding(self.active_plan)))
        self.handles.append(journal)
        journal.persist_intent()
        require(journal.consume_stop_claim()['freshDispatchClaim'] is True)
        actions = self.m['actions'].DurableActionLog(journal, J, self._guard)
        self.handles.append(actions)
        self.journal, self.actions = journal, actions
        self.host.actions = self.host.actionlog = actions

    def _action(self, name, operation):
        self._phase(name)
        self._guard()
        require(self.actions.claim(name, {'scopeSha256': digest({'scope': self.active_plan['scopeSha256'],
            'action': name})})['freshDispatchClaim'] is True)
        value = operation()
        require(value is True or type(value) is dict)
        self._guard()
        require(self.actions.record(name, {'verified': True, 'resultSha256': digest(value)})['durableAcknowledged'] is True)
        return value

    def _identities(self, owned):
        identities = {}
        for role in ROLES:
            require(self._guard() is True and self._stopped() is True and owned.recheck() is True)
            source = owned.source(role)
            raw = self.host.C.docker(['exec', '-i', '--user', 'postgres', source['containerId'], 'psql',
                '-X', '--no-password', '-h', '/var/run/postgresql', '-p', '5432', '-U', source['user'],
                '-d', source['database'], '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=sqlstate'],
                IDENTITY_SQL, timeout=20, limit=2048)
            value = self.m['boundary'].decode(raw)
            require(value == self.plan['databaseIdentities'][role] and set(value) == {'database', 'systemIdentifier', 'databaseOid'}
                and all(type(v) is str for v in value.values()) and owned.source(role) == source
                and owned.recheck() is True and self._guard() is True)
            identities[role] = value
        return self._write('database-identities.json', {'executionId': self.plan['executionId'],
            'scopeSha256': self.plan['scopeSha256'], 'identities': identities})

    def _context_guard(self, context):
        self._guard()
        require(not self.host.cleanup_mode and context.execution_id == self.plan['executionId']
            and context.scope_sha256 == self.plan['scopeSha256'] and context.lease_id == self.plan['leaseId']
            and context.window_id == self.plan['windowId'] and context.deadline_ns == self.host.deadline_ns
            and self._stopped() is True)
        return True

    def _scan(self, owned):
        O = self.m['observation']
        issued = self.clock_ns()
        context = O.ObservationContext(self.plan['executionId'], self.plan['leaseId'], self.plan['windowId'],
            self.plan['scopeSha256'], secrets.token_hex(32), issued, self.host.deadline_ns)
        self._context_guard(context)
        ns = self.m['v4'].configure(self.m['v4'].PACK)
        with ns['Snapshot']() as snapshot:
            collector = O.MaintenanceObservation(self.v4, self.boundary, owned, snapshot, context,
                self._context_guard, stopped_template_sha256=self.plan['parentTemplateSha256'])
            result = collector.observe()
            snapshot.verify()
        self.m['controller'].checked_scan(result, maintenance=True)
        require(all(result[key] == expected for key, expected in (
            ('executionId', context.execution_id), ('leaseId', context.lease_id), ('windowId', context.window_id),
            ('scopeSha256', context.scope_sha256), ('requestNonce', context.request_nonce),
            ('stoppedTemplateSha256', self.plan['parentTemplateSha256']))))
        require(owned.recheck() is True and self._context_guard(context) is True)
        return self._write('fresh-observation.json', result)

    def _fresh_guard(self):
        self._guard()
        require(not self.host.cleanup_mode and self.returned and self.active_plan == self.plan
            and all(digest(self._read(name)) == value for name, value in self.proof_pins.items())
            and set(self.proof_pins) == {'database-identities.json', 'fresh-observation.json', 'database-returned.json'})
        if not self.started:
            require(self._stopped() is True and self.boundary.verify_released() is True)
        else:
            require(self.m['runtime'].verify_artifacts(self.host, 'before', self.opened) is True)
            before = self.host.reader.read()
            for role in ROLES:
                first = self.host.db.binding_role(before, role)
                require(type(first) is tuple and first[0] == before['resources']['container'][role]
                    and self.host.reader.read() == before and self.host.db.binding_role(before, role) == first)
        return True

    def _start_previous(self):
        """The incident is already selected old: observe selection, never rewrite it."""
        R = self.m['runtime']
        def ready():
            require(self._fresh_guard() is True and self.host.selected() == 'before'
                and self.host.binding.verify_effective_units('before') is True)
            proof = self.host.verify_startup_tls()
            require(proof is True or (type(proof) is dict and proof.get('status') == 'startup-tls-verified'))
            for name in ('apiImage', 'agentImage'):
                image = R.PINS['before'][name]
                require(self.host.C.inspect('image', image)['Id'] == image)
            require(self._fresh_guard() is True)
            return True
        def selected():
            ready()
            state = self.host.reader.read()
            require(state['runtimeTemplateSha256'] == self.plan['parentTemplateSha256'])
            ready()
            require(self.host.reader.read() == state)
            return dict(selected='before', selectionChanged=False, ownerStateSha256=digest(state),
                effectiveUnitsVerified=True, selectionMutationDispatched=False)
        ready()
        self._action('recovery-select', selected)
        ready()
        def start():
            ready()
            for unit in R.UNITS:
                state = self.host.systemctl('show', unit, '--property=ActiveState', '--value').strip()
                require(state in (b'inactive', b'failed'))
                if state == b'failed':
                    self.host.systemctl('reset-failed', unit)
                    require(self.host.systemctl('show', unit, '--property=ActiveState', '--value').strip() == b'inactive')
            ready()
            self.host.systemctl('start', R.MAIN, timeout=630)
            require(R.verify_artifacts(self.host, 'before', False) is True)
            return dict(status='runtime-started-gate-closed', selected='before', admissionOpen=False,
                apiImage=R.PINS['before']['apiImage'], agentImage=R.PINS['before']['agentImage'],
                automaticRetry=False, automaticDatabaseRestore=False, rolloutReady=False)
        self._action('recovery-start', start)

    def _restore_old_retention(self):
        R = self.m['runtime']
        def ready():
            require(self._fresh_guard() is True and self._new_retention_absent() is True)
            R._verify_old_retention(self.host)
            R._inactive(self.host, R.PREVIOUS_RETENTION)
            require(R.verify_artifacts(self.host, 'before', True) is True)
        ready()
        def enable():
            ready()
            self.host.systemctl('enable', '--now', R.PREVIOUS_RETENTION + '.timer')
            self._new_retention_absent()
            timer = R._unit(self.host, R.PREVIOUS_RETENTION, 'timer')
            require(timer['UnitFileState'] == 'enabled' and timer['ActiveState'] == 'active')
            # Persistent=true can briefly start the old job while this process
            # still holds the shared deployment lock. Observe it settling once;
            # never retry enable, start, SQL, or a claim.
            until = min(self.clock_ns() + 30_000_000_000, self.host.deadline_ns)
            for _ in range(151):
                self._guard()
                service = R._unit(self.host, R.PREVIOUS_RETENTION, 'service')
                if service['ActiveState'] in ('inactive', 'failed') and service['MainPID'] == '0':
                    require(self.host.verify_retention(stopped=False) is True)
                    break
                require(service['ActiveState'] in ('activating', 'active', 'deactivating') and self.clock_ns() < until)
                time.sleep(0.2)
            else:
                raise RecoveryRefused()
            require(self._fresh_guard() is True and self._new_retention_absent() is True)
            return dict(status='retention-owner-review10', automaticRetry=False, immediatePruneRequested=False)
        self._action('retention-restore', enable)

    def run(self):
        require(not self.used)
        self.used = True
        try:
            self._phase('authenticate-original-incident')
            self._pre_guard()
            self.evidence = IncidentEvidence(self.host.C, self.host.lease, sha(self.original_entry), self.m['runtime'].PINS)
            self._phase('verify-original-stopped-and-released')
            self._stopped()
            for plan in (self.evidence.plan, self.evidence.recovery_plan):
                require(self._boundary(plan, self._pre_guard).verify_released() is True)
            self.host.verify_startup_tls()
            require(self.host.preflight_credentials() is True)
            self._phase('create-recovery-intent')
            self.host.C.directory(self.root.parent)
            os.mkdir(self.root, 0o700)
            self.host.C.fsync_directory(self.root.parent)
            self.root_identity, self.root_owned = directory_identity(self.root.lstat()), True
            self._write('incident-evidence.json', self.evidence.summary)
            self.plan = self._new_plan()
            self.host.cleanup_mode = False
            self._open_log()
            self._stopped()
            self.boundary = self._boundary(self.plan, self._guard)
            require(self.boundary.verify_released() is True)
            L = self.m['lifecycle']
            self.databases = L.MaintenanceDatabases(self.boundary, self.actions, L.DockerLifecycle(self.boundary.runtime),
                self.host.credentials, self._guard)
            self._phase('recovery-maintenance-takeover')
            self.mutation_attempted = True
            owned = self.databases.takeover()
            self._phase('recovery-database-identities')
            identities = self._identities(owned)
            self._phase('recovery-fresh-scan')
            scan = self._scan(owned)
            self._phase('recovery-maintenance-release')
            returned = self.databases.release()
            require(returned.get('status') == 'review11-maintenance-databases-released'
                and returned.get('volumesPreserved') is True and returned.get('businessRuntimeStarted') is False
                and returned.get('bindings') == dict(owned.bindings) and self.boundary.verify_released() is True)
            self._write('database-returned.json', returned)
            self.proof_pins = {name: digest(value) for name, value in (
                ('database-identities.json', identities), ('fresh-observation.json', scan), ('database-returned.json', returned))}
            self.returned = True
            self._fresh_guard()
            self._phase('recovery-select-start')
            self._start_previous()
            self.started = True
            self._fresh_guard()
            self._action('recovery-open', lambda: self.host.open_entry('before'))
            self.opened = True
            self._phase('restore-old-retention')
            self._restore_old_retention()
            self._fresh_guard()
            require(self.host.verify_retention(stopped=False) is True)
            self._new_retention_absent()
            state = self.actions.read_state()
            expected = [*(f'db-{operation}-{role}' for operation in ('create', 'start', 'stop', 'remove') for role in ROLES),
                        'recovery-select', 'recovery-start', 'recovery-open', 'retention-restore']
            require(state['uncertain'] is False and state['pending'] is None and state['actions'] == expected)
            self._phase('complete')
            return self._write('recovery-receipt.json', {'format': 'ido-review11-previous-only-receipt-v1',
                'status': 'previous-runtime-restored', 'executionId': self.plan['executionId'],
                'scopeSha256': self.plan['scopeSha256'], 'originalExecutionId': self.evidence.plan['executionId'],
                'originalScopeSha256': self.evidence.plan['scopeSha256'], 'selected': 'before', 'admissionOpen': True,
                'oldRuntimeReopened': True, 'retentionOwner': 'review10',
                'freshScanSha256': digest(scan), 'databaseReturnSha256': digest(returned),
                'actionHeadSha256': state['lastSha256'], 'automaticRetry': False, 'automaticDatabaseRestore': False,
                'rolloutReady': False})
        except BaseException:
            return self._failed()

    def _failed(self):
        failed_phase, containment, stopped = self.phase, None, None
        if self.mutation_attempted:
            try:
                self.host.cleanup_mode = True
                self._new_plan(containment=True)
                self._open_log(containment=True)
                self._action('emergency-close', self.host.emergency_close)
                self._action('emergency-stop', self._emergency_stop)
                require(self._containment_stopped() is True)
                stopped = True
                containment = self._write('containment-receipt.json', {'status': 'closed-stopped-recovery-required',
                    'executionId': self.active_plan['executionId'], 'scopeSha256': self.active_plan['scopeSha256'],
                    'businessRuntimeStartedByContainment': False, 'automaticRetry': False, 'rolloutReady': False})
            except BaseException:
                containment = {'status': 'containment-outcome-unknown', 'automaticRetry': False}
        result = {'format': 'ido-review11-previous-only-failure-v1', 'status': 'recovery-required'
            if self.mutation_attempted else 'recovery-preparation-refused', 'code': 'REVIEW11_PREVIOUS_ONLY_RECOVERY_REFUSED',
            'failedPhase': failed_phase, 'containment': containment, 'writersCurrentlyStoppedVerified': stopped,
            'automaticRetry': False, 'automaticDatabaseRestore': False, 'rolloutReady': False}
        if self.plan is not None:
            result.update(executionId=self.plan['executionId'], scopeSha256=self.plan['scopeSha256'])
        if self.databases is not None:
            try: result['maintenance'] = self.databases.snapshot()
            except BaseException: result['maintenance'] = {'status': 'unknown'}
        try:
            self._write('failure-receipt.json', result)
        except BaseException:
            result['failureReceiptDurable'] = False
        else:
            result['failureReceiptDurable'] = True
        return result

    def close(self):
        if self.databases is not None:
            try: self.databases.close_clients()
            except BaseException: pass
        for handle in reversed(self.handles):
            handle.close()
        self.handles.clear()


if __name__ == '__main__':
    raise SystemExit('REVIEW11_AUTHENTICATED_PREVIOUS_ONLY_ENTRY_REQUIRED')
