"""Sealed, bounded R11 database observation; no migration, cleanup or switch.

Only fixed public metadata and aggregate counts leave the process. An open-runtime
observation does not prove writer stability, rollback compatibility or readiness.
"""

import hashlib
import json
import os
import re
import selectors
import signal
import socket
import stat
import subprocess
import sys
import time
from pathlib import PurePosixPath

EXPECTED = None
SOURCE = "631f201c90eafcd9560931a756e0b5f4a7f4556c"
ID = "34bcd68236c945dcaa6c181b1d505867"
PROJECT = "ido-mobile-candidate-v1"
AUTHORITY = "646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946"
BEFORE = "/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1"
MANIFEST = BEFORE + "/ai-deployment-manifest.json"
TEMPLATE = BEFORE + "/runtime/linux-runtime-template.json"
STATE_DIRECTORY = "/var/lib/ido-mobile-candidate-v1"
STATE = STATE_DIRECTORY + "/state.json"
PARENT_SHA = "134da01ef409aa50cb8a3861512f3b7a4c9b0996049d2c4b8cc2a050b70fa6b0"
TEMPLATE_SHA = "bdef42c9662ff672a778abe4946ff25aa9f1a5fe4f30012e078b40da5d8be6e6"
DB_IMAGE = "sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b"
DATABASE = "ido_mobile_candidate_" + ID
SCHEMA = "0138_designer_order_intents"
CONFIG_PARENT = "/var/lib/ido-ai-deployment-" + ID
CONFIG = CONFIG_PARENT + "/.review11-database-no-docker-config"
ENVIRONMENT = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C", "LC_ALL": "C"}
ROLES = {
    "container": {"edge", "api", "agent", "identity", "app-db", "identity-db"},
    "network": {"edge", "backend", "app-data", "identity-data", "ai-egress"},
    "volume": {"app-db", "identity-db"},
}
LABELS = {"io.ido.mobile-candidate-deployment": ID, "io.ido.mobile-candidate-role": "app-db"}
LABEL_FORMAT = (
    '"deployment":{{json (index .Labels "io.ido.mobile-candidate-deployment")}},'
    '"role":{{json (index .Labels "io.ido.mobile-candidate-role")}}'
)
CONTAINER_FORMAT = (
    '{"id":{{json .ID}},"name":{{json .Name}},"image":{{json .Image}},'
    '"configuredImage":{{json .Config.Image}},"running":{{json .State.Running}},'
    '"paused":{{json .State.Paused}},"restarting":{{json .State.Restarting}},'
    '"oomKilled":{{json .State.OOMKilled}},"dead":{{json .State.Dead}},'
    '"started":{{json .State.StartedAt}},"restartCount":{{json .RestartCount}},'
    '"deployment":{{json (index .Config.Labels "io.ido.mobile-candidate-deployment")}},'
    '"role":{{json (index .Config.Labels "io.ido.mobile-candidate-role")}},'
    '"mounts":{{json .Mounts}},"configuredMounts":{{json .HostConfig.Mounts}},'
    '"networkMode":{{json .HostConfig.NetworkMode}},'
    '"networks":{{json .NetworkSettings.Networks}},'
    '"portBindings":{{json .HostConfig.PortBindings}}}'
)
VOLUME_FORMAT = (
    '{"name":{{json .Name}},"driver":{{json .Driver}},"scope":{{json .Scope}},'
    '"mountpoint":{{json .Mountpoint}},"created":{{json .CreatedAt}},'
    '"optionCount":{{len .Options}},' + LABEL_FORMAT + "}"
)
NETWORK_FORMAT = (
    '{"id":{{json .ID}},"name":{{json .Name}},"driver":{{json .Driver}},'
    '"scope":{{json .Scope}},"internal":{{json .Internal}},' + LABEL_FORMAT + "}"
)


def require(ok, code):
    if ok is not True:
        raise ValueError("REVIEW11_DATABASE_" + code)


def canonical(value):
    return json.dumps(
        value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False
    ).encode("utf-8")


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def same(left, right, code):
    require(canonical(left) == canonical(right), code)


