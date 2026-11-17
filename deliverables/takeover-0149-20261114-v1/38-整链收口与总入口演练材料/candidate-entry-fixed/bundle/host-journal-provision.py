"""First-install-only journal credential provisioning for the fixed Linux host.

No coverage, key export/readback, database access, service action or subprocess.
Any existing deployment directory refuses; partial creation is never rolled back.
"""
import base64
import ctypes
import hashlib
import hmac
import json
import os
import socket
import stat
import sys
from pathlib import Path

ID = '34bcd68236c945dcaa6c181b1d505867'
HOST = 'ido-staging-app-01'
SCOPE = hashlib.sha256(('ido-account-deletion-recovery-v1:' + ID).encode('ascii')).hexdigest()
KEY_TOP = Path('/etc/ido-account-deletion')
JOURNAL_TOP = Path('/var/lib/ido-account-deletion')
KEY = KEY_TOP / ID / 'key'
JOURNAL = JOURNAL_TOP / ID / 'journal'
UID = GID = 1000
CODES = frozenset(('EXPLICIT_PROVISION_REQUIRED', 'FIXED_ROOT_LINUX_HOST_REQUIRED',
                   'PROCESS_PROTECTION_FAILED', 'DIRECTORY_METADATA_REFUSED',
                   'DIRECTORY_BINDING_CHANGED', 'EXISTING_DEPLOYMENT_REQUIRES_READONLY_REVIEW',
                   'EXCLUSIVE_CREATE_REFUSED', 'KEY_CREATION_REFUSED', 'KEY_ENCODING_REFUSED',
                   'KEY_WRITE_REFUSED', 'KEY_METADATA_REFUSED', 'JOURNAL_NOT_EMPTY',
                   'PROVISION_FAILED', 'PARTIAL_PROVISION_REQUIRES_READONLY_REVIEW'))
DIR_FLAGS = os.O_RDONLY | getattr(os, 'O_DIRECTORY', 0) | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_CLOEXEC', 0)


class Refused(ValueError):
    pass


def require(ok, code):
    if ok is not True:
        raise Refused(code)


def identity(value):
    # Directory timestamps/link counts legitimately change when we create children.
    return (value.st_dev, value.st_ino, value.st_mode, value.st_uid, value.st_gid)


def file_identity(value):
    return (*identity(value), value.st_nlink, value.st_size, value.st_mtime_ns, value.st_ctime_ns)


def harden():
    require(sys.platform == 'linux' and os.geteuid() == 0 and os.getegid() == 0
            and socket.gethostname().split('.')[0] == HOST, 'FIXED_ROOT_LINUX_HOST_REQUIRED')
    try:
        import resource
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        libc = ctypes.CDLL(None, use_errno=True)
        require(libc.prctl(4, 0, 0, 0, 0) == 0 and libc.prctl(3, 0, 0, 0, 0) == 0
                and resource.getrlimit(resource.RLIMIT_CORE) == (0, 0), 'PROCESS_PROTECTION_FAILED')
    except Refused:
        raise
    except Exception:
        raise Refused('PROCESS_PROTECTION_FAILED') from None


class Directories:
    """Hold all ancestor descriptors and recheck path/descriptor identities."""
    def __init__(self):
        self.fds, self.entries = [], []

    def own(self, fd):
        self.fds.append(fd)
        return fd

    def register(self, fd, parent, name, *, owner=0, mode=None):
        value = os.fstat(fd)
        require(stat.S_ISDIR(value.st_mode) and value.st_uid == owner
                and not value.st_mode & 0o022
                and (mode is None or stat.S_IMODE(value.st_mode) == mode)
                and (mode is None or value.st_gid == (GID if owner == UID else 0)),
                'DIRECTORY_METADATA_REFUSED')
        expected = identity(value)
        require(identity(os.stat(name, dir_fd=parent, follow_symlinks=False)) == expected,
                'DIRECTORY_BINDING_CHANGED')
        self.entries.append((fd, parent, name, expected))
        return fd

    def open(self, parent, name):
        fd = self.own(os.open(name, DIR_FLAGS, dir_fd=parent))
        return self.register(fd, parent, name)

    def check(self):
        for fd, parent, name, expected in self.entries:
            require(identity(os.fstat(fd)) == expected
                    and identity(os.stat(name, dir_fd=parent, follow_symlinks=False)) == expected,
                    'DIRECTORY_BINDING_CHANGED')

    def close(self):
        for fd in reversed(self.fds):
            os.close(fd)
        self.fds.clear()
        self.entries.clear()


