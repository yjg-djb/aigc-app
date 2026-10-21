"""Offline diagnostics only; Docker and host access are mocked, Git fixtures are read-only."""

import contextlib
import hashlib
import importlib.util
import io
import json
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SOURCE = Path(
    os.environ.get(
        "REVIEW11_DIAGNOSTIC_SOURCE", Path(__file__).with_name("diagnose-engine-parent.py")
    )
)
spec = importlib.util.spec_from_file_location("engine_parent_diagnostic", SOURCE)
diagnostic = importlib.util.module_from_spec(spec)
spec.loader.exec_module(diagnostic)


class SyntheticProofError(ValueError):
    pass


def probe(namespace):
    output = io.StringIO()
    with contextlib.redirect_stdout(output):
        exec(compile(diagnostic.PROBE, "diagnostic-probe", "exec"), namespace)
    return json.loads(output.getvalue())


def small_fixture(found=None, reader=None, dependency_error=False):
    pins = {"bytes": 4, "sha256": "a" * 64}
    names = ["app/known.py", "app/missing.py"]
    files = {name: {"parent": [pins]} for name in names}
    files["app/added.py"] = {"parent": None}

    def dependencies():
        if dependency_error:
            raise SyntheticProofError("CREATION_REVIEW11_ENGINE_DEPENDENCY_VERSION")
        return {"python": "synthetic"}

    return {
        "__name__": "synthetic_probe",
        "json": json,
        "ProofError": SyntheticProofError,
        "ROOT": Path("/synthetic"),
        "ADDED": "app/added.py",
        "PARENT_IMAGE": diagnostic.IMAGE,
        "sealed_files": lambda: files,
        "tree_names": lambda _: set(found or [names[0]]),
        "read_pin": reader or (lambda *_: pins),
        "dependency_versions": dependencies,
    }


class ProbeTests(unittest.TestCase):
    def test_missing_and_matching_hashes_unknown_count_only(self):
        result = probe(small_fixture(found={"app/known.py", "app/DO_NOT_EMIT_UNKNOWN_SECRET.py"}))
        self.assertEqual(
            (result["expectedFiles"], result["observedFiles"], result["matchingFiles"]), (2, 2, 1)
        )
        self.assertEqual(result["missingFiles"], ["app/missing.py"])
        self.assertEqual(result["unknownFileCount"], 1)
        self.assertEqual(result["changedFilePins"], [])
        self.assertNotIn("DO_NOT_EMIT", json.dumps(result))
        self.assertFalse(result["rolloutReady"])
        self.assertEqual(
            (result["buildsTriggered"], result["databaseWrites"], result["paidCalls"]), (0, 0, 0)
        )

    def test_changed_and_unreadable_are_separate_and_dependency_failure_keeps_missing(self):
        def changed(*_):
            raise SyntheticProofError("CREATION_REVIEW11_ENGINE_FILE_CHANGED")

        def unreadable(*_):
            raise OSError("PRIVATE_PATH_SHOULD_NOT_ESCAPE")

        for reader, field in (
            (changed, "unreadableFiles"),
            (unreadable, "unreadableFiles"),
            (lambda *_: {"bytes": 4, "sha256": "b" * 64}, "changedFiles"),
        ):
            with self.subTest(field=field):
                result = probe(small_fixture(reader=reader, dependency_error=True))
                self.assertEqual(result[field], ["app/known.py"])
                self.assertEqual(result["missingFiles"], ["app/missing.py"])
                self.assertFalse(result["dependenciesMatch"])
                self.assertIsNone(result["dependencyVersions"])
                self.assertNotIn("PRIVATE_PATH", json.dumps(result))
                expected_pins = (
                    [{"path": "app/known.py", "bytes": 4, "sha256": "b" * 64}]
                    if field == "changedFiles"
                    else []
                )
                self.assertEqual(result["changedFilePins"], expected_pins)

    def test_changed_hashes_only_known_paths_and_use_fixed_read_limit(self):
        calls = []

        def reader(path, maximum, exact_lf):
            calls.append((path, maximum, exact_lf))
            return {"bytes": 1024, "sha256": "d" * 64}

        result = probe(
            small_fixture(found={"app/known.py", "app/UNKNOWN_PRIVATE.py"}, reader=reader)
        )
        self.assertEqual(
            result["changedFilePins"], [{"path": "app/known.py", "bytes": 1024, "sha256": "d" * 64}]
        )
        self.assertEqual(calls, [(Path("/synthetic/app/known.py"), 16 * 1024 * 1024, False)])
        self.assertEqual(result["unknownFileCount"], 1)
        self.assertNotIn("UNKNOWN_PRIVATE", json.dumps(result))

    def test_actual_sealed_verifier_reports_exact_two_missing_out_of_167(self):
        fixture = Path(os.environ["REVIEW11_DIAGNOSTIC_FIXTURE"])
        raw = (fixture / "verify-review11-engine-image.py").read_bytes()
        self.assertEqual((len(raw), hashlib.sha256(raw).hexdigest()), diagnostic.VERIFIER)
        namespace = {"__name__": "sealed_verifier_not_main"}
        exec(compile(raw, "fixed-sealed-verifier", "exec"), namespace)
        with tempfile.TemporaryDirectory(
            prefix="review11-diagnostic-", dir="/var/tmp"
        ) as temporary:
            root = Path(temporary)
            shutil.copytree(fixture / "parent/app", root / "app")
            expected = sorted(set(namespace["sealed_files"]()) - {namespace["ADDED"]})
            missing = expected[:2]
            for name in missing:
                (root / name).unlink()
            namespace["ROOT"] = root
            result = probe(namespace)
        self.assertEqual(result["status"], "creation-review11-engine-parent-diagnosed")
        self.assertEqual(result["expectedFiles"], 167)
        self.assertEqual(result["observedFiles"], 165)
        self.assertEqual(result["matchingFiles"], 165)
        self.assertEqual(result["missingFiles"], missing)
        self.assertEqual(result["changedFiles"], [])
        self.assertEqual(result["changedFilePins"], [])
        self.assertEqual(result["unreadableFiles"], [])
        self.assertEqual(result["unknownFileCount"], 0)