def decode(raw):
    def pairs(rows):
        result = {}
        for key, value in rows:
            require(key not in result, "JSON")
            result[key] = value
        return result

    def invalid(_value):
        raise ValueError("REVIEW11_DATABASE_JSON")

    try:
        value = json.loads(raw, object_pairs_hook=pairs, parse_constant=invalid)
    except (ValueError, TypeError, UnicodeError, RecursionError):
        raise ValueError("REVIEW11_DATABASE_JSON") from None
    require(type(value) is dict, "JSON")
    return value


def signature(info):
    return (
        info.st_dev,
        info.st_ino,
        info.st_mode,
        info.st_uid,
        info.st_gid,
        info.st_nlink,
        info.st_size,
        info.st_mtime_ns,
        info.st_ctime_ns,
    )


def account():
    """Resolve the fixed historical supervisor account without importing pwd on Windows."""
    import pwd

    try:
        value = pwd.getpwnam("ecs-user")
    except KeyError:
        raise ValueError("REVIEW11_DATABASE_ACCOUNT") from None
    require(
        value.pw_name == "ecs-user"
        and type(value.pw_uid) is int
        and value.pw_uid > 0
        and type(value.pw_gid) is int
        and value.pw_gid > 0
        and value.pw_dir == "/home/ecs-user",
        "ACCOUNT",
    )
    return value


class Snapshot:
    """Three fixed files, held descriptors and every ancestor checked without writes."""

    def __init__(self):
        self.owner = account()
        self.dirs, self.files, self.fds = {}, {}, []

    def __enter__(self):
        return self

    def __exit__(self, *_error):
        for fd in reversed(self.fds):
            os.close(fd)

    def directory(self, path):
        if path in self.dirs:
            return self.dirs[path][0]
        part = PurePosixPath(path)
        parent = None if path == "/" else self.directory(str(part.parent))
        name = "/" if parent is None else part.name
        fd = os.open(
            name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=parent
        )
        self.fds.append(fd)
        info = os.fstat(fd)
        if path == STATE_DIRECTORY:
            require(
                stat.S_ISDIR(info.st_mode)
                and info.st_uid == self.owner.pw_uid
                and info.st_gid == self.owner.pw_gid
                and stat.S_IMODE(info.st_mode) == 0o700,
                "STATE_DIRECTORY",
            )
        else:
            require(
                stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
                "DIRECTORY",
            )
        self.dirs[path] = (fd, parent, name, signature(info)[:5])
        return fd

    def read(self, path):
        require(path in (MANIFEST, TEMPLATE, STATE), "FILE_SCOPE")
        if path in self.files:
            return self.files[path][4]
        item = PurePosixPath(path)
        parent = self.directory(str(item.parent))
        fd = os.open(
            item.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=parent
        )
        self.fds.append(fd)
        before = os.fstat(fd)
        require(
            stat.S_ISREG(before.st_mode)
            and before.st_nlink == 1
            and not before.st_mode & 0o022
            and 0 < before.st_size <= 131072,
            "FILE",
        )
        if path == STATE:
            require(
                before.st_uid == self.owner.pw_uid
                and before.st_gid == self.owner.pw_gid
                and stat.S_IMODE(before.st_mode) == 0o600
                and before.st_size <= 16384,
                "STATE_FILE",
            )
        else:
            require(before.st_uid == 0, "FILE")
        raw = self.read_fd(fd, before.st_size)
        self.files[path] = (fd, parent, item.name, signature(before), raw)
        self.verify()
        return raw

    @staticmethod
    def read_fd(fd, size):
        os.lseek(fd, 0, os.SEEK_SET)
        chunks, remaining = [], size + 1
        while remaining:
            block = os.read(fd, min(remaining, 65536))
            if not block:
                break
            chunks.append(block)
            remaining -= len(block)
        raw = b"".join(chunks)
        require(len(raw) == size, "FILE_CHANGED")
        return raw

    def verify(self):
        require(account() == self.owner, "ACCOUNT_CHANGED")
        for fd, parent, name, original in self.dirs.values():
            require(
                original
                == signature(os.fstat(fd))[:5]
                == signature(os.stat(name, dir_fd=parent, follow_symlinks=False))[:5],
                "DIRECTORY_CHANGED",
            )
        for fd, parent, name, original, raw in self.files.values():
            require(
                original
                == signature(os.fstat(fd))
                == signature(os.stat(name, dir_fd=parent, follow_symlinks=False)),
                "FILE_CHANGED",
            )
            require(
                self.read_fd(fd, len(raw)) == raw and original == signature(os.fstat(fd)),
                "FILE_CHANGED",
            )


