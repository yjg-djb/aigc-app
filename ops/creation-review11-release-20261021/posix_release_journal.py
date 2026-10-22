"""R11 persistent POSIX lease, intent, single-use stop claim and event journal.

This component performs real local filesystem operations. It does not implement
host admission, runtime stop, DB takeover, backup, recovery or deployment. The
caller must provision ONE fixed per-deployment root; choosing a fresh root must
never be used to bypass an existing claim. Advisory locks assume the host owner
is trusted and every R11 participant uses that same root. Coordination with other
controllers, including the previous maintenance lease, remains the caller's job.

Each record is O_EXCL-created and fsynced together with its directory. Records
are never replaced or removed. A failed write poisons the handle and leaves any
partial record for diagnosis. An existing claim never authorizes another stop,
including after a crash or when the execution owner is unchanged. fsync means
the OS acknowledged persistence; it is not a guarantee against storage loss.
"""

from dataclasses import asdict, dataclass
import fcntl
import hashlib
import json
import os
import re
import stat
import sys


FORMAT = "ido-review11-posix-journal-v1"
LIMIT = 8192
EVENTS = (
    "entry-closed", "maintenance-stopped", "runtime-stopped", "writers-stopped",
    "database-taken-over", "scan-verified", "backup-encrypted", "restore-verified",
    "restore-cleaned", "database-returned", "stage-complete",
)
CODES = frozenset((
    "LINUX_REQUIRED", "BINDING_INVALID", "ROOT_PATH_INVALID", "ROOT_UNSAFE", "ROOT_CHANGED",
    "OWNER_BUSY", "LOCK_UNSAFE", "LOCK_CHANGED", "HANDLE_UNAVAILABLE", "FORKED_HANDLE",
    "FILE_UNSAFE", "FILE_CHANGED", "UNEXPECTED_FILE", "RECORD_INVALID", "BINDING_CHANGED",
    "CHAIN_INVALID", "INTENT_ALREADY_EXISTS", "INTENT_REQUIRED", "CLAIM_ALREADY_EXISTS",
    "CLAIM_REQUIRED", "JOURNAL_UNCERTAIN", "EVENT_INVALID", "EVENT_SEQUENCE_INVALID",
    "EVIDENCE_INVALID", "INTENT_OUTCOME_UNKNOWN", "CLAIM_OUTCOME_UNKNOWN",
    "EVENT_OUTCOME_UNKNOWN", "OPEN_FAILED", "READ_FAILED", "RECHECK_FAILED",
))
HEX64 = re.compile(r"[a-f0-9]{64}\Z")
TOKEN = re.compile(r"[a-z0-9][a-z0-9-]{7,95}\Z")
EVENT_FILE = re.compile(r"event-([0-9]{6})\.json\Z")


class JournalError(Exception):
    def __init__(self, code):
        super().__init__(code if type(code) is str and code in CODES else "READ_FAILED")


def require(condition, code):
    if not condition:
        raise JournalError(code)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("ascii")


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def identity(meta):
    return (meta.st_dev, meta.st_ino, meta.st_mode, meta.st_uid, meta.st_gid)


def file_identity(meta):
    return (*identity(meta), meta.st_nlink, meta.st_size, meta.st_mtime_ns, meta.st_ctime_ns)


def unique_object(pairs):
    value = {}
    for key, item in pairs:
        require(key not in value, "RECORD_INVALID")
        value[key] = item
    return value


@dataclass(frozen=True)
class Binding:
    deployment_id: str
    execution_id: str
    lease_id: str
    window_id: str
    stop_claim_id: str
    plan_sha256: str


