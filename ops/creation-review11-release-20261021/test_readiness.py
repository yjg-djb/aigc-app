"""Offline fixtures verify collection refusal and output safety; no host evidence is invented."""

import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).parent


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), HERE / (name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


H = load("host-probe")
P = load("prepare-readiness")


class Fixture:
    def __init__(self):
        self.expected = dict(
            candidateCommit="c" * 40,
            deploymentId="fixture",
            apiImage="sha256:" + "a" * 64,
            agentImage="sha256:" + "b" * 64,
            apiSourceManifestSha256="d" * 64,
            apiProof={"status": "old-api-proof"},
            agentProof={"status": "old-agent-proof"},
            agentSourceCommit="f" * 40,
            retentionUnit="ido-creation-review10-retention-fixture",
            releaseController=P.RELEASE_SOURCE,
            repairController=P.REPAIR_SOURCE,
        )
        self.units = {
            "service": b"fixed service entry",
            "timer": b"fixed 04:20 Asia/Shanghai schedule",
        }
        self.expected["retentionFiles"] = {
            kind: dict(bytes=len(raw), sha256=H.sha(raw)) for kind, raw in self.units.items()
        }
        self.extra_mount = False
        self.health = "healthy"
        self.services = {
            role: {
                "image": self.expected.get(role + "Image", "sha256:" + "e" * 64),
                "volumes": [
                    {
                        "type": "bind",
                        "source": "/srv/runtime/" + role,
                        "target": "/candidate-" + role,
                        "read_only": True,
                    }
                ],
            }
            for role in ("api", "agent", "edge")
        }
        self.detail = dict(
            status="creation-review11-engine-parent-ready",
            sourceCommit="c" * 40,
            parentSourceCommit="f" * 40,
            files=7,
            replacedFiles=6,
            addedFilesAbsent=1,
            dependencyVersions={
                "python": "3.12.1",
                "Pillow": "12.3.0",
                "pydantic": "2.9.0",
            },
            paidCalls=0,
            databaseWrites=0,
        )
        self.calls = []
        self.drift = False
        self.inspect_count = 0
        self.writable_mount = False
        self.timer_active = True
        self.service_state = {}
        self.expected["retentionMaintenance"] = dict(
            path=H.MAINTENANCE_PATH,
            bytes=8,
            sha256=H.sha(b"# source"),
            sourceCommit=P.REPAIR_SOURCE,
            artifactCommit=P.REPAIR_ARTIFACT_COMMIT,
            repairManifestSha256=P.REPAIR_MANIFEST_SHA,
        )
        self.payload = dict(
            status="creation-review10-retention-complete",
            controllerCommit=P.REPAIR_SOURCE,
            pruned=2,
            viewingHistoryPruned=0,
            retentionDays=30,
            viewingHistoryRetentionDays=90,
        )
        self.event = dict(
            MESSAGE=json.dumps(self.payload),
            _PID="123",
            __MONOTONIC_TIMESTAMP="2000",
            _SYSTEMD_UNIT=self.expected["retentionUnit"] + ".service",
        )
        self.journal_rows = [dict(MESSAGE="password=DO_NOT_FORWARD"), self.event]

    def maintenance_read(self, expected):
        return dict(expected["retentionMaintenance"])

    def collect(self):
        return H.collect(
            self.expected, "probe", self.run, self.runtime, self.unit_read, self.maintenance_read
        )

    def unit_read(self, root, name):
        return self.units[name.rsplit(".", 1)[-1]]

    def runtime(self, expected):
        return self.services, {
            "manifestSha256": "sealed",
            "credentialFilesRead": False,
            "rawRuntimeConfigurationEmitted": False,
        }

    def run(self, args, timeout=45):
        self.calls.append(args)
        if "inspect" in args:
            self.inspect_count += 1
            role = args[-1].rsplit("-", 1)[1]
            volume = self.services[role]["volumes"][0]
            return json.dumps(
                dict(
                    id=role + "-id",
                    image=self.services[role]["image"],
                    running=True,
                    restarting=False,
                    startedAt="changed" if self.drift and self.inspect_count > 3 else "same",
                    health=self.health,
                    deployment="fixture",
                    role=role,
                    mounts=[
                        dict(
                            Type="bind",
                            Source=volume["source"],
                            Destination=volume["target"],
                            RW=self.writable_mount,
                        )
                    ]
                    + (
                        [
                            dict(
                                Type="bind",
                                Source="/elsewhere",
                                Destination="/app",
                                RW=True,
                            )
                        ]
                        if self.extra_mount
                        else []
                    ),
                )
            ).encode()
        if "run" in args:
            if "--entrypoint=node" in args:
                return json.dumps(self.expected["apiProof"]).encode()
            return json.dumps(self.detail if "-c" in args else self.expected["agentProof"]).encode()
        if args[0] == "/usr/bin/systemctl":
            unit = args[2]
            names = args[-1].removeprefix("--property=").split(",")
            values = dict(
                LoadState="loaded",
                FragmentPath="/etc/systemd/system/" + unit,
                DropInPaths="",
                NeedDaemonReload="no",
                UnitFileState="enabled",
                ActiveState=("active" if self.timer_active else "inactive")
                if unit.endswith(".timer")
                else "inactive",
                SubState="dead",
                Result="success",
                ExecMainStatus="0",
                MainPID="0",
                ExecMainPID="123",
                ExecMainCode="1",
                ExecMainStartTimestampMonotonic="1000",
            )
            if unit.endswith(".service"):
                values.update(self.service_state)
            return ("\n".join(key + "=" + values[key] for key in names)).encode()
        if args[0] == "/usr/bin/journalctl":
            return "\n".join(json.dumps(row) for row in self.journal_rows).encode()
        raise AssertionError("Unexpected command: " + str(args))


class CollectionTests(unittest.TestCase):
    def test_real_collector_uses_only_read_and_offline_proof_commands(self):
        fixture = Fixture()
        result = H.collect(
            fixture.expected,
            "sealed engine probe",
            fixture.run,
            fixture.runtime,
            fixture.unit_read,
            fixture.maintenance_read,
        )
        self.assertEqual(result["status"], "creation-review11-parent-baseline-confirmed")
        self.assertFalse(result["rolloutReady"])
        self.assertEqual(
            result["retention"]["lastPrune"],
            dict(
                status="observed-current-execution",
                pruned=2,
                viewingHistoryPruned=0,
                retentionDays=30,
                viewingHistoryRetentionDays=90,
                controllerCommit=P.REPAIR_SOURCE,
                execMainPID=123,
                journalMonotonicMicros=2000,
                execMainStartMonotonicMicros=1000,
            ),
        )
        self.assertTrue(result["runtimeAndCodeVerified"])
        self.assertTrue(result["retention"]["maintenanceScriptContentVerified"])
        self.assertTrue(result["retention"]["currentExecutionObserved"])
        self.assertFalse(result["retention"]["naturalTimerExecutionVerified"])
        self.assertFalse(result["retention"]["manualAcceptancePerformed"])
        self.assertFalse(result["retention"]["futureTimerReliabilityVerified"])
        self.assertNotEqual(result["releaseController"], result["repairController"])
        self.assertIn("--boot", next(row for row in fixture.calls if "journalctl" in row[0]))
        self.assertNotIn("DO_NOT_FORWARD", json.dumps(result))
        self.assertNotIn("mounts", json.dumps(result))
        containers = [row for row in fixture.calls if "run" in row]
        self.assertEqual(len(containers), 3)
        for row in containers:
            for flag in (
                "--pull=never",
                "--network=none",
                "--read-only",
                "--cap-drop=ALL",
                "--user=1000:1000",
            ):
                self.assertIn(flag, row)
        for row in fixture.calls:
            self.assertFalse(
                set(row) & {"build", "restart", "stop", "tag", "pull", "exec", "enable", "start"}
            )
            self.assertNotIn(".Config.Env", " ".join(row))

    def test_restart_during_probe_is_refused(self):
        fixture = Fixture()
        fixture.drift = True
        with self.assertRaisesRegex(ValueError, "CONTAINER_DRIFT"):
            H.collect(
                fixture.expected,
                "probe",
                fixture.run,
                fixture.runtime,
                fixture.unit_read,
                fixture.maintenance_read,
            )

    def test_writable_public_bind_is_refused_before_proof_containers(self):
        fixture = Fixture()
        fixture.writable_mount = True
        with self.assertRaisesRegex(ValueError, "LIVE_MOUNT_CHANGED"):
            H.collect(
                fixture.expected,
                "probe",
                fixture.run,
                fixture.runtime,
                fixture.unit_read,
                fixture.maintenance_read,
            )
        self.assertFalse(any("run" in row for row in fixture.calls))

    def test_inactive_timer_is_not_claimed_as_confirmed(self):
        fixture = Fixture()
        fixture.timer_active = False
        with self.assertRaisesRegex(ValueError, "RETENTION_TIMER_INACTIVE"):
            H.collect(
                fixture.expected,
                "probe",
                fixture.run,
                fixture.runtime,
                fixture.unit_read,
                fixture.maintenance_read,
            )

    def test_engine_source_change_is_refused(self):
        fixture = Fixture()
        fixture.detail["sourceCommit"] = "0" * 40
        with self.assertRaisesRegex(ValueError, "AGENT_FILES_UNCONFIRMED"):
            H.collect(
                fixture.expected,
                "probe",
                fixture.run,
                fixture.runtime,
                fixture.unit_read,
                fixture.maintenance_read,
            )

    def test_api_proof_mismatch_is_refused(self):
        fixture = Fixture()

        def bad(args, **kwargs):
            return b"{}" if "--entrypoint=node" in args else fixture.run(args, **kwargs)

        with self.assertRaisesRegex(ValueError, "API_PARENT_PROOF_CHANGED"):
            H.collect(
                fixture.expected,
                "probe",
                bad,
                fixture.runtime,
                fixture.unit_read,
                fixture.maintenance_read,
            )

    def test_extra_mount_cannot_mask_image_source(self):
        fixture = Fixture()
        fixture.extra_mount = True
        with self.assertRaisesRegex(ValueError, "LIVE_MOUNT_CHANGED"):
            H.collect(
                fixture.expected,
                "probe",
                fixture.run,
                fixture.runtime,
                fixture.unit_read,
                fixture.maintenance_read,
            )

    def test_declared_healthcheck_requires_positive_health(self):
        fixture = Fixture()
        fixture.services["api"]["healthcheck"] = {"test": ["CMD", "check"]}
        fixture.health = None
        with self.assertRaisesRegex(ValueError, "LIVE_HEALTH_MISSING"):
            H.collect(
                fixture.expected,
                "probe",
                fixture.run,
                fixture.runtime,
                fixture.unit_read,
                fixture.maintenance_read,
            )

    def test_changed_timer_content_fails_even_when_active(self):
        fixture = Fixture()
        fixture.units["timer"] = b"different schedule"
        with self.assertRaisesRegex(ValueError, "RETENTION_CONTENT_CHANGED"):
            H.collect(
                fixture.expected,
                "probe",
                fixture.run,
                fixture.runtime,
                fixture.unit_read,
                fixture.maintenance_read,
            )

    def test_extra_engine_fields_are_never_forwarded(self):
        fixture = Fixture()
        fixture.detail["secret"] = "DO_NOT_FORWARD"
        with self.assertRaisesRegex(ValueError, "AGENT_PROJECTION"):
            H.collect(
                fixture.expected,
                "probe",
                fixture.run,
                fixture.runtime,
                fixture.unit_read,
                fixture.maintenance_read,
            )

    def test_nonzero_command_never_forwards_stderr(self):
        with patch.object(
            H.subprocess,
            "run",
            return_value=subprocess.CompletedProcess([], 1, b"PRIVATE", b"SECRET"),
        ):
            with self.assertRaisesRegex(ValueError, "^REVIEW11_COMMAND_FAILED$"):
                H.command(["synthetic"])

    def test_main_sanitizes_arbitrary_exception_text(self):
        with (
            patch.object(H.sys, "platform", "linux"),
            patch.object(H.os, "geteuid", return_value=0, create=True),
            patch.object(H.socket, "gethostname", return_value="ido-staging-app-01"),
            patch.object(H, "collect", side_effect=ValueError("DO_NOT_FORWARD")),
            patch("sys.stdout", new_callable=io.StringIO) as stdout,
        ):
            self.assertEqual(H.main(), 1)
            result = json.loads(stdout.getvalue())
            self.assertEqual(result["code"], "REVIEW11_BASELINE_COLLECTION_FAILED")
            self.assertFalse(result["rolloutReady"])
            self.assertNotIn("DO_NOT_FORWARD", stdout.getvalue())


class PublicRuntimeTests(unittest.TestCase):
    def fixture(self, folder):
        root = Path(folder)
        expected = dict(
            deploymentId="fixture",
            apiImage="sha256:" + "a" * 64,
            agentImage="sha256:" + "b" * 64,
            webSourceCommits={"baseline": "c" * 40, "pricing": "c" * 40},
            webSourceManifestSha256="d" * 64,
        )
        files = {
            "runtime/linux-runtime.py": b"# runtime",
            "runtime/linux-start.py": b"# start",
            **{
                "release/fixture/" + name: b"# fixture"
                for name in ("remote-edge.mjs", "api-start.mjs", "agent-start.py")
            },
            "management-web/index.html": b"<html>synthetic</html>",
        }
        files["runtime/linux-runtime-template.json"] = P.canonical(
            {
                "compose": {
                    "services": {
                        "api": {"image": expected["apiImage"]},
                        "agent": {"image": expected["agentImage"]},
                    }
                }
            }
        )
        web = dict(
            format="ido-management-web-v1",
            basePath="/manage/",
            sourceCommits=expected["webSourceCommits"],
            sourceManifestSha256=expected["webSourceManifestSha256"],
            files=[
                dict(
                    path="index.html",
                    bytes=len(files["management-web/index.html"]),
                    sha256=H.sha(files["management-web/index.html"]),
                )
            ],
        )
        files["management-web/management-web-manifest.json"] = P.canonical(web)
        expected["servedWebManifestSha256"] = H.sha(
            files["management-web/management-web-manifest.json"]
        )
        manifest = dict(
            destination="/expected/runtime",
            executionId="fixture",
            newTemplateSha256=H.sha(files["runtime/linux-runtime-template.json"]),
            files={name: dict(bytes=len(raw), sha256=H.sha(raw)) for name, raw in files.items()},
        )
        # Sensitive config stays outside the read scope even when the manifest lists it.
        manifest["files"]["operations/api-environment.json"] = dict(bytes=999, sha256="e" * 64)
        files["ai-deployment-manifest.json"] = P.canonical(manifest)
        expected["runtime"] = dict(
            directory="/expected/runtime",
            manifestSha256=H.sha(files["ai-deployment-manifest.json"]),
            templateSha256=manifest["newTemplateSha256"],
        )
        for name, raw in files.items():
            location = root / name
            location.parent.mkdir(parents=True, exist_ok=True)
            location.write_bytes(raw)
        return expected

    def test_public_snapshot_checks_hashes_without_opening_environment(self):
        with tempfile.TemporaryDirectory() as folder:
            expected = self.fixture(folder)
            _, result = H.public_runtime(expected, folder)
            self.assertEqual(result["verifiedWebFiles"], 1)
            self.assertFalse(result["credentialFilesRead"])
            self.assertFalse(result["rawRuntimeConfigurationEmitted"])
            self.assertFalse(result["allRuntimeFilesVerified"])

    def test_modified_static_asset_is_refused(self):
        with tempfile.TemporaryDirectory() as folder:
            expected = self.fixture(folder)
            (Path(folder) / "management-web/index.html").write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "WEB_FILE_CHANGED"):
                H.public_runtime(expected, folder)

    def test_path_escape_is_refused(self):
        with tempfile.TemporaryDirectory() as folder:
            for name in (
                "../secret",
                "/absolute",
                "a/../secret",
                "a\\secret",
                "C:secret",
            ):
                with (
                    self.subTest(name=name),
                    self.assertRaisesRegex(ValueError, "PUBLIC_PATH"),
                ):
                    H.safe_read(folder, name)