def valid_select(sql):
    require(
        type(sql) is str
        and 0 < len(sql.encode()) <= 32768
        and re.match(r"(?is)^SELECT\b", sql.strip()) is not None
        and sql.count(";") == 1
        and sql.rstrip().endswith(";")
        and "\\" not in sql
        and "\x00" not in sql,
        "SQL_SCOPE",
    )
    return sql.strip()[:-1]


def inputs(value):
    require(
        type(value) is dict
        and set(value)
        == {
            "format",
            "sourceCommit",
            "ledger",
            "ledgerSha256",
            "catalogs",
            "activitySql",
            "activityKeys",
            "activitySqlSha256",
            "sourcePins",
        },
        "UNSEALED",
    )
    require(
        value["format"] == "ido-review11-database-observation-inputs-v1"
        and value["sourceCommit"] == SOURCE,
        "SOURCE",
    )
    ledger = value["ledger"]
    require(type(ledger) is list and 0 < len(ledger) <= 1000, "LEDGER_INPUT")
    previous = ""
    for row in ledger:
        require(
            type(row) is dict
            and set(row) == {"id", "checksum"}
            and type(row["id"]) is str
            and re.fullmatch(r"[0-9]{4}_[a-z0-9_]{1,123}", row["id"]) is not None
            and row["id"] > previous
            and type(row["checksum"]) is str
            and re.fullmatch("[a-f0-9]{64}", row["checksum"]) is not None,
            "LEDGER_INPUT",
        )
        previous = row["id"]
    require(previous == SCHEMA and sha(canonical(ledger)) == value["ledgerSha256"], "LEDGER_INPUT")
    catalogs = value["catalogs"]
    require(
        type(catalogs) is dict and set(catalogs) == {"recommendation", "viewingHistory"},
        "CATALOG_INPUT",
    )
    for key, names in {
        "recommendation": [
            "content_recommendation_dismissals",
            "content_recommendation_items",
            "content_recommendation_sessions",
        ],
        "viewingHistory": ["viewing_history"],
    }.items():
        row = catalogs[key]
        require(
            type(row) is dict and set(row) == {"sql", "expected", "sqlSha256", "catalogSha256"},
            "CATALOG_INPUT",
        )
        valid_select(row["sql"])
        require(
            sha(row["sql"].encode()) == row["sqlSha256"]
            and sha(canonical(row["expected"])) == row["catalogSha256"],
            "CATALOG_INPUT",
        )
        expected = row["expected"]
        require(
            type(expected) is dict
            and set(expected) == {"tables"}
            and type(expected["tables"]) is list
            and all(type(t) is dict for t in expected["tables"])
            and [t.get("name") for t in expected["tables"]] == names,
            "CATALOG_INPUT",
        )
    valid_select(value["activitySql"])
    keys = value["activityKeys"]
    require(
        type(keys) is list
        and 1 <= len(keys) <= 64
        and len(set(keys)) == len(keys)
        and all(
            type(k) is str and re.fullmatch("[A-Za-z][A-Za-z0-9]{0,79}", k) is not None
            for k in keys
        )
        and sha(value["activitySql"].encode()) == value["activitySqlSha256"],
        "ACTIVITY_INPUT",
    )
    pins = value["sourcePins"]
    require(type(pins) is dict and 0 < len(pins) <= 600, "SOURCE_PINS")
    for name, pin in pins.items():
        require(
            type(name) is str
            and re.fullmatch(r"[A-Za-z0-9_./-]{1,300}", name) is not None
            and PurePosixPath(name).as_posix() == name
            and not name.startswith("/")
            and ".." not in PurePosixPath(name).parts
            and type(pin) is dict
            and set(pin) == {"bytes", "sha256"}
            and type(pin["bytes"]) is int
            and 0 < pin["bytes"] <= 4 * 1024 * 1024
            and type(pin["sha256"]) is str
            and re.fullmatch("[a-f0-9]{64}", pin["sha256"]) is not None,
            "SOURCE_PINS",
        )
    require(len(canonical(value)) <= 262144, "INPUT_LIMIT")
    return value


