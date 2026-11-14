"""Maintenance and service phase journal, subordinate to the original owner lock.

This does not replace linux-state.Journal or authorize Docker/database work.
Promotion requires a separately authenticated gate and keeps both database IDs.
"""
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
import time
import uuid

FORMAT = 'ido-launch0149-db-phase-v2'
ROLES = ('app-db', 'identity-db')
NETWORKS = ('app-data', 'identity-data')
SERVICES = ('edge', 'identity', 'agent', 'api', *ROLES)
ALL_NETWORKS = ('edge', 'backend', 'ai-egress', *NETWORKS)
PHASES = ('claimed', 'db-starting', 'db-ready', 'services-starting', 'services-ready', 'stopping', 'stopped', 'recovery-required')
LIMIT = 16384


def require(ok, code):
    if not ok:
        raise ValueError(code)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('ascii')


def digest(value):
    return hashlib.sha256(canonical(value)).hexdigest()


def hash_value(value):
    return type(value) is str and re.fullmatch('[a-f0-9]{64}', value) is not None


def operation(value):
    require(type(value) is str and str(uuid.UUID(value)) == value, 'STAGED_OPERATION_INVALID')
    return value


def validate(record):
    require(type(record) is dict and set(record) == {'format', 'operationId', 'planSha256', 'runtimeTemplateSha256',
            'phase', 'revision', 'expiresAt', 'stateRevision', 'stateSha256', 'startClaim', 'promotion', 'containers'}, 'STAGED_PHASE_SCHEMA')
    require(record['format'] == FORMAT and record['phase'] in PHASES, 'STAGED_PHASE_SCHEMA')
    operation(record['operationId'])
    require(all(hash_value(record[key]) for key in ('planSha256', 'runtimeTemplateSha256', 'stateSha256')), 'STAGED_PHASE_HASH')
    require(all(type(record[key]) is int and record[key] > 0 for key in ('revision', 'expiresAt', 'stateRevision')), 'STAGED_PHASE_COUNTER')
    claim = record['startClaim']
    require(claim is None or (type(claim) is dict and set(claim) == {'stateRevision', 'stateSha256'}
            and type(claim['stateRevision']) is int and claim['stateRevision'] > 0 and hash_value(claim['stateSha256'])), 'STAGED_START_CLAIM')
    require((claim is None) == (record['phase'] == 'claimed'), 'STAGED_START_CLAIM')
    promotion = record['promotion']
    if promotion is not None:
        require(type(promotion) is dict and set(promotion) == {'stateRevision', 'stateSha256', 'evidenceSha256', 'databaseIds'}
                and type(promotion['stateRevision']) is int and promotion['stateRevision'] > 0
                and hash_value(promotion['stateSha256']) and hash_value(promotion['evidenceSha256'])
                and type(promotion['databaseIds']) is dict and set(promotion['databaseIds']) == set(ROLES)
                and all(hash_value(value) for value in promotion['databaseIds'].values()), 'STAGED_PROMOTION_CLAIM')
        require(record['phase'] not in ('claimed', 'db-starting', 'db-ready'), 'STAGED_PROMOTION_PHASE')
    require(record['phase'] not in ('services-starting', 'services-ready') or promotion is not None, 'STAGED_PROMOTION_CLAIM')
    containers = record['containers']
    require(type(containers) is dict and set(containers).issubset(SERVICES if promotion else ROLES), 'STAGED_CONTAINER_SCOPE')
    for binding in containers.values():
        require(type(binding) is dict and set(binding) == {'id', 'configSha256', 'startDispatched'}
                and hash_value(binding['id']) and hash_value(binding['configSha256'])
                and type(binding['startDispatched']) is bool, 'STAGED_CONTAINER_BINDING')
    require(len({row['id'] for row in containers.values()}) == len(containers), 'STAGED_CONTAINER_DUPLICATE')
    if record['phase'] == 'db-ready':
        require(set(containers) == set(ROLES) and all(row['startDispatched'] for row in containers.values()), 'STAGED_DB_NOT_READY')
    if promotion:
        require(all(role in containers and containers[role]['id'] == promotion['databaseIds'][role]
                    and containers[role]['startDispatched'] for role in ROLES), 'STAGED_PROMOTION_DATABASE_CHANGED')
    if record['phase'] == 'services-ready':
        require(set(containers) == set(SERVICES) and all(row['startDispatched'] for row in containers.values()), 'STAGED_SERVICES_NOT_READY')
    require(len(canonical(record)) <= LIMIT, 'STAGED_PHASE_LIMIT')
    return copy.deepcopy(record)