class RetentionEvidenceTests(unittest.TestCase):
    def assert_partial(self, fixture):
        result = fixture.collect()
        self.assertEqual(result["status"], "creation-review11-parent-baseline-partial")
        self.assertTrue(result["runtimeAndCodeVerified"])
        self.assertEqual(result["baselineScope"], "runtime-and-code-only")
        self.assertFalse(result["retention"]["currentExecutionObserved"])
        self.assertNotIn("pruned", result["retention"]["lastPrune"])
        self.assertIn("current retention execution", result["notChecked"])
        self.assertFalse(result["rolloutReady"])
        return result

    def test_incomplete_wrong_or_typed_payloads_are_not_execution_evidence(self):
        for key, value in (
            ("controllerCommit", P.RELEASE_SOURCE),
            ("retentionDays", 31),
            ("viewingHistoryRetentionDays", 91),
            ("pruned", True),
            ("viewingHistoryPruned", False),
            ("retentionDays", True),
            ("pruned", -1),
            ("pruned", "2"),
            ("private", "DO_NOT_FORWARD"),
        ):
            with self.subTest(key=key, value=value):
                fixture = Fixture()
                fixture.payload[key] = value
                fixture.event["MESSAGE"] = json.dumps(fixture.payload)
                result = self.assert_partial(fixture)
                self.assertNotIn("DO_NOT_FORWARD", json.dumps(result))
        fixture = Fixture()
        del fixture.payload["viewingHistoryRetentionDays"]
        fixture.event["MESSAGE"] = json.dumps(fixture.payload)
        self.assert_partial(fixture)

    def test_old_pid_monotonic_or_wrong_unit_cannot_mask_current_execution(self):
        for key, value in (
            ("_PID", "122"),
            ("__MONOTONIC_TIMESTAMP", "999"),
            ("_SYSTEMD_UNIT", "unrelated.service"),
        ):
            with self.subTest(key=key):
                fixture = Fixture()
                fixture.event[key] = value
                self.assert_partial(fixture)

    def test_zero_counts_are_valid(self):
        fixture = Fixture()
        fixture.payload.update(pruned=0, viewingHistoryPruned=0)
        fixture.event["MESSAGE"] = json.dumps(fixture.payload)
        self.assertTrue(fixture.collect()["retention"]["currentExecutionObserved"])

    def test_missing_or_duplicate_journal_is_partial(self):
        for rows in ([], [dict(MESSAGE="not-json")]):
            fixture = Fixture()
            fixture.journal_rows = rows
            self.assert_partial(fixture)
        fixture = Fixture()
        fixture.journal_rows.append(dict(fixture.event))
        self.assert_partial(fixture)

    def test_failed_busy_or_unfinished_service_cannot_reuse_success(self):
        for state in (
            {"ActiveState": "failed", "Result": "exit-code", "ExecMainStatus": "1"},
            {"MainPID": "123"},
            {"ExecMainCode": "2"},
            {"ExecMainPID": "0"},
            {"ExecMainStartTimestampMonotonic": "0"},
        ):
            with self.subTest(state=state):
                fixture = Fixture()
                fixture.service_state = state
                self.assert_partial(fixture)
        fixture = Fixture()
        fixture.event["MESSAGE"] = json.dumps(
            {"status": "creation-review10-retention-skipped-maintenance-busy"}
        )
        self.assert_partial(fixture)
        fixture.journal_rows.append(dict(fixture.event, MESSAGE=json.dumps(fixture.payload)))
        self.assert_partial(fixture)

    def test_journal_unavailable_does_not_erase_verified_code(self):
        fixture = Fixture()
        original = fixture.run

        def run(args, **kwargs):
            if args[0] == "/usr/bin/journalctl":
                raise ValueError("REVIEW11_COMMAND_FAILED")
            return original(args, **kwargs)

        fixture.run = run
        result = self.assert_partial(fixture)
        self.assertEqual(result["retention"]["lastPrune"]["status"], "bounded-journal-unavailable")

    def test_current_execution_changes_during_journal_is_partial(self):
        fixture = Fixture()
        original = fixture.run

        def run(args, **kwargs):
            result = original(args, **kwargs)
            if args[0] == "/usr/bin/journalctl":
                fixture.service_state["ExecMainPID"] = "124"
            return result

        fixture.run = run
        result = self.assert_partial(fixture)
        self.assertEqual(
            result["retention"]["lastPrune"]["status"], "execution-changed-during-observation"
        )

    def test_unit_binding_timer_and_file_drift_are_refused(self):
        for change, code in (
            ("DropInPaths", "RETENTION_UNIT_DRIFT"),
            ("timer", "RETENTION_TIMER_DRIFT"),
            ("content", "RETENTION_CONTENT_CHANGED"),
        ):
            with self.subTest(change=change):
                fixture = Fixture()
                original = fixture.run

                def run(args, original=original, change=change, fixture=fixture, **kwargs):
                    result = original(args, **kwargs)
                    if args[0] == "/usr/bin/journalctl":
                        if change == "timer":
                            fixture.timer_active = False
                        elif change == "content":
                            fixture.units["service"] = b"altered"
                        else:
                            fixture.service_state[change] = "unexpected.conf"
                    return result

                fixture.run = run
                with self.assertRaisesRegex(ValueError, code):
                    fixture.collect()

    def test_maintenance_drift_is_refused(self):
        fixture = Fixture()
        proof = dict(fixture.expected["retentionMaintenance"])
        with patch.object(fixture, "maintenance_read", side_effect=[proof, {"changed": True}]):
            with self.assertRaisesRegex(ValueError, "MAINTENANCE_DRIFT"):
                fixture.collect()


