"""Actual R11 maintenance PostgreSQL backup and isolated restore transport.

Adapted from R10 database.backup(upgrade=False) and management/backup-rehearsal:
exported read-only snapshots, bounded pipes, AES-GCM, host-sealed key, O_EXCL
files and disposable PostgreSQL. No install, prune, production restore, retry,
implicit adoption or automatic restart. Failure leaves recovery to the owner.

The controller MUST supply an authenticated stopped-window guard and both
VerifiedOwned maintenance databases. Identity pins must be captured from the
verified OLD runtime before stopping, never trusted on first maintenance read.
This module does not establish the writer barrier or return the source volumes.
Only encrypted archives/host-sealed keys and public receipts reach disk.
Plaintext exists in bounded process/Python memory; immutable Python byte copies
cannot be guaranteed erased. The controller must disable core dumps and swap
exposure according to its host policy. No raw stderr/rows are returned.
"""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import hmac
import json
import os
from pathlib import Path
import queue
import re
import socket
import stat
import subprocess
import sys
import threading
import time

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ROLES = ("app-db", "identity-db")
HEX = re.compile(r"[a-f0-9]{64}\Z")
EXECUTION = re.compile(r"[a-f0-9]{32}\Z")
TOKEN = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}\Z")
MAX_DUMP = 128 * 1024 * 1024
MAX_SCHEMA = 16 * 1024 * 1024
MAX_QUERY = 2 * 1024 * 1024
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C", "LC_ALL": "C"}
LABEL = "io.ido.review11-restore"
TMPFS = {"/var/lib/postgresql/data": "rw,nosuid,nodev,size=512m",
         "/var/run/postgresql": "rw,nosuid,nodev,size=16m", "/tmp": "rw,nosuid,nodev,size=32m"}
IDENTITY_SQL = """SELECT json_build_object('database',current_database(),'systemIdentifier',
(SELECT system_identifier::text FROM pg_control_system()),'databaseOid',
(SELECT oid::text FROM pg_database WHERE datname=current_database()),'user',current_user,
'sessionUser',session_user,'readOnly',current_setting('transaction_read_only'),
'isolation',current_setting('transaction_isolation'),'recovery',pg_is_in_recovery(),
'rowSecurity',current_setting('row_security'))::text;"""
RELATIONS_SQL = """SELECT coalesce(json_agg(json_build_array(n.nspname,c.relname,c.relkind)
ORDER BY n.nspname,c.relname),'[]')::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname <> 'information_schema' AND n.nspname !~ '^pg_' AND c.relkind IN ('r','p','f','S');"""
LARGE_OBJECT_SQL = """SELECT json_build_object('objects',(SELECT count(*) FROM pg_largeobject_metadata),
'pages',count(*),'sha256',encode(sha256(convert_to(coalesce(string_agg(
loid::text||':'||pageno::text||':'||encode(sha256(data),'hex'),',' ORDER BY loid,pageno),''),'UTF8')),'hex'))::text FROM pg_largeobject;"""
DATABASE_SETTINGS_SQL = """SELECT json_build_array(pg_encoding_to_char(encoding),datcollate,datctype)::text
FROM pg_database WHERE datname=current_database();"""


class BackupRefused(Exception):
    """Closed error surface: private PostgreSQL/runtime values never escape."""
    def __init__(self, code="REVIEW11_BACKUP_REFUSED"):
        super().__init__(code if code in {"REVIEW11_BACKUP_REFUSED", "REVIEW11_BACKUP_INITIALIZATION_REFUSED",
                                         "REVIEW11_BACKUP_RECOVERY_REQUIRED"} else "REVIEW11_BACKUP_REFUSED")


def require(ok):
    if ok is not True:
        raise BackupRefused()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("ascii")


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def decode(raw):
    def pairs(items):
        result = {}
        for k, v in items:
            require(k not in result)
            result[k] = v
        return result
    return json.loads(raw, object_pairs_hook=pairs, parse_constant=lambda _: require(False))


def quote_identifier(value):
    require(type(value) is str and 0 < len(value.encode("utf-8")) <= 63 and "\x00" not in value)
    return '"' + value.replace('"', '""') + '"'


def literal(value):
    return "'" + value.replace("'", "''") + "'"


