"""Explicit local Docker Desktop test runner. Parent agent reviews/runs this.

Creates two NEW synthetic PostgreSQL volumes and source containers, plus the
module's disposable tmpfs restore containers. Uses only pinned cached image and
Docker Desktop npipe. No remote host, real runtime path, credentials or data.
Real pg_dump/pg_restore/AES-GCM run; Windows store/test key sealer and fixture
lease/containment are substitutions and explicitly reported, not host evidence.
"""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
import types
import uuid
import traceback

HERE = Path(__file__).resolve().parent
DOCKER = (str(Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "Docker/Docker/resources/bin/docker.exe"),
          "--host", "npipe:////./pipe/dockerDesktopLinuxEngine")
IMAGE = "sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94"
LABEL = "io.ido.review11-local-backup-test"
spec = importlib.util.spec_from_file_location("review11_backup_local_pg", HERE / "maintenance-encrypted-backup.py")
B = importlib.util.module_from_spec(spec); sys.modules[spec.name] = B
MODULE_BYTES = (HERE / "maintenance-encrypted-backup.py").read_bytes()
exec(compile(MODULE_BYTES, str(spec.origin), "exec"), B.__dict__)
DEBUG = {"lastFailedOperation": None}


def error_frames(error):
    frames, seen = [], set()
    while error is not None and id(error) not in seen:
        seen.add(id(error))
        for frame in traceback.extract_tb(error.__traceback__):
            if Path(frame.filename).name in ("maintenance-encrypted-backup.py", "run_local_postgres_backup.py"):
                frames.append({"function": frame.name, "line": frame.lineno})
        error = error.__context__
    return frames[-30:]


class LocalDockerIO(B.LinuxIO):
    docker = DOCKER
    env = {k: v for k, v in os.environ.items() if k.upper() in ("PATH", "SYSTEMROOT", "WINDIR", "TEMP", "TMP")}
    def __init__(self):
        assert os.name == "nt" and Path(self.docker[0]).is_file()
        self.commands = 0
    def command(self, args, data=None, **kwargs):
        self.commands += 1
        operation = args[0] if args[0] in ("inspect", "create", "start", "rm", "container", "volume") else "exec"
        for program in ("pg_dump", "pg_restore", "psql", "/bin/sh"):
            if program in args: operation = program.rsplit("/", 1)[-1]
        try: return super().command(args, data, **kwargs)
        except BaseException:
            if DEBUG["lastFailedOperation"] is None: DEBUG["lastFailedOperation"] = operation
            raise


class TestKeySealer:
    def __init__(self): self.key = os.urandom(32)
    def seal(self, key):
        nonce = os.urandom(12)
        return nonce + B.AESGCM(self.key).encrypt(nonce, key, b"local-fixture-only")
    def recover(self, envelope):
        return B.AESGCM(self.key).decrypt(envelope[:12], envelope[12:], b"local-fixture-only")


class WindowsEncryptedStore:
    """Real encrypted files; DOES NOT claim root-owned POSIX permission testing."""
    def __init__(self, path):
        self.path = path.resolve()
        assert self.path.parent == HERE.resolve() and self.path.name.startswith("local-backup-fixture-")
        self.path.mkdir(mode=0o700)
        self.names = []
    def verify(self): return self.path.is_dir() and not self.path.is_symlink()
    def write(self, name, data):
        assert self.verify() and B.TOKEN.fullmatch(name)
        fd = os.open(self.path / name, os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, "O_BINARY", 0), 0o600)
        with os.fdopen(fd, "wb") as stream:
            stream.write(data); stream.flush(); os.fsync(stream.fileno())
        self.names.append(name)
    def read(self, name, limit):
        assert self.verify() and name in self.names
        with (self.path / name).open("rb") as stream: value = stream.read(limit + 1)
        assert len(value) <= limit
        return value
    def cleanup(self):
        assert self.path.resolve().parent == HERE.resolve() and self.verify()
        for name in self.names:
            candidate = self.path / name
            assert candidate.resolve().parent == self.path
            candidate.unlink()
        self.path.rmdir()