class MaintenanceFileTests(unittest.TestCase):
    """Real synthetic POSIX files in the disposable root container; no server paths read."""

    def setUp(self):
        self.assertEqual(sys.platform, "linux", "Run in the documented cached Linux container")
        self.assertEqual(os.geteuid(), 0, "Synthetic ownership checks require container root")
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        self.root.chmod(0o700)
        self.path = self.root / "release/maintenance.py"
        self.path.parent.mkdir(mode=0o700)
        self.path.write_bytes(b"# source")
        self.path.chmod(0o400)
        self.expected = Fixture().expected

    def test_secure_read_confirms_bytes_without_executing_source(self):
        self.assertEqual(
            H.maintenance(self.expected, self.path), self.expected["retentionMaintenance"]
        )

    def test_hash_size_and_mode_changes_are_refused(self):
        for raw, mode, code in (
            (b"# sourcx", 0o400, "MAINTENANCE_CHANGED"),
            (b"longer than source", 0o400, "MAINTENANCE_FILE"),
            (b"# source", 0o600, "MAINTENANCE_FILE"),
        ):
            with self.subTest(code=code):
                self.path.write_bytes(raw)
                self.path.chmod(mode)
                with self.assertRaisesRegex(ValueError, code):
                    H.maintenance(self.expected, self.path)

    def test_private_and_parent_permissions_are_enforced(self):
        self.root.chmod(0o755)
        with self.assertRaisesRegex(ValueError, "MAINTENANCE_PRIVATE_MODE"):
            H.maintenance(self.expected, self.path)
        self.root.chmod(0o700)
        self.path.parent.chmod(0o777)
        with self.assertRaisesRegex(ValueError, "MAINTENANCE_PARENT"):
            H.maintenance(self.expected, self.path)

    def test_symlink_and_nonregular_files_are_refused(self):
        self.path.unlink()
        self.path.symlink_to(self.root / "missing")
        with self.assertRaises(OSError):
            H.maintenance(self.expected, self.path)
        self.path.unlink()
        os.mkfifo(self.path, 0o400)
        with self.assertRaisesRegex(ValueError, "MAINTENANCE_FILE"):
            H.maintenance(self.expected, self.path)

    def test_hardlink_and_nonroot_ownership_are_refused(self):
        link = self.root / "copy"
        os.link(self.path, link)
        with self.assertRaisesRegex(ValueError, "MAINTENANCE_FILE"):
            H.maintenance(self.expected, self.path)
        link.unlink()
        os.chown(self.path, 101, 101)
        with self.assertRaisesRegex(ValueError, "MAINTENANCE_FILE"):
            H.maintenance(self.expected, self.path)

    def test_parent_link_and_wrong_fixed_path_are_refused(self):
        (self.root / "alias").symlink_to(self.path.parent, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "MAINTENANCE_PARENT"):
            H.maintenance(self.expected, self.root / "alias/maintenance.py")
        self.expected["retentionMaintenance"]["path"] = "/tmp/unapproved.py"
        with self.assertRaisesRegex(ValueError, "MAINTENANCE_PIN"):
            H.maintenance(self.expected, self.path)