def sql_for(expected):
    expected = inputs(expected)
    identity_sql = """SELECT json_build_object('database',current_database(),
 'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()),
 'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),
 'currentUser',current_user,'sessionUser',session_user,
 'readOnly',current_setting('transaction_read_only'),
 'isolation',current_setting('transaction_isolation'),'rowSecurity',current_setting('row_security'),
 'superuser',current_setting('is_superuser'),'inRecovery',pg_is_in_recovery())"""
    ledger_sql = (
        "SELECT coalesce(json_agg(json_build_object('id',id,'checksum',checksum) "
        "ORDER BY id),'[]'::json) FROM (SELECT id,checksum FROM public.app_schema_migrations "
        f"ORDER BY id LIMIT {len(expected['ledger']) + 1}) ledger_rows"
    )
    parts = {
        "identity": identity_sql,
        "ledger": ledger_sql,
        "recommendation": valid_select(expected["catalogs"]["recommendation"]["sql"]),
        "viewingHistory": valid_select(expected["catalogs"]["viewingHistory"]["sql"]),
        "activity": valid_select(expected["activitySql"]),
    }
    ctes = ",\n".join(f'"{key}"(value) AS ({sql})' for key, sql in parts.items())
    fields = ",".join(f"'{key}',(SELECT value FROM \"{key}\")" for key in parts)
    return (
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\n"
        "SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='2s';\n"
        "SET LOCAL idle_in_transaction_session_timeout='10s';\n"
        "SET LOCAL search_path=pg_catalog,public; SET LOCAL timezone='UTC';\n"
        "SET LOCAL row_security=off;\nWITH "
        + ctes
        + "\nSELECT json_build_object("
        + fields
        + ", 'snapshotTime',to_char(current_timestamp at time zone 'UTC',"
        '\'YYYY-MM-DD"T"HH24:MI:SS.US"Z"\'));\nROLLBACK;\n'
    ).encode()


def validate_result(raw, expected):
    value = decode(raw)
    require(
        set(value)
        == {"identity", "ledger", "recommendation", "viewingHistory", "activity", "snapshotTime"},
        "RESULT_SHAPE",
    )
    same(
        value["identity"],
        {
            "database": DATABASE,
            "systemIdentifier": "7683155203019587622",
            "databaseOid": "16384",
            "currentUser": "postgres",
            "sessionUser": "postgres",
            "readOnly": "on",
            "isolation": "repeatable read",
            "rowSecurity": "off",
            "superuser": "on",
            "inRecovery": False,
        },
        "IDENTITY",
    )
    same(value["ledger"], expected["ledger"], "LEDGER")
    for name in ("recommendation", "viewingHistory"):
        same(value[name], expected["catalogs"][name]["expected"], "CATALOG")
    activity = value["activity"]
    require(
        type(activity) is dict
        and set(activity) == set(expected["activityKeys"])
        and all(type(n) is int and 0 <= n <= 9223372036854775807 for n in activity.values()),
        "ACTIVITY_COUNTS",
    )
    require(
        type(value["snapshotTime"]) is str
        and re.fullmatch(
            r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z",
            value["snapshotTime"],
        )
        is not None,
        "SNAPSHOT_TIME",
    )
    return activity, value["snapshotTime"]


def name(role):
    return PROJECT + "-" + ID + "-" + role


def validate_state(value):
    require(
        set(value)
        == {
            "format",
            "executionId",
            "authoritySha256",
            "runtimeTemplateSha256",
            "revision",
            "status",
            "resources",
            "pending",
        },
        "STATE",
    )
    require(
        value["format"] == "ido-linux-supervisor-state-v1"
        and value["executionId"] == ID
        and value["authoritySha256"] == AUTHORITY
        and value["runtimeTemplateSha256"] == TEMPLATE_SHA
        and value["status"] == "ready"
        and value["pending"] is None
        and type(value["revision"]) is int
        and 1 <= value["revision"] <= 2147483647,
        "STATE",
    )
    resources = value["resources"]
    require(type(resources) is dict and set(resources) == set(ROLES), "STATE")
    for kind, roles in ROLES.items():
        rows = resources[kind]
        require(
            type(rows) is dict and set(rows) == roles and len(set(rows.values())) == len(rows),
            "STATE",
        )
        for role, item in rows.items():
            require(
                type(item) is str
                and (
                    item == name(role)
                    if kind == "volume"
                    else re.fullmatch("[a-f0-9]{64}", item) is not None
                ),
                "STATE",
            )
    return resources