class LocalOwned:
    """Real source metadata check, not a production stopped-writer boundary.

    Integration deliberately does not masquerade as DatabaseBoundary: units test
    guard invocation/failure; the boundary component has its own actual metadata
    integration. Here each recheck inspects both source IDs/image/state/volumes.
    """
    lifecycle = "running"
    def __init__(self, boundary, io, sources):
        self.boundary, self.io, self.sources = boundary, io, sources
        self.bindings = tuple((r, sources[r]["containerId"]) for r in B.ROLES)
        self.signature = B.sha(B.canonical(sources))
        self.checks = 0
    def recheck(self):
        self.checks += 1
        rows = B.decode(self.io.command(["inspect", "--type", "container", *[s["containerId"] for s in self.sources.values()]], limit=B.MAX_QUERY))
        assert len(rows) == 2
        for info, source in zip(rows, self.sources.values()):
            assert info["Id"] == source["containerId"] and info["Image"] == source["image"]
            assert info["State"]["Running"] is True and not info["State"]["Paused"]
            assert info["HostConfig"]["NetworkMode"] == "none"
            mounts = [m for m in info["Mounts"] if m["Destination"] == "/var/lib/postgresql/data"]
            assert len(mounts) == 1 and mounts[0]["Type"] == "volume" and mounts[0]["Name"] == source["volume"]
        return True
    def source(self, role):
        self.recheck(); return dict(self.sources[role])


class LocalBackup(B.MaintenanceBackup):
    def _fixture(self, role, identifier, name, labels, running):
        try: return super()._fixture(role, identifier, name, labels, running)
        except BaseException:
            row = B.decode(self.io.command(["inspect", "--type", "container", identifier], limit=B.MAX_QUERY))[0]
            host, config = row["HostConfig"], row["Config"]
            DEBUG["fixtureChecks"] = {"name": row["Name"] == "/" + name, "id": row["Id"] == identifier,
                "image": row["Image"] == self.sources[role]["image"], "labels": config["Labels"] == labels,
                "entrypoint": config["Entrypoint"] == ["/usr/local/bin/docker-entrypoint.sh"],
                "command": config["Cmd"] == ["postgres", "-c", "listen_addresses=", "-c", "unix_socket_directories=/var/run/postgresql"],
                "network": host["NetworkMode"] == "none", "readonly": host["ReadonlyRootfs"] is True,
                "tmpfsOptions": host["Tmpfs"] == B.TMPFS, "mountTargets": set(m["Destination"] for m in row["Mounts"]) == set(B.TMPFS),
                "mountTypes": len(row["Mounts"]) == 3 and all(m["Type"] == "tmpfs" for m in row["Mounts"]),
                "running": row["State"]["Running"] is running, "paused": row["State"]["Paused"] is False,
                "memory": host["Memory"] == 768 * 1024 * 1024, "pids": host["PidsLimit"] == 128,
                "security": host["SecurityOpt"] in (["no-new-privileges"], ["no-new-privileges=true"]),
                "environment": dict(v.split("=", 1) for v in config["Env"]) == self.fixture_specs[role]}
            raise


