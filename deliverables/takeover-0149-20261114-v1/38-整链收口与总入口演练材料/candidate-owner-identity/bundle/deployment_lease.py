"""Existing-only original deployment lock; no writer or deployment authority.

Only the authenticated loader may call acquire_verified. Its two callbacks
authenticate code and the original writer's current-record contract, respectively.
The original Progress writer does not retain a history chain. Snapshot hashes
fence change; source/ownership/lock checks and current runtime provenance remain
separate requirements. This module does not claim historical event attestation.
"""
from contextlib import contextmanager
import threading
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys

EXECUTION = '34bcd68236c945dcaa6c181b1d505867'
PRIVATE = Path('/var/lib/ido-ai-deployment-' + EXECUTION)
MANIFEST = '42621ca16cab90f42dffc209cb01f3891f897e74ae89ef5181086d37e8572269'
LIMIT = 4 * 1024 * 1024


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def _unique(pairs):
    value = {}
    for key, item in pairs:
        require(key not in value, 'DEPLOYMENT_LEASE_JSON_DUPLICATE')
        value[key] = item
    return value


def _metadata(value):
    return (value.st_dev, value.st_ino, value.st_mode, value.st_uid,
            value.st_gid, value.st_nlink, value.st_size,
            value.st_mtime_ns, value.st_ctime_ns)


def _directory_identity(value):
    return (value.st_dev, value.st_ino, value.st_mode, value.st_uid, value.st_gid)