def no_config(snapshot):
    parent = snapshot.directory(CONFIG_PARENT)
    require(stat.S_IMODE(os.fstat(parent).st_mode) == 0o700, "DOCKER_CONFIG_PARENT")
    try:
        os.stat(PurePosixPath(CONFIG).name, dir_fd=parent, follow_symlinks=False)
    except FileNotFoundError:
        snapshot.verify()
        return
    raise ValueError("REVIEW11_DATABASE_DOCKER_CONFIG")


def run(snapshot, args, data=b"", timeout=20, limit=131072):
    """Fixed caller argv, bounded stdin/stdout; stderr never leaves the subprocess."""
    no_config(snapshot)
    require(type(data) is bytes and len(data) <= 131072, "COMMAND_INPUT_LIMIT")
    process = None
    try:
        process = subprocess.Popen(
            ["/usr/bin/docker", "--config", CONFIG, "--host", "unix:///var/run/docker.sock", *args],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env=ENVIRONMENT,
            start_new_session=True,
        )
        os.set_blocking(process.stdin.fileno(), False)
        os.set_blocking(process.stdout.fileno(), False)
        output, sent, ended = bytearray(), 0, time.monotonic() + timeout
        with selectors.DefaultSelector() as selector:
            selector.register(process.stdout, selectors.EVENT_READ)
            if data:
                selector.register(process.stdin, selectors.EVENT_WRITE)
            else:
                process.stdin.close()
            while selector.get_map():
                remaining = ended - time.monotonic()
                require(remaining > 0, "COMMAND_TIMEOUT")
                events = selector.select(remaining)
                require(bool(events), "COMMAND_TIMEOUT")
                for key, _event in events:
                    if key.fileobj is process.stdin:
                        sent += os.write(process.stdin.fileno(), data[sent : sent + 4096])
                        if sent == len(data):
                            selector.unregister(process.stdin)
                            process.stdin.close()
                    else:
                        chunk = os.read(process.stdout.fileno(), min(4096, limit + 1 - len(output)))
                        if not chunk:
                            selector.unregister(process.stdout)
                        output.extend(chunk)
                        require(len(output) <= limit, "COMMAND_OUTPUT_LIMIT")
        require(process.wait(timeout=max(0.001, ended - time.monotonic())) == 0, "COMMAND_FAILED")
        no_config(snapshot)
        return bytes(output)
    except subprocess.TimeoutExpired:
        raise ValueError("REVIEW11_DATABASE_COMMAND_TIMEOUT") from None
    finally:
        if process is not None:
            if process.poll() is None:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                process.wait(timeout=2)
            for stream in (process.stdin, process.stdout):
                if stream is not None:
                    stream.close()


class Docker:
    def __init__(self, snapshot):
        self.snapshot = snapshot

    def inspect(self, kind, identifier):
        formats = {
            "container": CONTAINER_FORMAT,
            "volume": VOLUME_FORMAT,
            "network": NETWORK_FORMAT,
        }
        require(
            kind in formats
            and (
                identifier == name("app-db")
                if kind == "volume"
                else re.fullmatch("[a-f0-9]{64}", identifier) is not None
            ),
            "COMMAND_SCOPE",
        )
        return decode(
            run(self.snapshot, ["inspect", "--type", kind, "--format", formats[kind], identifier])
        )

    def query(self, identifier, sql):
        require(
            re.fullmatch("[a-f0-9]{64}", identifier) is not None and sql == sql_for(EXPECTED),
            "COMMAND_SCOPE",
        )
        return run(
            self.snapshot,
            [
                "exec",
                "-i",
                "--user",
                "postgres",
                identifier,
                "psql",
                "-X",
                "--no-password",
                "-h",
                "/var/run/postgresql",
                "-p",
                "5432",
                "-U",
                "postgres",
                "-d",
                DATABASE,
                "-qAt",
                "-v",
                "ON_ERROR_STOP=1",
                "-v",
                "VERBOSITY=sqlstate",
            ],
            sql,
        )