class RepairArtifactTests(unittest.TestCase):
    def setUp(self):
        delivery = HERE.parents[1] / P.REPAIR_DELIVERY
        self.candidate = (delivery / "maintenance.py").read_bytes()
        self.manifest = (delivery / "repair-manifest.json").read_bytes()

    def blob(self, commit, name):
        self.assertEqual(commit, P.REPAIR_ARTIFACT_COMMIT)
        self.assertIn(
            name, (P.REPAIR_DELIVERY + "maintenance.py", P.REPAIR_DELIVERY + "repair-manifest.json")
        )
        return self.candidate if name.endswith("maintenance.py") else self.manifest

    def test_fixed_public_artifact_and_ast_controller_match(self):
        with patch.object(P, "blob", side_effect=self.blob):
            result = P.repair_baseline(H.MAINTENANCE_PATH)
        self.assertEqual(result["sha256"], P.REPAIR_SHA)
        self.assertEqual(result["bytes"], 127444)
        self.assertEqual(result["sourceCommit"], P.REPAIR_SOURCE)
        self.assertEqual(result["artifactCommit"], P.REPAIR_ARTIFACT_COMMIT)
        self.assertEqual(result["repairManifestSha256"], P.REPAIR_MANIFEST_SHA)

    def test_candidate_or_manifest_byte_tampering_is_refused(self):
        self.candidate += b"\n"
        with patch.object(P, "blob", side_effect=self.blob):
            with self.assertRaisesRegex(ValueError, "REPAIR_ARTIFACT_MISMATCH"):
                P.repair_baseline(H.MAINTENANCE_PATH)
        self.manifest += b"\n"
        with patch.object(P, "blob", side_effect=self.blob):
            with self.assertRaisesRegex(ValueError, "REPAIR_MANIFEST_CHANGED"):
                P.repair_baseline(H.MAINTENANCE_PATH)

    def test_manifest_semantics_still_refuse_even_with_fixture_hash_pin(self):
        original = json.loads(self.manifest)
        for key, value in (
            ("sourceCommit", P.RELEASE_SOURCE),
            ("maintenanceBytes", True),
            ("maintenanceSha256", "0" * 64),
            ("installed", True),
            ("sqlChanged", True),
            ("changedBundleFiles", ["other.py"]),
        ):
            with self.subTest(key=key):
                self.manifest = P.canonical({**original, key: value})
                with (
                    patch.object(P, "blob", side_effect=self.blob),
                    patch.object(P, "REPAIR_MANIFEST_SHA", P.sha(self.manifest)),
                ):
                    with self.assertRaisesRegex(ValueError, "REPAIR_ARTIFACT_MISMATCH"):
                        P.repair_baseline(H.MAINTENANCE_PATH)

    def test_ast_rejects_controller_mismatch_without_executing_candidate(self):
        # Deliberately re-pin a harmless synthetic artifact to isolate the AST cross-check.
        self.candidate = b"SOURCE_COMMIT = 'unexpected'\nraise RuntimeError('NEVER_EXECUTE')\n"
        manifest = json.loads(self.manifest)
        manifest.update(
            maintenanceBytes=len(self.candidate), maintenanceSha256=P.sha(self.candidate)
        )
        self.manifest = P.canonical(manifest)
        with (
            patch.object(P, "blob", side_effect=self.blob),
            patch.object(P, "REPAIR_SHA", P.sha(self.candidate)),
            patch.object(P, "REPAIR_MANIFEST_SHA", P.sha(self.manifest)),
        ):
            with self.assertRaisesRegex(ValueError, "REPAIR_CONTROLLER_MISMATCH"):
                P.repair_baseline(H.MAINTENANCE_PATH)


