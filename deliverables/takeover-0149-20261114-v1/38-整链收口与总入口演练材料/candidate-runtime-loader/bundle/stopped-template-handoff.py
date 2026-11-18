"""One stopped-state template handoff under the existing nonroot Journal lock.

RuntimeInputs and the mandatory guard come from the trusted sealed controller.
An intent describes a transition; its JSON is never authorization. No Docker,
credential intake, prepare, start, automatic retry or standalone activation.
"""
import copy
import hashlib
import json
import os
import secrets
import stat
import sys
import uuid

FORMAT = 'ido-launch0149-stopped-handoff-intent-v1'
PLAN = 'runtime/staged-plan.json'
ROLES = ('app-db', 'identity-db')
LIMIT = 16384


class Refused(ValueError):
    pass


def require(ok, code):
    if ok is not True: raise Refused(code)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('ascii')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def read_locked(journal, state_module):
    """Independent of the old cached state, but never independent of its lock."""
    journal.recheck()
    fd = os.open('state.json', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=journal._parent)
    try:
        before = os.fstat(fd); state_module.file_metadata(before)
        with os.fdopen(fd, 'rb', closefd=False) as stream: raw = stream.read(LIMIT + 1)
        after = os.fstat(fd)
        named = os.stat('state.json', dir_fd=journal._parent, follow_symlinks=False)
        require(state_module.file_identity(before) == state_module.file_identity(after) == state_module.file_identity(named)
                and len(raw) == before.st_size, 'HANDOFF_STATE_CHANGED_DURING_READ')
        journal.recheck()
        return raw, after
    finally:
        os.close(fd)


def stopped(value, volumes):
    require(value['status'] == 'stopped' and value['pending'] is None
        and value['resources']['container'] == {} and value['resources']['network'] == {}
        and value['resources']['volume'] == volumes, 'HANDOFF_NOT_STOPPED_WITH_ORIGINAL_VOLUMES')


def bindings(older, newer, identifier, authority):
    """A verified caller owns the authenticity of both RuntimeInputs pins."""
    require(type(older) is type(newer) and type(older).__name__ == 'RuntimeInputs', 'HANDOFF_RUNTIME_INPUTS')
    older.recheck(); newer.recheck()
    old, new = older.modules['linux-state'], newer.modules['linux-state']
    old.RUNTIME.identifier(identifier); new.RUNTIME.identifier(identifier)
    old.RUNTIME.digest(authority); new.RUNTIME.digest(authority)
    require(old.RUNTIME.TEMPLATE_SHA256 == older.pins['template']
        and new.RUNTIME.TEMPLATE_SHA256 == newer.pins['template']
        and older.pins['template'] != newer.pins['template']
        and str(older.root) != str(newer.root), 'HANDOFF_TEMPLATE_BINDING')
    before = old.RUNTIME.render_template(identifier, authority)
    after = new.RUNTIME.render_template(identifier, authority)
    require(set(before['volumes']) == set(ROLES) and after['volumes'] == before['volumes'], 'HANDOFF_VOLUME_DEFINITIONS_CHANGED')
    volumes = {role: before['volumes'][role]['name'] for role in ROLES}
    require(volumes == {role: old.name(identifier, role) for role in ROLES}, 'HANDOFF_VOLUME_NAMES')
    plan = new.RUNTIME.decode(newer.files[PLAN], LIMIT)
    require(plan['format'] == 'ido-launch0149-staged-plan-v1' and plan['executionId'] == identifier
        and plan['authoritySha256'] == authority and plan['runtimeDirectory'] == str(newer.root)
        and plan['runtimeTemplateSha256'] == newer.pins['template']
        and plan['baselineManifestSha256'] == older.pins['manifest']
        and plan['baselineTemplateSha256'] == older.pins['template'], 'HANDOFF_STAGED_PLAN_BINDING')
    operation = plan['operationId']
    require(type(operation) is str and str(uuid.UUID(operation)) == operation, 'HANDOFF_OPERATION')
    binding = dict(executionId=identifier, authoritySha256=authority, operationId=operation,
        before=dict(directory=str(older.root), **older.pins), after=dict(directory=str(newer.root), **newer.pins),
        persistentVolumes=volumes, volumeDefinitionsSha256=sha(canonical(before['volumes'])))
    return old, new, binding


