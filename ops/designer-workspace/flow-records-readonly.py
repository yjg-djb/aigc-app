"""Fixed candidate flow evidence. Read only; no restart, dispatch or migration."""
import hashlib
import json
import os
import re
import socket
import stat
import subprocess
from pathlib import Path

ID = "34bcd68236c945dcaa6c181b1d505867"
ROOT = Path("/srv/ido-mobile-candidate-v1/workspace-draft-race-20261002-v1")
MANIFEST = "782cc7b5a193b784a136979fd6ea88dde3dea621067115a6234e2ecb7b5dc650"
IMAGES = {
    "api": "sha256:ab7572bc75d3a87b5b67c251e0527c66b8807010b30e216bd492e960906ce9da",
    "agent": "sha256:c6217b934d09149eead18b3f8e35fc668a27888db07fcb4ca4e7fce667097d2c",
    "app-db": "sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b",
}
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C", "LC_ALL": "C"}
FORMAT = ('{"id":{{json .Id}},"image":{{json .Image}},'
          '"running":{{json .State.Running}},"started":{{json .State.StartedAt}},'
          '"restarts":{{json .RestartCount}},'
          '"deployment":{{json (index .Config.Labels "io.ido.mobile-candidate-deployment")}},'
          '"role":{{json (index .Config.Labels "io.ido.mobile-candidate-role")}}}')
SQL = "__FLOW_SQL__"
IDENTITY_SQL = """
select jsonb_build_object(
 'database',current_database(),
 'systemIdentifier',(select system_identifier::text from pg_control_system()),
 'databaseOid',(select oid::text from pg_database where datname=current_database()),
 'schemaHead',(select max(id) from public.app_schema_migrations),
 'workspace',(select jsonb_agg(to_jsonb(v)) from designer_workspace.schema_version v),
 'generation',(select jsonb_agg(to_jsonb(v)) from designer_generation.schema_version v)
);
"""
EXPECTED_IDENTITY = {
    "database": "ido_mobile_candidate_" + ID,
    "systemIdentifier": "7683155203019587622", "databaseOid": "16384",
    "schemaHead": "0138_designer_order_intents",
    "workspace": [{"version": 1, "checksum": "1be4164f38413ae82b419176637fecb0f94dc6684f0e5a67452856dccef136c3"}],
    "generation": [{"version": 1, "checksum": "cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd"}],
}


def require(condition, code):
    if not condition:
        raise ValueError(code)


def run(args, data=None):
    result = subprocess.run(
        ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock", *args],
        input=data, text=True, encoding="utf-8", capture_output=True,
        timeout=20, env=ENV, check=False,
    )
    if result.returncode:
        match = re.search(r"(?:ERROR|FATAL):\s+([A-Z0-9]{5})(?:\s|:|$)", result.stderr)
        raise ValueError("COMMAND_FAILED" + ("_SQLSTATE_" + match[1] if match else ""))
    require(len(result.stdout.encode("utf-8")) <= 65536, "OUTPUT_LIMIT")
    return result.stdout


def manifest():
    path = ROOT / "ai-deployment-manifest.json"
    require(not any(p.is_symlink() for p in [path, *path.parents]), "MANIFEST_LINK")
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and 0 < info.st_size <= 131072, "MANIFEST_METADATA")
        with os.fdopen(fd, "rb", closefd=False) as stream:
            data = stream.read(131073)
        require(hashlib.sha256(data).hexdigest() == MANIFEST, "MANIFEST_CHANGED")
    finally:
        os.close(fd)


def inspect():
    result = {}
    for role, expected in IMAGES.items():
        value = json.loads(run(["inspect", "--type", "container", "--format", FORMAT,
                                "ido-mobile-candidate-v1-" + ID + "-" + role]))
        require(value.get("deployment") == ID and value.get("role") == role
                and value.get("running") is True and value.get("image") == expected
                and re.fullmatch("[a-f0-9]{64}", value.get("id", "")), "RUNTIME_CHANGED")
        result[role] = value
    return result


def query(container, sql):
    transaction = (
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\n"
        "SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='2s';\n"
        "SET LOCAL idle_in_transaction_session_timeout='10s';\n"
        "SET LOCAL search_path=pg_catalog,public; SET LOCAL timezone='UTC';\n"
        + sql + "\nROLLBACK;\n"
    )
    return json.loads(run(["exec", "-i", "--user", "postgres", container,
                          "psql", "-X", "--no-password", "-h", "/var/run/postgresql",
                          "-U", "postgres", "-d", "ido_mobile_candidate_" + ID, "-qAt",
                          "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=sqlstate"], transaction))


def main():
    stage = "host"
    try:
        require(os.geteuid() == 0 and socket.gethostname().split(".")[0] == "ido-staging-app-01", "WRONG_HOST")
        stage = "runtime"
        manifest()
        before = inspect()
        stage = "database-identity"
        container = before["app-db"]["id"]
        require(query(container, IDENTITY_SQL) == EXPECTED_IDENTITY, "DATABASE_IDENTITY_CHANGED")
        stage = "flow-records"
        report = query(container, SQL)
        require(isinstance(report, dict) and report.get("transactionReadOnly") == "on", "READONLY_REQUIRED")
        stage = "recheck"
        require(query(container, IDENTITY_SQL) == EXPECTED_IDENTITY, "DATABASE_IDENTITY_CHANGED")
        require(inspect() == before, "RUNTIME_CHANGED")
        manifest()
        print("IDO_FLOW_READONLY_OK")
        print(json.dumps({"scope": "latest-16-tasks-and-8-sessions", "images": IMAGES}))
        print(json.dumps({"checkedAt": report["checkedAt"], "counts": report["counts"],
                          "taskStates": report["taskStates"]}))
        for item in report["recentSessions"]:
            print("SESSION " + json.dumps(item, separators=(",", ":")))
        for item in report["recentTasks"]:
            print("TASK " + json.dumps(item, separators=(",", ":")))
        print("databaseWrites=0 servicesRestarted=0 paidCalls=0 mobileBuilds=0")
        return 0
    except (ValueError, OSError, KeyError, TypeError, subprocess.SubprocessError) as error:
        code = str(error) if isinstance(error, ValueError) and re.fullmatch("[A-Z0-9_]{1,96}", str(error)) else type(error).__name__
        print(json.dumps({"status": "IDO_FLOW_READONLY_FAILED", "stage": stage, "code": code}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