class UploadedCommandTests(unittest.TestCase):
    """Execute only a harmless generated fixture wrapper, never the real host probe."""

    def setUp(self):
        self.script = b'print("fixture-only")\n'
        command = P.launch_command(self.script).decode()
        lines = command.splitlines()
        self.assertEqual(
            lines[1],
            'sudo -n /usr/bin/python3 -I -B - "$HOME/'
            + P.PROBE_FILENAME
            + "\" <<'IDO_REVIEW11_BASELINE'",
        )
        self.program = "\n".join(lines[2:-1]) + "\n"
        compile(self.program, "safe-fixture-wrapper", "exec")
        self.assertNotIn("base64", command)
        self.assertNotIn("gzip", command)

    def run_fixture(self, path):
        return subprocess.run(
            [sys.executable, "-I", "-B", "-", str(path)],
            input=self.program.encode(),
            capture_output=True,
            timeout=10,
            check=False,
        )

    def test_held_verified_fixture_bytes_execute(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / P.PROBE_FILENAME
            path.write_bytes(self.script)
            result = self.run_fixture(path)
            self.assertEqual(result.returncode, 0)
            self.assertEqual(result.stdout, b"fixture-only\n")

    def test_tampered_same_size_or_other_size_never_executes(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / P.PROBE_FILENAME
            for raw, code in (
                (b'print("fixture-evil")\n', b"FILE_MISMATCH"),
                (b"raise RuntimeError('SECRET')", b"FILE_SIZE_MISMATCH"),
            ):
                with self.subTest(code=code):
                    path.write_bytes(raw)
                    result = self.run_fixture(path)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertEqual(result.stdout, b"")
                    self.assertIn(code, result.stderr)
                    self.assertNotIn(b"SECRET", result.stderr)

    def test_missing_symlink_and_hardlink_fail_with_closed_codes(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / P.PROBE_FILENAME
            result = self.run_fixture(path)
            self.assertIn(b"FILE_MISSING", result.stderr)
            path.symlink_to(Path(folder) / "missing")
            self.assertIn(b"FILE_UNSAFE", self.run_fixture(path).stderr)
            path.unlink()
            path.write_bytes(self.script)
            os.link(path, Path(folder) / "copy")
            result = self.run_fixture(path)
            self.assertIn(b"FILE_UNSAFE", result.stderr)
            self.assertEqual(result.stdout, b"")


class ExportTests(unittest.TestCase):
    def test_existing_different_output_does_not_partially_write_other_files(self):
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / "second").write_bytes(b"old")
            with patch.object(
                P, "assemble", return_value=({"first": b"new", "second": b"new"}, {})
            ):
                with self.assertRaisesRegex(ValueError, "EXPORT_EXISTS"):
                    P.export("commit", folder)
            self.assertFalse((Path(folder) / "first").exists())
            self.assertEqual((Path(folder) / "second").read_bytes(), b"old")

    def test_template_injection_refuses_missing_or_repeated_markers(self):
        for source in (b"OTHER = None", b"FILES = None\nFILES = None"):
            with self.assertRaisesRegex(ValueError, "TEMPLATE_MARKER"):
                P.inject(source, {"FILES": {}})

    def test_same_export_can_be_read_repeatedly_without_overwriting(self):
        with (
            tempfile.TemporaryDirectory() as folder,
            patch.object(P, "assemble", return_value=({"first": b"new"}, {"status": "fixture"})),
        ):
            self.assertEqual(P.export("commit", folder), P.export("commit", folder))
            self.assertEqual((Path(folder) / "first").read_bytes(), b"new")


if __name__ == "__main__":
    unittest.main()