def main():
    io = LocalDockerIO()
    assert B.decode(io.command(["inspect", "--type", "image", IMAGE], limit=B.MAX_QUERY))[0]["Id"] == IMAGE
    run = uuid.uuid4().hex
    sources, source_names, volumes, stores, backup_instances = {}, {}, [], [], []
    checks = []
    receipt = None
    cleanup_verified = False
    try:
        for role in B.ROLES:
            name = "review11-local-backup-" + run + "-" + role
            volume = name + "-data"
            assert io.command(["volume", "create", "--label", LABEL + "=" + run, volume], limit=4096).decode().strip() == volume
            volumes.append(volume)
            database = "fixture_" + role.replace("-", "_")
            args = ["create", "--pull=never", "--name", name, "--label", LABEL + "=" + run,
                "--network", "none", "--restart", "no", "--log-driver", "none", "--memory", "512m", "--pids-limit", "128",
                "--security-opt", "no-new-privileges", "--mount", "type=volume,source=" + volume + ",target=/var/lib/postgresql/data",
                "-e", "POSTGRES_HOST_AUTH_METHOD=trust", "-e", "POSTGRES_USER=postgres", "-e", "POSTGRES_DB=" + database,
                "--entrypoint", "/usr/local/bin/docker-entrypoint.sh", IMAGE, "postgres", "-c", "listen_addresses="]
            cid = io.command(args, limit=4096).decode().strip(); assert B.HEX.fullmatch(cid)
            source_names[cid] = name
            sources[role] = dict(containerId=cid, image=IMAGE, user="postgres", database=database, volume=volume)
            io.command(["start", cid], limit=4096)
            deadline = time.monotonic() + 45
            while True:
                ready = io.command(["exec", cid, "/bin/sh", "-c",
                    'if test "$(cat /proc/1/comm)" = postgres && pg_isready -q -h /var/run/postgresql; then printf ready; else printf waiting; fi'],
                    timeout=5, limit=32)
                if ready == b"ready": break
                assert time.monotonic() < deadline; time.sleep(0.25)
            sql = b"""CREATE TABLE public.fixture(id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, note text);
INSERT INTO public.fixture(note) VALUES ('PRIVATE_SYNTHETIC_FIXTURE'),('second');
CREATE SCHEMA audit_history;
CREATE TYPE audit_history.state AS ENUM ('new','done');
CREATE TABLE audit_history.events(id integer PRIMARY KEY,state audit_history.state,body jsonb);
INSERT INTO audit_history.events VALUES (1,'done','{"kind":"synthetic"}');
CREATE SEQUENCE audit_history.revision START 10;
SELECT nextval('audit_history.revision');
CREATE VIEW audit_history.visible_events AS SELECT id,state FROM audit_history.events;
CREATE FUNCTION audit_history.plus_one(v integer) RETURNS integer LANGUAGE sql IMMUTABLE AS 'SELECT v+1';
COMMENT ON TABLE audit_history.events IS 'synthetic nonpublic schema fixture';
SELECT lo_from_bytea(20001,decode('001122aaff','hex'));
"""
            psql = ["exec", "-i", cid, "psql", "-X", "--no-password", "-h", "/var/run/postgresql", "-U", "postgres",
                    "-d", database, "-qAt", "-v", "ON_ERROR_STOP=1"]
            io.command(psql, sql, limit=65536)
        checks.append("two_new_synthetic_databases_with_nonpublic_schema_sequences_large_objects")
        identities = {}
        for role, source in sources.items():
            sql = ("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;SET LOCAL row_security=off;" + B.IDENTITY_SQL + "ROLLBACK;").encode()
            raw = io.command(["exec", "-i", source["containerId"], "psql", "-X", "--no-password", "-h", "/var/run/postgresql",
                "-U", source["user"], "-d", source["database"], "-qAt", "-v", "ON_ERROR_STOP=1"], sql, limit=65536)
            value = B.decode(raw)
            identities[role] = {k: value[k] for k in ("systemIdentifier", "databaseOid")}
        def make(identities, suffix):
            context = B.BackupContext(run, B.sha(run.encode()), "fixture-lease", "fixture-window",
                                      B.sha(suffix.encode()), time.monotonic_ns() + 1_500_000_000_000)
            boundary = types.SimpleNamespace(runtime=types.SimpleNamespace(execution_id=run, scope_sha256=context.scope_sha256,
                template_sha256=B.sha(b"local-fixture-template"), launcher_sha256=B.sha(b"local-fixture-no-launcher")))
            owned = LocalOwned(boundary, io, sources)
            store = WindowsEncryptedStore(HERE / ("local-backup-fixture-" + run + "-" + suffix)); stores.append(store)
            claims, records = set(), set()
            def claim(action, meta):
                assert action not in claims; claims.add(action)
                return {"freshDispatchClaim": True, "claimSha256": B.sha(B.canonical(meta))}
            def record(action, meta):
                assert action in claims; records.add(action)
                return {"recordSha256": B.sha(B.canonical(meta))}
            backup = LocalBackup(boundary=boundary, owned=owned, context=context, expected_identities=identities,
                folder=None, guard=lambda c: time.monotonic_ns() < c.deadline_ns, claim=claim, record=record,
                io=io, store=store, sealer=TestKeySealer())
            backup_instances.append(backup)
            return backup
        wrong = {r: dict(v) for r,v in identities.items()}; wrong["app-db"]["systemIdentifier"] = "1"
        negative = make(wrong, "wrong-identity")
        try: negative.run()
        except B.BackupRefused: pass
        else: raise AssertionError("LOCAL_WRONG_IDENTITY_ACCEPTED")
        assert not negative.restore_ids
        checks.append("wrong_bound_database_identity_rejected_before_any_restore_container")
        backup = make(identities, "roundtrip")
        receipt = backup.run()
        for role in B.ROLES:
            proof = receipt["databases"][role]
            assert proof["restoreVerified"] and proof["sourceUnchangedAfterCleanup"] and proof["restoreContainerRemoved"]
            assert proof["fingerprint"]["tables"] == 2 and proof["fingerprint"]["rows"] == 3
            assert proof["fingerprint"]["sequences"] == 2 and proof["fingerprint"]["largeObjects"] == 1
        for store in stores:
            for name in store.names:
                assert b"PRIVATE_SYNTHETIC_FIXTURE" not in store.read(name, B.MAX_DUMP + 28)
        checks.extend(["actual_dual_pg_dump_custom_archive", "actual_aesgcm_encrypt_persist_read_decrypt",
                       "actual_network_none_tmpfs_pg_restore_single_transaction",
                       "all_user_schema_definition_rows_sequences_and_large_object_fingerprints_equal",
                       "both_restore_containers_removed_and_both_source_fingerprints_rechecked",
                       "no_plaintext_fixture_values_in_artifact_files"])
    finally:
        # Test-runner cleanup is explicitly authorized only for this new fixture
        # namespace. It is not production recovery or automatic stage retry.
        for role in B.ROLES:
            name = "ido-review11-restore-" + run + "-" + role
            ids = io.command(["container", "ls", "-aq", "--no-trunc", "--filter", "name=^/" + name + "$"], limit=4096).decode().split()
            for cid in ids:
                info = B.decode(io.command(["inspect", "--type", "container", cid], limit=B.MAX_QUERY))[0]
                assert info["Name"] == "/" + name and info["Config"]["Labels"][B.LABEL] == run
                io.command(["rm", "-f", cid], limit=4096)
        for cid, name in source_names.items():
            info = B.decode(io.command(["inspect", "--type", "container", cid], limit=B.MAX_QUERY))[0]
            assert info["Id"] == cid and info["Name"] == "/" + name and info["Config"]["Labels"][LABEL] == run
            io.command(["rm", "-f", cid], limit=4096)
        for volume in volumes:
            value = B.decode(io.command(["volume", "inspect", volume], limit=B.MAX_QUERY))[0]
            assert value["Labels"][LABEL] == run and value["Name"] == volume
            assert not io.command(["container", "ls", "-aq", "--filter", "volume=" + volume], limit=4096).strip()
            io.command(["volume", "rm", volume], limit=4096)
        for store in stores: store.cleanup()
        cleanup_verified = True
    assert receipt is not None and cleanup_verified
    result = {"format": "ido-review11-local-postgres-backup-validation-v1", "status": "passed", "checks": checks,
        "databaseImage": IMAGE, "actualDockerCommands": io.commands, "syntheticDatabaseCount": 2,
        "sourceDataWasSynthetic": True, "actualPgDumpAndPgRestore": True, "actualAesGcm": True,
        "hostSystemdCredsTested": False, "durableControllerClaimsTested": False, "productionContainmentIntegrated": False,
        "posixFilePermissionsTested": False, "testKeySealerSubstituted": True, "windowsEncryptedStoreSubstituted": True,
        "temporaryContainersVolumesAndArtifactsRemoved": cleanup_verified, "serverConnected": False,
        "businessDatabaseAccessed": False, "imagePulls": 0, "rolloutReady": False,
        "moduleSha256": B.sha(MODULE_BYTES),
        "runnerSha256": B.sha(Path(__file__).read_bytes())}
    (HERE / "local-postgres-backup-validation.json").write_bytes(B.canonical(result) + b"\n")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    try: main()
    except BaseException as error:
        # No raw stderr/SQL/data or exception message.
        print(json.dumps({"status": "LOCAL_POSTGRES_BACKUP_TEST_FAILED", "errorClass": type(error).__name__,
                          "closedDiagnostics": DEBUG, "frames": error_frames(error), "rolloutReady": False}))
        raise SystemExit(1) from None
