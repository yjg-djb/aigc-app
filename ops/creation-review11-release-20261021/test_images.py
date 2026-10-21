"""Offline build-control regressions. All Docker, systemd and runtime probes are simulated."""

import contextlib
import copy
import importlib.util
import io
import json
import os
import stat
import subprocess
import tarfile
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(filename))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


b = load("image_build", "build-images.py")
launcher = load("image_launch", "launch-images.py")
p = load("image_prepare", "prepare-images.py")
CID = "c" * 64
NEW_API = "sha256:" + "a" * 64
NEW_AGENT = "sha256:" + "b" * 64


def canonical(value):
    return (json.dumps(value, sort_keys=True) + "\n").encode()


def fake_image(identifier, extra=False, labels=None):
    return {
        "Id": identifier,
        "Os": "linux",
        "Architecture": "amd64",
        "Config": {
            "User": "1000:1000",
            "Env": ["SYNTHETIC=1"],
            "Cmd": ["unchanged-entry"],
            "Labels": labels or {},
        },
        "RootFS": {"Layers": ["base-layer"] + (["new-layer"] if extra else [])},
    }


class ContextTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.job = Path(self.temporary.name)
        self.folder = self.job / "context"
        self.folder.mkdir()
        (self.folder / "api").mkdir()
        (self.folder / "api/Dockerfile").write_bytes(b"FROM fixed-parent\n")
        tools = {"build-images.py": b"synthetic-runner", "parent-runtime.py": b"synthetic-probe"}
        for name, raw in tools.items():
            (self.job / name).write_bytes(raw)
        self.inputs = {
            "format": "ido-review11-image-inputs-v1",
            "sourceCommit": b.SOURCE,
            "api": {"parentImage": b.API_PARENT},
            "agent": {"parentImage": b.AGENT_PARENT},
            "rolloutReady": False,
            "files": {"api/Dockerfile": b.pin(b"FROM fixed-parent\n")},
            "tools": {name: b.pin(raw) for name, raw in tools.items()},
        }
        self.save()

    def save(self):
        raw = canonical(self.inputs)
        (self.folder / "inputs.json").write_bytes(raw)
        self.expected = b.pin(raw)["sha256"]

    def test_exact_context_and_tools(self):
        self.assertEqual(b.context(self.folder, self.expected), self.inputs)

    def test_changed_payload_or_unlisted_extra_refused(self):
        (self.folder / "api/Dockerfile").write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "CONTEXT_CHANGED"):
            b.context(self.folder, self.expected)
        (self.folder / "api/Dockerfile").write_bytes(b"FROM fixed-parent\n")
        (self.folder / "extra").write_bytes(b"unreviewed")
        with self.assertRaisesRegex(ValueError, "CONTEXT_CHANGED"):
            b.context(self.folder, self.expected)

    def test_changed_manifest_or_tool_refused(self):
        with self.assertRaisesRegex(ValueError, "INPUTS_CHANGED"):
            b.context(self.folder, "a" * 64)
        (self.job / "parent-runtime.py").write_bytes(b"different probe")
        with self.assertRaisesRegex(ValueError, "TOOL_CHANGED"):
            b.context(self.folder, self.expected)

    def test_context_file_directory_and_hard_links_refused(self):
        target = self.folder / "api/Dockerfile"
        target.unlink()
        os.symlink(self.job / "parent-runtime.py", target)
        with self.assertRaisesRegex(ValueError, "CONTEXT_LINK"):
            b.context(self.folder, self.expected)
        target.unlink()
        os.link(self.job / "parent-runtime.py", target)
        with self.assertRaisesRegex(ValueError, "FILE_TYPE"):
            b.context(self.folder, self.expected)
        alias = self.job / "alias"
        os.symlink(self.folder, alias, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "CONTEXT_DIRECTORY"):
            b.context(alias, self.expected)

    def test_scope_cannot_claim_another_source_or_ready(self):
        for key, value in (("sourceCommit", "f" * 40), ("rolloutReady", True)):
            with self.subTest(key=key):
                old = self.inputs[key]
                self.inputs[key] = value
                self.save()
                with self.assertRaisesRegex(ValueError, "BUILD_SCOPE"):
                    b.context(self.folder, self.expected)
                self.inputs[key] = old