def correlate(record, state):
    validate(record)
    require(type(state) is dict and state['runtimeTemplateSha256'] == record['runtimeTemplateSha256']
            and state['revision'] >= record['stateRevision'], 'STAGED_STATE_BINDING')
    resources = state['resources']
    full = record['promotion'] is not None
    require(set(resources['container']).issubset(SERVICES if full else ROLES) and set(resources['network']).issubset(ALL_NETWORKS if full else NETWORKS)
            and set(resources['volume']) == set(ROLES), 'STAGED_STATE_SCOPE')
    pending = state['pending']
    require(pending is None or (pending['kind'] == 'container' and pending['role'] in (SERVICES if full else ROLES))
            or (pending['kind'] == 'network' and pending['role'] in (ALL_NETWORKS if full else NETWORKS)), 'STAGED_PENDING_SCOPE')
    for role, identifier in resources['container'].items():
        if role in record['containers']:
            require(identifier == record['containers'][role]['id'], 'STAGED_CONTAINER_ID_CHANGED')
    if record['phase'] in ('claimed', 'db-ready', 'services-ready', 'stopped'):
        require(state['revision'] == record['stateRevision'] and digest(state) == record['stateSha256'], 'STAGED_STATE_CHANGED')
    if record['phase'] in ('claimed', 'stopped'):
        require(state['status'] in ('prepared', 'stopped') and not resources['container'] and not resources['network'] and pending is None, 'STAGED_RUNTIME_NOT_STOPPED')
    if record['phase'] == 'db-ready':
        require(state['status'] == 'starting' and pending is None and set(resources['container']) == set(ROLES)
                and set(resources['network']) == set(NETWORKS), 'STAGED_DB_STATE')
    if record['phase'] in ('services-starting', 'services-ready'):
        require(all(resources['container'].get(role) == record['promotion']['databaseIds'][role] for role in ROLES),
                'STAGED_PROMOTION_DATABASE_CHANGED')
    if record['phase'] == 'services-ready':
        require(state['status'] == 'ready' and pending is None and set(resources['container']) == set(SERVICES)
                and set(resources['network']) == set(ALL_NETWORKS), 'STAGED_SERVICES_STATE')
    return True


def new_record(state, operation_id, plan_sha256, expires_at):
    value = dict(format=FORMAT, operationId=operation(operation_id), planSha256=plan_sha256,
                 runtimeTemplateSha256=state['runtimeTemplateSha256'], phase='claimed', revision=1, expiresAt=expires_at,
                 stateRevision=state['revision'], stateSha256=digest(state), startClaim=None, promotion=None, containers={})
    correlate(value, state)
    return value


def advance(record, state, phase, *, containers=None, now=None, promotion_evidence=None):
    record = validate(record)
    require(state['runtimeTemplateSha256'] == record['runtimeTemplateSha256']
            and state['revision'] >= record['stateRevision'], 'STAGED_STATE_BINDING')
    require(phase in PHASES, 'STAGED_PHASE_INVALID')
    allowed = {'claimed': ('db-starting',), 'db-starting': ('db-starting', 'db-ready', 'stopping', 'recovery-required'),
               'db-ready': ('services-starting', 'stopping', 'recovery-required'),
               'services-starting': ('services-starting', 'services-ready', 'stopping', 'recovery-required'),
               'services-ready': ('stopping', 'recovery-required'), 'stopping': ('stopping', 'stopped', 'recovery-required'),
               'recovery-required': ('stopping', 'recovery-required'), 'stopped': ()}
    require(phase in allowed[record['phase']], 'STAGED_PHASE_TRANSITION')
    require(phase in ('stopping', 'stopped', 'recovery-required') or (time.time() if now is None else now) < record['expiresAt'], 'STAGED_WINDOW_EXPIRED')
    # A claim cannot be erased; terminal phases never authorize another start.
    changed = copy.deepcopy(record)
    changed.update(phase=phase, revision=record['revision'] + 1, stateRevision=state['revision'], stateSha256=digest(state))
    if record['phase'] == 'claimed':
        correlate(record, state)
        changed['startClaim'] = dict(stateRevision=state['revision'], stateSha256=digest(state))
    if record['phase'] == 'db-ready' and phase == 'services-starting':
        correlate(record, state)
        require(hash_value(promotion_evidence), 'STAGED_PROMOTION_EVIDENCE_REQUIRED')
        changed['promotion'] = dict(stateRevision=state['revision'], stateSha256=digest(state),
            evidenceSha256=promotion_evidence, databaseIds={role:record['containers'][role]['id'] for role in ROLES})
    else:
        require(promotion_evidence is None, 'STAGED_PROMOTION_ALREADY_CLAIMED')
    if containers is not None:
        require(set(record['containers']).issubset(containers), 'STAGED_BINDING_REMOVED')
        for role, prior in record['containers'].items():
            new = containers[role]
            require(new['id'] == prior['id'] and new['configSha256'] == prior['configSha256']
                    and (not prior['startDispatched'] or new['startDispatched']), 'STAGED_BINDING_CHANGED')
        changed['containers'] = copy.deepcopy(containers)
    correlate(changed, state)
    return changed