class _Lease:
    """Library core, also exercised on isolated real Linux files in tests.

    Paths/scope are constructor arguments for tests, not a command-line API.
    A failed assertion poisons this instance until close, never re-acquires it.
    Progress stays immutable for this component's lifetime. A future writer
    adapter needs its own reviewed durable transition protocol.
    """
    def __init__(self, private, execution, manifest, expected_sha256,
                 verify_sources, authenticate_progress):
        require(sys.platform == 'linux' and os.geteuid() == 0,
                'DEPLOYMENT_LEASE_ROOT_LINUX_REQUIRED')
        require(isinstance(private, Path) and private.is_absolute()
                and '..' not in private.parts, 'DEPLOYMENT_LEASE_PATH')
        require(type(expected_sha256) is str
                and re.fullmatch('[a-f0-9]{64}', expected_sha256) is not None,
                'DEPLOYMENT_LEASE_SNAPSHOT_PIN')
        require(callable(verify_sources) and callable(authenticate_progress),
                'DEPLOYMENT_LEASE_AUTHENTICATOR_REQUIRED')
        self.private, self.execution, self.manifest = private, execution, manifest
        self.expected_sha256 = expected_sha256
        self.verify_sources, self.authenticate_progress = verify_sources, authenticate_progress
        self.pid, self.fd, self.directories = os.getpid(), None, []
        self.poisoned, self.closed = False, False
        self.raw = None
        self._source_scope = None
        try:
            require(verify_sources() is True, 'DEPLOYMENT_LEASE_SOURCE_AUTHENTICATION')
            self._open_directories()
            self.fd = os.open('lock', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC,
                              dir_fd=self.directories[-1][0])
            self.lock_identity = _metadata(os.fstat(self.fd))
            self._lock_metadata()
            import fcntl
            try:
                fcntl.flock(self.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise ValueError('DEPLOYMENT_LEASE_BUSY') from None
            self.raw = self._read_progress()
            require(hashlib.sha256(self.raw).hexdigest() == expected_sha256,
                    'DEPLOYMENT_LEASE_PROGRESS_CHANGED')
            value = json.loads(self.raw, object_pairs_hook=_unique,
                               parse_constant=lambda _: (_ for _ in ()).throw(ValueError('DEPLOYMENT_LEASE_JSON_CONSTANT')))
            require(type(value) is dict and value.get('format') == 'ido-ai-deployment-progress-v1'
                    and value.get('executionId') == execution and value.get('manifestSha256') == manifest
                    and type(value.get('revision')) is int and value['revision'] > 0
                    and value.get('phase') == 'opened', 'DEPLOYMENT_LEASE_PROGRESS_SCOPE')
            # Callback receives immutable bytes and checks the authenticated writer's
            # current-record format. Original Progress has no complete history
            # chain; no callback may claim one from this latest-state file.
            require(authenticate_progress(self.raw) is True, 'DEPLOYMENT_LEASE_PROGRESS_AUTHENTICATION')
            self.revision = value['revision']
            self.assert_held()
        except BaseException:
            self.close()
            raise

    def _open_directories(self):
        fd = os.open('/', os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
        self.directories.append((fd, '/', _directory_identity(os.fstat(fd))))
        self._check_directory(os.fstat(fd), False)
        for index, name in enumerate(self.private.parts[1:]):
            fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC,
                         dir_fd=self.directories[-1][0])
            self.directories.append((fd, name, _directory_identity(os.fstat(fd))))
            self._check_directory(os.fstat(fd), index == len(self.private.parts) - 2)

    @staticmethod
    def _check_directory(meta, private):
        require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == 0
                and not (stat.S_IMODE(meta.st_mode) & 0o022)
                and (not private or stat.S_IMODE(meta.st_mode) == 0o700),
                'DEPLOYMENT_LEASE_DIRECTORY_METADATA')

    def _check_paths(self):
        for index, (fd, name, identity) in enumerate(self.directories):
            opened = os.fstat(fd)
            named = os.stat('/' if index == 0 else name,
                            dir_fd=None if index == 0 else self.directories[index - 1][0],
                            follow_symlinks=False)
            self._check_directory(opened, index == len(self.directories) - 1)
            require(_directory_identity(opened) == _directory_identity(named) == identity,
                    'DEPLOYMENT_LEASE_DIRECTORY_CHANGED')

    def _lock_metadata(self):
        opened = os.fstat(self.fd)
        named = os.stat('lock', dir_fd=self.directories[-1][0], follow_symlinks=False)
        require(stat.S_ISREG(opened.st_mode) and opened.st_uid == 0 and opened.st_nlink == 1
                and stat.S_IMODE(opened.st_mode) == 0o600,
                'DEPLOYMENT_LEASE_LOCK_METADATA')
        require(_metadata(opened) == _metadata(named) == self.lock_identity,
                'DEPLOYMENT_LEASE_LOCK_CHANGED')

    def _read_progress(self):
        fd = os.open('progress.json', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC,
                     dir_fd=self.directories[-1][0])
        try:
            before = os.fstat(fd)
            require(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_nlink == 1
                    and stat.S_IMODE(before.st_mode) == 0o600 and 0 < before.st_size <= LIMIT,
                    'DEPLOYMENT_LEASE_PROGRESS_METADATA')
            chunks, count = [], 0
            while count <= LIMIT:
                block = os.read(fd, min(65536, LIMIT + 1 - count))
                if not block:
                    break
                chunks.append(block)
                count += len(block)
            after = os.fstat(fd)
            named = os.stat('progress.json', dir_fd=self.directories[-1][0], follow_symlinks=False)
            require(count == before.st_size and _metadata(before) == _metadata(after) == _metadata(named),
                    'DEPLOYMENT_LEASE_PROGRESS_CHANGED')
            return b''.join(chunks)
        finally:
            os.close(fd)

    def _scope_bindings(self):
        return (self.fd, self.lock_identity, self.expected_sha256, id(self.raw),
                id(self.verify_sources), id(self.authenticate_progress))

    def _scope_boundary(self, scope):
        require(self._source_scope is scope and scope['pid'] == os.getpid()
                and scope['thread'] == threading.get_ident()
                and scope['bindings'] == self._scope_bindings(),
                'DEPLOYMENT_LEASE_READONLY_SCOPE_CHANGED')

    @contextmanager
    def readonly_sources(self):
        """Fresh source scans around one read-only call; never around dispatch.

        Every nested assertion still checks PID, paths, lock identity and the
        original progress bytes. No success survives this call or an exception.
        """
        scope = self._source_scope
        outer = scope is None
        if outer:
            self.assert_held()
            scope = dict(pid=os.getpid(), thread=threading.get_ident(),
                         bindings=self._scope_bindings())
            self._source_scope = scope
        try:
            self._scope_boundary(scope)
            yield
            self.assert_held()
        except BaseException:
            self.poisoned = True
            raise
        finally:
            if outer:
                self._source_scope = None
                if not self.poisoned:
                    self.assert_held()

    def assert_dispatch_boundary(self):
        if self._source_scope is not None:
            self.poisoned = True
            raise ValueError('DEPLOYMENT_LEASE_DISPATCH_IN_READONLY_SCOPE')

    def assert_held(self):
        try:
            require(not self.closed and not self.poisoned and self.pid == os.getpid(),
                    'DEPLOYMENT_LEASE_NOT_HELD')
            self._check_paths()
            self._lock_metadata()
            # Do not call flock here: after accidental unlock that would silently
            # re-acquire and pretend uninterrupted exclusion. The lock FD is
            # private to this object; independent process exclusion is tested.
            require(self._read_progress() == self.raw, 'DEPLOYMENT_LEASE_PROGRESS_CHANGED')
            if self._source_scope is None:
                require(self.verify_sources() is True, 'DEPLOYMENT_LEASE_SOURCE_AUTHENTICATION')
            else:
                self._scope_boundary(self._source_scope)
            self._check_paths()
            self._lock_metadata()
            require(self._read_progress() == self.raw, 'DEPLOYMENT_LEASE_PROGRESS_CHANGED')
            return True
        except BaseException:
            self.poisoned = True
            raise

    def report(self):
        self.assert_held()
        return dict(format='ido-launch0149-deployment-lease-v1', status='held-immutable-progress',
                    executionId=self.execution, progressSha256=self.expected_sha256,
                    progressRevision=self.revision, originalLockHeld=True,
                    sourceAuthenticationDelegated=True, progressAuthenticationDelegated=True,
                    filesWritten=0, databaseWrites=0, servicesChanged=False,
                    writersQuiescent=False, deploymentReady=False)

    def close(self):
        if self.closed:
            return
        self.closed = True
        # Closing an inherited child descriptor must not explicitly unlock the
        # parent's shared open-file-description lock.
        if self.fd is not None:
            os.close(self.fd)
            self.fd = None
        for fd, _, _ in reversed(self.directories):
            os.close(fd)
        self.directories = []

    def __enter__(self):
        self.assert_held()
        return self

    def __exit__(self, *_):
        self.close()


def acquire_verified(common, verify_sources, authenticate_progress, expected_sha256):
    """Fixed host adapter; callbacks must come from the authenticated loader.

    common.target() enforces the original server/root context. Neither a user
    receipt nor a hash supplied at the CLI grants authority. The full controller
    and writer stop protocol remain unavailable.
    """
    require(callable(verify_sources) and verify_sources() is True,
            'DEPLOYMENT_LEASE_SOURCE_AUTHENTICATION')
    require(common.ID == EXECUTION and common.PRIVATE == PRIVATE,
            'DEPLOYMENT_LEASE_HOST_SCOPE')
    common.target()
    return _Lease(PRIVATE, EXECUTION, MANIFEST, expected_sha256,
                  verify_sources, authenticate_progress)


if __name__ == '__main__':
    raise SystemExit('DEPLOYMENT_LEASE_CONTROLLER_NOT_IMPLEMENTED')