def schema_digest(raw):
    """Ignore only generated prologue/version and paired whole-file tokens.

    No --no-owner/--no-acl/--no-comments exclusions. Unexpected token-shaped
    lines inside SQL cause refusal rather than being removed from the hash.
    """
    require(type(raw) is bytes and 0 < len(raw) <= MAX_SCHEMA)
    # pg_dump can generate a random psql restrict token. Replace its paired,
    # whole-file wrapper only; never strip arbitrary lines from SQL bodies.
    lines = raw.splitlines(keepends=True)
    wrappers = [(i, re.fullmatch(rb"\\(unrestrict|restrict) ([A-Za-z0-9]+)\r?\n?", line))
                for i, line in enumerate(lines)]
    wrappers = [(i, m) for i, m in wrappers if m]
    if wrappers:
        require(len(wrappers) == 2 and wrappers[0][1][1] == b"restrict"
                and wrappers[1][1][1] == b"unrestrict" and wrappers[0][1][2] == wrappers[1][1][2]
                and wrappers[0][0] < 15 and wrappers[1][0] >= len(lines) - 10)
        for i, _ in wrappers:
            lines[i] = b""
    for i in range(min(15, len(lines))):
        if lines[i].startswith((b"-- Dumped from database version ", b"-- Dumped by pg_dump version ")):
            lines[i] = b""
    return sha(b"".join(lines))


def bounded_command(args, data=None, *, timeout=90, limit=MAX_DUMP, env=None):
    """Bound stdout while reading AND a blocked stdin writer, suppress stderr."""
    require(type(timeout) in (int, float) and 0 < timeout <= 180 and type(limit) is int and limit > 0)
    process = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                               stderr=subprocess.DEVNULL, env=env or ENV)
    chunks, errors = [], []
    def read():
        total = 0
        try:
            while chunk := process.stdout.read(65536):
                total += len(chunk)
                if total > limit:
                    errors.append(True); process.kill(); return
                chunks.append(chunk)
        except BaseException:
            errors.append(True)
    def write():
        try:
            if data is not None:
                process.stdin.write(data)
            process.stdin.close()
        except BaseException:
            errors.append(True)
    reader = threading.Thread(target=read, daemon=True)
    writer = threading.Thread(target=write, daemon=True)
    reader.start(); writer.start()
    try:
        require(process.wait(timeout=timeout) == 0)
        reader.join(2); writer.join(2)
        require(not reader.is_alive() and not writer.is_alive() and not errors)
        return b"".join(chunks)
    finally:
        if process.poll() is None:
            process.kill(); process.wait(timeout=5)
        reader.join(2); writer.join(2)
        process.stdout.close()
        if not process.stdin.closed:
            process.stdin.close()


class LinuxIO:
    """Real fixed local Docker endpoint. Construct only inside the host controller."""
    docker = ("/usr/bin/docker", "--host", "unix:///var/run/docker.sock")
    env = ENV
    def __init__(self):
        require(sys.platform == "linux" and os.geteuid() == 0
                and socket.gethostname().split(".")[0] == "ido-staging-app-01")
        import resource
        require(resource.getrlimit(resource.RLIMIT_CORE) == (0, 0))
    def command(self, args, data=None, *, timeout=90, limit=MAX_DUMP):
        return bounded_command(list(self.docker) + list(args), data, timeout=timeout, limit=limit, env=self.env)
    def start_snapshot(self, args):
        return subprocess.Popen(list(self.docker) + args, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, env=self.env, bufsize=0)


class HostKeySealer:
    def seal(self, key):
        return bounded_command(["/usr/bin/systemd-creds", "encrypt", "--with-key=host",
                                "--name=review11-backup-key", "-", "-"], key, limit=16384)
    def recover(self, envelope):
        return bounded_command(["/usr/bin/systemd-creds", "decrypt", "--name=review11-backup-key",
                                "-", "-"], envelope, limit=64)


def preflight_backup_dependencies(guard, *, sealer=None):
    """Call BEFORE stop/claim, importing this module then checking real tools.

    No database access or files are used. Default is actual host-key tooling;
    local tests can explicitly substitute a sealer and are labelled as such.
    The controller must pin this module and its Python/cryptography environment
    before stop and preserve that same environment throughout the operation.
    """
    try:
        import cryptography
        require(guard() is True)
        # NIST AES-256 GCM zero-key/zero-IV single-block known-answer vector.
        cipher = AESGCM(bytes(32))
        known = bytes.fromhex("cea7403d4d606b6e074ec5d3baf39d18d0d1c8a799996bf0265b98b5d48ab919")
        require(cipher.encrypt(bytes(12), bytes(16), b"") == known
                and cipher.decrypt(bytes(12), known, b"") == bytes(16))
        key = os.urandom(32)
        actual = sealer or HostKeySealer()
        sealed = actual.seal(key)
        require(type(sealed) is bytes and 1 <= len(sealed) <= 16384 and guard() is True)
        recovered = actual.recover(sealed)
        require(type(recovered) is bytes and hmac.compare_digest(key, recovered) and guard() is True)
        return {"format": "ido-review11-backup-dependency-preflight-v1", "aesGcmKnownAnswerPassed": True,
                "cryptographyVersion": cryptography.__version__, "keyRoundTripVerified": True,
                "hostKeySealerUsed": type(actual) is HostKeySealer, "databaseQueries": 0, "rolloutReady": False}
    except BaseException:
        raise BackupRefused("REVIEW11_BACKUP_INITIALIZATION_REFUSED") from None


