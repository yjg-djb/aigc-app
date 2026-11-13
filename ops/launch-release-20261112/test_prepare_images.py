"""Reject release-context tampering before any Docker build or image tag."""
import importlib.util
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import tempfile
import sys
from types import SimpleNamespace
import unittest
from unittest import mock

REPO = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("launch_prepare_images", Path(__file__).with_name("prepare-images.py"))
M = importlib.util.module_from_spec(spec)
spec.loader.exec_module(M)


class BuildContextTests(unittest.TestCase):
    def setUp(self):
        self.work = Path(tempfile.mkdtemp(prefix="prepare-images-test-", dir=REPO / ".tmp"))
        self.root = self.work / "repo"
        self.out = self.root / ".tmp" / "release"
        self.out.mkdir(parents=True)
        self.patch = mock.patch.object(M, "ROOT", self.root)
        self.patch.start()
        self.links = []
        self.link_patches = []
        self.receipt = {"contextFiles": {}, "baseAgent": M.AGENT_BASE_IMAGE}
        for role in ("api", "agent"):
            contents = {"Dockerfile": b"FROM synthetic-local-base\nCOPY payload/ /app/\n",
                        "payload/server/example.ts" if role == "api" else "payload/app/example.py": b"synthetic source\n"}
            M.write_tree(self.out / role, contents)
            self.receipt["contextFiles"][role] = {
                name: {"bytes": len(raw), "sha256": M.sha(raw)} for name, raw in contents.items()}
        self.write_receipt()

    def tearDown(self):
        self.patch.stop()
        for patch in self.link_patches:
            patch.stop()
        for path in self.links:
            if path.is_junction():
                path.rmdir()
            elif path.is_symlink():
                path.unlink()
        # Only remove this test's exact freshly allocated workspace.
        assert self.work.resolve().parent == (REPO / ".tmp").resolve()
        assert self.work.name.startswith("prepare-images-test-")
        shutil.rmtree(self.work)

    def write_receipt(self):
        (self.out / "context-receipt.json").write_text(json.dumps(self.receipt), encoding="utf-8")

    def refused_before_docker(self, code):
        with mock.patch.object(M, "docker", side_effect=AssertionError("Docker must not run")) as docker, \
                mock.patch.object(M.subprocess, "run", side_effect=AssertionError("Build must not run")) as build:
            with self.assertRaisesRegex(ValueError, code):
                M.build_local(self.out)
            docker.assert_not_called()
            build.assert_not_called()

    def symlink(self, path, target, directory=False):
        try:
            path.symlink_to(target, target_is_directory=directory)
        except OSError as error:
            if sys.platform != "win32" or error.winerror != 1314:
                raise
            if directory:
                # NTFS junctions do not need the symlink privilege and exercise
                # the real Windows traversal risk, including same-tree targets.
                import _winapi
                _winapi.CreateJunction(str(target), str(path))
            else:
                # Windows without SeCreateSymbolicLinkPrivilege: exercise the
                # identical file-metadata branch without changing host policy.
                path.write_bytes(target.read_bytes())
                original = Path.lstat
                def linked_lstat(candidate, *args, **kwargs):
                    if candidate == path:
                        return SimpleNamespace(st_mode=stat.S_IFLNK | 0o777, st_file_attributes=0x400)
                    return original(candidate, *args, **kwargs)
                patch = mock.patch.object(Path, "lstat", linked_lstat)
                patch.start()
                self.link_patches.append(patch)
        self.links.append(path)

    def test_pristine_contexts_are_accepted(self):
        self.assertEqual(M.local_output_path(self.out, exists=True), self.out)
        for role in ("api", "agent"):
            M.context_inventory(self.out / role, self.receipt["contextFiles"][role])

    def test_added_unmanifested_copy_inputs_are_rejected(self):
        for name in ("payload/package.json", "payload/shared/evil.ts", "payload/node_modules/evil/index.js", "payload/ops/evil.ts"):
            with self.subTest(name=name):
                path = self.out / "api" / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b"unlisted build input")
                self.refused_before_docker("BUILD_CONTEXT_MEMBERSHIP")
                path.unlink()
                parent = path.parent
                while parent != self.out / "api" / "payload" and not any(parent.iterdir()):
                    parent.rmdir()
                    parent = parent.parent

    def test_unlisted_dockerignore_is_rejected(self):
        (self.out / "api" / ".dockerignore").write_bytes(b"payload/server/**\n")
        self.refused_before_docker("BUILD_CONTEXT_MEMBERSHIP")

    def test_dockerfile_specific_ignore_is_rejected(self):
        (self.out / "api" / "Dockerfile.dockerignore").write_bytes(b"payload/**\n")
        self.refused_before_docker("BUILD_CONTEXT_MEMBERSHIP")

    def test_unlisted_empty_directory_is_rejected(self):
        (self.out / "api" / "payload" / "unexpected").mkdir()
        self.refused_before_docker("BUILD_CONTEXT_MEMBERSHIP")

    def test_changed_source_is_rejected(self):
        (self.out / "api" / "payload/server/example.ts").write_bytes(b"tampered source\n")
        self.refused_before_docker("BUILD_INPUT_CHANGED")

    def test_changed_dockerfile_is_rejected(self):
        (self.out / "api" / "Dockerfile").write_bytes(b"FROM other-image\n")
        self.refused_before_docker("BUILD_INPUT_CHANGED")

    def test_removed_expected_file_is_rejected(self):
        (self.out / "api" / "payload/server/example.ts").unlink()
        self.refused_before_docker("BUILD_CONTEXT_MEMBERSHIP")

    def test_bad_agent_context_stops_before_api_build(self):
        (self.out / "agent" / "payload/app/extra.py").write_bytes(b"unexpected")
        self.refused_before_docker("BUILD_CONTEXT_MEMBERSHIP")

    def test_path_escape_in_receipt_is_rejected(self):
        for name in ("../outside", "payload/../../outside", "/outside", "C:/outside", "payload//odd", "payload/./odd", "payload\\odd"):
            with self.subTest(name=name):
                self.receipt["contextFiles"]["api"][name] = {"bytes": 0, "sha256": M.sha(b"")}
                self.write_receipt()
                self.refused_before_docker("BUILD_INPUT_PATH")
                del self.receipt["contextFiles"]["api"][name]

    def test_outside_repo_tmp_is_rejected(self):
        self.out = self.work / "elsewhere"
        self.out.mkdir()
        self.refused_before_docker("LOCAL_OUTPUT_REQUIRED")

    def test_tmp_root_itself_is_rejected(self):
        self.out = self.root / ".tmp"
        self.refused_before_docker("LOCAL_OUTPUT_REQUIRED")

    def test_new_output_must_not_already_exist(self):
        with self.assertRaisesRegex(ValueError, "NEW_LOCAL_OUTPUT_REQUIRED"):
            M.local_output_path(self.out, exists=False)

    def test_missing_build_output_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "LOCAL_OUTPUT_MISSING"):
            M.local_output_path(self.root / ".tmp" / "missing", exists=True)

    def test_linked_file_with_matching_content_is_rejected(self):
        path = self.out / "api" / "payload/server/example.ts"
        target = self.work / "same-bytes.ts"
        target.write_bytes(path.read_bytes())
        path.unlink()
        self.symlink(path, target)
        self.refused_before_docker("BUILD_PATH_LINK")

    def test_linked_parent_directory_is_rejected(self):
        path = self.out / "api" / "payload/server"
        target = self.work / "same-server"
        path.rename(target)
        self.symlink(path, target, directory=True)
        self.refused_before_docker("BUILD_PATH_LINK")

    def test_linked_context_root_is_rejected(self):
        path = self.out / "api"
        target = self.work / "same-api"
        path.rename(target)
        self.symlink(path, target, directory=True)
        self.refused_before_docker("BUILD_PATH_LINK")

    def test_linked_output_ancestor_inside_tmp_is_rejected(self):
        target = self.out
        alias = self.root / ".tmp" / "alias"
        self.symlink(alias, target, directory=True)
        self.out = alias
        self.refused_before_docker("BUILD_PATH_LINK")

    def test_linked_receipt_is_rejected(self):
        path = self.out / "context-receipt.json"
        target = self.work / "same-receipt.json"
        path.rename(target)
        self.symlink(path, target)
        self.refused_before_docker("BUILD_PATH_LINK")

    def test_hardlinked_file_with_matching_bytes_is_rejected(self):
        path = self.out / "api" / "payload/server/example.ts"
        target = self.work / "same-source.ts"
        os.link(path, target)
        self.refused_before_docker("BUILD_REGULAR_FILE_REQUIRED")

    def test_windows_junction_metadata_is_rejected(self):
        # A junction can report S_IFDIR rather than S_IFLNK on Windows.
        info = SimpleNamespace(st_mode=stat.S_IFDIR | 0o755, st_file_attributes=0x400)
        with mock.patch.object(Path, "lstat", return_value=info):
            with self.assertRaisesRegex(ValueError, "BUILD_PATH_LINK"):
                M.checked_info(self.out, directory=True)

    def test_clean_build_pins_local_daemon_and_context_builder(self):
        self.receipt.update(baseApi="sha256:" + "a" * 64, baseAgent=M.AGENT_BASE_IMAGE, sourceCommit="f" * 40)
        self.write_receipt()
        builds = []
        def run(args, **kwargs):
            self.assertEqual(args[0], M.DOCKER)
            if args[1:3] == ["context", "inspect"]:
                self.assertEqual(args[3], M.CONTEXT)
                return json.dumps([{"Endpoints": {"docker": {"Host": M.LOCAL_ENDPOINTS[0]}}}]).encode()
            self.assertEqual(args[1:3], ["--context", M.CONTEXT])
            self.assertNotIn("DOCKER_HOST", kwargs["env"])
            if "buildx" in args:
                return b"Driver: docker\nEndpoint: desktop-linux\n"
            return b"[]" if "run" in args else b""
        def build(args, **kwargs):
            self.assertEqual(args[:5], [M.DOCKER, "--context", M.CONTEXT, "build", "--builder=" + M.CONTEXT])
            self.assertIn("--network=none", args)
            self.assertIn("--pull=false", args)
            self.assertRegex(args[args.index("--tag") + 1], r"^ido-launch-local-(api|agent):f{12}-[a-f0-9]{12}$")
            self.assertNotIn("BUILDX_BUILDER", kwargs["env"])
            self.assertNotIn("BUILDKIT_HOST", kwargs["env"])
            Path(args[args.index("--iidfile") + 1]).write_text("sha256:" + "c" * 64, encoding="utf-8")
            builds.append(args)
            return SimpleNamespace(returncode=0)
        with mock.patch.object(M.sys, "platform", "win32"), mock.patch.object(M, "run", side_effect=run), \
                mock.patch.object(M.subprocess, "run", side_effect=build), \
                mock.patch.dict(os.environ, {"DOCKER_HOST": "ssh://remote", "BUILDX_BUILDER": "remote", "BUILDKIT_HOST": "tcp://remote:1234"}):
            result = M.build_local(self.out)
        self.assertEqual(len(builds), 2)
        self.assertEqual(set(result["localImageTags"]), {"api", "agent"})
        self.assertFalse(result["hostPins"])
        self.assertEqual(result["status"], "launch-images-built-local-only")

    def test_changed_file_identity_during_read_is_rejected(self):
        original = M.checked_info(self.out / "context-receipt.json")
        replaced = SimpleNamespace(st_dev=original.st_dev, st_ino=original.st_ino + 1)
        with mock.patch.object(M.os, "fstat", return_value=replaced):
            self.refused_before_docker("BUILD_INPUT_REPLACED")