def reject_promotion(*_args, **_kwargs):
    raise ValueError('STAGED_PROMOTION_GATES_NOT_IMPLEMENTED')


class PhaseStore:
    """One small atomic record per operation; original Journal owns the lock."""
    def __init__(self, journal, operation_id, plan_sha256):
        self.journal = journal
        self.operation = operation(operation_id)
        require(hash_value(plan_sha256), 'STAGED_PLAN_HASH')
        self.plan = plan_sha256
        self.name = 'launch0149-phase-' + self.operation + '.json'
        # Original sealed Journal holds this validated directory descriptor.
        journal.recheck()
        self.directory = journal._parent
        self.value = self.read()

    def read(self):
        self.journal.recheck()
        try:
            fd = os.open(self.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=self.directory)
        except FileNotFoundError:
            return None
        try:
            before = os.fstat(fd)
            require(stat.S_ISREG(before.st_mode) and before.st_uid == os.geteuid() and before.st_nlink == 1
                    and stat.S_IMODE(before.st_mode) == 0o600 and 0 < before.st_size <= LIMIT, 'STAGED_PHASE_METADATA')
            raw = os.read(fd, LIMIT + 1)
            after = os.fstat(fd)
            named = os.stat(self.name, dir_fd=self.directory, follow_symlinks=False)
            require((after.st_dev, after.st_ino, after.st_mode, after.st_uid, after.st_nlink, after.st_size, after.st_mtime_ns, after.st_ctime_ns) ==
                    (named.st_dev, named.st_ino, named.st_mode, named.st_uid, named.st_nlink, named.st_size, named.st_mtime_ns, named.st_ctime_ns), 'STAGED_PHASE_CHANGED')
            require((before.st_ino, before.st_size, before.st_mtime_ns, before.st_ctime_ns) ==
                    (after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns)
                    and len(raw) == before.st_size, 'STAGED_PHASE_CHANGED')
            value = validate(json.loads(raw))
            require(raw == canonical(value) and value['operationId'] == self.operation and value['planSha256'] == self.plan, 'STAGED_PHASE_BINDING')
            return value
        finally:
            os.close(fd)

    def save(self, value):
        value = validate(value)
        self.journal.recheck()
        require(self.read() == self.value, 'STAGED_PHASE_CHANGED')
        require(value['operationId'] == self.operation and value['planSha256'] == self.plan, 'STAGED_PHASE_BINDING')
        correlate(value, self.journal.snapshot)
        temporary = '.launch0149-phase-' + secrets.token_hex(16)
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600, dir_fd=self.directory)
        created = True
        try:
            with os.fdopen(fd, 'wb') as stream:
                stream.write(canonical(value)); stream.flush(); os.fsync(stream.fileno())
            self.journal.recheck()
            require(self.read() == self.value, 'STAGED_PHASE_CHANGED')
            os.replace(temporary, self.name, src_dir_fd=self.directory, dst_dir_fd=self.directory)
            created = False
            os.fsync(self.directory)
            self.value = value
            require(self.read() == value, 'STAGED_PHASE_CHANGED')
        finally:
            if created:
                os.unlink(temporary, dir_fd=self.directory)

    def claim(self, expires_at):
        require(self.value is None, 'STAGED_START_ALREADY_CLAIMED')
        self.save(new_record(self.journal.snapshot, self.operation, self.plan, expires_at))

    def advance(self, phase, *, containers=None, promotion_evidence=None):
        require(self.value is not None, 'STAGED_PHASE_MISSING')
        self.save(advance(self.value, self.journal.snapshot, phase, containers=containers, promotion_evidence=promotion_evidence))