def binding(docker, resources, template):
    service = template["compose"]["services"]["app-db"]
    volume_spec, network_spec = template["volumes"]["app-db"], template["networks"]["app-data"]
    require(
        service["image"] == DB_IMAGE
        and service["container_name"] == name("app-db")
        and service["networks"] == ["app-data"]
        and volume_spec["name"] == name("app-db")
        and network_spec["name"] == name("app-data"),
        "TEMPLATE_SCOPE",
    )
    container = docker.inspect("container", resources["container"]["app-db"])
    volume = docker.inspect("volume", resources["volume"]["app-db"])
    network = docker.inspect("network", resources["network"]["app-data"])
    for key, value in {
        "id": resources["container"]["app-db"],
        "name": "/" + name("app-db"),
        "image": DB_IMAGE,
        "configuredImage": DB_IMAGE,
        "running": True,
        "paused": False,
        "restarting": False,
        "oomKilled": False,
        "dead": False,
        "deployment": ID,
        "role": "app-db",
        "networkMode": name("app-data"),
    }.items():
        same(container.get(key), value, "CONTAINER")
    require(
        type(container.get("restartCount")) is int
        and container["restartCount"] >= 0
        and type(container.get("started")) is str
        and 0 < len(container["started"]) <= 80,
        "CONTAINER",
    )
    same(container.get("portBindings") or {}, {}, "CONTAINER_PORTS")
    for key, value in {
        "name": name("app-db"),
        "driver": "local",
        "scope": "local",
        "optionCount": 0,
        "deployment": ID,
        "role": "app-db",
    }.items():
        same(volume.get(key), value, "VOLUME")
    require(
        type(volume.get("mountpoint")) is str
        and volume["mountpoint"].startswith("/")
        and type(volume.get("created")) is str
        and 0 < len(volume["created"]) <= 80,
        "VOLUME",
    )
    for key, value in {
        "id": resources["network"]["app-data"],
        "name": name("app-data"),
        "driver": "bridge",
        "scope": "local",
        "internal": network_spec["internal"],
        "deployment": ID,
        "role": "app-data",
    }.items():
        same(network.get(key), value, "NETWORK")
    networks = container.get("networks")
    require(type(networks) is dict and set(networks) == {name("app-data")}, "NETWORK")
    same(networks[name("app-data")].get("NetworkID"), network["id"], "NETWORK")
    expected_mounts = {}
    for item in service["volumes"]:
        require(item["target"] not in expected_mounts, "TEMPLATE_SCOPE")
        if item["type"] == "volume":
            require(
                item["source"] == "app-db"
                and item["target"] == "/var/lib/postgresql/data"
                and not item.get("read_only", False),
                "TEMPLATE_SCOPE",
            )
            expected_mounts[item["target"]] = {
                "Type": "volume",
                "Source": volume["mountpoint"],
                "Name": name("app-db"),
                "Driver": "local",
                "RW": True,
            }
        else:
            require(
                item["type"] == "bind"
                and item["read_only"] is True
                and item["target"] == "/candidate-start.sh"
                and item["source"] == BEFORE + "/release/" + ID + "/service-start.sh",
                "TEMPLATE_SCOPE",
            )
            expected_mounts[item["target"]] = {
                "Type": "bind",
                "Source": item["source"],
                "RW": False,
                "Propagation": "rprivate",
            }
    require(set(expected_mounts) == {"/var/lib/postgresql/data", "/candidate-start.sh"}, "MOUNTS")
    mounts = container.get("mounts")
    require(
        type(mounts) is list
        and len(mounts) == len(expected_mounts)
        and {m.get("Destination") for m in mounts} == set(expected_mounts),
        "MOUNTS",
    )
    for item in mounts:
        for key, value in expected_mounts[item["Destination"]].items():
            same(item.get(key), value, "MOUNTS")
    configured = container.get("configuredMounts")
    require(
        type(configured) is list
        and len(configured) == len(expected_mounts)
        and {m.get("Target") for m in configured} == set(expected_mounts),
        "MOUNTS",
    )
    for item in configured:
        require(set(item).issubset({"Type", "Source", "Target", "ReadOnly"}), "MOUNTS")
        expected = expected_mounts[item["Target"]]
        same(item.get("Type"), expected["Type"], "MOUNTS")
        same(item.get("Source"), expected.get("Name", expected["Source"]), "MOUNTS")
        same(item.get("ReadOnly", False), not expected["RW"], "MOUNTS")
    return {"container": container, "volume": volume, "network": network}


