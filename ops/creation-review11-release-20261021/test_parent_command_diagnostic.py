"""Only synthetic main and fake subprocess: no real host commands or maintenance."""

import ast
import hashlib
import importlib.util
import io
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).parent
SPEC = importlib.util.spec_from_file_location(
    "parent_diagnostic", HERE / "diagnose-parent-command.py"
)
D = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(D)
SEALED = (
    HERE.parents[1] / "deliverables/creation-review11-release-20261021-preflight-v2/"
    "creation-review11-host-baseline-v2.py"
).read_bytes()
TREE = ast.parse(SEALED)
NAMES = {"EXPECTED", "ENGINE_PROBE", "ENV", "DOCKER", "INSPECT_FORMAT", "SERVICE_NUMBERS"}
DATA = {
    n.targets[0].id: ast.literal_eval(n.value)
    for n in TREE.body
    if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name) and n.targets[0].id in NAMES
}
# This pure subprocess wrapper is copied into the synthetic program to test its default binding.
COMMAND = next(
    ast.get_source_segment(SEALED.decode(), n)
    for n in TREE.body
    if isinstance(n, ast.FunctionDef) and n.name == "command"
)


def fixture(commands, baseline=None):
    definitions = "\n".join(f"{name} = {value!r}" for name, value in DATA.items())
    if baseline is None:
        baseline = dict.fromkeys(D.BASELINE_FIELDS, None)
        baseline.update(
            status="creation-review11-parent-baseline-partial",
            format="ido-review11-parent-baseline-v2",
            rolloutReady=False,
        )
    exit_code = 1 if baseline.get("status") == "creation-review11-parent-baseline-refused" else 0
    return (
        "import json, subprocess\n" + definitions + "\n"
        "def require(ok, code):\n    if not ok: raise ValueError(code)\n" + COMMAND + "\n"
        "def invoke(args, timeout, run=command):\n    return run(args, timeout)\n"
        f"COMMANDS={commands!r}\nBASELINE={baseline!r}\n"
        "def main():\n"
        "    try:\n"
        "        for args, timeout in COMMANDS: invoke(args, timeout)\n"
        "    except Exception as error:\n"
        "        code = 'REVIEW11_COMMAND_FAILED'\n"
        "        if isinstance(error, ValueError): code = str(error)\n"
        "        print(json.dumps(dict(\n"
        "            status='creation-review11-parent-baseline-refused', code=code)))\n"
        "        return 1\n"
        f"    print(json.dumps(BASELINE))\n    return {exit_code}\n"
    ).encode()