class PrivateStore:
    """New files inside an already authenticated root-owned 0700 directory."""
    def __init__(self, path):
        self.path = Path(path)
        require(self.path.is_absolute() and sys.platform == "linux" and os.geteuid() == 0)
        for parent in (*reversed(self.path.parents), self.path):
            m = parent.lstat()
            require(stat.S_ISDIR(m.st_mode) and m.st_uid == 0 and
                    (m.st_mode & 0o022 == 0 or bool(m.st_mode & stat.S_ISVTX)))
        self.fd = os.open(self.path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
        m = os.fstat(self.fd)
        require(stat.S_IMODE(m.st_mode) == 0o700)
        self.identity = (m.st_dev, m.st_ino, m.st_uid, m.st_gid, m.st_mode)
    def verify(self):
        for m in (os.fstat(self.fd), self.path.lstat()):
            require((m.st_dev, m.st_ino, m.st_uid, m.st_gid, m.st_mode) == self.identity)
        return True
    def write(self, name, data):
        self.verify(); require(TOKEN.fullmatch(name) is not None and type(data) is bytes)
        fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC,
                     0o400, dir_fd=self.fd)
        with os.fdopen(fd, "wb") as stream:
            stream.write(data); stream.flush(); os.fsync(stream.fileno())
        os.fsync(self.fd); self.verify()
    def read(self, name, limit):
        self.verify(); require(TOKEN.fullmatch(name) is not None)
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=self.fd)
        with os.fdopen(fd, "rb") as stream:
            before = os.fstat(stream.fileno())
            require(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_nlink == 1
                    and stat.S_IMODE(before.st_mode) == 0o400 and 0 < before.st_size <= limit)
            raw = stream.read(limit + 1)
            signature = lambda m: (m.st_dev, m.st_ino, m.st_mode, m.st_uid, m.st_gid, m.st_nlink,
                                    m.st_size, m.st_mtime_ns, m.st_ctime_ns)
            require(signature(before) == signature(os.fstat(stream.fileno())) ==
                    signature(os.stat(name, dir_fd=self.fd, follow_symlinks=False)) and len(raw) == before.st_size)
        self.verify(); return raw
    def close(self):
        os.close(self.fd)
    def available_bytes(self):
        self.verify(); info = os.fstatvfs(self.fd)
        return info.f_bavail * info.f_frsize


class Snapshot:
    """Bounded, persistent read-only snapshot shared by hashes and pg_dump."""
    def __init__(self, owner, source, *, source_role=None):
        self.owner, self.source, self.source_role = owner, dict(source), source_role
        self.process = None
    def __enter__(self):
        self.owner._guard()
        args = ["exec", "-i", self.source["containerId"], "psql", "-X", "--no-password",
                "-h", "/var/run/postgresql", "-U", self.source["user"], "-d", self.source["database"],
                "-qAt", "-v", "ON_ERROR_STOP=1"]
        self.process = self.owner.io.start_snapshot(args)
        self.lines, self.stop = queue.Queue(maxsize=2), threading.Event()
        def reader():
            try:
                while not self.stop.is_set():
                    line = self.process.stdout.readline(MAX_QUERY + 1)
                    if not line:
                        self.lines.put(None, timeout=1); return
                    if len(line) > MAX_QUERY:
                        self.lines.put(None, timeout=1); return
                    self.lines.put(line, timeout=1)
            except BaseException:
                try: self.lines.put_nowait(None)
                except queue.Full: pass
        self.reader = threading.Thread(target=reader, daemon=True); self.reader.start()
        try:
            require(self.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='45s';"
                "SET LOCAL lock_timeout='3s';SET LOCAL idle_in_transaction_session_timeout='180s';"
                "SET LOCAL search_path=pg_catalog;SET LOCAL row_security=off;SET LOCAL timezone='UTC';"
                "SET LOCAL DateStyle='ISO,YMD';SET LOCAL extra_float_digits=3;SET LOCAL bytea_output='hex';SELECT 1;") == "1")
            actual = decode(self.query(IDENTITY_SQL))
            require(actual["database"] == self.source["database"] and actual["user"] == actual["sessionUser"] == self.source["user"]
                    and actual["readOnly"] == "on" and actual["isolation"] == "repeatable read"
                    and actual["recovery"] is False and actual["rowSecurity"] == "off")
            if self.source_role:
                require({k: actual[k] for k in ("systemIdentifier", "databaseOid")} == self.owner.identities[self.source_role])
            return self
        except BaseException:
            self.__exit__(); raise
    def query(self, sql):
        self.owner._guard()
        data = (sql + "\n").encode()
        require(len(data) <= MAX_QUERY)
        errors = []
        def write():
            try:
                self.process.stdin.write(data); self.process.stdin.flush()
            except BaseException: errors.append(True)
        writer = threading.Thread(target=write, daemon=True); writer.start(); writer.join(5)
        require(not writer.is_alive() and not errors)
        try: line = self.lines.get(timeout=min(60, self.owner.remaining()))
        except queue.Empty: raise BackupRefused() from None
        require(type(line) is bytes and line.endswith(b"\n") and len(line) <= MAX_QUERY)
        self.owner._guard()
        return line.decode("utf-8").strip()
    def __exit__(self, *_):
        if self.process is None: return
        self.stop.set()
        try:
            self.process.stdin.close()  # EOF rolls back, never commits.
            try: self.process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.process.kill(); self.process.wait(timeout=5)
        finally:
            self.reader.join(2); self.process.stdout.close()