def require_journal(journal, old, new, identifier, authority):
    require(type(journal) in (old.Journal, new.Journal) and journal.id == identifier
            and journal.pin == authority and journal._lock is not None, 'HANDOFF_EXISTING_JOURNAL_REQUIRED')
    require(sys.platform == 'linux' and os.geteuid() != 0 and os.getuid() == os.geteuid(), 'HANDOFF_NONROOT_LINUX_REQUIRED')
    journal.recheck()


def make_intent(older, newer, journal):
    """Read-only intent builder. The controller must durably seal/authorize it."""
    old, new, binding = bindings(older, newer, journal.id, journal.pin)
    require_journal(journal, old, new, journal.id, journal.pin)
    require(type(journal) is old.Journal, 'HANDOFF_OLD_JOURNAL_REQUIRED')
    value = old.validate(journal.snapshot, journal.id, journal.pin)
    stopped(value, binding['persistentVolumes'])
    require(value['revision'] < 2147483647, 'HANDOFF_REVISION_EXHAUSTED')
    raw, _ = read_locked(journal, old)
    require(raw == old.RUNTIME.canonical(value) + b'\n', 'HANDOFF_NONCANONICAL_STATE')
    return dict(format=FORMAT, binding=binding, fromState=value, fromStateSha256=sha(raw))


def validate_intent(older, newer, journal, intent):
    require(type(intent) is dict and set(intent) == {'format', 'binding', 'fromState', 'fromStateSha256'}
            and intent['format'] == FORMAT and len(canonical(intent)) <= LIMIT, 'HANDOFF_INTENT_SCHEMA')
    old, new, binding = bindings(older, newer, journal.id, journal.pin)
    require_journal(journal, old, new, journal.id, journal.pin)
    require(intent['binding'] == binding, 'HANDOFF_INTENT_BINDING')
    before = old.validate(intent['fromState'], journal.id, journal.pin)
    stopped(before, binding['persistentVolumes'])
    require(before['revision'] < 2147483647, 'HANDOFF_REVISION_EXHAUSTED')
    before_raw = old.RUNTIME.canonical(before) + b'\n'
    require(sha(before_raw) == intent['fromStateSha256'], 'HANDOFF_INTENT_STATE_HASH')
    after = copy.deepcopy(before)
    after.update(runtimeTemplateSha256=new.RUNTIME.TEMPLATE_SHA256, revision=before['revision'] + 1)
    new.validate(after, journal.id, journal.pin)
    return old, new, before_raw, new.RUNTIME.canonical(after) + b'\n'


def target_phase_absent(journal, operation):
    name = 'launch0149-phase-' + operation + '.json'
    try: os.stat(name, dir_fd=journal._parent, follow_symlinks=False)
    except FileNotFoundError: return
    raise Refused('HANDOFF_TARGET_OPERATION_PHASE_EXISTS')


def observe_locked(journal, old, new, before_raw, after_raw):
    """Classify bytes under this lock, including after its cached view is poisoned."""
    try:
        raw, metadata = read_locked(journal, old)
        if raw == before_raw:
            old.validate(old.RUNTIME.decode(raw, LIMIT), journal.id, journal.pin)
            return 'before', metadata
        if raw == after_raw:
            new.validate(new.RUNTIME.decode(raw, LIMIT), journal.id, journal.pin)
            return 'after', metadata
        return 'different', metadata
    except Exception:
        return 'unreadable', None


