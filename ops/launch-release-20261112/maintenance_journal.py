"""Bounded maintenance intent under the held original root deployment lease.

This module records decisions; it does not execute services, Docker or SQL.
Digests detect inconsistency. The authenticated loader, not JSON, grants trust.
Existing or partially created operations never receive fresh dispatch rights.
"""
import copy
import hashlib
import json
import os
import re
import secrets
import stat
import sys
import time
import uuid

DIRECTORY = 'launch0149-maintenance'
LIMIT = 65536
SOURCE = '5b8f22741c25ff07b4ed0a75aa5667d47695ba01'
ACTIONS = ('close-admission', 'suppress-writers', 'stop-old-owner',
           'verify-writer-quiescence', 'handoff-template',
           'start-maintenance-db', 'verify-maintenance-db')
HASH_FIELDS = ('authoritySha256', 'fromManifestSha256', 'fromTemplateSha256',
               'toManifestSha256', 'toTemplateSha256', 'progressSha256',
               'triggerInventorySha256', 'handoffIntentSha256')
V2_HASH_FIELDS = HASH_FIELDS[:-1] + ('handoffBindingSha256',)
COLD_PLAN = 'ido-launch0149-stopped-successor-plan-v1'
COLD_HASH_FIELDS = V2_HASH_FIELDS + ('historicalManifestSha256', 'historicalTemplateSha256',
                                     'predecessorCapsuleSha256', 'predecessorStateSha256')


def historical_pins(plan):
    prefix = 'historical' if plan.get('format') == COLD_PLAN else 'from'
    return dict(manifest=plan[prefix + 'ManifestSha256'], template=plan[prefix + 'TemplateSha256'])


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('ascii')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def digest(value):
    return type(value) is str and re.fullmatch('[a-f0-9]{64}', value) is not None


def unique(pairs):
    value = {}
    for key, item in pairs:
        require(key not in value, 'MAINTENANCE_DUPLICATE_KEY')
        value[key] = item
    return value


def decode(raw):
    value = json.loads(raw, object_pairs_hook=unique,
                       parse_constant=lambda _: (_ for _ in ()).throw(ValueError('MAINTENANCE_JSON_CONSTANT')))
    require(raw == canonical(value), 'MAINTENANCE_NONCANONICAL')
    return value


def identity(meta):
    return (meta.st_dev, meta.st_ino, meta.st_mode, meta.st_uid, meta.st_gid)


def file_identity(meta):
    return identity(meta) + (meta.st_nlink, meta.st_size, meta.st_mtime_ns, meta.st_ctime_ns)


def validate_plan(value, lease):
    require(type(value) is dict and value.get('format') in
        ('ido-launch0149-maintenance-plan-v1', 'ido-launch0149-maintenance-plan-v2', COLD_PLAN), 'MAINTENANCE_PLAN_VERSION')
    cold = value['format'] == COLD_PLAN
    fields = COLD_HASH_FIELDS if cold else V2_HASH_FIELDS if value['format'].endswith('-v2') else HASH_FIELDS
    extra = {'predecessorOperationId', 'predecessorRevision'} if cold else set()
    require(set(value) == set(fields) | extra | {
        'format', 'executionId', 'operationId', 'sourceCommit', 'progressRevision', 'expiresAt', 'recoveryMode'},
        'MAINTENANCE_PLAN_SCHEMA')
    require(value['executionId'] == lease.execution and value['sourceCommit'] == SOURCE
            and value['progressSha256'] == lease.expected_sha256
            and type(value['progressRevision']) is int and value['progressRevision'] == lease.revision
            and all(digest(value[key]) for key in fields)
            and value['recoveryMode'] == 'stop-only-no-replay', 'MAINTENANCE_PLAN_BINDING')
    require(type(value['operationId']) is str and str(uuid.UUID(value['operationId'])) == value['operationId'],
            'MAINTENANCE_OPERATION_ID')
    require(type(value['expiresAt']) is int and value['expiresAt'] > 0, 'MAINTENANCE_PLAN_SCOPE')
    if cold:
        require(str(uuid.UUID(value['predecessorOperationId'])) == value['predecessorOperationId']
                and value['operationId'] != value['predecessorOperationId']
                and type(value['predecessorRevision']) is int and 0 < value['predecessorRevision'] < 2147483647
                and value['fromManifestSha256'] != value['toManifestSha256']
                and value['fromTemplateSha256'] == value['toTemplateSha256']
                and value['historicalTemplateSha256'] != value['fromTemplateSha256'], 'MAINTENANCE_COLD_SCOPE')
    else:
        require(value['fromTemplateSha256'] != value['toTemplateSha256'], 'MAINTENANCE_PLAN_SCOPE')
    require(len(canonical(value)) <= LIMIT, 'MAINTENANCE_PLAN_LIMIT')
    return copy.deepcopy(value)