def collect(snapshot, docker, expected):
    expected = inputs(expected)
    parent_raw, template_raw, state_raw = (snapshot.read(p) for p in (MANIFEST, TEMPLATE, STATE))
    require(sha(parent_raw) == PARENT_SHA and sha(template_raw) == TEMPLATE_SHA, "RUNTIME_PIN")
    parent, template, state = decode(parent_raw), decode(template_raw), decode(state_raw)
    same(
        parent["files"]["runtime/linux-runtime-template.json"],
        {"bytes": len(template_raw), "sha256": TEMPLATE_SHA},
        "TEMPLATE_PIN",
    )
    require(parent["newTemplateSha256"] == TEMPLATE_SHA, "TEMPLATE_PIN")
    resources = validate_state(state)
    before = binding(docker, resources, template)
    snapshot.verify()
    raw = docker.query(resources["container"]["app-db"], sql_for(expected))
    activity, timestamp = validate_result(raw, expected)
    snapshot.verify()
    after = binding(docker, resources, template)
    same(after, before, "BINDING_CHANGED")
    snapshot.verify()
    return {
        "format": "ido-review11-database-observation-v1",
        "status": "creation-review11-database-observed",
        "partialScope": "database-identity-ledger-four-table-catalogs-activity",
        "sourceCommit": SOURCE,
        "observedSnapshotTimeUtc": timestamp,
        "parentManifestSha256": PARENT_SHA,
        "parentTemplateSha256": TEMPLATE_SHA,
        "ownerStateSha256": sha(state_raw),
        "ownerStateRevision": state["revision"],
        "databaseBindingSha256": sha(canonical(before)),
        "databaseImage": DB_IMAGE,
        "expectedInputsSha256": sha(canonical(expected)),
        "sourcePinsSha256": sha(canonical(expected["sourcePins"])),
        "ledger": {
            "matched": True,
            "entries": len(expected["ledger"]),
            "head": SCHEMA,
            "sha256": expected["ledgerSha256"],
        },
        "catalogs": {
            key: {
                "matched": True,
                "tables": len(row["expected"]["tables"]),
                "sha256": row["catalogSha256"],
            }
            for key, row in expected["catalogs"].items()
        },
        "activityCounts": activity,
        "activitySqlSha256": expected["activitySqlSha256"],
        "activityIsSnapshotObservationOnly": True,
        "singleReadOnlyTransaction": True,
        "fileAndDatabaseBindingsStableDuringObservation": True,
        "additionalBusinessCatalogsVerified": False,
        "writerStabilityVerified": False,
        "rollbackCompatibilityVerified": False,
        "formalPreflightPassed": False,
        "credentialsDecrypted": False,
        "rawRuntimeConfigurationEmitted": False,
        "rawDatabaseRowsEmitted": False,
        "filesWritten": 0,
        "databaseWrites": 0,
        "servicesChanged": False,
        "imagesBuilt": 0,
        "paidCalls": 0,
        "rolloutReady": False,
    }


def main():
    try:
        require(
            sys.platform == "linux"
            and os.geteuid() == 0
            and socket.gethostname().split(".")[0] == "ido-staging-app-01"
            and len(sys.argv) == 1,
            "HOST",
        )
        import resource

        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        with Snapshot() as snapshot:
            result = collect(snapshot, Docker(snapshot), EXPECTED)
        print(json.dumps(result, sort_keys=True, ensure_ascii=False))
        return 0
    except Exception as error:
        code = str(error) if type(error) is ValueError else ""
        if re.fullmatch(r"REVIEW11_DATABASE_[A-Z0-9_]{1,60}", code) is None:
            code = "REVIEW11_DATABASE_REFUSED"
        print(
            json.dumps(
                {
                    "status": "creation-review11-database-observation-refused",
                    "code": code,
                    "filesWritten": 0,
                    "databaseWrites": 0,
                    "servicesChanged": False,
                    "credentialsDecrypted": False,
                    "rawDatabaseRowsEmitted": False,
                    "formalPreflightPassed": False,
                    "rolloutReady": False,
                },
                sort_keys=True,
            )
        )
        return 1


if __name__ == "__main__":
    sys.exit(main())