class CommittedSourceTests(unittest.TestCase):
    def row(self, name="server/example.ts", body=b"source", mode=b"100644", kind=b"blob"):
        oid = hashlib.sha1(b"blob " + str(len(body)).encode() + b"\0" + body).hexdigest().encode()
        return mode + b" " + kind + b" " + oid + b"\t" + name.encode() + b"\0", oid + b" blob " + str(len(body)).encode() + b"\n" + body + b"\n", oid

    def test_plain_and_executable_files_are_read_by_exact_object_id(self):
        a, ar, ao = self.row()
        b, br, bo = self.row("server/run.sh", b"#!/bin/sh\n", mode=b"100755")
        with mock.patch.object(M, "run", side_effect=[a + b, ar + br]) as run:
            result = M.blobs("f" * 40, ["server"])
        self.assertEqual(result, {"server/example.ts": b"source", "server/run.sh": b"#!/bin/sh\n"})
        self.assertIn("-z", run.call_args_list[0].args[0])
        self.assertEqual(run.call_args_list[1].kwargs["input"], ao + b"\n" + bo + b"\n")

    def test_symlinks_submodules_and_non_file_modes_are_rejected_before_reading_blobs(self):
        for mode, kind in ((b"120000", b"blob"), (b"160000", b"commit"), (b"040000", b"tree"), (b"100600", b"blob"), (b"100644", b"commit")):
            with self.subTest(mode=mode, kind=kind):
                tree, _, _ = self.row(mode=mode, kind=kind)
                with mock.patch.object(M, "run", return_value=tree) as run:
                    with self.assertRaisesRegex(ValueError, "SOURCE_REGULAR_FILE_REQUIRED"):
                        M.blobs("f" * 40, ["server"])
                    self.assertEqual(run.call_count, 1)

    def test_unsafe_or_quoted_git_paths_are_rejected(self):
        for name in ("../outside", "/outside", "server/../../outside", "server/line\nname", "server/tab\tname", "server/back\\slash", "server//alias"):
            with self.subTest(name=name):
                tree, _, _ = self.row(name)
                with mock.patch.object(M, "run", return_value=tree):
                    with self.assertRaisesRegex(ValueError, "SOURCE_PATH"):
                        M.blobs("f" * 40, ["server"])

    def test_duplicate_file_is_rejected(self):
        tree, _, _ = self.row()
        with mock.patch.object(M, "run", return_value=tree + tree):
            with self.assertRaisesRegex(ValueError, "SOURCE_PATH"):
                M.blobs("f" * 40, ["server"])

    def test_missing_tree_terminator_is_rejected(self):
        tree, _, _ = self.row()
        with mock.patch.object(M, "run", return_value=tree[:-1]):
            with self.assertRaisesRegex(ValueError, "SOURCE_TREE_TRUNCATED"):
                M.blobs("f" * 40, ["server"])

    def test_batch_object_identity_must_match_tree(self):
        tree, body, oid = self.row()
        with mock.patch.object(M, "run", side_effect=[tree, body.replace(oid, b"a" * 40, 1)]):
            with self.assertRaisesRegex(ValueError, "SOURCE_NOT_BLOB"):
                M.blobs("f" * 40, ["server"])

    def test_blob_content_must_match_git_object(self):
        tree, body, _ = self.row()
        with mock.patch.object(M, "run", side_effect=[tree, body.replace(b"source", b"change")]):
            with self.assertRaisesRegex(ValueError, "SOURCE_OBJECT_CHANGED"):
                M.blobs("f" * 40, ["server"])

    def test_truncated_blob_and_extra_response_are_rejected(self):
        tree, body, _ = self.row()
        for mutated, code in ((body[:-2], "SOURCE_TRUNCATED"), (body + b"extra", "SOURCE_EXTRA_DATA")):
            with self.subTest(code=code), mock.patch.object(M, "run", side_effect=[tree, mutated]):
                with self.assertRaisesRegex(ValueError, code):
                    M.blobs("f" * 40, ["server"])

    def test_empty_selection_does_not_invoke_batch_reader(self):
        with mock.patch.object(M, "run", return_value=b"") as run:
            self.assertEqual(M.blobs("f" * 40, ["shared"]), {})
            self.assertEqual(run.call_count, 1)