def initial(plan):
    return dict(format='ido-launch0149-maintenance-events-v1', operationId=plan['operationId'],
                planSha256=sha(canonical(plan)), revision=0, events=[])


def validate_events(value, plan):
    expected = initial(plan)
    require(type(value) is dict and set(value) == set(expected), 'MAINTENANCE_EVENTS_SCHEMA')
    require(type(value['events']) is list and len(value['events']) <= 2 * len(ACTIONS)
            and type(value['revision']) is int and value['revision'] == len(value['events']),
            'MAINTENANCE_EVENTS_LIMIT')
    for index, event in enumerate(value['events']):
        require(type(event) is dict and set(event) == {'revision', 'action', 'phase', 'evidenceSha256', 'previousSha256'},
                'MAINTENANCE_EVENT_SCHEMA')
        require(type(event['revision']) is int and event['revision'] == index + 1
                and event['previousSha256'] == sha(canonical(expected))
                and event['action'] == ACTIONS[index // 2], 'MAINTENANCE_EVENT_CHAIN')
        if index % 2 == 0:
            require(event['phase'] == 'attempted' and event['evidenceSha256'] is None, 'MAINTENANCE_ATTEMPT_REQUIRED')
            require(index == 0 or expected['events'][-1]['phase'] == 'confirmed', 'MAINTENANCE_UNKNOWN_TERMINAL')
        else:
            require(event['phase'] in ('confirmed', 'unknown') and digest(event['evidenceSha256']),
                    'MAINTENANCE_CONFIRMATION_SCHEMA')
        expected['events'].append(copy.deepcopy(event))
        expected['revision'] += 1
    require(value == expected and len(canonical(value)) <= LIMIT, 'MAINTENANCE_EVENTS_BINDING')
    return copy.deepcopy(value)


class PersistenceFailure(RuntimeError):
    def __init__(self, report):
        self.report = report
        super().__init__('MAINTENANCE_PERSISTENCE_UNCONFIRMED')


class Attempt:
    """In-process, single-use token; never serialized or reconstructed."""
    def __init__(self, journal, action, raw):
        self.journal, self.action, self.raw = journal, action, raw
        self.consumed, self.dispatched, self.completed = False, False, False
        self.pid = os.getpid()


class MaintenanceJournal:
    def __init__(self, lease, plan, authenticate_plan, run_guard):
        require(sys.platform == 'linux' and os.geteuid() == 0, 'MAINTENANCE_ROOT_LINUX_REQUIRED')
        require(callable(authenticate_plan) and callable(run_guard), 'MAINTENANCE_TRUSTED_GUARDS_REQUIRED')
        self.lease, self.plan = lease, validate_plan(plan, lease)
        self.plan_raw = canonical(self.plan)
        self.authenticate_plan, self.run_guard = authenticate_plan, run_guard
        self.parent, self.directory = lease.directories[-1][0], None
        self.pid, self.raw, self.token = os.getpid(), None, None
        self.poisoned, self.writable = False, False
        self.lease.assert_held()
        require(authenticate_plan(copy.deepcopy(self.plan)) is True, 'MAINTENANCE_PLAN_AUTHENTICATION')
        self.lease.assert_held()

    def _open_directory(self):
        self.directory = os.open(DIRECTORY, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC,
                                 dir_fd=self.parent)
        meta = os.fstat(self.directory)
        require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == 0 and stat.S_IMODE(meta.st_mode) == 0o700,
                'MAINTENANCE_DIRECTORY_METADATA')
        self.directory_identity = identity(meta)
        self._boundary()

    def _boundary(self):
        require(self.pid == os.getpid() and self.directory is not None, 'MAINTENANCE_HANDLE_INVALID')
        self.lease.assert_held()
        opened, named = os.fstat(self.directory), os.stat(DIRECTORY, dir_fd=self.parent, follow_symlinks=False)
        require(identity(opened) == identity(named) == self.directory_identity, 'MAINTENANCE_DIRECTORY_CHANGED')

    def _read(self, name, mode):
        self._boundary()
        fd = os.open(name, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=self.directory)
        try:
            before = os.fstat(fd)
            require(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_nlink == 1
                    and stat.S_IMODE(before.st_mode) == mode and 0 < before.st_size <= LIMIT,
                    'MAINTENANCE_FILE_METADATA')
            chunks, count = [], 0
            while count <= LIMIT:
                block = os.read(fd, min(65536, LIMIT + 1 - count))
                if not block: break
                chunks.append(block); count += len(block)
            named = os.stat(name, dir_fd=self.directory, follow_symlinks=False)
            require(file_identity(before) == file_identity(os.fstat(fd)) == file_identity(named)
                    and count == before.st_size, 'MAINTENANCE_FILE_CHANGED')
            return b''.join(chunks)
        finally:
            os.close(fd)

    def _check(self):
        with self.lease.readonly_sources():
            require(not self.poisoned, 'MAINTENANCE_WRITER_POISONED')
            self._boundary()
            require(self._read('plan.json', 0o400) == self.plan_raw, 'MAINTENANCE_PLAN_CHANGED')
            require(self._read('events.json', 0o600) == self.raw, 'MAINTENANCE_EVENTS_CHANGED')
            require(self.authenticate_plan(copy.deepcopy(self.plan)) is True, 'MAINTENANCE_PLAN_AUTHENTICATION')
            require(self._read('plan.json', 0o400) == self.plan_raw
                    and self._read('events.json', 0o600) == self.raw, 'MAINTENANCE_AFTER_AUTH_CHANGED')
            self._boundary()

    def _run_allowed(self, action):
        # This entire predicate is read-only. Re-entrant source checks share
        # one bounded scope; the entry and exit still authenticate fresh bytes.
        with self.lease.readonly_sources():
            require(time.time() < self.plan['expiresAt'], 'MAINTENANCE_WINDOW_EXPIRED')
            require(self.run_guard(action, copy.deepcopy(self.plan)) is True, 'MAINTENANCE_RUN_GUARD_REFUSED')
            require(time.time() < self.plan['expiresAt'], 'MAINTENANCE_WINDOW_EXPIRED')
            self._check()
        require(time.time() < self.plan['expiresAt'], 'MAINTENANCE_WINDOW_EXPIRED')

    def _write_new(self, name, raw, mode):
        self.lease.assert_dispatch_boundary()
        fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC,
                     mode, dir_fd=self.directory)
        try:
            offset = 0
            while offset < len(raw):
                written = os.write(fd, raw[offset:]); require(written > 0, 'MAINTENANCE_WRITE_ZERO'); offset += written
            os.fsync(fd)
        finally:
            os.close(fd)

    @classmethod
    def create(cls, lease, plan, authenticate_plan, run_guard):
        lease.assert_dispatch_boundary()
        value = cls(lease, plan, authenticate_plan, run_guard)
        mutated = False
        try:
            require(time.time() < value.plan['expiresAt'] <= time.time() + 14400, 'MAINTENANCE_WINDOW_INVALID')
            require(run_guard('seal-intent', copy.deepcopy(value.plan)) is True, 'MAINTENANCE_RUN_GUARD_REFUSED')
            lease.assert_held()
            os.mkdir(DIRECTORY, 0o700, dir_fd=value.parent)
            mutated = True
            value._open_directory()
            os.fsync(value.parent)
            value._write_new('plan.json', value.plan_raw, 0o400)
            os.fsync(value.directory)
            value.raw = canonical(initial(value.plan))
            value._write_new('events.json', value.raw, 0o600)
            os.fsync(value.directory)
            value._check()
            value.writable = True
            return value
        except BaseException as error:
            value.poisoned = True
            value.close()
            if mutated:
                raise PersistenceFailure(dict(phase='create', partialStateRetained=True,
                    dispatchTokenIssued=False, deploymentReady=False)) from None
            raise error

    @classmethod
    def open_readonly(cls, lease, plan, authenticate_plan):
        value = cls(lease, plan, authenticate_plan, lambda *_: False)
        try:
            value._open_directory()
            require(value._read('plan.json', 0o400) == value.plan_raw, 'MAINTENANCE_PLAN_CHANGED')
            value.raw = value._read('events.json', 0o600)
            validate_events(decode(value.raw), value.plan)
            value._check()
            return value
        except BaseException:
            value.close()
            raise

    def classify(self, before, after):
        # Used even by a poisoned writer; never re-enables writes or fsyncs.
        try:
            require(self._read('plan.json', 0o400) == self.plan_raw, 'MAINTENANCE_PLAN_CHANGED')
            raw = self._read('events.json', 0o600)
            validate_events(decode(raw), self.plan)
            return 'before' if raw == before else 'after' if raw == after else 'different'
        except Exception:
            return 'unreadable'

    def _append(self, action, phase, evidence):
        require(self.writable and not self.poisoned, 'MAINTENANCE_READONLY_OR_POISONED')
        self._check()
        before = self.raw
        changed = decode(before)
        changed['revision'] += 1
        changed['events'].append(dict(revision=changed['revision'], action=action, phase=phase,
                                      evidenceSha256=evidence, previousSha256=sha(before)))
        validate_events(changed, self.plan)
        after = canonical(changed)
        temporary = '.events-' + secrets.token_hex(16)
        created = None
        result = dict(phase=phase, replacementAttempted=False, replacementAcknowledged=False,
                      directoryFsyncAcknowledged=False, dispatchTokenIssued=False,
                      diskState='unobserved', writerPoisoned=True, temporaryCleanupConfirmed=True,
                      externalActionExecutedByJournal=False, deploymentReady=False)
        self.poisoned = True
        try:
            self._write_new(temporary, after, 0o600)
            created = os.stat(temporary, dir_fd=self.directory, follow_symlinks=False)
            with self.lease.readonly_sources():
                self._boundary()
                require(self._read('plan.json', 0o400) == self.plan_raw
                        and self._read('events.json', 0o600) == before, 'MAINTENANCE_PREIMAGE_CHANGED')
            self.lease.assert_dispatch_boundary()
            result['replacementAttempted'] = True
            os.replace(temporary, 'events.json', src_dir_fd=self.directory, dst_dir_fd=self.directory)
            result['replacementAcknowledged'] = True
            os.fsync(self.directory)
            result['directoryFsyncAcknowledged'] = True
            with self.lease.readonly_sources():
                require(self.classify(before, after) == 'after', 'MAINTENANCE_READBACK_FAILED')
                require(self.authenticate_plan(copy.deepcopy(self.plan)) is True, 'MAINTENANCE_PLAN_AUTHENTICATION')
                require(self.classify(before, after) == 'after', 'MAINTENANCE_FINAL_READBACK_FAILED')
            self.raw, self.poisoned = after, False
        except BaseException:
            result['diskState'] = self.classify(before, after)
            raise PersistenceFailure(result) from None
        finally:
            try:
                named = os.stat(temporary, dir_fd=self.directory, follow_symlinks=False)
            except FileNotFoundError:
                named = None
            except Exception:
                named = None; result['temporaryCleanupConfirmed'] = False
            if named is not None:
                try:
                    require(created is not None and file_identity(named) == file_identity(created),
                            'MAINTENANCE_TEMPORARY_UNKNOWN')
                    os.unlink(temporary, dir_fd=self.directory)
                except Exception:
                    result['temporaryCleanupConfirmed'] = False
            if not result['temporaryCleanupConfirmed']:
                self.poisoned = True
                raise PersistenceFailure(result) from None

    def attempt(self, action):
        self.lease.assert_dispatch_boundary()
        require(action in ACTIONS and self.token is None, 'MAINTENANCE_ATTEMPT_UNAVAILABLE')
        value = validate_events(decode(self.raw), self.plan)
        count = len(value['events'])
        require(count % 2 == 0 and count < 2 * len(ACTIONS)
                and (count == 0 or value['events'][-1]['phase'] == 'confirmed')
                and action == ACTIONS[count // 2], 'MAINTENANCE_NEXT_ACTION_REQUIRED')
        self._run_allowed(action)
        self._append(action, 'attempted', None)
        try:
            self._run_allowed(action)
        except BaseException:
            self.poisoned = True
            raise
        self.token = Attempt(self, action, self.raw)
        return self.token

    def authorize_dispatch(self, token):
        self.lease.assert_dispatch_boundary()
        require(type(token) is Attempt and token is self.token and token.journal is self
                and token.pid == os.getpid() and not token.consumed and not token.completed
                and token.raw == self.raw, 'MAINTENANCE_TOKEN_UNAVAILABLE')
        # Any consumption attempt is one-shot, including a guard failure.
        token.consumed = True
        self._run_allowed(token.action)
        token.dispatched = True
        return True

    def complete(self, token, outcome, evidence_sha256, verify_observation):
        self.lease.assert_dispatch_boundary()
        require(type(token) is Attempt and token is self.token and token.journal is self
                and token.pid == os.getpid() and token.dispatched and not token.completed
                and token.raw == self.raw, 'MAINTENANCE_TOKEN_UNAVAILABLE')
        require(outcome in ('confirmed', 'unknown') and digest(evidence_sha256)
                and callable(verify_observation), 'MAINTENANCE_OBSERVATION_REQUIRED')
        token.completed = True
        with self.lease.readonly_sources():
            self._check()
            require(verify_observation(token.action, outcome, evidence_sha256) is True,
                    'MAINTENANCE_OBSERVATION_REFUSED')
            self._check()
        # Recording a result remains possible after the run window expires.
        # This does not grant any new external action or restart right.
        self._append(token.action, outcome, evidence_sha256)
        self.token = None

    def snapshot(self):
        self._check()
        value = validate_events(decode(self.raw), self.plan)
        return dict(format='ido-launch0149-maintenance-journal-observation-v1',
                    operationId=self.plan['operationId'], planSha256=sha(self.plan_raw),
                    recordSha256=sha(self.raw), revision=value['revision'],
                    lastAction=value['events'][-1]['action'] if value['events'] else None,
                    lastPhase=value['events'][-1]['phase'] if value['events'] else None,
                    reopenedDispatchAllowed=False, actionsExecutedByJournal=0,
                    writerQuiescenceVerified=False, deploymentReady=False)

    def close(self):
        self.writable = False
        if self.directory is not None:
            os.close(self.directory)
            self.directory = None


if __name__ == '__main__':
    raise SystemExit('MAINTENANCE_CONTROLLER_NOT_IMPLEMENTED')