class CommandAndContainerTests(unittest.TestCase):
    def setUp(self):
        codes = patch.object(
            b,
            "DIAGNOSTIC_CODES",
            frozenset(
                {
                    "REVIEW11_ENGINE_REFUSED",
                    "CREATION_REVIEW11_ENGINE_TREE_MEMBERSHIP",
                }
            ),
        )
        codes.start()
        self.addCleanup(codes.stop)
        state = patch.dict(
            b.STATE,
            {"phase": "arguments", "buildInvocations": 0, "knownImageIds": {}, "imagesVerified": 0},
            clear=True,
        )
        state.start()
        self.addCleanup(state.stop)

    def test_command_environment_timeout_and_safe_error_projection(self):
        response = types.SimpleNamespace(
            returncode=1, stdout=b"private details", stderr=b"token=secret REVIEW11_ENGINE_REFUSED"
        )
        with patch.object(b.subprocess, "run", return_value=response) as run:
            with self.assertRaisesRegex(ValueError, "^REVIEW11_ENGINE_REFUSED$"):
                b.command(["synthetic", "argument"])
            self.assertEqual(run.call_args.kwargs["env"], b.ENV)
            self.assertTrue(run.call_args.kwargs["capture_output"])
        for error, code in (
            (subprocess.TimeoutExpired("synthetic", 1), "COMMAND_TIMEOUT"),
            (OSError("private diagnostic"), "COMMAND_UNAVAILABLE"),
        ):
            with patch.object(b.subprocess, "run", side_effect=error):
                with self.assertRaisesRegex(ValueError, "^REVIEW11_BUILD_" + code + "$"):
                    b.command(["synthetic"])

    def test_output_limit_and_unclassified_error_do_not_escape(self):
        for result, code in (
            (types.SimpleNamespace(returncode=0, stdout=b"x" * 4_000_001), "OUTPUT_LIMIT"),
            (
                types.SimpleNamespace(returncode=1, stdout=b"password", stderr=b"unclassified"),
                "COMMAND_FAILED",
            ),
            (
                types.SimpleNamespace(returncode=1, stdout=b"REVIEW11_PRIVATE_TOKEN", stderr=b""),
                "COMMAND_FAILED",
            ),
        ):
            with patch.object(b.subprocess, "run", return_value=result):
                with self.assertRaisesRegex(ValueError, "^REVIEW11_BUILD_" + code + "$"):
                    b.command(["synthetic"])

    def test_engine_parent_only_projects_bounded_integer_counts(self):
        counts = {"observedFiles": 166, "expectedFiles": 165, "unknownFiles": 1, "missingFiles": 0}
        body = {
            "format": "ido-review11-engine-image-proof-v2",
            "status": "creation-review11-engine-refused",
            "code": "CREATION_REVIEW11_ENGINE_TREE_MEMBERSHIP",
            **counts,
            "private": "DO_NOT_EMIT_RAW",
            "path": "/private/untrusted",
        }
        b.STATE["phase"] = "engine-full-parent-proof"
        result = types.SimpleNamespace(
            returncode=1, stdout=canonical(body), stderr=b"secret stderr"
        )
        with patch.object(b.subprocess, "run", return_value=result):
            with self.assertRaisesRegex(ValueError, "^CREATION_REVIEW11_ENGINE_TREE_MEMBERSHIP$"):
                b.command(["synthetic"])
        self.assertEqual(b.STATE["engineParentCounts"], counts)
        self.assertNotIn("DO_NOT_EMIT_RAW", repr(b.STATE))
        self.assertNotIn("private", repr(b.STATE))
        for changes in (
            {"format": "ido-review11-engine-image-proof-v1"},
            {"unknownFiles": True},
            {"unknownFiles": -1},
            {"observedFiles": 2049},
            {"code": "REVIEW11_PRIVATE_TOKEN"},
            {"status": "success"},
        ):
            b.STATE.pop("engineParentCounts", None)
            result.stdout = canonical({**body, **changes})
            with (
                self.subTest(changes=changes),
                patch.object(b.subprocess, "run", return_value=result),
            ):
                with self.assertRaises(ValueError):
                    b.command(["synthetic"])
            self.assertNotIn("engineParentCounts", b.STATE)
        b.STATE["phase"] = "api-parent-proof"
        result.stdout = canonical(body)
        with patch.object(b.subprocess, "run", return_value=result):
            with self.assertRaises(ValueError):
                b.command(["synthetic"])
        self.assertNotIn("engineParentCounts", b.STATE)

    def test_offline_container_isolated_flags_and_exact_id_cleanup(self):
        calls = []

        def docker(*args, **kwargs):
            calls.append((args, kwargs))
            return (
                CID.encode()
                if args[0] == "create"
                else b'{"proof":true}'
                if args[0] == "start"
                else b'{"running":false,"exitCode":0,"oomKilled":false}'
                if args[0] == "inspect"
                else b"removed"
            )

        with patch.object(b, "docker", side_effect=docker):
            self.assertEqual(
                b.offline(b.API_PARENT, "node", "/app/proof", script=b"synthetic"), {"proof": True}
            )
        create = calls[0][0]
        for flag in (
            "--pull=never",
            "--network=none",
            "--read-only",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges",
            "--user=1000:1000",
            "--interactive",
        ):
            self.assertIn(flag, create)
        self.assertNotIn("--privileged", create)
        self.assertFalse(
            any(arg.startswith(("--volume", "--mount", "--publish")) for arg in create)
        )
        self.assertEqual(
            calls[1],
            (("start", "--attach", "--interactive", CID), {"timeout": 300, "input": b"synthetic"}),
        )
        self.assertEqual(calls[2][0][:4], ("inspect", "--type", "container", "--format"))
        self.assertEqual(calls[2][0][-1], CID)
        self.assertEqual(calls[3], (("rm", "--force", CID), {}))

    def test_offline_timeout_or_invalid_json_still_cleans_own_id(self):
        for error in (ValueError("REVIEW11_BUILD_COMMAND_TIMEOUT"), None):
            calls = []

            def docker(*args, _calls=calls, _error=error, **kwargs):
                _calls.append(args)
                if args[0] == "create":
                    return CID.encode()
                if args[0] == "start":
                    if _error:
                        raise _error
                    return b"not JSON"
                if args[0] == "inspect":
                    return b'{"running":false,"exitCode":0,"oomKilled":false}'
                return b"removed"

            with self.subTest(error=error), patch.object(b, "docker", side_effect=docker):
                with self.assertRaises(ValueError):
                    b.offline(b.API_PARENT, "node", "/app/proof")
            self.assertEqual(calls[-1], ("rm", "--force", CID))

    def test_offline_nonzero_running_or_oom_exit_is_refused_and_cleaned(self):
        for change in (
            {"exitCode": 1},
            {"running": True},
            {"oomKilled": True},
            {"running": 0},
            {"oomKilled": 0},
            {"exitCode": False},
        ):
            state = {"running": False, "exitCode": 0, "oomKilled": False, **change}
            calls = []

            def docker(*args, _state=state, _calls=calls, **kwargs):
                _calls.append(args)
                return {
                    "create": CID.encode(),
                    "start": b'{"success":true}',
                    "inspect": canonical(_state),
                    "rm": b"removed",
                }[args[0]]

            with self.subTest(state=state), patch.object(b, "docker", side_effect=docker):
                with self.assertRaisesRegex(ValueError, "PROOF_EXIT"):
                    b.offline(b.API_PARENT, "node", "/app/proof")
            self.assertEqual(calls[-1], ("rm", "--force", CID))

    def test_unknown_container_id_never_used_for_removal(self):
        with patch.object(b, "docker", return_value=b"someone-elses-container") as docker:
            with self.assertRaisesRegex(ValueError, "CONTAINER_ID"):
                b.offline(b.API_PARENT, "node", "/app/proof")
            self.assertEqual(docker.call_count, 1)

    def test_build_command_no_pull_network_or_deployment_and_iid_only(self):
        with tempfile.TemporaryDirectory() as temporary:
            calls = []

            def docker(*args, **kwargs):
                calls.append((args, kwargs))
                Path(args[args.index("--iidfile") + 1]).write_text(NEW_API)
                return b"untrusted build stdout is not the image id"

            with patch.object(b, "docker", side_effect=docker):
                self.assertEqual(b.build_one(Path(temporary) / "api", temporary), NEW_API)
            args, kwargs = calls[0]
            self.assertEqual(args[0], "build")
            self.assertIn("--pull=false", args)
            self.assertIn("--network=none", args)
            self.assertIn("--no-cache", args)
            self.assertEqual(kwargs, {"timeout": 900})
            self.assertNotIn("--push", args)
            self.assertFalse(list(Path(temporary).glob("image-id-*")))

    def test_alias_occupied_or_wrong_image_is_refused_without_retagging(self):
        alias = "ido-review11-api-parent:" + b.API_PARENT[7:]
        with patch.object(b, "docker", return_value=(NEW_API + "\n").encode()) as docker:
            with self.assertRaisesRegex(ValueError, "ALIAS_OCCUPIED"):
                b.alias_parent(alias, b.API_PARENT)
            self.assertEqual(docker.call_count, 1)


