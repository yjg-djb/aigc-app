"""Offline fixtures verify collection refusal and output safety; no host evidence is invented."""

import importlib.util
import io
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).parent


def load(name):
    spec = importlib.util.spec_from_file_location(
        name.replace("-", "_"), HERE / (name + ".py")
    )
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
        )
        self.units = {
            "service": b"fixed service entry",
            "timer": b"fixed 04:20 Asia/Shanghai schedule",
        }
        self.expected["retentionFiles"] = {
            kind: dict(bytes=len(raw), sha256=H.sha(raw))
            for kind, raw in self.units.items()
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
                    startedAt="changed"
                    if self.drift and self.inspect_count > 3
                    else "same",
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
            return json.dumps(
                self.detail if "-c" in args else self.expected["agentProof"]
            ).encode()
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
            )
            return ("\n".join(key + "=" + values[key] for key in names)).encode()
        if args[0] == "/usr/bin/journalctl":
            rows = [
                {"MESSAGE": "password=DO_NOT_FORWARD"},
                {
                    "MESSAGE": json.dumps(
                        dict(
                            status="creation-review10-retention-complete",
                            pruned=2,
                            viewingHistoryPruned=0,
                            private="DO_NOT_FORWARD",
                        )
                    ),
                    "__REALTIME_TIMESTAMP": "12345",
                },
            ]
            return "\n".join(json.dumps(row) for row in rows).encode()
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
        )
        self.assertEqual(
            result["status"], "creation-review11-parent-baseline-confirmed"
        )
        self.assertFalse(result["rolloutReady"])
        self.assertEqual(
            result["retention"]["lastPrune"],
            dict(
                status="observed",
                pruned=2,
                viewingHistoryPruned=0,
                journalTimestampMicros="12345",
            ),
        )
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
                set(row)
                & {"build", "restart", "stop", "tag", "pull", "exec", "enable", "start"}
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
            )

    def test_api_proof_mismatch_is_refused(self):
        fixture = Fixture()

        def bad(args, **kwargs):
            return b"{}" if "--entrypoint=node" in args else fixture.run(args, **kwargs)

        with self.assertRaisesRegex(ValueError, "API_PARENT_PROOF_CHANGED"):
            H.collect(
                fixture.expected, "probe", bad, fixture.runtime, fixture.unit_read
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
            files={
                name: dict(bytes=len(raw), sha256=H.sha(raw))
                for name, raw in files.items()
            },
        )
        # Sensitive config stays outside the read scope even when the manifest lists it.
        manifest["files"]["operations/api-environment.json"] = dict(
            bytes=999, sha256="e" * 64
        )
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
            patch.object(
                P, "assemble", return_value=({"first": b"new"}, {"status": "fixture"})
            ),
        ):
            self.assertEqual(P.export("commit", folder), P.export("commit", folder))
            self.assertEqual((Path(folder) / "first").read_bytes(), b"new")


if __name__ == "__main__":
    unittest.main()
