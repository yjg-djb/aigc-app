"""Offline synthetic tests; never run Docker, SQL, runtime code or services.

Filesystem tests run as root in a no-network container with TMPDIR on a private
0700 tmpfs. The transport test substitutes a local Python process for Docker.
"""

import contextlib
import copy
import io
import json
import os
import subprocess
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

SOURCE = Path(__file__).with_name("database-observation.py").read_bytes()


def load():
    module = types.ModuleType("database_observation_under_test")
    exec(compile(SOURCE, "database-observation.py", "exec"), module.__dict__)
    return module


def expected(m):
    ledger = [
        {"id": "0137_designer_order_deliveries", "checksum": "a" * 64},
        {"id": m.SCHEMA, "checksum": "b" * 64},
    ]
    catalogs = {}
    for key, names in {
        "recommendation": [
            "content_recommendation_dismissals",
            "content_recommendation_items",
            "content_recommendation_sessions",
        ],
        "viewingHistory": ["viewing_history"],
    }.items():
        value = {"tables": [{"name": name, "rls": True} for name in names]}
        sql = "SELECT json_build_object('tables','[]'::json);\n"
        catalogs[key] = {
            "sql": sql,
            "expected": value,
            "sqlSha256": m.sha(sql.encode()),
            "catalogSha256": m.sha(m.canonical(value)),
        }
    activity_sql = "SELECT json_build_object('jobs',0,'unknownStates',0);\n"
    return {
        "format": "ido-review11-database-observation-inputs-v1",
        "sourceCommit": m.SOURCE,
        "ledger": ledger,
        "ledgerSha256": m.sha(m.canonical(ledger)),
        "catalogs": catalogs,
        "activitySql": activity_sql,
        "activityKeys": ["jobs", "unknownStates"],
        "activitySqlSha256": m.sha(activity_sql.encode()),
        "sourcePins": {"ops/fixed.sql": {"bytes": 1, "sha256": "c" * 64}},
    }