class ImageConfigTests(unittest.TestCase):
    def test_image_platform_user_onbuild_and_volume_boundaries(self):
        for field, value, code in (
            ("Os", "windows", "IMAGE_PLATFORM"),
            ("Architecture", "arm64", "IMAGE_PLATFORM"),
            ("User", "root", "IMAGE_PLATFORM"),
            ("OnBuild", ["RUN danger"], "IMAGE_SIDE_EFFECT"),
            ("Volumes", {"/data": {}}, "IMAGE_SIDE_EFFECT"),
        ):
            candidate = fake_image(b.API_PARENT)
            (candidate if field in ("Os", "Architecture") else candidate["Config"])[field] = value
            with (
                self.subTest(field=field),
                patch.object(b, "docker", return_value=canonical([candidate])),
            ):
                with self.assertRaisesRegex(ValueError, code):
                    b.image(b.API_PARENT)

    def test_parent_layers_all_config_fields_and_exact_labels_required(self):
        parent = fake_image(b.API_PARENT, labels={"old": "kept"})
        labels = {"review11": "pinned"}
        successor = fake_image(NEW_API, True, {"old": "kept", **labels})
        b.verify_successor(parent, successor, labels)
        for key in b.CONFIG_KEYS:
            changed = copy.deepcopy(successor)
            changed["Config"][key] = "different"
            with self.subTest(config=key), self.assertRaisesRegex(ValueError, "CONFIG_CHANGED"):
                b.verify_successor(parent, changed, labels)
        for layers in (["other", "new"], ["base-layer"]):
            changed = copy.deepcopy(successor)
            changed["RootFS"]["Layers"] = layers
            with self.assertRaisesRegex(ValueError, "PARENT_LAYERS"):
                b.verify_successor(parent, changed, labels)
        successor["Config"]["Labels"]["unreviewed"] = "extra"
        with self.assertRaisesRegex(ValueError, "LABELS_CHANGED"):
            b.verify_successor(parent, successor, labels)


