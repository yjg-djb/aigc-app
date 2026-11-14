"""Single-owner Linux lock and bounded public write-ahead state. No Docker or secrets."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import secrets
import stat
import sys

SPEC = importlib.util.spec_from_file_location("ido_state_runtime", Path(__file__).with_name("linux-runtime.py"))
RUNTIME = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUNTIME)
PARTS = ("var", "lib", "ido-mobile-candidate-v1")
LIMIT = 16384
FORMAT = "ido-linux-supervisor-state-v1"
ROLES = {"container": ("edge", "api", "agent", "identity", "app-db", "identity-db"),
         "network": ("edge", "backend", "app-data", "identity-data", "ai-egress"), "volume": ("app-db", "identity-db")}
STATUSES = ("prepared", "starting", "ready", "stopped", "recovery-required")


class StateError(Exception):
    """Only constant codes; state contains public identities, never private material."""


def require(value, code="STATE_SCHEMA_INVALID"):
    if not value:
        raise StateError(code)


def name(identifier, role):
    return RUNTIME.PROJECT + "-" + identifier + "-" + role


def resource(kind, role, value, identifier):
    require(kind in ROLES and role in ROLES[kind])
    if kind == "volume":
        require(value == name(identifier, role))
    else:
        RUNTIME.digest(value)


def validate(value, identifier, pin):
    RUNTIME.identifier(identifier); RUNTIME.digest(pin)
    try:
        require(isinstance(value, dict) and set(value) == {
            "format", "executionId", "authoritySha256", "runtimeTemplateSha256", "revision", "status", "resources", "pending"})
        require(value["format"] == FORMAT and value["executionId"] == identifier and value["authoritySha256"] == pin
                and value["runtimeTemplateSha256"] == RUNTIME.TEMPLATE_SHA256, "STATE_BINDING_MISMATCH")
        require(type(value["revision"]) is int and 1 <= value["revision"] <= 2147483647)
        require(value["status"] in STATUSES)
        rows = value["resources"]
        require(isinstance(rows, dict) and set(rows) == set(ROLES))
        for kind, roles in ROLES.items():
            require(isinstance(rows[kind], dict) and set(rows[kind]).issubset(roles))
            for role, item in rows[kind].items(): resource(kind, role, item, identifier)
            require(len(set(rows[kind].values())) == len(rows[kind]))
        pending = value["pending"]
        if pending is not None:
            require(isinstance(pending, dict) and set(pending) == {"kind", "role"})
            require(pending["kind"] in ROLES and pending["role"] in ROLES[pending["kind"]])
            require(pending["role"] not in rows[pending["kind"]] and value["status"] in ("starting", "recovery-required"))
        if value["status"] in ("prepared", "stopped"):
            require(not rows["container"] and not rows["network"] and pending is None)
        if value["status"] == "ready":
            require(pending is None and all(set(rows[kind]) == set(roles) for kind, roles in ROLES.items()))
        require(len(RUNTIME.canonical(value)) <= LIMIT)
        return copy.deepcopy(value)
    except StateError:
        raise
    except (KeyError, TypeError, ValueError, RUNTIME.RuntimePlanError):
        raise StateError("STATE_SCHEMA_INVALID") from None


def inode(item):
    return (item.st_dev, item.st_ino, item.st_mode, item.st_uid, item.st_gid)


def file_identity(item):
    return (*inode(item), item.st_nlink, item.st_size, item.st_mtime_ns, item.st_ctime_ns)


def directory(item, final=False):
    require(stat.S_ISDIR(item.st_mode) and item.st_uid in (0, os.geteuid())
            and not stat.S_IMODE(item.st_mode) & 0o022, "STATE_DIRECTORY_UNSAFE")
    if final:
        require(item.st_uid == os.geteuid() and stat.S_IMODE(item.st_mode) == 0o700, "STATE_DIRECTORY_UNSAFE")


def file_metadata(item, lock=False):
    require(stat.S_ISREG(item.st_mode) and item.st_uid == os.geteuid() and stat.S_IMODE(item.st_mode) == 0o600
            and item.st_nlink == 1 and (item.st_size == 0 if lock else 1 <= item.st_size <= LIMIT), "STATE_FILE_UNSAFE")


class Journal:
    """Directory must be provisioned by the service manager. Lock is never unlinked.

    Locks are advisory; the service account and host administrator remain trusted.
    Atomic replace plus file/directory fsync acknowledges writes, not physical-media
    survival or recovery from a lost filesystem. A failed write poisons this handle.
    """
    def __init__(self, identifier, pin):
        RUNTIME.identifier(identifier); RUNTIME.digest(pin)
        require(sys.platform == "linux", "STATE_LINUX_REQUIRED")
        self.id, self.pin = identifier, pin
        self._directories, self._lock, self._state = [], None, None
        self._snapshot, self._poisoned, self._closed = None, False, False
        try:
            import fcntl
            flags = os.O_RDONLY | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_DIRECTORY
            parent = os.open("/", flags)
            self._directories.append((parent, ".", parent, inode(os.fstat(parent))))
            directory(os.fstat(parent))
            for index, component in enumerate(PARTS):
                handle = os.open(component, flags, dir_fd=parent)
                self._directories.append((parent, component, handle, inode(os.fstat(handle))))
                directory(os.fstat(handle), final=index == len(PARTS)-1)
                parent = handle
            self._parent = parent
            # O_NONBLOCK prevents a substituted FIFO from blocking before fstat.
            self._lock = os.open("owner.lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK, 0o600, dir_fd=parent)
            file_metadata(os.fstat(self._lock), lock=True)
            try: fcntl.flock(self._lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError: raise StateError("STATE_OWNER_BUSY") from None
            self._lock_inode = inode(os.fstat(self._lock))
            self.recheck()
            self._state = self._read()
        except BaseException as error:
            self.close()
            if isinstance(error, StateError): raise
            if isinstance(error, (OSError, ValueError)): raise StateError("STATE_OPEN_FAILED") from None
            raise

    def recheck(self):
        require(not self._closed, "STATE_HANDLE_UNAVAILABLE")
        try:
            for index, (parent, component, handle, expected) in enumerate(self._directories):
                current = os.fstat(handle); entry = os.stat(component, dir_fd=parent, follow_symlinks=False)
                directory(current, final=index == len(self._directories)-1)
                require(inode(current) == expected and inode(entry) == expected, "STATE_DIRECTORY_CHANGED")
            current = os.fstat(self._lock); entry = os.stat("owner.lock", dir_fd=self._parent, follow_symlinks=False)
            file_metadata(current, lock=True); file_metadata(entry, lock=True)
            require(inode(current) == self._lock_inode and inode(entry) == self._lock_inode, "STATE_LOCK_CHANGED")
        except StateError:
            raise
        except OSError:
            raise StateError("STATE_RECHECK_FAILED") from None

    def _read(self):
        handle = None
        try:
            try: handle = os.open("state.json", os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK, dir_fd=self._parent)
            except FileNotFoundError:
                self._snapshot = None
                return None
            before = os.fstat(handle); file_metadata(before)
            raw = bytearray()
            while len(raw) <= LIMIT:
                block = os.read(handle, min(4096, LIMIT + 1 - len(raw)))
                if not block: break
                raw.extend(block)
            after = os.fstat(handle); entry = os.stat("state.json", dir_fd=self._parent, follow_symlinks=False)
            require(file_identity(before) == file_identity(after) == file_identity(entry) and len(raw) == before.st_size,
                    "STATE_CHANGED_DURING_READ")
            value = validate(RUNTIME.decode(raw, LIMIT), self.id, self.pin)
            self._snapshot = file_identity(after)
            return value
        except StateError:
            raise
        except (OSError, RUNTIME.RuntimePlanError):
            raise StateError("STATE_READ_FAILED") from None
        finally:
            if handle is not None: os.close(handle)

    def _unchanged(self):
        require(not self._poisoned, "STATE_HANDLE_UNAVAILABLE")
        self.recheck()
        try: current = os.stat("state.json", dir_fd=self._parent, follow_symlinks=False)
        except FileNotFoundError:
            require(self._snapshot is None, "STATE_FILE_REPLACED")
            return
        file_metadata(current)
        require(file_identity(current) == self._snapshot, "STATE_FILE_REPLACED")

    @property
    def snapshot(self):
        self._unchanged()
        return copy.deepcopy(self._state)

    def _save(self, value):
        value = validate(value, self.id, self.pin)
        temporary, handle, created = None, None, False
        try:
            self._unchanged()
            raw = RUNTIME.canonical(value) + b"\n"
            require(len(raw) <= LIMIT)
            temporary = ".state-" + secrets.token_hex(16) + ".tmp"
            handle = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600, dir_fd=self._parent)
            created = True
            offset = 0
            while offset < len(raw):
                count = os.write(handle, raw[offset:]); require(count > 0, "STATE_WRITE_FAILED"); offset += count
            file_metadata(os.fstat(handle))
            os.fsync(handle)
            self._unchanged()
            os.replace(temporary, "state.json", src_dir_fd=self._parent, dst_dir_fd=self._parent)
            temporary = None
            os.fsync(self._parent)
            after = os.fstat(handle); entry = os.stat("state.json", dir_fd=self._parent, follow_symlinks=False)
            file_metadata(after)
            require(file_identity(after) == file_identity(entry), "STATE_FILE_REPLACED")
            self._snapshot, self._state = file_identity(after), value
        except BaseException as error:
            self._poisoned = True
            if isinstance(error, StateError): raise
            if isinstance(error, OSError): raise StateError("STATE_WRITE_FAILED") from None
            raise
        finally:
            if handle is not None: os.close(handle)
            if temporary is not None and created:
                # Only this call's exact O_EXCL name, never a directory scan.
                try: os.unlink(temporary, dir_fd=self._parent)
                except FileNotFoundError: pass

    def prepare(self):
        require(self.snapshot is None, "STATE_ALREADY_EXISTS")
        self._save({"format": FORMAT, "executionId": self.id, "authoritySha256": self.pin,
            "runtimeTemplateSha256": RUNTIME.TEMPLATE_SHA256, "revision": 1, "status": "prepared",
            "resources": {kind: {} for kind in ROLES}, "pending": None})
        return self.snapshot

    def _change(self):
        value = self.snapshot
        require(value is not None, "STATE_NOT_PREPARED")
        value["revision"] += 1
        return value

    def status(self, status):
        value = self._change(); value["status"] = status; self._save(value)

    def begin(self, kind, role):
        require(kind in ROLES and role in ROLES[kind])
        value = self._change()
        require(value["pending"] is None and role not in value["resources"][kind], "STATE_OPERATION_PENDING_OR_EXISTS")
        value["status"], value["pending"] = "starting", {"kind": kind, "role": role}
        self._save(value)

    def acknowledge(self, kind, role, identifier):
        value = self._change()
        require(value["pending"] == {"kind": kind, "role": role}, "STATE_ACKNOWLEDGEMENT_MISMATCH")
        resource(kind, role, identifier, self.id)
        value["resources"][kind][role] = identifier; value["pending"] = None
        self._save(value)

    def absent_pending(self, kind, role):
        value = self._change()
        require(value["pending"] == {"kind": kind, "role": role}, "STATE_ACKNOWLEDGEMENT_MISMATCH")
        value["pending"] = None; value["status"] = "recovery-required"; self._save(value)

    def forget(self, kind, role, identifier):
        require(kind in ("container", "network") and role in ROLES[kind], "STATE_PERSISTENT_VOLUME_REMOVAL_FORBIDDEN")
        value = self._change()
        require(value["resources"][kind].get(role) == identifier, "STATE_ACKNOWLEDGEMENT_MISMATCH")
        del value["resources"][kind][role]
        value["status"] = "recovery-required"; self._save(value)

    def close(self):
        if self._closed: return
        self._closed = True
        if self._lock is not None: os.close(self._lock)
        for _parent, _component, handle, _expected in reversed(self._directories): os.close(handle)
        self._lock, self._directories = None, []


def main(args=None):
    args = sys.argv[1:] if args is None else args
    require(not args, "STATE_INVOCATION_INVALID")
    print(json.dumps({"status": "preview", "stateRead": False, "stateWritten": False, "dockerActionsExecuted": False}))
    return 0


if __name__ == "__main__":
    try: sys.exit(main())
    except Exception:
        print(json.dumps({"status": "state-failed", "code": "STATE_INVOCATION_FAILED", "deploymentReady": False}))
        sys.exit(1)