class TraceTests(unittest.TestCase):
    def setUp(self):
        self.phases = D.command_phases(DATA)
        self.args = list(
            next(args for args, phase in self.phases.items() if phase == "engine-file-proof")
        )
        self.raw = fixture([(self.args, 180)])
        self.calls = []

    def runner(self, args, **kwargs):
        self.calls.append((args, kwargs))
        return subprocess.CompletedProcess(args, 0, b"PRIVATE_STDOUT", b"PRIVATE_STDERR")

    def test_fixed_sealed_file_and_expected_command_count(self):
        self.assertEqual(len(SEALED), D.SIZE)
        self.assertEqual(hashlib.sha256(SEALED).hexdigest(), D.SHA)
        self.assertEqual(len(self.phases), 9)
        self.assertIn(
            "CREATION_REVIEW11_AGENT_DEPENDENCY_VERSION", D.literals(DATA["ENGINE_PROBE"])
        )

    def test_all_known_commands_preserve_defaults_and_exact_arguments(self):
        commands = [
            (list(args), 180 if "proof" in phase else 45) for args, phase in self.phases.items()
        ]
        result = D.diagnose(fixture(commands), self.runner)
        self.assertEqual(result["commandsObserved"], 9)
        self.assertEqual(result["baselineMainReturnCode"], 0)
        self.assertEqual(result["baselineStatus"], "creation-review11-parent-baseline-partial")
        self.assertIsNone(result["failedPhase"])
        for (args, kwargs), (expected, timeout) in zip(self.calls, commands, strict=True):
            self.assertEqual(args, expected)
            self.assertEqual(
                kwargs, dict(env=DATA["ENV"], capture_output=True, timeout=timeout, check=False)
            )
        self.assertNotIn("PRIVATE", json.dumps(result))
        self.assertFalse(result["rolloutReady"])
        self.assertFalse(result["automaticRetry"])

    def test_each_phase_failure_is_captured_without_retry(self):
        for args, phase in self.phases.items():
            with self.subTest(phase=phase):
                completed = subprocess.CompletedProcess(list(args), 17, b"SECRET", b"SECRET")
                with patch.object(D.subprocess, "run", return_value=completed) as runner:
                    result = D.diagnose(fixture([(list(args), 45)]), runner)
                runner.assert_called_once()
                self.assertEqual(result["failedPhase"], phase)
                self.assertEqual(result["returnCode"], 17)
                self.assertEqual(result["baselineCode"], "REVIEW11_COMMAND_FAILED")
                self.assertNotIn("SECRET", json.dumps(result))

    def test_engine_json_and_verifier_literal_codes_only(self):
        payload = b'{"code":"CREATION_REVIEW11_AGENT_DEPENDENCY_VERSION","secret":"HIDDEN"}\n'
        error = (
            b"REVIEW_STYLE_COLOURS\nCREATION_REVIEW9_FONT_INTER\n"
            b"REVIEW11_UNKNOWN_SECRET\nMY_PRIVATE_TOKEN\nPermissionError: HIDDEN\n"
        )
        result = D.diagnose(
            self.raw, lambda *a, **k: subprocess.CompletedProcess(a, 1, payload, error)
        )
        self.assertEqual(
            result["errorCodes"],
            [
                "CREATION_REVIEW11_AGENT_DEPENDENCY_VERSION",
                "CREATION_REVIEW9_FONT_INTER",
                "REVIEW_STYLE_COLOURS",
            ],
        )
        self.assertEqual(result["exceptionClass"], "PermissionError")
        self.assertNotIn("HIDDEN", json.dumps(result))
        self.assertNotIn("UNKNOWN_SECRET", json.dumps(result))

    def test_code_extraction_is_bounded_and_does_not_expose_nested_secrets(self):
        result = subprocess.CompletedProcess(
            [], 1, b"x" * 65536 + b"REVIEW_STYLE_COLOURS", b'[]\n{"code":[],"secret":"HIDDEN"}\n'
        )
        self.assertEqual(D.error_details(result, D.CODES), ([], []))

    def test_timeout_and_os_error_report_class_without_details(self):
        for error, name in (
            (subprocess.TimeoutExpired("SECRET", 180), "TimeoutExpired"),
            (PermissionError("SECRET"), "PermissionError"),
        ):
            with (
                self.subTest(name=name),
                patch.object(D.subprocess, "run", side_effect=error) as run,
            ):
                result = D.diagnose(self.raw, run)
                run.assert_called_once()
                self.assertEqual(result["exceptionClass"], name)
                self.assertEqual(result["failedPhase"], "engine-file-proof")
                self.assertEqual(result["baselineMainReturnCode"], 1)
                self.assertNotIn("SECRET", json.dumps(result))

    def test_unknown_or_weakened_command_is_never_called(self):
        for args in (
            ["/usr/bin/systemctl", "start", "anything"],
            ["/bin/sh", "-c", "SECRET"],
            [x for x in self.args if x != "--network=none"],
            ["different-image" if x == DATA["EXPECTED"]["agentImage"] else x for x in self.args],
        ):
            with self.subTest(args=args[:2]):
                result = D.diagnose(fixture([(args, 180)]), self.runner)
                self.assertEqual(result["failedPhase"], "unknown-command")
                self.assertEqual(result["errorCodes"], ["DIAGNOSTIC_ARGV_REFUSED"])
                self.assertEqual(self.calls, [])
                self.assertNotIn("SECRET", json.dumps(result))

    def test_valid_full_baseline_is_preserved_without_another_run(self):
        for state in ("confirmed", "partial"):
            baseline = dict.fromkeys(D.BASELINE_FIELDS, None)
            baseline.update(
                format="ido-review11-parent-baseline-v2",
                rolloutReady=False,
                status="creation-review11-parent-baseline-" + state,
            )
            result = D.diagnose(fixture([], baseline), self.runner)
            self.assertTrue(result["baselineReceiptEmitted"])
            self.assertEqual(result["baselineReceipt"], baseline)
            self.assertEqual(self.calls, [])

    def test_unrecognized_stdout_or_extra_fields_are_not_forwarded(self):
        baseline = dict.fromkeys(D.BASELINE_FIELDS, None)
        baseline.update(
            format="ido-review11-parent-baseline-v2",
            rolloutReady=False,
            status="creation-review11-parent-baseline-confirmed",
            secret="HIDDEN",
        )
        result = D.diagnose(fixture([], baseline), self.runner)
        self.assertFalse(result["baselineReceiptEmitted"])
        self.assertNotIn("HIDDEN", json.dumps(result))
        raw = fixture([]).replace(b"print(json.dumps(BASELINE))", b"print('HIDDEN')")
        result = D.diagnose(raw, self.runner)
        self.assertEqual(result["baselineCode"], "DIAGNOSTIC_BASELINE_OUTPUT_UNRECOGNIZED")
        self.assertNotIn("HIDDEN", json.dumps(result))

    def test_refused_receipt_projection_drops_extra_data(self):
        baseline = dict(
            status="creation-review11-parent-baseline-refused",
            code="REVIEW11_COMMAND_FAILED",
            secret="HIDDEN",
        )
        result = D.diagnose(fixture([], baseline), self.runner)
        self.assertEqual(
            result["baselineReceipt"],
            dict(status=baseline["status"], code=baseline["code"], rolloutReady=False),
        )
        self.assertNotIn("HIDDEN", json.dumps(result))

    def test_inconsistent_main_return_code_and_status_is_not_forwarded(self):
        raw = fixture([]).replace(b"return 0", b"return 1")
        result = D.diagnose(raw, self.runner)
        self.assertFalse(result["baselineReceiptEmitted"])
        raw = fixture(
            [],
            dict(
                status="creation-review11-parent-baseline-refused", code="REVIEW11_COMMAND_FAILED"
            ),
        ).replace(b"return 1", b"return 0")
        result = D.diagnose(raw, self.runner)
        self.assertFalse(result["baselineReceiptEmitted"])
        self.assertEqual(result["baselineCode"], "DIAGNOSTIC_BASELINE_OUTPUT_UNRECOGNIZED")
        with (
            patch.object(D.socket, "gethostname", return_value="ido-staging-app-01"),
            patch.object(D.os, "geteuid", return_value=0),
            patch.object(D, "read_upload", return_value=b"unused"),
            patch.object(D, "diagnose", return_value=result),
            patch("sys.stdout", new_callable=io.StringIO),
        ):
            self.assertEqual(D.main(), 1)


class UploadTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.path = Path(self.folder.name) / "synthetic.py"
        self.path.write_bytes(b"# fixture only\n")
        self.size = patch.object(D, "SIZE", self.path.stat().st_size)
        self.sha = patch.object(D, "SHA", hashlib.sha256(self.path.read_bytes()).hexdigest())
        self.size.start()
        self.sha.start()
        self.addCleanup(self.size.stop)
        self.addCleanup(self.sha.stop)

    def test_reads_held_bytes_without_executing_them(self):
        self.assertEqual(D.read_upload(self.path), b"# fixture only\n")

    def test_same_size_tamper_and_wrong_size_are_refused(self):
        self.path.write_bytes(b"# changed only\n")
        with self.assertRaisesRegex(ValueError, "UPLOAD_CHANGED"):
            D.read_upload(self.path)
        self.path.write_bytes(b"# changed")
        with self.assertRaisesRegex(ValueError, "UPLOAD_FILE"):
            D.read_upload(self.path)

    def test_missing_symlink_hardlink_and_parent_link_are_refused(self):
        link = self.path.parent / "link.py"
        os.link(self.path, link)
        with self.assertRaisesRegex(ValueError, "UPLOAD_FILE"):
            D.read_upload(self.path)
        link.unlink()
        link.symlink_to(self.path)
        with self.assertRaises(OSError):
            D.read_upload(link)
        alias = self.path.parent / "alias"
        alias.symlink_to(self.path.parent, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "UPLOAD_PARENT"):
            D.read_upload(alias / self.path.name)
        self.path.unlink()
        with self.assertRaises(FileNotFoundError):
            D.read_upload(self.path)

    def test_wrong_host_or_loader_error_never_diagnoses(self):
        for host, error in (
            ("wrong-host", None),
            ("ido-staging-app-01", PermissionError("SECRET")),
        ):
            with (
                patch.object(D.socket, "gethostname", return_value=host),
                patch.object(D.os, "geteuid", return_value=0),
                patch.object(D, "read_upload", side_effect=error) as read,
                patch.object(D, "diagnose") as diagnose,
                patch("sys.stdout", new_callable=io.StringIO) as output,
            ):
                self.assertEqual(D.main(), 1)
                diagnose.assert_not_called()
                if host == "wrong-host":
                    read.assert_not_called()
                self.assertNotIn("SECRET", output.getvalue())
                self.assertFalse(json.loads(output.getvalue())["rolloutReady"])


if __name__ == "__main__":
    unittest.main()