class ReleaseJournal:
    """Hold an exclusive lease until close(); no implicit resume or action replay.

    Constructor/read_state may inspect a previously consumed claim. Only the
    original successful consume_stop_claim() call yields a fresh dispatch claim.
    Returning an on-disk claim from read_state never grants dispatch authority.
    An inherited handle is unusable after fork, even though the fd remains open.
    """

    def __init__(self, root, binding, *, owner_uid=0):
        self._fds, self._lock, self._closed, self._poisoned = [], None, False, False
        self._pid, self._snapshot = os.getpid(), None
        self._claim_acknowledged_here = False
        try:
            require(sys.platform == "linux", "LINUX_REQUIRED")
            require(type(owner_uid) is int and owner_uid == os.geteuid(), "ROOT_UNSAFE")
            require(type(binding) is Binding, "BINDING_INVALID")
            self.binding = asdict(binding)
            require(all(type(self.binding[k]) is str and TOKEN.fullmatch(self.binding[k])
                        for k in self.binding if k != "plan_sha256"), "BINDING_INVALID")
            require(type(binding.plan_sha256) is str and HEX64.fullmatch(binding.plan_sha256), "BINDING_INVALID")
            require(type(root) is str and root.startswith("/") and root != "/", "ROOT_PATH_INVALID")
            parts = root.split("/")[1:]
            require(all(re.fullmatch(r"[A-Za-z0-9_.-]+", part) and part not in (".", "..")
                        for part in parts), "ROOT_PATH_INVALID")
            self.root, self.owner_uid = root, owner_uid
            flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
            parent = os.open("/", flags)
            self._fds.append((parent, ".", parent, identity(os.fstat(parent))))
            self._directory(os.fstat(parent))
            for index, part in enumerate(parts):
                handle = os.open(part, flags, dir_fd=parent)
                self._fds.append((parent, part, handle, identity(os.fstat(handle))))
                self._directory(os.fstat(handle), final=index == len(parts) - 1)
                parent = handle
            self._parent = parent
            self._root_binding = sha(canonical({"root": root, "identity": identity(os.fstat(parent))}))
            flags = os.O_RDWR | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK
            created = False
            try:
                self._lock = os.open("owner.lock", flags | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=parent)
                created = True
            except FileExistsError:
                self._lock = os.open("owner.lock", flags, dir_fd=parent)
            self._file(os.fstat(self._lock), lock=True)
            try:
                fcntl.flock(self._lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise JournalError("OWNER_BUSY") from None
            self._lock_identity = identity(os.fstat(self._lock))
            if created:
                os.fsync(self._lock)
                os.fsync(parent)
            self.recheck()
            self._state, self._snapshot = self._load()
        except BaseException as error:
            self.close()
            raise self._error(error, "OPEN_FAILED") from None

    @staticmethod
    def _error(error, fallback):
        return error if type(error) is JournalError else JournalError(fallback)

    def _directory(self, meta, final=False):
        require(stat.S_ISDIR(meta.st_mode) and meta.st_uid in (0, self.owner_uid)
                and stat.S_IMODE(meta.st_mode) & 0o022 == 0, "ROOT_UNSAFE")
        if final:
            require(meta.st_uid == self.owner_uid and stat.S_IMODE(meta.st_mode) == 0o700, "ROOT_UNSAFE")

    def _file(self, meta, lock=False):
        require(stat.S_ISREG(meta.st_mode) and meta.st_uid == self.owner_uid and meta.st_nlink == 1
                and stat.S_IMODE(meta.st_mode) == (0o600 if lock else 0o400)
                and (meta.st_size == 0 if lock else 0 <= meta.st_size <= LIMIT),
                "LOCK_UNSAFE" if lock else "FILE_UNSAFE")

    def recheck(self):
        require(not self._closed and not self._poisoned, "HANDLE_UNAVAILABLE")
        require(os.getpid() == self._pid, "FORKED_HANDLE")
        try:
            for index, (parent, name, handle, expected) in enumerate(self._fds):
                opened = os.fstat(handle)
                named = os.stat(name, dir_fd=parent, follow_symlinks=False)
                self._directory(opened, final=index == len(self._fds) - 1)
                self._directory(named, final=index == len(self._fds) - 1)
                require(identity(opened) == identity(named) == expected, "ROOT_CHANGED")
            opened = os.fstat(self._lock)
            named = os.stat("owner.lock", dir_fd=self._parent, follow_symlinks=False)
            self._file(opened, lock=True)
            self._file(named, lock=True)
            require(identity(opened) == identity(named) == self._lock_identity, "LOCK_CHANGED")
            fcntl.flock(self._lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BaseException as error:
            self._poisoned = True
            raise self._error(error, "RECHECK_FAILED") from None

    def _read(self, name):
        handle = None
        try:
            handle = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK,
                             dir_fd=self._parent)
            before = os.fstat(handle)
            self._file(before)
            raw = bytearray()
            while len(raw) <= LIMIT:
                block = os.read(handle, min(4096, LIMIT + 1 - len(raw)))
                if not block:
                    break
                raw.extend(block)
            after = os.fstat(handle)
            named = os.stat(name, dir_fd=self._parent, follow_symlinks=False)
            self._file(named)
            require(file_identity(before) == file_identity(after) == file_identity(named)
                    and len(raw) == before.st_size, "FILE_CHANGED")
            return bytes(raw), file_identity(after)
        finally:
            if handle is not None:
                os.close(handle)

    def _envelope(self, kind, previous, payload):
        return {"format": FORMAT, "binding": self.binding, "rootBindingSha256": self._root_binding,
                "kind": kind, "previousSha256": previous, "payload": payload}

    def _record(self, raw, kind, previous):
        try:
            value = json.loads(raw, object_pairs_hook=unique_object)
            require(type(value) is dict and set(value) == {
                "format", "binding", "rootBindingSha256", "kind", "previousSha256", "payload"}, "RECORD_INVALID")
            require(value["binding"] == self.binding and value["rootBindingSha256"] == self._root_binding,
                    "BINDING_CHANGED")
            require(value["format"] == FORMAT and value["kind"] == kind
                    and value["previousSha256"] == previous, "CHAIN_INVALID")
            require(canonical(value) + b"\n" == raw, "RECORD_INVALID")
            return value["payload"]
        except JournalError:
            raise
        except (ValueError, UnicodeError, TypeError):
            raise JournalError("RECORD_INVALID") from None

    def _load(self):
        names = set(os.listdir(self._parent))
        require("owner.lock" in names, "LOCK_CHANGED")
        records = names - {"owner.lock"}
        require(all(name in ("intent.json", "stop-claim.json") or EVENT_FILE.fullmatch(name)
                    for name in records), "UNEXPECTED_FILE")
        event_names = sorted(name for name in records if EVENT_FILE.fullmatch(name))
        require(len(event_names) <= len(EVENTS) + 1
                and event_names == [f"event-{index:06d}.json" for index in range(1, len(event_names) + 1)],
                "CHAIN_INVALID")
        require(not event_names or "stop-claim.json" in records, "CLAIM_REQUIRED")
        require("stop-claim.json" not in records or "intent.json" in records, "INTENT_REQUIRED")
        snapshot, previous = {}, "0" * 64
        state = {"intentPresent": False, "claimPresent": False, "claimDispatchAuthorized": False,
                 "uncertain": False, "events": [], "lastSha256": previous}
        ordered = [name for name in ("intent.json", "stop-claim.json") if name in records] + event_names
        for name in ordered:
            raw, meta = self._read(name)
            snapshot[name] = (meta, sha(raw))
            kind = "intent" if name == "intent.json" else "stop-claim" if name == "stop-claim.json" else "event"
            # Empty/truncated records are retained and fail closed. No mutation
            # may follow an uncertain record, even if all subsequent files exist.
            try:
                payload = self._record(raw, kind, previous)
            except JournalError as error:
                if error.args[0] not in ("RECORD_INVALID",):
                    raise
                state["uncertain"] = True
                if name == "intent.json": state["intentPresent"] = True
                if name == "stop-claim.json": state["claimPresent"] = True
                continue
            if kind == "intent":
                require(payload == {"planSha256": self.binding["plan_sha256"]}, "RECORD_INVALID")
                state["intentPresent"] = True
            elif kind == "stop-claim":
                require(payload == {"claimId": self.binding["stop_claim_id"], "dispatch": "stop-once"}, "RECORD_INVALID")
                state["claimPresent"] = True
            else:
                require(type(payload) is dict and set(payload) == {"event", "evidenceSha256"}
                        and type(payload["evidenceSha256"]) is str and HEX64.fullmatch(payload["evidenceSha256"]),
                        "RECORD_INVALID")
                expected = EVENTS[len(state["events"])] if len(state["events"]) < len(EVENTS) else None
                require(payload["event"] in (expected, "recovery-required")
                        and (not state["events"] or state["events"][-1] != "recovery-required"), "EVENT_SEQUENCE_INVALID")
                state["events"].append(payload["event"])
            previous = sha(raw)
        state["lastSha256"] = previous
        return state, snapshot

    def _unchanged(self):
        self.recheck()
        try:
            state, snapshot = self._load()
            require(snapshot == self._snapshot and state == self._state, "FILE_CHANGED")
            self.recheck()
            return state
        except BaseException as error:
            self._poisoned = True
            raise self._error(error, "READ_FAILED") from None

    def read_state(self):
        """Return bounded public state. Existing claims never authorize dispatch."""
        return json.loads(canonical(self._unchanged()))

    def _create(self, name, kind, payload, unknown_code):
        self._unchanged()
        require(not self._state["uncertain"], "JOURNAL_UNCERTAIN")
        raw = canonical(self._envelope(kind, self._state["lastSha256"], payload)) + b"\n"
        require(len(raw) <= LIMIT, "RECORD_INVALID")
        handle = None
        # Mark before the first O_EXCL attempt: an interrupt may follow a real
        # creation before Python receives the descriptor. Never unlink on error.
        self._poisoned = True
        try:
            handle = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC,
                             0o400, dir_fd=self._parent)
            offset = 0
            while offset < len(raw):
                written = os.write(handle, raw[offset:])
                require(written > 0, unknown_code)
                offset += written
            self._file(os.fstat(handle))
            os.fsync(handle)
            os.fsync(self._parent)
            self._poisoned = False
            self.recheck()
            value, snapshot = self._load()
            require(not value["uncertain"] and snapshot[name][1] == sha(raw), unknown_code)
            require(set(snapshot) == set(self._snapshot) | {name}
                    and all(snapshot[old] == old_snapshot for old, old_snapshot in self._snapshot.items()),
                    unknown_code)
            self._state, self._snapshot = value, snapshot
            self.recheck()
            return {"recordSha256": sha(raw), "durableAcknowledged": True}
        except BaseException:
            self._poisoned = True
            raise JournalError(unknown_code) from None
        finally:
            if handle is not None:
                try:
                    os.close(handle)
                except OSError:
                    self._poisoned = True
                    raise JournalError(unknown_code) from None

    def persist_intent(self):
        state = self._unchanged()
        require(not state["intentPresent"], "INTENT_ALREADY_EXISTS")
        return self._create("intent.json", "intent", {"planSha256": self.binding["plan_sha256"]},
                            "INTENT_OUTCOME_UNKNOWN")

    def consume_stop_claim(self):
        state = self._unchanged()
        require(state["intentPresent"], "INTENT_REQUIRED")
        require(not state["claimPresent"], "CLAIM_ALREADY_EXISTS")
        result = self._create("stop-claim.json", "stop-claim",
                              {"claimId": self.binding["stop_claim_id"], "dispatch": "stop-once"},
                              "CLAIM_OUTCOME_UNKNOWN")
        self._claim_acknowledged_here = True
        return {**result, "freshDispatchClaim": True, "executionId": self.binding["execution_id"],
                "stopClaimId": self.binding["stop_claim_id"], "planSha256": self.binding["plan_sha256"]}

    def append_event(self, event, evidence_sha256):
        state = self._unchanged()
        require(state["claimPresent"] and self._claim_acknowledged_here, "CLAIM_REQUIRED")
        require(type(event) is str and event in (*EVENTS, "recovery-required"), "EVENT_INVALID")
        require(type(evidence_sha256) is str and HEX64.fullmatch(evidence_sha256), "EVIDENCE_INVALID")
        index = len(state["events"])
        expected = EVENTS[index] if index < len(EVENTS) else None
        require(index < len(EVENTS) and event in (expected, "recovery-required")
                and (not state["events"] or state["events"][-1] != "recovery-required"), "EVENT_SEQUENCE_INVALID")
        return self._create(f"event-{index + 1:06d}.json", "event",
                            {"event": event, "evidenceSha256": evidence_sha256}, "EVENT_OUTCOME_UNKNOWN")

    def close(self):
        if self._closed:
            return
        self._closed = True
        # close only, never LOCK_UN: a fork child must not unlock its parent's
        # shared open-file description. Handles cannot be used by fork children.
        for handle in ([self._lock] if self._lock is not None else []) + [row[2] for row in reversed(self._fds)]:
            try:
                os.close(handle)
            except OSError:
                pass
        self._lock, self._fds = None, []

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()


if __name__ == "__main__":
    raise SystemExit("REVIEW11_COMPONENT_ONLY_NO_SERVER_ENTRY")
