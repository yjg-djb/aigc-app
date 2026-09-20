"""Forward-only stopped runtime state transition under the service owner's lock.

No CLI or service commands. Verified old/new state modules and an observed
snapshot are supplied by the host adapter. guard must bind maintenance lease,
durable select-intent, closed admission, stopped services and review lifetime.
"""
import copy
import os
import secrets

ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
BEFORE = 'ee439bbc2ec17aa0f39e1976fe04a53990172ae8c959f84ce7e940657de98473'
AFTER = 'fc57d69b9117afbd80619aa454311f470c9929302cec76158c0e63bd206ce484'


def require(value):
    if value is not True:
        raise ValueError('SESSION_STATE_TRANSITION_REFUSED')


def stopped(value):
    require(value['status'] == 'stopped' and value['pending'] is None
            and value['resources']['container'] == {} and value['resources']['network'] == {}
            and value['resources']['volume'] == {role: 'ido-mobile-candidate-v1-' + ID + '-' + role
                                                  for role in ('app-db', 'identity-db')})


def transition(older, newer, observed, guard):
    require(os.geteuid() != 0 and os.getuid() == os.geteuid())
    require(older.RUNTIME.TEMPLATE_SHA256 == BEFORE and newer.RUNTIME.TEMPLATE_SHA256 == AFTER)
    require(guard())
    observed = copy.deepcopy(observed)
    require(observed['runtimeTemplateSha256'] in (BEFORE, AFTER))
    selected = older if observed['runtimeTemplateSha256'] == BEFORE else newer
    selected.validate(observed, ID, AUTHORITY)
    journal = selected.Journal(ID, AUTHORITY)
    temporary = None
    created = False
    try:
        previous = journal.snapshot
        require(previous == observed)
        stopped(previous)
        require(guard())
        journal._unchanged()
        if previous['runtimeTemplateSha256'] == AFTER:
            return previous  # Same stopped successor: no revision bump or rewrite.
        target = copy.deepcopy(previous)
        target['runtimeTemplateSha256'] = AFTER
        target['revision'] += 1
        newer.validate(target, ID, AUTHORITY)
        raw = newer.RUNTIME.canonical(target) + b'\n'
        require(len(raw) <= newer.LIMIT)
        journal._unchanged()
        temporary = '.session-transition-' + secrets.token_hex(16)
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC,
                     0o600, dir_fd=journal._parent)
        created = True
        with os.fdopen(fd, 'wb') as stream:
            stream.write(raw)
            os.fchmod(stream.fileno(), 0o600)
            stream.flush()
            os.fsync(stream.fileno())
        require(guard())
        journal._unchanged()
        os.replace(temporary, 'state.json', src_dir_fd=journal._parent, dst_dir_fd=journal._parent)
        temporary = None
        os.fsync(journal._parent)
        # Hold the same owner.lock through readback, avoiding an unlock/relock
        # gap. The old validator cannot read the successor's template binding.
        journal.recheck()
        fd = os.open('state.json', os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK,
                     dir_fd=journal._parent)
        with os.fdopen(fd, 'rb') as stream:
            first = os.fstat(stream.fileno())
            newer.file_metadata(first)
            written = stream.read(newer.LIMIT + 1)
            last = os.fstat(stream.fileno())
            named = os.stat('state.json', dir_fd=journal._parent, follow_symlinks=False)
            require(newer.file_identity(first) == newer.file_identity(last) == newer.file_identity(named))
        require(written == raw)
        require(newer.validate(newer.RUNTIME.decode(written, newer.LIMIT), ID, AUTHORITY) == target)
        require(guard())
        journal.recheck()
        require(newer.file_identity(named) == newer.file_identity(
            os.stat('state.json', dir_fd=journal._parent, follow_symlinks=False)))
        return target
    finally:
        try:
            if temporary is not None and created:
                try:
                    os.unlink(temporary, dir_fd=journal._parent)
                except FileNotFoundError:
                    pass  # Only this call's exclusive temporary name is eligible.
        finally:
            journal.close()