@dataclass(frozen=True)
class BackupContext:
    execution_id: str
    scope_sha256: str
    lease_id: str
    window_id: str
    request_nonce: str
    deadline_ns: int


class MaintenanceBackup:
    def __init__(self, *, boundary, owned, context, expected_identities, folder,
                 guard, claim, record, io=None, sealer=None, store=None, clock_ns=time.monotonic_ns):
        try:
            require(EXECUTION.fullmatch(context.execution_id) is not None and HEX.fullmatch(context.scope_sha256) is not None
                    and HEX.fullmatch(context.request_nonce) is not None and TOKEN.fullmatch(context.lease_id) is not None
                    and TOKEN.fullmatch(context.window_id) is not None and type(context.deadline_ns) is int)
            self.boundary, self.owned, self.context = boundary, owned, context
            self.context_pin = sha(canonical(context.__dict__))
            self.guard, self.claim, self.record, self.clock_ns = guard, claim, record, clock_ns
            self.io, self.sealer = io or LinuxIO(), sealer or HostKeySealer()
            self.store = store or PrivateStore(folder)
            self.used, self.dispatched, self.restore_ids, self.fixture_specs = False, False, {}, {}
            self.identities = decode(canonical(expected_identities))
            require(set(self.identities) == set(ROLES) and all(set(v) == {"systemIdentifier", "databaseOid"}
                and all(type(n) is str and re.fullmatch(r"[0-9]{1,20}", n) for n in v.values()) for v in self.identities.values()))
            self.identity_pin = sha(canonical(self.identities))
            self.runtime_pin = self._runtime()
            self.owned_pin = (self.owned.bindings, self.owned.signature)
            self.last_ns = self.clock_ns()
            self._guard()
            self.sources = {role: owned.source(role) for role in ROLES}
            require(all(set(s) == {"containerId", "image", "user", "database", "volume"}
                        and HEX.fullmatch(s["containerId"]) is not None and s["image"].startswith("sha256:")
                        and HEX.fullmatch(s["image"][7:]) is not None for s in self.sources.values()))
            self.source_pin = sha(canonical(self.sources)); self._guard()
        except BaseException:
            raise BackupRefused("REVIEW11_BACKUP_INITIALIZATION_REFUSED") from None

    def _runtime(self):
        r = self.boundary.runtime
        return (r.execution_id, r.scope_sha256, r.template_sha256, r.launcher_sha256)

    def remaining(self):
        return max(0.001, (self.context.deadline_ns - self.clock_ns()) / 1e9)

    def _guard(self):
        now = self.clock_ns()
        require(type(now) is int and self.last_ns <= now < self.context.deadline_ns)
        require(sha(canonical(self.context.__dict__)) == self.context_pin)
        self.last_ns = now
        require(self.owned.boundary is self.boundary and self.owned.lifecycle == "running"
                and self._runtime() == self.runtime_pin and self.runtime_pin[:2] ==
                (self.context.execution_id, self.context.scope_sha256))
        require(self.guard(self.context) is True and self.owned.recheck() is True and self.store.verify() is True)
        require((self.owned.bindings, self.owned.signature) == self.owned_pin)
        if hasattr(self, "source_pin"):
            # VerifiedOwned.recheck already compares its immutable signature of
            # both complete bindings; source() would repeat that whole inspection.
            require(sha(canonical(self.sources)) == self.source_pin and sha(canonical(self.identities)) == self.identity_pin)
        require(self.clock_ns() < self.context.deadline_ns and self.guard(self.context) is True
                and self.owned.boundary is self.boundary and self.owned.lifecycle == "running"
                and (self.owned.bindings, self.owned.signature) == self.owned_pin and self._runtime() == self.runtime_pin
                and sha(canonical(self.context.__dict__)) == self.context_pin)

    def _command(self, args, data=None, *, timeout=90, limit=MAX_DUMP):
        self._guard()
        result = self.io.command(args, data, timeout=min(timeout, self.remaining()), limit=limit)
        require(type(result) is bytes and len(result) <= limit)
        self._guard(); return result

    def _claim(self, action, metadata):
        self._guard(); self.dispatched = True
        bound = {"context": self.context.__dict__, "runtime": self.runtime_pin,
                 "sourceSha256": self.source_pin, "identitySha256": self.identity_pin, "action": action, "metadata": metadata}
        proof = self.claim(action, {"scopeSha256": sha(canonical(bound))})
        require(type(proof) is dict and proof.get("freshDispatchClaim") is True
                and HEX.fullmatch(proof.get("claimSha256", "")) is not None)
        self._guard()

    def _record(self, action, value):
        self._guard()
        result = self.record(action, {"verified": True, "resultSha256": sha(canonical(value))})
        require(type(result) is dict and HEX.fullmatch(result.get("recordSha256", "")) is not None)
        self._guard()

    def _dump(self, source, exported, schema=False):
        require(re.fullmatch(r"[0-9A-F]+-[0-9A-F]+-[0-9]+", exported) is not None)
        args = ["exec", source["containerId"], "pg_dump", "--no-password", "-h", "/var/run/postgresql",
                "-U", source["user"], "-d", source["database"], "--snapshot=" + exported]
        args += ["--schema-only", "--quote-all-identifiers"] if schema else ["--format=custom"]
        return self._command(args, limit=MAX_SCHEMA if schema else MAX_DUMP)

    def _fingerprint(self, snapshot, exported):
        relations = decode(snapshot.query(RELATIONS_SQL))
        require(type(relations) is list and len(relations) <= 1000 and all(type(r) is list and len(r) == 3 for r in relations))
        rows, sequences = [], []
        for schema, table, kind in relations:
            require(kind in ("r", "p", "S"))  # Foreign-table data cannot be recovered by pg_dump.
            target = quote_identifier(schema) + "." + quote_identifier(table)
            if kind == "S":
                value = decode(snapshot.query("SELECT json_build_array(last_value::text,is_called)::text FROM " + target + ";"))
                sequences.append([schema, table, value]); continue
            value = decode(snapshot.query("SELECT json_build_object('rows',count(*),'sha256',encode(sha256(convert_to("
                "coalesce(string_agg(h,'' ORDER BY h),''),'UTF8')),'hex'))::text FROM (SELECT encode(sha256(convert_to("
                "row_to_json(r)::text,'UTF8')),'hex') h FROM " + target + " r) a;"))
            require(set(value) == {"rows", "sha256"} and type(value["rows"]) is int and value["rows"] >= 0
                    and HEX.fullmatch(value["sha256"]) is not None)
            rows.append([schema, table, value])
        large = decode(snapshot.query(LARGE_OBJECT_SQL))
        require(set(large) == {"objects", "pages", "sha256"} and all(type(large[k]) is int and large[k] >= 0 for k in ("objects", "pages"))
                and HEX.fullmatch(large["sha256"]) is not None)
        settings = decode(snapshot.query(DATABASE_SETTINGS_SQL))
        require(type(settings) is list and len(settings) == 3 and all(type(x) is str for x in settings))
        schema_sha = schema_digest(self._dump(snapshot.source, exported, schema=True))
        return {"format": "ido-review11-all-user-schemas-fingerprint-v1", "schemaSha256": schema_sha,
                "tables": len(rows), "rows": sum(r[2]["rows"] for r in rows), "rowSha256": sha(canonical(rows)),
                "sequences": len(sequences), "sequenceSha256": sha(canonical(sequences)),
                "largeObjects": large["objects"], "largeObjectSha256": sha(canonical(large)),
                "databaseSettingsSha256": sha(canonical(settings))}

    def _snapshot(self, source, role=None, with_dump=False):
        with Snapshot(self, source, source_role=role) as snap:
            size = int(snap.query("SELECT pg_database_size(current_database());"))
            require(0 < size <= MAX_DUMP)
            exported = snap.query("SELECT pg_export_snapshot();")
            before = self._fingerprint(snap, exported)
            dump = self._dump(source, exported) if with_dump else None
            if with_dump: require(type(dump) is bytes and 64 <= len(dump) <= MAX_DUMP and dump[:5] == b"PGDMP")
        self._guard(); return before, dump

    def _fixture(self, role, identifier, name, labels, running):
        values = decode(self._command(["inspect", "--type", "container", identifier], limit=MAX_QUERY))
        require(type(values) is list and len(values) == 1)
        value = values[0]; host, config = value["HostConfig"], value["Config"]
        # Docker's --tmpfs mounts may be omitted from inspect.Mounts even when
        # running. Check config and every reported mount, then verify the actual
        # kernel mount namespace below instead of treating absence as proof.
        mounts = value["Mounts"]
        mounts_ok = type(mounts) is list and (mounts == [] or
            (len(mounts) == 3 and set(m["Destination"] for m in mounts) == set(TMPFS)
             and all(m["Type"] == "tmpfs" for m in mounts)))
        require(value["Id"] == identifier and value["Name"] == "/" + name and value["Image"] == self.sources[role]["image"]
                and config["Labels"] == labels and config["Entrypoint"] == ["/usr/local/bin/docker-entrypoint.sh"]
                and config["Cmd"] == ["postgres", "-c", "listen_addresses=", "-c", "unix_socket_directories=/var/run/postgresql"]
                and host["NetworkMode"] == "none" and not host["PortBindings"] and not host["PublishAllPorts"]
                and not host["Binds"] and not host["Privileged"] and host["ReadonlyRootfs"] is True
                and host["RestartPolicy"]["Name"] == "no" and host["LogConfig"]["Type"] == "none"
                and host["Memory"] == 768 * 1024 * 1024 and host["PidsLimit"] == 128
                and host["SecurityOpt"] in (["no-new-privileges"], ["no-new-privileges=true"])
                and host["Tmpfs"] == TMPFS and mounts_ok
                and value["State"]["Running"] is running and value["State"]["Paused"] is False)
        env = config.get("Env", [])
        require(type(env) is list and all(type(v) is str and "=" in v for v in env)
                and len({v.split("=", 1)[0] for v in env}) == len(env)
                and dict(v.split("=", 1) for v in env) == self.fixture_specs[role]
                and config.get("User", "") == "" and config.get("WorkingDir", "") == ""
                and config.get("Tty") is False and config.get("OpenStdin") is False
                and not host.get("Devices") and not host.get("DeviceRequests") and not host.get("CapAdd")
                and not host.get("VolumesFrom") and not host.get("Mounts") and not host.get("Links") and not host.get("ExtraHosts")
                and host.get("PidMode", "") == "" and host.get("IpcMode") == "private"
                and host.get("UTSMode", "") == "" and host.get("UsernsMode", "") == ""
                and host.get("AutoRemove") is False and value["State"].get("Restarting") is False
                and value["State"].get("Dead") is False and value["State"].get("OOMKilled") is False
                and value.get("RestartCount") == 0)
        if running:
            targets = self._command(["exec", identifier, "/bin/readlink", "-f", "/var/lib/postgresql/data",
                                     "/var/run/postgresql", "/tmp"], timeout=5, limit=256).decode("ascii").splitlines()
            require(len(targets) == 3 and targets[0] == "/var/lib/postgresql/data" and targets[2] == "/tmp"
                    and targets[1] in ("/var/run/postgresql", "/run/postgresql"))
            raw = self._command(["exec", identifier, "/bin/cat", "/proc/self/mountinfo"], timeout=5, limit=131072)
            rows = [line.split() for line in raw.decode("ascii").splitlines()]
            require(all(len(row) >= 10 and "-" in row for row in rows))
            expected_sizes = dict(zip(targets, (512 * 1024**2, 16 * 1024**2, 32 * 1024**2)))
            for target, expected_size in expected_sizes.items():
                found = [row for row in rows if row[4] == target]
                require(len(found) == 1)
                row = found[0]; separator = row.index("-")
                require(len(row) > separator + 3 and row[separator + 1] == "tmpfs"
                        and {"rw", "nosuid", "nodev"} <= set(row[5].split(",")))
                sizes = [part[5:] for part in row[separator + 3].split(",") if part.startswith("size=")]
                require(len(sizes) == 1 and re.fullmatch(r"[0-9]+[kKmMgG]?", sizes[0]) is not None)
                suffix = sizes[0][-1].lower()
                count = int(sizes[0][:-1]) * {"k": 1024, "m": 1024**2, "g": 1024**3}[suffix] if suffix in "kmg" else int(sizes[0])
                require(count == expected_size)
        # A network=none namespace can still be joined by another container.
        ids = self._command(["container", "ls", "-aq", "--no-trunc"], limit=300000).decode().split()
        require(len(ids) <= 4096 and all(HEX.fullmatch(i) for i in ids))
        for peer in ids:
            if peer == identifier: continue
            info = decode(self._command(["inspect", "--type", "container", peer], limit=MAX_QUERY))
            require(type(info) is list and len(info) == 1 and info[0]["Id"] == peer)
            mode = info[0]["HostConfig"]["NetworkMode"]
            if mode.startswith("container:"):
                reference = mode.split(":", 1)[1].removeprefix("/")
                require(reference != name and not (re.fullmatch(r"[a-f0-9]{1,64}", reference) and identifier.startswith(reference)))
        return value

    def _restore(self, role, envelope, key, aad):
        plain = AESGCM(key).decrypt(envelope[:12], envelope[12:], aad)
        require(64 <= len(plain) <= MAX_DUMP and plain[:5] == b"PGDMP")
        source = self.sources[role]
        name = "ido-review11-restore-" + self.context.execution_id + "-" + role
        image = decode(self._command(["inspect", "--type", "image", source["image"]], limit=MAX_QUERY))
        require(len(image) == 1 and image[0]["Id"] == source["image"])
        image_env = image[0]["Config"].get("Env") or []
        require(all(type(v) is str and "=" in v for v in image_env)
                and len({v.split("=", 1)[0] for v in image_env}) == len(image_env))
        expected_env = dict(v.split("=", 1) for v in image_env)
        expected_env.update(POSTGRES_HOST_AUTH_METHOD="trust", POSTGRES_USER=source["user"],
                            POSTGRES_DB=source["database"], PGDATA="/var/lib/postgresql/data/pgdata")
        self.fixture_specs[role] = expected_env
        labels = dict(image[0]["Config"].get("Labels") or {})
        labels.update({LABEL: self.context.execution_id, LABEL + ".role": role,
                       LABEL + ".scope": self.context.scope_sha256, LABEL + ".nonce": self.context.request_nonce})
        require(not self._command(["container", "ls", "-aq", "--filter", "name=^/" + name + "$"], limit=4096).strip())
        args = ["create", "--pull=never", "--name", name, "--network", "none", "--ipc", "private", "--restart", "no", "--log-driver", "none",
                "--read-only", "--memory", "768m", "--pids-limit", "128", "--security-opt", "no-new-privileges"]
        for target, options in TMPFS.items(): args += ["--tmpfs", target + ":" + options]
        for k, v in labels.items(): args += ["--label", k + "=" + v]
        args += ["-e", "POSTGRES_HOST_AUTH_METHOD=trust", "-e", "POSTGRES_USER=" + source["user"],
                 "-e", "POSTGRES_DB=" + source["database"], "-e", "PGDATA=/var/lib/postgresql/data/pgdata",
                 "--entrypoint", "/usr/local/bin/docker-entrypoint.sh", source["image"],
                 "postgres", "-c", "listen_addresses=", "-c", "unix_socket_directories=/var/run/postgresql"]
        action = "restore-" + role + "-"
        metadata = {"name": name, "image": source["image"], "archiveSha256": sha(envelope), "argsSha256": sha(canonical(args))}
        self._claim(action + "create", metadata)
        identifier = self._command(args, limit=4096).decode().strip()
        require(HEX.fullmatch(identifier) is not None)
        self.restore_ids[role] = identifier
        self._fixture(role, identifier, name, labels, False)
        self._record(action + "create", {"containerId": identifier})
        self._claim(action + "start", {"containerId": identifier})
        self._command(["start", identifier], limit=4096)
        self._record(action + "start", {"containerId": identifier})
        # Only readiness observations repeat; create/start/restore/remove never do.
        deadline = min(self.clock_ns() + 45_000_000_000, self.context.deadline_ns)
        while True:
            self._fixture(role, identifier, name, labels, True)
            ready = self._command(["exec", identifier, "/bin/sh", "-c",
                'if test "$(cat /proc/1/comm)" = postgres && pg_isready -q -h /var/run/postgresql; then printf ready; else printf waiting; fi'],
                timeout=5, limit=32)
            if ready == b"ready": break
            require(ready == b"waiting" and self.clock_ns() < deadline); time.sleep(0.2)
        self._claim(action + "apply", {"containerId": identifier, "archiveSha256": sha(envelope)})
        self._fixture(role, identifier, name, labels, True)
        self._command(["exec", "-i", identifier, "pg_restore", "--no-password", "--exit-on-error", "--single-transaction",
                       "-h", "/var/run/postgresql", "-U", source["user"], "-d", source["database"]], plain, limit=65536)
        del plain
        self._fixture(role, identifier, name, labels, True)
        restored_source = {**source, "containerId": identifier}
        restored, _ = self._snapshot(restored_source)
        self._fixture(role, identifier, name, labels, True)
        self._record(action + "apply", {"fingerprint": restored})
        self._claim(action + "remove", {"containerId": identifier})
        self._fixture(role, identifier, name, labels, True)
        self._command(["rm", "-f", identifier], limit=4096)
        require(not self._command(["container", "ls", "-aq", "--filter", "name=^/" + name + "$"], limit=4096).strip()
                and not self._command(["container", "ls", "-aq", "--filter", "id=" + identifier], limit=4096).strip())
        self._record(action + "remove", {"containerId": identifier, "removed": True})
        return restored

    def run(self):
        try:
            require(self.used is False); self.used = True; self._guard()
            if type(self.store) is PrivateStore:
                require(self.store.available_bytes() >= 2 * MAX_DUMP + 16 * 1024 * 1024)
            self._claim("backup-session", {"roles": ROLES})
            key = os.urandom(32)
            self._guard(); key_envelope = self.sealer.seal(key); self._guard()
            require(type(key_envelope) is bytes and 1 <= len(key_envelope) <= 16384)
            self.store.write("key.credential", key_envelope)
            self._guard(); recovered = self.sealer.recover(self.store.read("key.credential", 16384)); self._guard()
            require(type(recovered) is bytes and hmac.compare_digest(key, recovered))
            self._record("backup-session", {"keyCredentialSha256": sha(key_envelope), "recoveryVerified": True})
            proofs = {}
            for role in ROLES:
                self._claim("backup-" + role, {"role": role, "source": self.sources[role]})
                before, dump = self._snapshot(self.sources[role], role, with_dump=True)
                aad = canonical({"format": "ido-review11-maintenance-backup-v1", "context": self.context.__dict__,
                                 "role": role, "source": self.sources[role], "identity": self.identities[role],
                                 "fingerprint": before, "runtime": self.runtime_pin})
                nonce = os.urandom(12); envelope = nonce + AESGCM(key).encrypt(nonce, dump, aad); del dump
                self._guard(); self.store.write(role + ".dump.aesgcm", envelope); self.store.write(role + ".scope.json", aad)
                persisted = self.store.read(role + ".dump.aesgcm", MAX_DUMP + 28)
                require(persisted == envelope and self.store.read(role + ".scope.json", MAX_QUERY) == aad)
                self._guard(); recovered = self.sealer.recover(self.store.read("key.credential", 16384)); self._guard()
                require(type(recovered) is bytes and hmac.compare_digest(key, recovered))
                self._record("backup-" + role, {"archiveSha256": sha(envelope), "scopeSha256": sha(aad), "fingerprint": before})
                restored = self._restore(role, persisted, recovered, aad)
                after, _ = self._snapshot(self.sources[role], role)
                require(before == restored == after)
                proofs[role] = {"encrypted": True, "archiveBytes": len(envelope), "archiveSha256": sha(envelope),
                                "scopeSha256": sha(aad), "fingerprint": before, "restoreVerified": True,
                                "restoreContainerRemoved": True, "sourceUnchangedAfterCleanup": True}
            # Recheck BOTH sources after BOTH rehearsals and cleanup, not merely
            # immediately after each role. A late mutation invalidates all proof.
            for role in ROLES:
                final, _ = self._snapshot(self.sources[role], role)
                require(final == proofs[role]["fingerprint"])
            self._guard()
            receipt = {"format": "ido-review11-maintenance-backup-receipt-v1", "status": "backup-and-restore-verified",
                "executionId": self.context.execution_id, "scopeSha256": self.context.scope_sha256,
                "leaseId": self.context.lease_id, "windowId": self.context.window_id, "requestNonce": self.context.request_nonce,
                "sourceBindingSha256": self.source_pin, "identitySha256": self.identity_pin, "databases": proofs,
                "restorationTargetsIsolated": True, "sourceDatabaseWrites": 0, "automaticRetry": False,
                "sourceVolumesReturned": False, "writerBarrierEstablishedByThisModule": False, "rolloutReady": False,
                "controllerCompletionRequiresJournal": True,
                "hostKeySealerUsed": type(self.sealer) is HostKeySealer, "realLinuxTransportUsed": type(self.io) is LinuxIO,
                "privatePosixStoreUsed": type(self.store) is PrivateStore}
            self._claim("backup-complete", {"receiptSha256": sha(canonical(receipt))})
            self.store.write("backup-receipt.json", canonical(receipt))
            require(self.store.read("backup-receipt.json", MAX_QUERY) == canonical(receipt))
            self._record("backup-complete", receipt); self._guard()
            return receipt
        except BaseException:
            raise BackupRefused("REVIEW11_BACKUP_RECOVERY_REQUIRED" if self.dispatched else "REVIEW11_BACKUP_REFUSED") from None


if __name__ == "__main__":
    raise SystemExit("REVIEW11_BACKUP_LIBRARY_ONLY")