class Provision:
    def __init__(self):
        self.directories = Directories()
        self.created = []

    def absent(self, parent, name):
        self.directories.check()
        try:
            os.stat(name, dir_fd=parent, follow_symlinks=False)
        except FileNotFoundError:
            return
        raise Refused('EXISTING_DEPLOYMENT_REQUIRES_READONLY_REVIEW')

    def top(self, parent):
        self.directories.check()
        try:
            return self.directories.open(parent, 'ido-account-deletion')
        except FileNotFoundError:
            return None

    def mkdir(self, parent, name, path, *, journal=False):
        self.directories.check()
        try:
            os.mkdir(name, 0o700, dir_fd=parent)
        except FileExistsError:
            raise Refused('EXCLUSIVE_CREATE_REFUSED') from None
        self.created.append(str(path))
        fd = self.directories.own(os.open(name, DIR_FLAGS, dir_fd=parent))
        value = os.fstat(fd)
        require(stat.S_ISDIR(value.st_mode) and value.st_uid == 0
                and stat.S_IMODE(value.st_mode) == 0o700, 'DIRECTORY_METADATA_REFUSED')
        self.directories.check()
        # Newly owned objects only; never repair/chown an existing path.
        os.fchown(fd, UID if journal else 0, GID if journal else 0)
        self.directories.register(fd, parent, name, owner=UID if journal else 0, mode=0o700)
        os.fsync(fd)
        os.fsync(parent)
        self.directories.check()
        return fd

    def create_key(self, parent):
        self.directories.check()
        raw, encoded, decoded = bytearray(), bytearray(), bytearray()
        fd = None
        try:
            raw.extend(os.urandom(32))
            encoded.extend(base64.b64encode(raw))
            decoded.extend(base64.b64decode(encoded, validate=True))
            require(len(raw) == len(decoded) == 32 and len(encoded) == 44
                    and hmac.compare_digest(raw, decoded) and base64.b64encode(decoded) == encoded
                    and all(value < 128 for value in encoded), 'KEY_ENCODING_REFUSED')
            self.directories.check()
            try:
                fd = os.open('key', os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW
                             | os.O_NONBLOCK | os.O_CLOEXEC, 0o600, dir_fd=parent)
            except FileExistsError:
                raise Refused('EXCLUSIVE_CREATE_REFUSED') from None
            self.created.append(str(KEY))
            value = os.fstat(fd)
            require(stat.S_ISREG(value.st_mode) and value.st_uid == 0 and value.st_nlink == 1
                    and value.st_size == 0 and stat.S_IMODE(value.st_mode) == 0o600, 'KEY_CREATION_REFUSED')
            self.directories.check()
            offset = 0
            while offset < len(encoded):
                size = os.write(fd, memoryview(encoded)[offset:])
                require(type(size) is int and 0 < size <= len(encoded) - offset, 'KEY_WRITE_REFUSED')
                offset += size
            os.fchmod(fd, 0o400)
            os.fchown(fd, UID, GID)
            os.fsync(fd)
            os.fsync(parent)
            value = os.fstat(fd)
            require(stat.S_ISREG(value.st_mode) and value.st_uid == UID and value.st_gid == GID
                    and value.st_nlink == 1 and value.st_size == 44 and stat.S_IMODE(value.st_mode) == 0o400,
                    'KEY_METADATA_REFUSED')
            require(file_identity(value) == file_identity(os.stat('key', dir_fd=parent, follow_symlinks=False)),
                    'KEY_METADATA_REFUSED')
            self.directories.check()
        finally:
            for material in (raw, encoded, decoded):
                material[:] = b'\0' * len(material)
            if fd is not None:
                os.close(fd)

    def run(self):
        harden()
        previous_umask = os.umask(0o077)
        try:
            guard = self.directories
            root = guard.open(None, '/')
            etc = guard.open(root, 'etc')
            var = guard.open(root, 'var')
            lib = guard.open(var, 'lib')
            # Finish both read-only inspections before the first mutation.
            key_top, journal_top = self.top(etc), self.top(lib)
            for top in (key_top, journal_top):
                if top is not None:
                    self.absent(top, ID)
            guard.check()
            if key_top is None:
                key_top = self.mkdir(etc, 'ido-account-deletion', KEY_TOP)
            if journal_top is None:
                journal_top = self.mkdir(lib, 'ido-account-deletion', JOURNAL_TOP)
            self.absent(key_top, ID)
            self.absent(journal_top, ID)
            # First deployment-specific directory is the exclusive claim. Any
            # incomplete attempt from here is rejected by a subsequent run.
            key_parent = self.mkdir(key_top, ID, KEY.parent)
            journal_parent = self.mkdir(journal_top, ID, JOURNAL.parent)
            journal = self.mkdir(journal_parent, 'journal', JOURNAL, journal=True)
            require(os.listdir(journal) == [], 'JOURNAL_NOT_EMPTY')
            self.create_key(key_parent)
            require(os.listdir(journal) == [], 'JOURNAL_NOT_EMPTY')
            guard.check()
            return dict(status='host-journal-provisioned-not-enabled', deploymentId=ID, hostname=HOST, scope=SCOPE,
                        journal=dict(path=str(JOURNAL), uid=UID, gid=GID, mode='0700', empty=True),
                        credential=dict(path=str(KEY), uid=UID, gid=GID, mode='0400', bytes=44, links=1),
                        createdPaths=list(self.created), keyIncluded=False, keyHashIncluded=False,
                        credentialReadBack=False, coverageInitialized=False, writerQuiescenceVerified=False,
                        baselineBackupVerified=False, offHostKeyRecoveryTested=False, servicesChanged=False,
                        databaseWrites=0, deploymentReady=False)
        finally:
            self.directories.close()
            os.umask(previous_umask)


def execute(arguments):
    work = Provision()
    try:
        require(arguments == ['provision'], 'EXPLICIT_PROVISION_REQUIRED')
        return 0, work.run()
    except BaseException as error:
        code = str(error) if type(error) is Refused and str(error) in CODES else 'PROVISION_FAILED'
        if work.created:
            code = 'PARTIAL_PROVISION_REQUIRES_READONLY_REVIEW'
        return 1, dict(status='host-journal-provision-refused', code=code,
                       partialStateMayRemain=bool(work.created), automaticRetryAllowed=False,
                       keyIncluded=False, keyHashIncluded=False, coverageInitialized=False,
                       offHostKeyRecoveryTested=False, deploymentReady=False)


if __name__ == '__main__':
    code, report = execute(sys.argv[1:])
    print(json.dumps(report, sort_keys=True), file=sys.stdout if code == 0 else sys.stderr)
    sys.exit(code)