def report(intent):
    return dict(format='ido-launch0149-stopped-handoff-result-v1', status='handoff-refused',
        operationId=intent['binding']['operationId'], intentSha256=sha(canonical(intent)),
        diskState='unobserved', sameOwnerLockHeld=True, sameLockReadbackConfirmed=False,
        replacementAttempted=False, replacementAcknowledged=False, stateWritePerformed=False,
        fileFsyncAcknowledged=False, directoryFsyncAcknowledged=False, durabilityAcknowledged=False,
        outcomeUnknown=False, postWriteGuardVerified=False, temporaryCleanupConfirmed=True,
        oldJournalPoisoned=False, ownerLockReleased=False, errors=[],
        nextAction='trusted-controller-classification-required', automaticRetry=False,
        credentialsRead=False, servicesStarted=False, databaseWrites=0, databaseVolumesChanged=False,
        externalControlImplemented=False, writerQuiescenceVerified=False, activationAllowed=False,
        systemdIntegrationVerified=False, deploymentReady=False)


def apply(older, newer, journal, intent, *, guard):
    """Apply once or observe the exact successor, keeping the caller's owner lock.

    guard(stage, public_context) must prove authenticated source/selection,
    durable intent, root deployment lease, closed admission and stopped writers.
    It is a trusted callable, never a JSON authorization value.
    """
    require(callable(guard), 'HANDOFF_TRUSTED_GUARD_REQUIRED')
    intent = copy.deepcopy(intent)
    old, new, before_raw, after_raw = validate_intent(older, newer, journal, intent)
    result = report(intent)
    context = dict(intent=copy.deepcopy(intent), intentSha256=result['intentSha256'])
    temporary, handle, created, mutation_started = None, None, False, False

    def guarded(stage):
        try: accepted = guard(stage, copy.deepcopy(context))
        except Exception: raise Refused('HANDOFF_TRUSTED_GUARD_REFUSED') from None
        require(accepted is True, 'HANDOFF_TRUSTED_GUARD_REFUSED')

    try:
        guarded('before-observation')
        target_phase_absent(journal, intent['binding']['operationId'])
        observed, _ = observe_locked(journal, old, new, before_raw, after_raw)
        require(observed in ('before', 'after'), 'HANDOFF_EXPECTED_STATE_CHANGED')
        if observed == 'after':
            require(type(journal) is new.Journal, 'HANDOFF_NEW_JOURNAL_REQUIRED_FOR_SUCCESSOR')
            require(new.RUNTIME.canonical(journal.snapshot) + b'\n' == after_raw, 'HANDOFF_SUCCESSOR_CHANGED')
            guarded('after-observation')
            journal._unchanged()
            observed, _ = observe_locked(journal, old, new, before_raw, after_raw)
            require(observed == 'after', 'HANDOFF_SUCCESSOR_CHANGED')
            target_phase_absent(journal, intent['binding']['operationId'])
            result.update(status='handoff-after-observed', diskState='after', sameLockReadbackConfirmed=True,
                          nextAction='no-replay-review-prior-durability-and-controller-evidence')
            return result
        require(type(journal) is old.Journal, 'HANDOFF_OLD_JOURNAL_REQUIRED')
        require(old.RUNTIME.canonical(journal.snapshot) + b'\n' == before_raw, 'HANDOFF_EXPECTED_STATE_CHANGED')
        guarded('before-write')
        journal._unchanged()
        target_phase_absent(journal, intent['binding']['operationId'])
        temporary = '.launch0149-handoff-' + intent['binding']['operationId'] + '-' + secrets.token_hex(16)
        handle = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC,
                         0o600, dir_fd=journal._parent)
        created, mutation_started = True, True
        created_metadata = os.fstat(handle)
        require(stat.S_ISREG(created_metadata.st_mode) and created_metadata.st_uid == os.geteuid()
                and stat.S_IMODE(created_metadata.st_mode) == 0o600 and created_metadata.st_nlink == 1
                and created_metadata.st_size == 0, 'HANDOFF_TEMPORARY_METADATA')
        offset = 0
        while offset < len(after_raw):
            count = os.write(handle, after_raw[offset:]); require(count > 0, 'HANDOFF_WRITE_FAILED'); offset += count
        old.file_metadata(os.fstat(handle))
        os.fsync(handle); result['fileFsyncAcknowledged'] = True
        guarded('before-replace')
        older.recheck(); newer.recheck()
        journal._unchanged()
        target_phase_absent(journal, intent['binding']['operationId'])
        require(old.file_identity(os.fstat(handle)) == old.file_identity(os.stat(temporary, dir_fd=journal._parent, follow_symlinks=False)),
                'HANDOFF_TEMPORARY_CHANGED')
        result['replacementAttempted'] = True
        os.replace(temporary, 'state.json', src_dir_fd=journal._parent, dst_dir_fd=journal._parent)
        temporary = None
        result.update(replacementAcknowledged=True, stateWritePerformed=True)
        os.fsync(journal._parent); result['directoryFsyncAcknowledged'] = True
        observed, metadata = observe_locked(journal, old, new, before_raw, after_raw)
        require(observed == 'after' and new.file_identity(metadata) == new.file_identity(os.fstat(handle)), 'HANDOFF_READBACK_FAILED')
        result.update(diskState='after', sameLockReadbackConfirmed=True, durabilityAcknowledged=True)
        guarded('after-write')
        observed, metadata = observe_locked(journal, old, new, before_raw, after_raw)
        require(observed == 'after' and new.file_identity(metadata) == new.file_identity(os.fstat(handle)), 'HANDOFF_FINAL_READBACK_FAILED')
        target_phase_absent(journal, intent['binding']['operationId'])
        result.update(status='handoff-applied', postWriteGuardVerified=True, nextAction='close-old-journal-and-open-new-journal-under-controller')
    except Exception as error:
        result['errors'].append(str(error) if type(error) is Refused else 'HANDOFF_OPERATION_FAILED')
        observed, _ = observe_locked(journal, old, new, before_raw, after_raw)
        result.update(diskState=observed, sameLockReadbackConfirmed=observed in ('before', 'after'),
                      stateWritePerformed=result['replacementAcknowledged'] or (result['replacementAttempted'] and observed == 'after'),
                      outcomeUnknown=result['replacementAttempted'] and (not result['durabilityAcknowledged'] or observed not in ('before', 'after')))
        result['status'] = 'handoff-outcome-unknown' if result['outcomeUnknown'] else 'handoff-refused'
    finally:
        # Any attempted state transition invalidates this old cached handle.
        # recheck/read_locked still work under its lock; snapshot/save must not.
        if mutation_started:
            journal._poisoned = True
            result['oldJournalPoisoned'] = True
        if created and temporary is not None:
            try:
                try: named = os.stat(temporary, dir_fd=journal._parent, follow_symlinks=False)
                except FileNotFoundError: named = None
                if named is not None:
                    require(old.file_identity(named) == old.file_identity(os.fstat(handle)), 'HANDOFF_TEMPORARY_CLEANUP_IDENTITY')
                    os.unlink(temporary, dir_fd=journal._parent)
            except Exception:
                result['temporaryCleanupConfirmed'] = False
                result['errors'].append('HANDOFF_TEMPORARY_CLEANUP_UNCONFIRMED')
                result['status'] = 'handoff-refused'
        if handle is not None:
            try: os.close(handle)
            except Exception:
                result['errors'].append('HANDOFF_FD_CLOSE_UNCONFIRMED')
                result['status'] = 'handoff-refused'
        # Cleanup cannot downgrade an uncertain replacement into an ordinary
        # refusal. Both the original outcome and cleanup evidence are retained.
        if result['outcomeUnknown']:
            result['status'] = 'handoff-outcome-unknown'
    return result


if __name__ == '__main__':
    print(json.dumps(dict(status='handoff-entry-refused', code='HANDOFF_EXTERNAL_CONTROLLER_NOT_IMPLEMENTED',
        stateWritten=False, servicesStarted=False, databaseWrites=0, deploymentReady=False)))
    sys.exit(1)