class BuildOrderTests(unittest.TestCase):
    def setUp(self):
        b.STATE.clear()
        b.STATE.update(phase="arguments", buildInvocations=0, knownImageIds={}, imagesVerified=0)
        self.inputs = {
            "toolCommit": "d" * 40,
            "expectedHost": {},
            "diagnosticCodes": [],
            "api": {
                "parentImage": b.API_PARENT,
                "parentAlias": "api-alias",
                "parentSourceManifestSha256": "parent-sha",
                "labels": {},
                "parentProof": {"proof": "api-parent"},
                "successorProof": {"proof": "api-new"},
                "sourceManifestSha256": "new-sha",
            },
            "agent": {
                "parentImage": b.AGENT_PARENT,
                "parentAlias": "agent-alias",
                "labels": {},
                "originalParentProof": {"proof": "original-engine"},
                "parentProof": {"proof": "full-engine"},
                "successorProof": {"proof": "engine-new"},
            },
        }
        self.baseline = {
            "runtime": {"sha": "public-runtime"},
            "services": {"api": "pinned", "agent": "pinned", "edge": "pinned"},
        }

    def run_build(self, proofs=None, snapshots=None, context_error_at=None):
        events = []
        expected_proofs = [
            {"proof": value}
            for value in ("api-parent", "original-engine", "full-engine", "engine-new", "api-new")
        ]
        proofs = iter(expected_proofs if proofs is None else proofs)
        snapshots = iter([self.baseline] * 3 if snapshots is None else snapshots)
        counter = 0

        def context(*args):
            nonlocal counter
            counter += 1
            if counter == context_error_at:
                raise ValueError("REVIEW11_BUILD_CONTEXT_CHANGED")
            return self.inputs

        def offline(*args, **kwargs):
            events.append(("proof", args))
            value = next(proofs)
            if isinstance(value, Exception):
                raise value
            return value

        def build_one(folder, temporary_root):
            events.append(("build", folder.name))
            b.STATE["buildInvocations"] += 1
            return NEW_AGENT if folder.name == "agent" else NEW_API

        def image(identifier):
            return fake_image(identifier, identifier in (NEW_AGENT, NEW_API))

        with tempfile.TemporaryDirectory() as temporary, contextlib.ExitStack() as stack:
            folder = Path(temporary) / "context"
            folder.mkdir()
            receipt = Path(temporary) / "receipt.json"
            for target, name, value in (
                (b.sys, "platform", "linux"),
                (b.os, "geteuid", lambda: 0),
                (b.socket, "gethostname", lambda: "ido-staging-app-01"),
                (b, "context", context),
                (b, "helper", lambda *_: object()),
                (b, "snapshot", lambda *_: next(snapshots)),
                (b, "image", image),
                (b, "offline", offline),
                (b, "read_regular", lambda *_: b"sealed engine script"),
                (b, "alias_parent", lambda *_: None),
                (b, "build_one", build_one),
            ):
                stack.enter_context(patch.object(target, name, value))
            stack.enter_context(
                patch.object(
                    Path,
                    "lstat",
                    return_value=types.SimpleNamespace(st_mode=stat.S_IFDIR | 0o700, st_uid=0),
                )
            )
            output = stack.enter_context(patch.object(b, "write_receipt"))
            stack.enter_context(contextlib.redirect_stdout(io.StringIO()))
            try:
                result = b.build(folder, "sealed-inputs", receipt)
            except Exception as error:
                return error, events, output.call_count
            return result, events, output.call_count

    def test_all_parent_proofs_precede_first_build_and_agent_precedes_api(self):
        result, events, receipts = self.run_build()
        self.assertEqual(
            [item[0] for item in events],
            ["proof", "proof", "proof", "build", "proof", "build", "proof"],
        )
        self.assertEqual([item[1] for item in events if item[0] == "build"], ["agent", "api"])
        self.assertEqual(receipts, 1)
        self.assertEqual(result["imagesBuilt"], 2)
        for key in ("servicesChanged", "webBuiltByThisJob", "rolloutReady"):
            self.assertIs(result[key], False)
        self.assertEqual(
            (result["databaseWrites"], result["paidCalls"], result["mobileBuilds"]), (0, 0, 0)
        )

    def test_any_parent_proof_failure_prevents_every_build(self):
        correct = [{"proof": value} for value in ("api-parent", "original-engine", "full-engine")]
        for index in range(3):
            proofs = copy.deepcopy(correct)
            proofs[index] = {"wrong": "proof"}
            result, events, receipts = self.run_build(proofs)
            with self.subTest(index=index):
                self.assertIsInstance(result, ValueError)
                self.assertFalse(any(event[0] == "build" for event in events))
                self.assertEqual(receipts, 0)

    def test_live_or_context_drift_after_parent_proofs_prevents_build(self):
        result, events, receipts = self.run_build(snapshots=[self.baseline, {"changed": True}])
        self.assertRegex(str(result), "BASELINE_CHANGED")
        self.assertFalse(any(event[0] == "build" for event in events))
        self.assertEqual(receipts, 0)
        result, events, receipts = self.run_build(context_error_at=2)
        self.assertRegex(str(result), "CONTEXT_CHANGED")
        self.assertFalse(any(event[0] == "build" for event in events))
        self.assertEqual(receipts, 0)

    def test_engine_successor_failure_prevents_api_build_and_retains_known_image(self):
        proofs = [{"proof": value} for value in ("api-parent", "original-engine", "full-engine")]
        result, events, receipts = self.run_build(proofs + [{"wrong": "engine proof"}])
        self.assertRegex(str(result), "SUCCESSOR_PROOF")
        self.assertEqual([event[1] for event in events if event[0] == "build"], ["agent"])
        self.assertEqual(b.STATE["knownImageIds"], {"agent": NEW_AGENT})
        self.assertEqual(receipts, 0)

    def test_final_drift_cannot_emit_success_receipt(self):
        result, events, receipts = self.run_build(
            snapshots=[self.baseline, self.baseline, {"changed": True}]
        )
        self.assertRegex(str(result), "BASELINE_CHANGED")
        self.assertEqual(sum(event[0] == "build" for event in events), 2)
        self.assertEqual(receipts, 0)