class AgentBaselineTests(unittest.TestCase):
    def setUp(self):
        self.info = {"Id": M.AGENT_BASE_IMAGE, "Os": "linux", "Architecture": "amd64", "Config": {"User": "1000:1000", "WorkingDir": "/app"}}
        self.evidence = (REPO / M.AGENT_BASE_EVIDENCE).read_bytes()
        self.pyproject = (REPO / "ido-ai-engine/backend/pyproject.toml").read_text(encoding="utf-8").encode()
        self.versions = {"status": "local-agent-dependency-versions-verified", "dependencyFilePins": M.AGENT_BASE_DEPENDENCY_PINS}

    def blobs(self, commit, paths):
        self.assertEqual(commit, "f" * 40)
        return {name: self.evidence if name == M.AGENT_BASE_EVIDENCE else self.pyproject for name in paths}

    def test_known_baseline_uses_real_historical_proof_and_truthful_scope(self):
        with mock.patch.object(M, "blobs", side_effect=self.blobs), mock.patch.object(M, "docker", return_value=json.dumps(self.versions)) as docker:
            result = M.verify_agent_baseline(M.AGENT_BASE_IMAGE, self.info, "f" * 40)
        self.assertEqual(result["localEvidenceSha256"], M.AGENT_BASE_EVIDENCE_SHA)
        self.assertFalse(result["fullSourceProvenanceVerified"])
        self.assertFalse(result["serverImageEquivalenceVerified"])
        self.assertTrue(result["currentCommitPyprojectMatches"])
        self.assertIn("--network=none", docker.call_args.args)
        self.assertIn("--read-only", docker.call_args.args)
        self.assertIn(M.AGENT_BASE_IMAGE, docker.call_args.args)

    def test_other_image_cannot_borrow_baseline_evidence(self):
        with mock.patch.object(M, "docker") as docker, mock.patch.object(M, "blobs") as blobs:
            with self.assertRaisesRegex(ValueError, "KNOWN_LOCAL_AGENT_BASE_REQUIRED"):
                M.verify_agent_baseline("sha256:" + "d" * 64, self.info, "f" * 40)
            docker.assert_not_called()
            blobs.assert_not_called()

    def test_wrong_platform_or_user_is_rejected(self):
        for change in ({"Architecture": "arm64"}, {"Os": "windows"}, {"Config": {"User": "0", "WorkingDir": "/app"}}):
            with self.subTest(change=change), mock.patch.object(M, "docker") as docker:
                with self.assertRaisesRegex(ValueError, "AGENT_BASE_METADATA_CHANGED"):
                    M.verify_agent_baseline(M.AGENT_BASE_IMAGE, {**self.info, **change}, "f" * 40)
                docker.assert_not_called()

    def test_changed_historical_evidence_is_rejected(self):
        self.evidence += b" "
        with mock.patch.object(M, "blobs", side_effect=self.blobs), mock.patch.object(M, "docker") as docker:
            with self.assertRaisesRegex(ValueError, "AGENT_BASE_EVIDENCE_CHANGED"):
                M.verify_agent_baseline(M.AGENT_BASE_IMAGE, self.info, "f" * 40)
            docker.assert_not_called()

    def test_dependency_change_requires_rebuild_before_inspecting_runtime(self):
        self.pyproject += b"\n# dependency change\n"
        with mock.patch.object(M, "blobs", side_effect=self.blobs), mock.patch.object(M, "docker") as docker:
            with self.assertRaisesRegex(ValueError, "AGENT_DEPENDENCIES_CHANGED_REBUILD_REQUIRED"):
                M.verify_agent_baseline(M.AGENT_BASE_IMAGE, self.info, "f" * 40)
            docker.assert_not_called()

    def test_failed_offline_dependency_verification_is_not_ignored(self):
        with mock.patch.object(M, "blobs", side_effect=self.blobs), mock.patch.object(M, "docker", side_effect=M.subprocess.CalledProcessError(1, "offline-dependency-check")):
            with self.assertRaises(M.subprocess.CalledProcessError):
                M.verify_agent_baseline(M.AGENT_BASE_IMAGE, self.info, "f" * 40)

    def test_invalid_offline_response_is_rejected(self):
        with mock.patch.object(M, "blobs", side_effect=self.blobs), mock.patch.object(M, "docker", return_value=b"{}"):
            with self.assertRaisesRegex(ValueError, "AGENT_DEPENDENCY_CHECK_INVALID"):
                M.verify_agent_baseline(M.AGENT_BASE_IMAGE, self.info, "f" * 40)