def result(m, e):
    return {
        "identity": {
            "database": m.DATABASE,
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
        "ledger": copy.deepcopy(e["ledger"]),
        "recommendation": copy.deepcopy(e["catalogs"]["recommendation"]["expected"]),
        "viewingHistory": copy.deepcopy(e["catalogs"]["viewingHistory"]["expected"]),
        "activity": {"jobs": 4, "unknownStates": 1},
        "snapshotTime": "2026-10-21T01:02:03.123456Z",
    }


def state(m):
    resources = {
        kind: {
            role: (m.name(role) if kind == "volume" else m.sha((kind + role).encode()))
            for role in roles
        }
        for kind, roles in m.ROLES.items()
    }
    return {
        "format": "ido-linux-supervisor-state-v1",
        "executionId": m.ID,
        "authoritySha256": m.AUTHORITY,
        "runtimeTemplateSha256": m.TEMPLATE_SHA,
        "revision": 17,
        "status": "ready",
        "pending": None,
        "resources": resources,
    }


def template(m):
    service = {
        "image": m.DB_IMAGE,
        "container_name": m.name("app-db"),
        "networks": ["app-data"],
        "volumes": [
            {"type": "volume", "source": "app-db", "target": "/var/lib/postgresql/data"},
            {
                "type": "bind",
                "source": m.BEFORE + "/release/" + m.ID + "/service-start.sh",
                "target": "/candidate-start.sh",
                "read_only": True,
            },
        ],
    }
    return {
        "compose": {"services": {"app-db": service}},
        "volumes": {"app-db": {"name": m.name("app-db")}},
        "networks": {"app-data": {"name": m.name("app-data"), "internal": True}},
        "environmentMustNotBeEmitted": "synthetic-private-config",
    }


class FakeDocker:
    def __init__(self, m, s, t, e):
        self.m, self.reads, self.queries, self.after = m, [], [], None
        volume_path = "/var/lib/docker/volumes/" + m.name("app-db") + "/_data"
        configured = [
            {"Type": "volume", "Source": m.name("app-db"), "Target": "/var/lib/postgresql/data"},
            {
                "Type": "bind",
                "Source": t["compose"]["services"]["app-db"]["volumes"][1]["source"],
                "Target": "/candidate-start.sh",
                "ReadOnly": True,
            },
        ]
        mounts = [
            {
                "Type": "volume",
                "Name": m.name("app-db"),
                "Source": volume_path,
                "Driver": "local",
                "Destination": "/var/lib/postgresql/data",
                "RW": True,
            },
            {
                "Type": "bind",
                "Source": configured[1]["Source"],
                "RW": False,
                "Destination": "/candidate-start.sh",
                "Propagation": "rprivate",
            },
        ]
        self.values = {
            "container": {
                "id": s["resources"]["container"]["app-db"],
                "name": "/" + m.name("app-db"),
                "image": m.DB_IMAGE,
                "configuredImage": m.DB_IMAGE,
                "running": True,
                "paused": False,
                "restarting": False,
                "oomKilled": False,
                "dead": False,
                "started": "2026-10-20T00:00:00Z",
                "restartCount": 0,
                "deployment": m.ID,
                "role": "app-db",
                "networkMode": m.name("app-data"),
                "networks": {
                    m.name("app-data"): {"NetworkID": s["resources"]["network"]["app-data"]}
                },
                "portBindings": {},
                "mounts": mounts,
                "configuredMounts": configured,
            },
            "volume": {
                "name": m.name("app-db"),
                "driver": "local",
                "scope": "local",
                "optionCount": 0,
                "deployment": m.ID,
                "role": "app-db",
                "mountpoint": volume_path,
                "created": "2026-09-01T00:00:00Z",
            },
            "network": {
                "id": s["resources"]["network"]["app-data"],
                "name": m.name("app-data"),
                "driver": "bridge",
                "scope": "local",
                "internal": True,
                "deployment": m.ID,
                "role": "app-data",
            },
        }
        self.response = m.canonical(result(m, e))

    def inspect(self, kind, identifier):
        self.reads.append((kind, identifier))
        value = copy.deepcopy(self.values[kind])
        if self.after and self.queries:
            self.after(kind, value)
        return value

    def query(self, identifier, sql):
        self.queries.append((identifier, sql))
        return self.response


class FakeSnapshot:
    def __init__(self, data):
        self.data, self.reads, self.checks = data, [], 0

    def read(self, path):
        self.reads.append(path)
        return self.data[path]

    def verify(self):
        self.checks += 1


def fixture(m):
    e, t = expected(m), template(m)
    template_raw = m.canonical(t)
    m.TEMPLATE_SHA = m.sha(template_raw)
    s = state(m)
    parent = {
        "files": {
            "runtime/linux-runtime-template.json": {
                "bytes": len(template_raw),
                "sha256": m.TEMPLATE_SHA,
            }
        },
        "newTemplateSha256": m.TEMPLATE_SHA,
    }
    parent_raw = m.canonical(parent)
    m.PARENT_SHA = m.sha(parent_raw)
    snapshot = FakeSnapshot(
        {m.MANIFEST: parent_raw, m.TEMPLATE: template_raw, m.STATE: m.canonical(s)}
    )
    return e, s, t, snapshot, FakeDocker(m, s, t, e)


class ObservationTests(unittest.TestCase):
    def test_success_is_single_transaction_observation_with_nonzero_counts(self):
        m = load()
        e, s, _t, snapshot, docker = fixture(m)
        report = m.collect(snapshot, docker, e)
        self.assertEqual(len(docker.queries), 1)
        self.assertEqual(docker.queries[0][0], s["resources"]["container"]["app-db"])
        self.assertEqual(len(docker.reads), 6)
        self.assertEqual(snapshot.reads, [m.MANIFEST, m.TEMPLATE, m.STATE])
        self.assertGreaterEqual(snapshot.checks, 3)
        self.assertEqual(report["activityCounts"], {"jobs": 4, "unknownStates": 1})
        for key in (
            "writerStabilityVerified",
            "rollbackCompatibilityVerified",
            "formalPreflightPassed",
            "additionalBusinessCatalogsVerified",
            "rolloutReady",
            "credentialsDecrypted",
        ):
            self.assertIs(report[key], False)
        self.assertNotIn("synthetic-private-config", json.dumps(report))
        self.assertNotIn('"checksum"', json.dumps(report))

    def test_sql_readonly_prefix_and_exact_single_aggregate(self):
        m = load()
        sql = m.sql_for(expected(m)).decode()
        self.assertEqual(sql.count("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;"), 1)
        self.assertEqual(sql.count("ROLLBACK;"), 1)
        self.assertIn("SET LOCAL row_security=off;", sql)
        self.assertIn("SET LOCAL statement_timeout='8s';", sql)
        self.assertIn("LIMIT 3", sql)
        self.assertNotIn("COMMIT;", sql)
        for forbidden in ("DELETE ", "INSERT ", "UPDATE ", "CREATE ", "pg_advisory"):
            self.assertNotIn(forbidden, sql)

    def test_multiline_json_is_one_complete_result(self):
        m = load()
        e = expected(m)
        raw = json.dumps(result(m, e), ensure_ascii=False, indent=2).encode()
        self.assertGreater(raw.count(b"\n"), 10)
        counts, stamp = m.validate_result(raw, e)
        self.assertEqual(counts["jobs"], 4)
        self.assertTrue(stamp.endswith("Z"))

    def test_identity_ledger_and_catalog_drift_refused(self):
        m = load()
        e = expected(m)
        for part in (
            "database",
            "systemIdentifier",
            "databaseOid",
            "readOnly",
            "rowSecurity",
            "superuser",
            "sessionUser",
            "isolation",
        ):
            with self.subTest(part=part):
                value = result(m, e)
                value["identity"][part] = "wrong"
                with self.assertRaisesRegex(ValueError, "DATABASE_IDENTITY"):
                    m.validate_result(m.canonical(value), e)
        for action in ("missing", "extra", "checksum", "reversed"):
            with self.subTest(action=action):
                value = result(m, e)
                if action == "missing":
                    value["ledger"].pop()
                elif action == "extra":
                    value["ledger"].append({"id": "0139_extra", "checksum": "f" * 64})
                elif action == "checksum":
                    value["ledger"][0]["checksum"] = "f" * 64
                else:
                    value["ledger"].reverse()
                with self.assertRaisesRegex(ValueError, "DATABASE_LEDGER"):
                    m.validate_result(m.canonical(value), e)
        for key in ("recommendation", "viewingHistory"):
            value = result(m, e)
            value[key]["tables"].pop()
            with self.assertRaisesRegex(ValueError, "DATABASE_CATALOG"):
                m.validate_result(m.canonical(value), e)
        value = result(m, e)
        value["viewingHistory"]["tables"][0]["rls"] = 1
        with self.assertRaisesRegex(ValueError, "DATABASE_CATALOG"):
            m.validate_result(m.canonical(value), e)

    def test_activity_missing_extra_negative_bool_float_or_overflow_refused(self):
        m = load()
        e = expected(m)
        for counts in (
            {"jobs": 0},
            {"jobs": 0, "unknownStates": 0, "extra": 0},
            {"jobs": -1, "unknownStates": 0},
            {"jobs": True, "unknownStates": 0},
            {"jobs": 0.0, "unknownStates": 0},
            {"jobs": 2**63, "unknownStates": 0},
        ):
            with self.subTest(counts=counts):
                value = result(m, e)
                value["activity"] = counts
                with self.assertRaisesRegex(ValueError, "DATABASE_ACTIVITY_COUNTS"):
                    m.validate_result(m.canonical(value), e)

    def test_json_duplicates_nan_and_trailing_output_refused(self):
        m = load()
        for raw in (b'{"a":1,"a":2}', b'{"a":NaN}', b"{}\n{}", b"[]"):
            with self.assertRaisesRegex(ValueError, "DATABASE_JSON"):
                m.decode(raw)

    def test_expected_pins_paths_or_sql_drift_refused_before_docker(self):
        m = load()
        changes = [
            lambda e: e.update(sourceCommit="a" * 40),
            lambda e: e.update(ledgerSha256="0" * 64),
            lambda e: e.update(activitySql=e["activitySql"] + " "),
            lambda e: e["sourcePins"].update({"../private.env": {"bytes": 1, "sha256": "f" * 64}}),
            lambda e: e["catalogs"]["viewingHistory"].update(catalogSha256="0" * 64),
        ]
        for change in changes:
            e, _s, _t, snapshot, docker = fixture(m)
            change(e)
            with self.assertRaises(ValueError):
                m.collect(snapshot, docker, e)
            self.assertEqual(docker.reads, [])
        for sql in ("DELETE FROM x;", "SELECT 1; SELECT 2;", "SELECT 1\\gexec;", "SELECT 1"):
            with self.assertRaisesRegex(ValueError, "DATABASE_SQL_SCOPE"):
                m.valid_select(sql)

    def test_current_round10_authority_passes_and_superseded_authority_refused(self):
        m = load()
        s = state(m)
        current = "646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946"
        self.assertEqual(m.AUTHORITY, current)
        s["authoritySha256"] = current
        self.assertEqual(m.validate_state(s), s["resources"])
        s["authoritySha256"] = "9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6"
        with self.assertRaisesRegex(ValueError, "REVIEW11_DATABASE_STATE"):
            m.validate_state(s)

    def test_state_authority_template_roles_and_revision_are_exact(self):
        m = load()
        mutations = [
            lambda s: s.update(authoritySha256="0" * 64),
            lambda s: s.update(runtimeTemplateSha256="0" * 64),
            lambda s: s.update(revision=True),
            lambda s: s.update(status="starting"),
            lambda s: s.update(pending={"kind": "container", "role": "api"}),
            lambda s: s["resources"]["container"].pop("agent"),
            lambda s: s["resources"]["network"].update(extra="f" * 64),
            lambda s: s["resources"]["volume"].update(**{"app-db": "wrong"}),
        ]
        for mutate in mutations:
            s = state(m)
            mutate(s)
            with self.assertRaises(ValueError):
                m.validate_state(s)

    def test_container_volume_network_mount_tamper_blocks_query(self):
        m = load()
        mutations = [
            lambda d: d.values["container"].update(image="sha256:" + "0" * 64),
            lambda d: d.values["container"].update(running=1),
            lambda d: d.values["container"].update(restarting=True),
            lambda d: d.values["container"].update(restartCount=True),
            lambda d: d.values["container"].update(role="identity-db"),
            lambda d: d.values["container"].update(portBindings={"5432/tcp": []}),
            lambda d: d.values["volume"].update(optionCount=1),
            lambda d: d.values["volume"].update(driver="nfs"),
            lambda d: d.values["network"].update(id="f" * 64),
            lambda d: d.values["container"]["mounts"][0].update(Source="/different"),
            lambda d: d.values["container"]["mounts"].append({"Destination": "/extra"}),
            lambda d: d.values["container"]["configuredMounts"][1].update(ReadOnly=False),
        ]
        for change in mutations:
            e, _s, _t, snapshot, docker = fixture(m)
            change(docker)
            with self.assertRaises(ValueError):
                m.collect(snapshot, docker, e)
            self.assertEqual(docker.queries, [])

    def test_binding_or_file_change_after_query_is_not_success(self):
        m = load()
        e, _s, _t, snapshot, docker = fixture(m)
        docker.after = lambda kind, v: (
            v.update(started="2026-10-21T00:00:00Z") if kind == "container" else None
        )
        with self.assertRaisesRegex(ValueError, "DATABASE_BINDING_CHANGED"):
            m.collect(snapshot, docker, e)
        self.assertEqual(len(docker.queries), 1)
        e, _s, _t, snapshot, docker = fixture(m)
        snapshot.verify = lambda: (_ for _ in ()).throw(
            ValueError("REVIEW11_DATABASE_FILE_CHANGED")
        )
        with self.assertRaisesRegex(ValueError, "DATABASE_FILE_CHANGED"):
            m.collect(snapshot, docker, e)
        self.assertEqual(docker.queries, [])

    def test_fixed_docker_projection_and_exec_have_no_env_or_credentials(self):
        m = load()
        e = expected(m)
        m.EXPECTED = e
        docker = m.Docker(object())
        with patch.object(m, "run", return_value=b"{}") as execute:
            docker.inspect("container", "f" * 64)
            args = execute.call_args.args[1]
            self.assertEqual(args[:3], ["inspect", "--type", "container"])
            self.assertIn(".ID", args[4])
            self.assertNotIn(".Config.Env", args[4])
            docker.query("f" * 64, m.sql_for(e))
            args = execute.call_args.args[1]
            self.assertEqual(args[:5], ["exec", "-i", "--user", "postgres", "f" * 64])
            self.assertIn("--no-password", args)
            self.assertIn("/var/run/postgresql", args)
            self.assertIn(m.DATABASE, args)
            with self.assertRaisesRegex(ValueError, "DATABASE_COMMAND_SCOPE"):
                docker.query("f" * 64, b"SELECT 1;")

    def test_bounded_transport_uses_fixed_socket_no_stderr_and_no_retry(self):
        m = load()
        real_popen = subprocess.Popen
        calls = []

        def substitute(args, **kwargs):
            calls.append((args, kwargs))
            return real_popen(
                [
                    sys.executable,
                    "-c",
                    "import sys; data=sys.stdin.buffer.read(); sys.stderr.write('private-error'); "
                    "sys.stdout.buffer.write(data)",
                ],
                **kwargs,
            )

        with (
            patch.object(m, "no_config"),
            patch.object(m.subprocess, "Popen", side_effect=substitute),
        ):
            raw = m.run(object(), ["synthetic"], b"fixture-json", timeout=2, limit=32)
        self.assertEqual(raw, b"fixture-json")
        self.assertEqual(len(calls), 1)
        self.assertEqual(
            calls[0][0][:5],
            ["/usr/bin/docker", "--config", m.CONFIG, "--host", "unix:///var/run/docker.sock"],
        )
        self.assertIs(calls[0][1]["stderr"], subprocess.DEVNULL)
        self.assertEqual(calls[0][1]["env"], m.ENVIRONMENT)

    def test_transport_overflow_failure_and_timeout_never_leak_stderr(self):
        m = load()
        real_popen = subprocess.Popen
        for script, code, timeout in (
            ("import sys;sys.stdout.write('x'*65)", "OUTPUT_LIMIT", 2),
            ("import sys;sys.stderr.write('private-error');sys.exit(7)", "COMMAND_FAILED", 2),
            ("import time;time.sleep(1)", "COMMAND_TIMEOUT", 0.05),
        ):

            def substitute(_args, script=script, **kwargs):
                return real_popen([sys.executable, "-c", script], **kwargs)

            with (
                patch.object(m, "no_config"),
                patch.object(m.subprocess, "Popen", side_effect=substitute),
            ):
                with self.assertRaisesRegex(ValueError, code) as failure:
                    m.run(object(), [], timeout=timeout, limit=64)
            self.assertNotIn("private-error", str(failure.exception))

    def test_main_refuses_wrong_host_without_reading_files(self):
        m = load()
        stream = io.StringIO()
        with (
            patch.object(m.socket, "gethostname", return_value="wrong"),
            contextlib.redirect_stdout(stream),
        ):
            self.assertEqual(m.main(), 1)
        report = json.loads(stream.getvalue())
        self.assertEqual(report["code"], "REVIEW11_DATABASE_HOST")
        self.assertFalse(report["rolloutReady"])


class AccountTests(unittest.TestCase):
    def test_fixed_account_requires_positive_ids_and_exact_home(self):
        m = load()
        good = types.SimpleNamespace(
            pw_name="ecs-user", pw_uid=1001, pw_gid=1002, pw_dir="/home/ecs-user"
        )
        resolver = unittest.mock.Mock(return_value=good)
        with patch.dict(sys.modules, {"pwd": types.SimpleNamespace(getpwnam=resolver)}):
            self.assertIs(m.account(), good)
            resolver.assert_called_once_with("ecs-user")
            for changes in (
                {"pw_name": "other"},
                {"pw_uid": 0},
                {"pw_uid": True},
                {"pw_gid": 0},
                {"pw_gid": -1},
                {"pw_dir": "/root"},
            ):
                value = copy.copy(good)
                value.__dict__.update(changes)
                resolver.return_value = value
                with self.assertRaisesRegex(ValueError, "REVIEW11_DATABASE_ACCOUNT"):
                    m.account()
            resolver.side_effect = KeyError("synthetic missing account")
            with self.assertRaisesRegex(ValueError, "^REVIEW11_DATABASE_ACCOUNT$"):
                m.account()

    def test_public_input_loading_does_not_require_pwd(self):
        with patch.dict(sys.modules, {"pwd": None}):
            m = load()
            self.assertEqual(m.inputs(expected(m))["sourceCommit"], m.SOURCE)
            self.assertTrue(m.sql_for(expected(m)).endswith(b"ROLLBACK;\n"))


class FileTests(unittest.TestCase):
    def setUp(self):
        self.m = load()
        self.service_account = types.SimpleNamespace(
            pw_name="ecs-user", pw_uid=1001, pw_gid=1002, pw_dir="/home/ecs-user"
        )
        account_patch = patch.object(self.m, "account", return_value=self.service_account)
        self.account_lookup = account_patch.start()
        self.addCleanup(account_patch.stop)
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        root = Path(self.temporary.name)
        root.chmod(0o700)
        public, private, config = (root / n for n in ("public", "state", "config"))
        for folder in (public, private, config):
            folder.mkdir(mode=0o700)
        m = self.m
        m.MANIFEST, m.TEMPLATE = str(public / "manifest.json"), str(public / "template.json")
        m.STATE_DIRECTORY, m.STATE = str(private), str(private / "state.json")
        m.CONFIG_PARENT, m.CONFIG = str(config), str(config / ".config-must-not-exist")
        for filename in (m.MANIFEST, m.TEMPLATE, m.STATE):
            Path(filename).write_bytes(b'{"synthetic":true}')
            Path(filename).chmod(0o600 if filename == m.STATE else 0o444)
        for path in (m.STATE_DIRECTORY, m.STATE):
            os.chown(path, self.service_account.pw_uid, self.service_account.pw_gid)

    @staticmethod
    def set_mode(path, mode):
        previous = os.stat(path)
        os.chown(path, 0, 0)
        try:
            Path(path).chmod(mode)
        finally:
            os.chown(path, previous.st_uid, previous.st_gid)

    def test_held_three_files_and_absent_config_pass_without_writes(self):
        m = self.m
        for path in (m.STATE_DIRECTORY, m.STATE):
            self.assertEqual((os.stat(path).st_uid, os.stat(path).st_gid), (1001, 1002))
        with m.Snapshot() as snapshot:
            for path in (m.MANIFEST, m.TEMPLATE, m.STATE):
                self.assertEqual(snapshot.read(path), b'{"synthetic":true}')
            m.no_config(snapshot)
            snapshot.verify()
        self.assertFalse(Path(m.CONFIG).exists())

    def test_state_root_owner_other_owner_or_wrong_gid_refused(self):
        m = self.m
        for path in (m.STATE_DIRECTORY, m.STATE):
            for uid, gid in ((0, 1002), (1003, 1002), (1001, 0), (1001, 1003)):
                with self.subTest(path=path, uid=uid, gid=gid):
                    os.chown(path, uid, gid)
                    try:
                        with (
                            m.Snapshot() as snapshot,
                            self.assertRaisesRegex(
                                ValueError, "REVIEW11_DATABASE_STATE_(DIRECTORY|FILE)"
                            ),
                        ):
                            snapshot.read(m.STATE)
                    finally:
                        os.chown(path, 1001, 1002)

    def test_runtime_files_ancestors_and_config_still_require_root(self):
        m = self.m
        for path in (m.MANIFEST, m.TEMPLATE, str(Path(m.MANIFEST).parent), m.CONFIG_PARENT):
            with self.subTest(path=path):
                original = os.stat(path)
                os.chown(path, 1001, original.st_gid)
                try:
                    with (
                        m.Snapshot() as snapshot,
                        self.assertRaisesRegex(ValueError, "REVIEW11_DATABASE_(DIRECTORY|FILE)"),
                    ):
                        if path == m.CONFIG_PARENT:
                            m.no_config(snapshot)
                        else:
                            snapshot.read(m.TEMPLATE if path == m.TEMPLATE else m.MANIFEST)
                finally:
                    os.chown(path, original.st_uid, original.st_gid)

    def test_account_changes_after_held_read_are_refused(self):
        m = self.m
        for field, value in (("pw_uid", 1003), ("pw_gid", 1003), ("pw_dir", "/other")):
            with self.subTest(field=field):
                self.account_lookup.return_value = self.service_account
                with m.Snapshot() as snapshot:
                    snapshot.read(m.STATE)
                    changed = copy.copy(self.service_account)
                    setattr(changed, field, value)
                    self.account_lookup.return_value = changed
                    with self.assertRaisesRegex(ValueError, "REVIEW11_DATABASE_ACCOUNT_CHANGED"):
                        snapshot.verify()
        self.account_lookup.return_value = self.service_account

    def test_state_exact_16k_limit_is_preserved(self):
        m = self.m
        Path(m.STATE).write_bytes(b"x" * 16384)
        with m.Snapshot() as snapshot:
            self.assertEqual(len(snapshot.read(m.STATE)), 16384)
        Path(m.STATE).write_bytes(b"x" * 16385)
        with m.Snapshot() as snapshot, self.assertRaisesRegex(ValueError, "STATE_FILE"):
            snapshot.read(m.STATE)

    def test_state_wrong_mode_or_nonprivate_directory_refused(self):
        m = self.m
        self.set_mode(m.STATE, 0o644)
        with m.Snapshot() as snapshot, self.assertRaisesRegex(ValueError, "STATE_FILE"):
            snapshot.read(m.STATE)
        self.set_mode(m.STATE, 0o600)
        self.set_mode(m.STATE_DIRECTORY, 0o755)
        with m.Snapshot() as snapshot, self.assertRaisesRegex(ValueError, "STATE_DIRECTORY"):
            snapshot.read(m.STATE)

    def test_symlink_hardlink_and_world_writable_parent_refused(self):
        m = self.m
        original = Path(m.MANIFEST)
        link = original.with_name("hardlink")
        os.link(original, link)
        with m.Snapshot() as snapshot, self.assertRaisesRegex(ValueError, "FILE"):
            snapshot.read(m.MANIFEST)
        link.unlink()
        original.unlink()
        original.symlink_to(m.TEMPLATE)
        with m.Snapshot() as snapshot, self.assertRaises(OSError):
            snapshot.read(m.MANIFEST)
        original.unlink()
        original.write_bytes(b"{}")
        original.chmod(0o444)
        original.parent.chmod(0o777)
        with m.Snapshot() as snapshot, self.assertRaisesRegex(ValueError, "DIRECTORY"):
            snapshot.read(m.MANIFEST)

    def test_content_or_named_file_replacement_after_read_refused(self):
        m = self.m
        with m.Snapshot() as snapshot:
            snapshot.read(m.MANIFEST)
            Path(m.MANIFEST).write_bytes(b'{"synthetic":null}')
            with self.assertRaisesRegex(ValueError, "FILE_CHANGED"):
                snapshot.verify()
        with m.Snapshot() as snapshot:
            snapshot.read(m.TEMPLATE)
            path = Path(m.TEMPLATE)
            path.unlink()
            path.write_bytes(b'{"synthetic":true}')
            path.chmod(0o444)
            with self.assertRaisesRegex(ValueError, "FILE_CHANGED"):
                snapshot.verify()

    def test_absent_config_appearance_or_dangling_link_refused(self):
        m = self.m
        with m.Snapshot() as snapshot:
            m.no_config(snapshot)
            Path(m.CONFIG).mkdir(mode=0o700)
            with self.assertRaisesRegex(ValueError, "DOCKER_CONFIG"):
                m.no_config(snapshot)
        Path(m.CONFIG).rmdir()
        Path(m.CONFIG).symlink_to(Path(m.CONFIG).with_name("missing"), target_is_directory=True)
        with m.Snapshot() as snapshot, self.assertRaisesRegex(ValueError, "DOCKER_CONFIG"):
            m.no_config(snapshot)


if __name__ == "__main__":
    unittest.main()