def packed(entries):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode="w:gz") as archive:
        for name, raw, kind in entries:
            member = tarfile.TarInfo(name)
            member.type = kind
            member.linkname = "target" if kind in (tarfile.SYMTYPE, tarfile.LNKTYPE) else ""
            member.size = len(raw) if kind == tarfile.REGTYPE else 0
            archive.addfile(member, io.BytesIO(raw) if member.isfile() else None)
    return output.getvalue()


class LauncherTests(unittest.TestCase):
    def setUp(self):
        self.members = {
            "build-images.py": b"synthetic",
            "parent-runtime.py": b"probe",
            "context/inputs.json": b"{}",
        }
        self.entries = [(name, raw, tarfile.REGTYPE) for name, raw in self.members.items()]
        self.expected = {
            "members": {name: launcher.pin(raw) for name, raw in self.members.items()},
            "inputsSha256": launcher.pin(b"{}")["sha256"],
            "unit": "ido-creation-review11-images-" + "a" * 12,
        }
        self.patcher = patch.object(launcher, "EXPECTED", self.expected)
        self.patcher.start()
        self.addCleanup(self.patcher.stop)

    def test_exact_members_and_inputs_digest(self):
        self.assertEqual(launcher.unpacked(packed(self.entries)), self.members)
        self.expected["inputsSha256"] = "a" * 64
        with self.assertRaisesRegex(ValueError, "UPLOAD_INPUTS"):
            launcher.unpacked(packed(self.entries))

    def test_traversal_absolute_duplicate_and_link_members_refused(self):
        bad = [
            ("../outside", b"x", tarfile.REGTYPE),
            ("/absolute", b"x", tarfile.REGTYPE),
            ("x\\bad", b"x", tarfile.REGTYPE),
            ("x:bad", b"x", tarfile.REGTYPE),
            ("linked", b"", tarfile.SYMTYPE),
            ("hard", b"", tarfile.LNKTYPE),
            self.entries[0],
        ]
        for entry in bad:
            with self.subTest(entry=entry), self.assertRaisesRegex(ValueError, "UPLOAD_PATH"):
                launcher.unpacked(packed(self.entries + [entry]))

    def test_missing_extra_and_tampered_members_refused(self):
        cases = [
            (self.entries[:-1], "UPLOAD_MEMBERSHIP"),
            (self.entries + [("extra", b"x", tarfile.REGTYPE)], "UPLOAD_MEMBER"),
            (
                [("build-images.py", b"changed", tarfile.REGTYPE)] + self.entries[1:],
                "UPLOAD_MEMBER",
            ),
        ]
        for entries, code in cases:
            with self.subTest(code=code), self.assertRaisesRegex(ValueError, code):
                launcher.unpacked(packed(entries))

    def test_held_archive_uses_size_hash_regular_single_link(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "upload.tar.gz"
            raw = packed(self.entries)
            path.write_bytes(raw)
            self.expected.update(archivePath=str(path), archive=launcher.pin(raw))
            self.assertEqual(launcher.held_archive(), raw)
            path.write_bytes(bytes([raw[0] ^ 1]) + raw[1:])
            with self.assertRaisesRegex(ValueError, "UPLOAD_CHANGED"):
                launcher.held_archive()
            path.write_bytes(raw)
            linked = Path(temporary) / "alias"
            os.link(path, linked)
            with self.assertRaisesRegex(ValueError, "UPLOAD_FILE"):
                launcher.held_archive()

    def test_launcher_exclusive_job_and_only_background_build_unit(self):
        with tempfile.TemporaryDirectory() as temporary, contextlib.ExitStack() as stack:
            base = Path(temporary)
            original_lstat = Path.lstat

            def lstat(path, *args, **kwargs):
                info = original_lstat(path, *args, **kwargs)
                return (
                    types.SimpleNamespace(st_mode=info.st_mode, st_uid=0) if path == base else info
                )

            stack.enter_context(
                patch.object(
                    launcher, "Path", lambda value: base if value == "/var/tmp" else Path(value)
                )
            )
            stack.enter_context(patch.object(Path, "lstat", lstat))
            stack.enter_context(patch.object(launcher.os, "geteuid", return_value=0))
            stack.enter_context(patch.object(launcher.os, "umask"))
            stack.enter_context(
                patch.object(launcher.socket, "gethostname", return_value="ido-staging-app-01")
            )
            stack.enter_context(patch.object(launcher, "held_archive", return_value=b"held"))
            stack.enter_context(patch.object(launcher, "unpacked", return_value=self.members))
            run = stack.enter_context(
                patch.object(
                    launcher.subprocess, "run", return_value=types.SimpleNamespace(returncode=0)
                )
            )
            result = launcher.launch()
            self.assertFalse(result["rolloutReady"])
            self.assertFalse(result["automaticRetry"])
            argv = run.call_args.args[0]
            self.assertEqual(argv[0], "/usr/bin/systemd-run")
            self.assertIn("--property=Restart=no", argv)
            self.assertIn("--property=StandardInput=null", argv)
            self.assertEqual(
                argv[-3:],
                [
                    str(base / self.expected["unit"] / "context"),
                    self.expected["inputsSha256"],
                    str(base / self.expected["unit"] / "receipt.json"),
                ],
            )
            self.assertNotIn("--shell", argv)
            self.assertNotIn("docker", " ".join(argv))
            folder = base / self.expected["unit"]
            self.assertEqual(stat.S_IMODE(folder.stat().st_mode), 0o700)
            for name in self.members:
                self.assertEqual(stat.S_IMODE((folder / name).stat().st_mode), 0o400)
            with self.assertRaises(FileExistsError):
                launcher.launch()
            self.assertEqual(run.call_count, 1)


HISTORICAL = "277bd84b02adfa2719cbadf9a448665c9f24b8bd"
ABSENT = ["app/api/routes/image_validation.py", "app/image_generation/validation_owner.py"]
OVERRIDES = {"app/api/router.py": HISTORICAL, "app/main.py": HISTORICAL}
JSON_EXCEPTION = "app/mobile_contract/capability_manifest.v1.json"
PAYLOAD = [
    "app/agents/design_quality_review.py",
    "app/agents/image.py",
    "app/agents/image_composition.py",
    "app/agents/visual_review.py",
    "app/composition/render.py",
    "app/composition/zones.py",
    "app/schemas/composition.py",
]


class EngineRepository:
    """Synthetic blobs preserve the exact source and runtime member counts."""

    def __init__(self):
        before = {name: b"old overlay\n" for name in PAYLOAD[1:]}
        before.update({name: b"unreleased media source\n" for name in ABSENT})
        before.update({name: b"new unpublished routing\n" for name in OVERRIDES})
        before[JSON_EXCEPTION] = b'{"capability": true}\n'
        before["app/another.json"] = b'{"exact": true}\n'
        before["app/font.bin"] = b"binary\r\n\x00"
        before.update({f"app/unchanged/{number}.py": b"inherited\n" for number in range(154)})
        after = {**before, **dict.fromkeys(PAYLOAD, b"new exact LF overlay\n")}
        old = {name: b"historical route\n" for name in OVERRIDES}
        old[JSON_EXCEPTION] = before[JSON_EXCEPTION]
        self.snapshots = {
            p.ENGINE_PARENT_COMMIT: {p.ENGINE + name: raw for name, raw in before.items()},
            p.SOURCE: {p.ENGINE + name: raw for name, raw in after.items()},
            HISTORICAL: {p.ENGINE + name: raw for name, raw in old.items()},
        }
        self.reads = []

    def files(self, commit, prefixes):
        self.reads.append(("files", commit, prefixes))
        return {n: raw for n, raw in self.snapshots[commit].items() if n.startswith(prefixes)}

    def blob(self, commit, path):
        self.reads.append(("blob", commit, path))
        return self.snapshots[commit][path]

    def contents(self):
        after = self.snapshots[p.SOURCE]
        return {
            "engine/source-manifest.json": canonical(
                {
                    "files": {
                        name.removeprefix(p.ENGINE): p.pin(raw) for name, raw in after.items()
                    },
                    "payload": [{"path": name} for name in PAYLOAD],
                }
            ),
            **{"engine/payload/" + name: after[p.ENGINE + name] for name in PAYLOAD},
        }


class EngineManifestTests(unittest.TestCase):
    def setUp(self):
        self.repo = EngineRepository()

    def manifest(self):
        return p.engine_manifest(self.repo, self.repo.contents())

    def test_reviewed_runtime_policy_and_seven_payloads_preserve_source_audit(self):
        contents = self.repo.contents()
        result = p.engine_manifest(self.repo, contents)
        self.assertEqual(result["format"], "ido-review11-engine-image-proof-v2")
        self.assertEqual(
            result["sourcePolicy"],
            {
                "kind": "reviewed-overlay-on-historical-runtime",
                "expectedAbsentBoth": ABSENT,
                "inheritedSourceOverrides": OVERRIDES,
                "lfOrCrlfTextExceptions": [JSON_EXCEPTION],
            },
        )
        files = result["files"]
        self.assertEqual(len(files), 166)
        self.assertEqual(sum(entry["parent"] is not None for entry in files.values()), 165)
        self.assertEqual(
            sum(entry["parent"] == entry["successor"] for entry in files.values()), 159
        )
        self.assertTrue(set(ABSENT).isdisjoint(files))
        self.assertEqual(contents, self.repo.contents())
        self.assertEqual(len(json.loads(contents["engine/source-manifest.json"])["files"]), 168)
        for name in PAYLOAD:
            self.assertEqual(files[name]["successor"], [p.pin(contents["engine/payload/" + name])])
            self.assertEqual(files[name]["lineEnding"], "exact")
        for name in OVERRIDES:
            raw = self.repo.snapshots[HISTORICAL][p.ENGINE + name]
            self.assertEqual(
                files[name]["parent"], [p.pin(raw), p.pin(raw.replace(b"\n", b"\r\n"))]
            )
            self.assertEqual(files[name]["successor"], files[name]["parent"])
            self.assertNotIn(
                p.pin(self.repo.snapshots[p.SOURCE][p.ENGINE + name]), files[name]["parent"]
            )

    def test_only_reviewed_non_python_file_receives_line_ending_alias(self):
        files = self.manifest()["files"]
        self.assertEqual(files[JSON_EXCEPTION]["lineEnding"], "lf-or-crlf")
        self.assertEqual(len(files[JSON_EXCEPTION]["parent"]), 2)
        for name in ("app/another.json", "app/font.bin"):
            self.assertEqual(files[name]["lineEnding"], "exact")
            self.assertEqual(len(files[name]["parent"]), 1)
            self.assertEqual(files[name]["parent"], files[name]["successor"])

    def test_excluded_media_must_be_identical_in_both_git_sources(self):
        for name in ABSENT:
            with self.subTest(name=name):
                repo = EngineRepository()
                repo.snapshots[p.ENGINE_PARENT_COMMIT][p.ENGINE + name] += b"changed\n"
                with self.assertRaises(ValueError):
                    p.engine_manifest(repo, repo.contents())

    def test_historical_override_cannot_hide_new_change_or_equal_current_source(self):
        for name in OVERRIDES:
            for mode in ("changed-parent", "same-as-current"):
                with self.subTest(name=name, mode=mode):
                    repo = EngineRepository()
                    full = p.ENGINE + name
                    if mode == "changed-parent":
                        repo.snapshots[p.ENGINE_PARENT_COMMIT][full] += b"changed\n"
                    else:
                        repo.snapshots[HISTORICAL][full] = repo.snapshots[p.SOURCE][full]
                    with self.assertRaises(ValueError):
                        p.engine_manifest(repo, repo.contents())

    def test_json_exception_requires_same_historical_and_current_bytes(self):
        for commit in (HISTORICAL, p.ENGINE_PARENT_COMMIT):
            with self.subTest(commit=commit):
                repo = EngineRepository()
                repo.snapshots[commit][p.ENGINE + JSON_EXCEPTION] += b"changed\n"
                with self.assertRaises(ValueError):
                    p.engine_manifest(repo, repo.contents())

    def test_source_manifest_and_payload_scope_are_not_relaxed(self):
        for mode in ("source-pin", "payload-membership", "payload-bytes"):
            with self.subTest(mode=mode):
                contents = self.repo.contents()
                source = json.loads(contents["engine/source-manifest.json"])
                if mode == "source-pin":
                    source["files"][PAYLOAD[0]]["sha256"] = "f" * 64
                elif mode == "payload-membership":
                    source["payload"][-1]["path"] = "app/unchanged/0.py"
                else:
                    contents["engine/payload/" + PAYLOAD[0]] = b"unreviewed bytes\n"
                contents["engine/source-manifest.json"] = canonical(source)
                with self.assertRaises(ValueError):
                    p.engine_manifest(self.repo, contents)

    def test_new_payload_and_reviewed_alias_sources_reject_carriage_returns(self):
        for commit, name in (
            (p.SOURCE, PAYLOAD[0]),
            (HISTORICAL, next(iter(OVERRIDES))),
            (HISTORICAL, JSON_EXCEPTION),
        ):
            with self.subTest(commit=commit, name=name):
                repo = EngineRepository()
                repo.snapshots[commit][p.ENGINE + name] += b"CR\r\n"
                with self.assertRaises(ValueError):
                    p.engine_manifest(repo, repo.contents())

    def observation(self, manifest):
        names = sorted({*OVERRIDES, JSON_EXCEPTION})
        receipt = {
            "status": "creation-review11-engine-parent-diagnosed",
            "image": p.ENGINE_PARENT,
            "expectedFiles": 167,
            "observedFiles": 165,
            "matchingFiles": 162,
            "unknownFileCount": 0,
            "unreadableFiles": [],
            "missingFiles": ABSENT,
            "changedFiles": names,
            "dependenciesMatch": True,
            "dependencyVersions": {"python": "3.12.14", "Pillow": "12.3.0", "pydantic": "2.13.4"},
            "rolloutReady": False,
            "changedFilePins": [
                {"path": name, **manifest["files"][name]["parent"][-1]} for name in names
            ],
        }
        return {"receipt": receipt}

    def check_observation(self, value, manifest, pinned=True):
        raw = canonical(value)
        repo = types.SimpleNamespace(blob=lambda *_: raw)
        if not pinned:
            return p.verify_engine_observation(repo, manifest)
        with patch.object(p, "ENGINE_OBSERVATION_PIN", p.pin(raw)):
            return p.verify_engine_observation(repo, manifest)

    def test_observation_is_pinned_and_only_confirms_git_derived_variants(self):
        manifest = self.manifest()
        value = self.observation(manifest)
        before = copy.deepcopy(manifest)
        observed = self.check_observation(value, manifest)
        self.assertEqual(
            observed, {"commit": p.ENGINE_OBSERVATION_COMMIT, **p.pin(canonical(value))}
        )
        self.assertEqual(manifest, before)
        with self.assertRaisesRegex(ValueError, "OBSERVATION_PIN"):
            self.check_observation(value, manifest, pinned=False)
        value["receipt"]["changedFilePins"][0]["sha256"] = "f" * 64
        with self.assertRaisesRegex(ValueError, "OBSERVATION_SOURCE_MISMATCH"):
            self.check_observation(value, manifest)
        self.assertEqual(manifest, before)

    def test_observation_extra_paths_missing_counts_and_failure_cannot_confirm_policy(self):
        manifest = self.manifest()
        for key, change in (
            ("image", "sha256:" + "f" * 64),
            ("unknownFileCount", 1),
            ("unreadableFiles", ["app/main.py"]),
            ("matchingFiles", 161),
            ("missingFiles", ABSENT + ["app/other.py"]),
            ("dependenciesMatch", False),
            ("rolloutReady", True),
        ):
            with self.subTest(key=key):
                value = self.observation(manifest)
                value["receipt"][key] = change
                with self.assertRaisesRegex(ValueError, "OBSERVATION_SCOPE"):
                    self.check_observation(value, manifest)
        for names in ([], ["app/unknown.py"]):
            value = self.observation(manifest)
            value["receipt"]["changedFilePins"] = [
                {"path": name, "bytes": 0, "sha256": "a" * 64} for name in names
            ]
            with self.assertRaisesRegex(ValueError, "OBSERVATION_SOURCE_MISMATCH"):
                self.check_observation(value, manifest)


class PreparationTests(unittest.TestCase):
    def test_seal_requires_unique_slot_and_valid_python(self):
        raw = b"EXPECTED = None\n"
        result = p.seal(raw, "EXPECTED", {"known": True})
        self.assertIn(b"'known': True", result)
        for invalid in (b"EXPECTED = 0\n", raw + raw):
            with self.assertRaisesRegex(ValueError, "BUILD_TEMPLATE"):
                p.seal(invalid, "EXPECTED", {})

    def test_labels_separate_tool_and_business_commit(self):
        values = p.labels("d" * 40, p.API_PARENT, "a" * 64)
        self.assertEqual(values["io.ido.review11-release.source-commit"], p.SOURCE)
        self.assertEqual(values["io.ido.review11-release.tool-commit"], "d" * 40)

    def test_upload_loader_only_executes_held_hashed_launcher(self):
        raw = b"print('synthetic launcher')\n"
        command = p.upload_command(raw).decode()
        self.assertIn("os.O_NOFOLLOW", command)
        self.assertIn("os.fstat", command)
        self.assertIn(p.pin(raw)["sha256"], command)
        self.assertIn("exec(compile(raw,", command)
        self.assertNotIn("base64", command)
        self.assertNotIn("curl", command)
        self.assertNotIn("docker", command)


if __name__ == "__main__":
    unittest.main()