class LocalDockerTests(unittest.TestCase):
    def context(self, endpoint):
        return json.dumps([{"Endpoints": {"docker": {"Host": endpoint}}}]).encode()

    def test_ambient_remote_configuration_cannot_select_a_daemon_or_builder(self):
        poison = {key: "remote" for key in ("DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH", "BUILDX_BUILDER", "BUILDKIT_HOST")}
        with mock.patch.dict(os.environ, poison), mock.patch.object(M.sys, "platform", "win32"), \
                mock.patch.object(M, "run", return_value=self.context(M.LOCAL_ENDPOINTS[0])) as run:
            command = M.local_docker_command("image", "inspect", "sha256:" + "a" * 64)
        self.assertEqual(command[:3], [M.DOCKER, "--context", M.CONTEXT])
        self.assertEqual(run.call_args.args[0], [M.DOCKER, "context", "inspect", M.CONTEXT])
        for name in poison:
            self.assertNotIn(name, run.call_args.kwargs["env"])

    def test_remote_or_unknown_context_endpoint_is_refused(self):
        for endpoint in ("ssh://host", "tcp://127.0.0.1:2375", "unix:///var/run/docker.sock", "npipe:////./pipe/otherDaemon", ""):
            with self.subTest(endpoint=endpoint), mock.patch.object(M.sys, "platform", "win32"), \
                    mock.patch.object(M, "run", return_value=self.context(endpoint)):
                with self.assertRaisesRegex(ValueError, "NONLOCAL_DOCKER_REFUSED"):
                    M.local_docker_command("build")

    def test_missing_docker_endpoint_is_refused(self):
        with mock.patch.object(M.sys, "platform", "win32"), mock.patch.object(M, "run", return_value=b"[{}]"):
            with self.assertRaisesRegex(ValueError, "NONLOCAL_DOCKER_REFUSED"):
                M.local_docker_command("build")

    def test_context_builder_requires_local_docker_driver_and_single_matching_endpoint(self):
        for text in (b"Driver: remote\nEndpoint: desktop-linux\n", b"Driver: docker\nEndpoint: ssh://remote\n",
                     b"Driver: docker\nEndpoint: desktop-linux\nEndpoint: other\n", b""):
            with self.subTest(text=text), mock.patch.object(M.sys, "platform", "win32"), \
                    mock.patch.object(M, "run", side_effect=[self.context(M.LOCAL_ENDPOINTS[0]), text]):
                with self.assertRaisesRegex(ValueError, "NONLOCAL_BUILDER_REFUSED"):
                    M.local_docker_command("build", "--builder=" + M.CONTEXT)

    def test_default_builder_is_refused_for_named_context(self):
        with mock.patch.object(M.sys, "platform", "win32"), \
                mock.patch.object(M, "run", return_value=self.context(M.LOCAL_ENDPOINTS[0])):
            with self.assertRaisesRegex(ValueError, "LOCAL_CONTEXT_BUILDER_REQUIRED"):
                M.local_docker_command("build", "--builder=default")

    def test_non_windows_host_is_refused_before_docker(self):
        with mock.patch.object(M.sys, "platform", "linux"), mock.patch.object(M, "run") as run:
            with self.assertRaisesRegex(ValueError, "LOCAL_WINDOWS_BUILD_ONLY"):
                M.local_docker_command("build")
            run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
