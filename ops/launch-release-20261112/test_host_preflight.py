from datetime import datetime, timezone
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("launch_host_preflight", Path(__file__).with_name("host-preflight.py"))
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)
NOW = datetime(2026, 11, 14, 12, tzinfo=timezone.utc)
SECRET = "SECRET_MUST_NOT_APPEAR_IN_OUTPUT"


def encoded(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode()


class Fixture:
    """Synthetic input to the actual collection/parsing functions; never a host receipt."""
    def __init__(self):
        self.calls = []
        self.containers = {role: {"id": str(index + 1) * 64, "name": "/" + M.PREFIX + role,
                          "image": "sha256:" + str(index + 1) * 64, "running": True,
                          "status": "running", "health": "healthy", "restarts": 0}
                           for index, role in enumerate(M.ROLES)}
        services = {role: {"image": item["image"], "container_name": M.PREFIX + role,
                          "environment": {"PRIVATE_KEY": SECRET}} for role, item in self.containers.items()}
        self.files = {}
        template = encoded({"compose": {"services": services}})
        manifest = encoded({"executionId": M.ID, "destination": M.RUNTIME.as_posix(),
                            "newTemplateSha256": M.digest(template), "schema": "0148_display_payload_erasure_candidate"})
        receipt = encoded({"apiImage": self.containers["api"]["image"], "sourceCommit": "a" * 40,
                           "secret": SECRET})
        complete = encoded({"manifestSha256": M.digest(manifest), "imageReceiptSha256": M.digest(receipt),
                            "apiImage": self.containers["api"]["image"], "agentImage": self.containers["agent"]["image"],
                            "runtime": "after", "servicesHealthy": True, "admissionOpen": True})
        self.files.update({M.RUNTIME / "ai-deployment-manifest.json": manifest,
                           M.RUNTIME / "runtime/linux-runtime-template.json": template,
                           M.COMPLETE: complete, M.IMAGE_RECEIPT: receipt,
                           M.RUNTIME / "admission/open.json": M.ADMISSION})
        self.names = ["20261114T033000Z-12345678", "20261113T033000Z-12345678"]
        for name in self.names:
            self.files[M.BACKUP / name / "receipt.json"] = encoded({"format": "ido-db-daily-backup-v1", "folder": name,
                "status": "verified", "run": "12345678" + "a" * 24, "created": name[:4] + "-" + name[4:6] + "-" + name[6:8] + "T03:30:00Z",
                "encrypted": True, "keySealedWithHostKey": True, "restoreContainersRemoved": True,
                "databasesSnapshotSeparately": True, "liveDatabaseWrites": 0,
                "databases": {role: {"restoreVerified": True, "sha256": "a" * 64, "bytes": 1234,
                                     "roles": [SECRET]} for role in ("app", "identity")}})

    def command(self, kind, target):
        self.calls.append(("command", kind, target))
        M.command_args(kind, target)
        if kind == "container":
            return encoded(self.containers[target])
        if kind == "image":
            return encoded({"id": target, "os": "linux", "architecture": "amd64", "layers": 2})
        base = b"LoadState=loaded\nActiveState=active\nUnitFileState=enabled\n"
        return base if target.endswith(".timer") else base + b"Result=success\nExecMainStatus=0\n"

    def read(self, path, modes=(0o400,)):
        self.calls.append(("read", path, modes))
        if path not in self.files:
            raise FileNotFoundError()
        return self.files[path]

    def journal(self, path, directory=False):
        self.calls.append(("metadata-only", path, directory))
        return {"present": True, "metadataMatches": True, "contentsRead": False}

    def backup_names(self):
        return self.names

    def disk(self):
        return {"totalBytes": 100_000_000_000, "availableBytes": 50_000_000_000}


class HostPreflightTests(unittest.TestCase):
    def test_projection_and_all_bindings_never_claim_deployment(self):
        fixture = Fixture()
        result = M.collect(fixture, NOW)
        self.assertEqual(result["blockers"], [])
        self.assertEqual(result["status"], "observed-requires-release-review")
        for key in ("deploymentReady", "baselineAuthenticated", "writerQuiescenceVerified", "journalAuthenticated", "baselineBackupVerified", "servicesChanged"):
            self.assertIs(result[key], False)
        self.assertNotIn(SECRET, json.dumps(result))
        self.assertEqual(result["facts"]["runtimeBindings"]["apiSourceCommit"], "a" * 40)
        self.assertFalse(any(call[0] == "read" and call[1] == M.KEY for call in fixture.calls))
        self.assertIn(("read", M.IMAGE_RECEIPT, (0o600,)), fixture.calls)

    def test_actual_local_runtime_format_is_accepted_without_host_claim(self):
        baseline = Path(__file__).resolve().parents[2] / ".tmp/creation-display-release-20261111-v1/runtime"
        if not baseline.is_dir():
            self.skipTest("sealed local baseline absent; this does not affect host-only execution")
        fixture = Fixture()
        raw = (baseline / "runtime/linux-runtime-template.json").read_bytes()
        manifest = (baseline / "ai-deployment-manifest.json").read_bytes()
        template = M.decode(raw)
        for role in M.ROLES:
            fixture.containers[role]["image"] = template["compose"]["services"][role]["image"]
        receipt = encoded({"apiImage": fixture.containers["api"]["image"], "sourceCommit": "a" * 40})
        complete = M.decode(fixture.files[M.COMPLETE])
        complete.update(manifestSha256=M.digest(manifest), imageReceiptSha256=M.digest(receipt),
                        apiImage=fixture.containers["api"]["image"], agentImage=fixture.containers["agent"]["image"])
        fixture.files.update({M.RUNTIME / "runtime/linux-runtime-template.json": raw,
                             M.RUNTIME / "ai-deployment-manifest.json": manifest,
                             M.COMPLETE: encoded(complete), M.IMAGE_RECEIPT: receipt})
        result = M.collect(fixture, NOW)
        self.assertEqual(result["blockers"], [])
        self.assertFalse(result["baselineAuthenticated"])

    def test_changed_live_image_is_blocked(self):
        fixture = Fixture()
        fixture.containers["api"]["image"] = "sha256:" + "f" * 64
        result = M.collect(fixture, NOW)
        self.assertIn({"check": "runtimeBindings", "code": "LIVE_IMAGE_TEMPLATE_BINDING"}, result["blockers"])

    def test_template_or_original_receipt_byte_change_is_blocked(self):
        for path, code in ((M.RUNTIME / "runtime/linux-runtime-template.json", "TEMPLATE_HASH"),
                           (M.IMAGE_RECEIPT, "RECEIPT_HASH_BINDING"),
                           (M.RUNTIME / "ai-deployment-manifest.json", "RECEIPT_HASH_BINDING")):
            with self.subTest(path=path):
                fixture = Fixture()
                fixture.files[path] += b"\n"
                self.assertIn({"check": "runtimeBindings", "code": code}, M.collect(fixture, NOW)["blockers"])

    def test_missing_key_is_reported_without_read_or_initialize(self):
        fixture = Fixture()
        fixture.journal = lambda *_: (_ for _ in ()).throw(FileNotFoundError())
        result = M.collect(fixture, NOW)
        self.assertIn({"check": "journalKey", "code": "MISSING"}, result["blockers"])
        self.assertFalse(result["deploymentReady"])

    def test_unknown_errors_are_redacted_and_other_checks_continue(self):
        fixture = Fixture()
        fixture.journal = lambda *_: (_ for _ in ()).throw(RuntimeError(SECRET))
        result = M.collect(fixture, NOW)
        self.assertNotIn(SECRET, json.dumps(result))
        self.assertIn("disk", result["facts"])
        self.assertIn({"check": "journal", "code": "READ_FAILED"}, result["blockers"])

    def test_unhealthy_container_is_explicit_even_when_bindings_match(self):
        fixture = Fixture()
        fixture.containers["agent"]["health"] = "unhealthy"
        result = M.collect(fixture, NOW)
        self.assertIn({"check": "container:agent", "code": "CONTAINER_NOT_HEALTHY"}, result["blockers"])

    def test_old_or_future_backup_never_satisfies_freshness(self):
        for day in (10, 20):
            result = M.collect(Fixture(), NOW.replace(day=day))
            self.assertIn({"check": "backups", "code": "BACKUP_RECEIPT_STALE_OR_FUTURE"}, result["blockers"])

    def test_backup_requires_both_databases_and_verification(self):
        fixture = Fixture()
        path = M.BACKUP / fixture.names[0] / "receipt.json"
        obj = M.decode(fixture.files[path])
        del obj["databases"]["identity"]
        fixture.files[path] = encoded(obj)
        self.assertIn({"check": "backups", "code": "BACKUP_DATABASES"}, M.collect(fixture, NOW)["blockers"])

    def test_stopped_timer_and_absent_admission_are_blockers(self):
        fixture = Fixture()
        command = fixture.command
        fixture.command = lambda kind, target: command(kind, target).replace(b"ActiveState=active", b"ActiveState=inactive") if kind == "unit" else command(kind, target)
        del fixture.files[M.RUNTIME / "admission/open.json"]
        result = M.collect(fixture, NOW)
        self.assertIn({"check": "admission", "code": "MISSING"}, result["blockers"])
        self.assertIn({"check": "unit:" + M.UNITS[0], "code": "UNIT_NOT_READY"}, result["blockers"])

    def test_duplicate_json_nonfinite_and_extra_container_fields_rejected(self):
        for raw in (b'{"x":1,"x":2}', b'{"x":NaN}', b'[]'):
            with self.assertRaises(M.Refused):
                M.decode(raw)
        value = Fixture().containers["api"]
        value["env"] = SECRET
        with self.assertRaisesRegex(M.Refused, "CONTAINER_FIELDS"):
            M.projected_container(encoded(value), "api")

    def test_commands_are_fixed_local_readonly_without_env_projection(self):
        for kind, target in (("container", "api"), ("image", "sha256:" + "a" * 64)):
            cmd = M.command_args(kind, target)
            self.assertEqual(cmd[:3], list(M.DOCKER))
            self.assertEqual(cmd[4], "inspect")
            self.assertNotIn("Env", cmd[6])
        for kind, target in (("exec", "api"), ("container", "api; reboot"), ("unit", "ssh.service"), ("image", "mutable:latest")):
            with self.assertRaises(M.Refused):
                M.command_args(kind, target)

    def test_command_environment_cannot_inherit_remote_docker_or_emit_stderr(self):
        completed = type("Result", (), {"returncode": 0, "stdout": b"{}"})()
        with patch.dict(os.environ, {"DOCKER_HOST": "tcp://remote:2375", "DOCKER_CONTEXT": "remote"}), patch.object(M.subprocess, "run", return_value=completed) as run:
            self.assertEqual(M.run_readonly("container", "api"), b"{}")
            kwargs = run.call_args.kwargs
            self.assertNotIn("DOCKER_HOST", kwargs["env"])
            self.assertEqual(kwargs["stderr"], M.subprocess.DEVNULL)
            self.assertFalse(kwargs.get("shell", False))

    def test_timers_and_services_query_and_require_their_own_exact_fields(self):
        timer, service = M.UNITS[:2]
        raw = b"LoadState=loaded\nActiveState=active\nUnitFileState=enabled\n"
        self.assertEqual(M.command_args("unit", timer)[-1], "--property=LoadState,ActiveState,UnitFileState")
        self.assertEqual(M.command_args("unit", service)[-1], "--property=LoadState,ActiveState,UnitFileState,Result,ExecMainStatus")
        self.assertEqual(M.unit_state(raw, timer), {"LoadState": "loaded", "ActiveState": "active", "UnitFileState": "enabled"})
        self.assertEqual(M.unit_state(raw + b"Result=success\nExecMainStatus=0\n", service)["ExecMainStatus"], "0")
        for invalid, target in ((raw, service), (raw.replace(b"ActiveState=active\n", b""), timer),
                                (raw + b"ExecMainStatus=0\n", timer), (raw + b"Result=success\n", service),
                                (raw + b"ActiveState=active\n", timer)):
            with self.subTest(unit=target, raw=invalid):
                with self.assertRaisesRegex(M.Refused, "UNIT_FIELDS"):
                    M.unit_state(invalid, target)

    def test_wrong_host_or_platform_never_collects(self):
        with patch.object(M.sys, "platform", "linux"), patch.object(M.os, "geteuid", return_value=0, create=True), patch.object(M.socket, "gethostname", return_value="not-the-host"), patch.object(M, "collect") as collect:
            with self.assertRaisesRegex(M.Refused, "WRONG_HOST"):
                M.main([])
            collect.assert_not_called()
        with self.assertRaisesRegex(M.Refused, "NO_ARGUMENTS_SUPPORTED"):
            M.main(["--execute"])

    def test_journal_checks_metadata_without_opening_or_reading_key(self):
        info = type("Metadata", (), {"st_mode": 0o100400, "st_uid": 1000, "st_gid": 0,
                                    "st_nlink": 1, "st_size": 44})()
        with patch.object(M, "directory_chain") as parents, patch.object(Path, "lstat", return_value=info), patch.object(M.os, "open", side_effect=AssertionError("must not open key")):
            result = M.journal_metadata(M.KEY)
            self.assertTrue(result["metadataMatches"])
            self.assertFalse(result["contentsRead"])
            parents.assert_called_once_with(M.KEY.parent, (0, 1000))
            info.st_nlink = 2
            self.assertFalse(M.journal_metadata(M.KEY)["metadataMatches"])
            info.st_nlink = 1
            info.st_size = 45
            self.assertFalse(M.journal_metadata(M.KEY)["metadataMatches"])

    @unittest.skipUnless(os.name == "posix" and hasattr(os, "geteuid") and os.geteuid() == 0, "actual Linux root filesystem fixture")
    def test_real_reader_rejects_links_permissions_multilinks_and_oversize(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "metadata.json"
            path.write_bytes(b'{}')
            path.chmod(0o400)
            self.assertEqual(M.read_metadata(path), b'{}')
            path.chmod(0o644)
            with self.assertRaisesRegex(M.Refused, "FILE_METADATA"):
                M.read_metadata(path)
            path.chmod(0o400)
            alias = Path(folder) / "alias"
            alias.symlink_to(path)
            with self.assertRaises(OSError):
                M.read_metadata(alias)
            alias.unlink()
            os.link(path, alias)
            with self.assertRaisesRegex(M.Refused, "FILE_METADATA"):
                M.read_metadata(path)
            alias.unlink()
            path.chmod(0o600)
            with path.open("wb") as stream:
                stream.truncate(M.MAX_BYTES + 1)
            path.chmod(0o400)
            with self.assertRaisesRegex(M.Refused, "FILE_METADATA"):
                M.read_metadata(path)


if __name__ == "__main__":
    unittest.main()