class HostAndHeldTests(unittest.TestCase):
    def test_held_digest_permissions_and_links(self):
        with tempfile.TemporaryDirectory(
            prefix="review11-diagnostic-", dir="/var/tmp"
        ) as temporary:
            root = Path(temporary)
            path = root / "sealed.py"
            raw = b"sealed source\n"
            path.write_bytes(raw)
            path.chmod(0o400)
            digest = hashlib.sha256(raw).hexdigest()
            self.assertEqual(diagnostic.held(path, len(raw), digest), raw)
            with self.assertRaisesRegex(ValueError, "DIAGNOSTIC_DIGEST"):
                diagnostic.held(path, len(raw), "a" * 64)
            path.chmod(0o600)
            with self.assertRaisesRegex(ValueError, "DIAGNOSTIC_FILE"):
                diagnostic.held(path, len(raw), digest)
            path.chmod(0o400)
            link = root / "alias.py"
            os.symlink(path, link)
            with self.assertRaises(OSError):
                diagnostic.held(link, len(raw), digest)
            link.unlink()
            os.link(path, link)
            with self.assertRaisesRegex(ValueError, "DIAGNOSTIC_FILE"):
                diagnostic.held(path, len(raw), digest)

    def test_wrong_host_or_job_mode_refused_before_reading_scripts(self):
        with (
            patch.object(diagnostic.socket, "gethostname", return_value="not-the-host"),
            patch.object(diagnostic, "held") as held,
        ):
            with self.assertRaisesRegex(ValueError, "DIAGNOSTIC_HOST"):
                diagnostic.run()
            held.assert_not_called()
        with tempfile.TemporaryDirectory(
            prefix="review11-diagnostic-", dir="/var/tmp"
        ) as temporary:
            job = Path(temporary)
            job.chmod(0o755)
            with (
                patch.object(diagnostic, "JOB", job),
                patch.object(diagnostic.socket, "gethostname", return_value="ido-staging-app-01"),
                patch.object(diagnostic, "held") as held,
            ):
                with self.assertRaisesRegex(ValueError, "DIAGNOSTIC_JOB"):
                    diagnostic.run()
                held.assert_not_called()

    def test_run_only_calls_offline_with_nonmain_verifier_script(self):
        fake_runner = b"""def build(*args):
    raise AssertionError("BUILD_MUST_NEVER_RUN")
if __name__ == "__main__":
    raise AssertionError("RUNNER_MAIN_MUST_NOT_RUN")
def offline(image, entrypoint, *args, script=None):
    assert script.startswith(b"__name__='review11_parent_diagnostic'\\n")
    assert b"VERIFIER_MAIN_MUST_NOT_RUN" in script
    assert image == "sha256:efc51913a7ef432cbbd7a867d324188237f67cbdd72c58b740b0a08384e67d49"
    assert (entrypoint, args) == ("python", ("-I", "-B", "-"))
    return {"onlyOfflineCalled": True}
"""
        fake_verifier = (
            b'if __name__ == "__main__":\n    raise AssertionError("VERIFIER_MAIN_MUST_NOT_RUN")\n'
        )
        with tempfile.TemporaryDirectory(
            prefix="review11-diagnostic-", dir="/var/tmp"
        ) as temporary:
            job = Path(temporary)
            with (
                patch.object(diagnostic, "JOB", job),
                patch.object(diagnostic.socket, "gethostname", return_value="ido-staging-app-01"),
                patch.object(diagnostic, "held", side_effect=[fake_runner, fake_verifier]) as held,
            ):
                self.assertEqual(diagnostic.run(), {"onlyOfflineCalled": True})
            self.assertEqual(
                held.call_args_list[0].args, (job / "build-images.py", *diagnostic.RUNNER)
            )
            self.assertEqual(
                held.call_args_list[1].args,
                (job / "context/agent/verify-review11-engine-image.py", *diagnostic.VERIFIER),
            )


if __name__ == "__main__":
    unittest.main()
