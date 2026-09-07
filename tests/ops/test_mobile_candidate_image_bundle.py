"""Synthetic archive/file boundaries. Actual image validation is a separate receipt."""
import contextlib
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("image_bundle", ROOT / "ops/mobile-candidate/verify-image-bundle.py")
BUNDLE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(BUNDLE)


def fixture(indexed=False, architecture="amd64", descriptor_size_offset=0):
    files = {}

    def blob(content, media_type):
        if not isinstance(content, bytes):
            content = json.dumps(content).encode()
        digest = hashlib.sha256(content).hexdigest()
        files["blobs/sha256/" + digest] = content
        return {"digest": "sha256:" + digest, "size": len(content), "mediaType": media_type}

    layer = blob(b"synthetic layer bytes, never executed", "application/vnd.oci.image.layer.v1.tar")
    config = blob({"os": "linux", "architecture": architecture,
                   "rootfs": {"type": "layers", "diff_ids": [layer["digest"]]}}, "application/vnd.oci.image.config.v1+json")
    config["size"] += descriptor_size_offset
    manifest = blob({"schemaVersion": 2, "mediaType": BUNDLE.MANIFEST_TYPE, "config": config, "layers": [layer]}, BUNDLE.MANIFEST_TYPE)
    root = manifest
    if indexed:
        root = blob({"schemaVersion": 2, "mediaType": BUNDLE.INDEX_TYPE,
                     "manifests": [{**manifest, "platform": {"os": "linux", "architecture": architecture}}]}, BUNDLE.INDEX_TYPE)
    files["oci-layout"] = b'{"imageLayoutVersion":"1.0.0"}'
    files["index.json"] = json.dumps({"schemaVersion": 2, "mediaType": BUNDLE.INDEX_TYPE, "manifests": [root]}).encode()
    files["manifest.json"] = json.dumps([{"Config": "blobs/sha256/" + config["digest"][7:], "RepoTags": None,
                                          "Layers": ["blobs/sha256/" + layer["digest"][7:]]}]).encode()
    return files, {"fixture": root["digest"]}, layer


def inspect(files, roots, extra=None):
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode="w") as output:
        for name, content in files.items():
            entry = tarfile.TarInfo(name)
            entry.size = len(content)
            output.addfile(entry, io.BytesIO(content))
        if extra:
            output.addfile(extra, io.BytesIO(b""))
    data.seek(0)
    with tarfile.open(fileobj=data, mode="r:") as archive:
        return BUNDLE.verify_layout(archive, roots)


class ImageBundleTests(unittest.TestCase):
    def test_plain_image_chain(self):
        files, roots, _ = fixture()
        result = inspect(files, roots)
        self.assertEqual(result["images"][0]["rootDigest"], roots["fixture"])
        self.assertEqual(result["images"][0]["layers"], 1)

    def test_index_retains_root_and_platform_digest(self):
        files, roots, _ = fixture(indexed=True)
        image = inspect(files, roots)["images"][0]
        self.assertNotEqual(image["rootDigest"], image["platformManifestDigest"])
        self.assertEqual(image["rootDigest"], roots["fixture"])

    def test_missing_fixed_index_is_rejected(self):
        files, _, _ = fixture()
        with self.assertRaisesRegex(ValueError, "FIXED_ROOT_MISSING"):
            inspect(files, {"fixture": "sha256:" + "0" * 64})

    def test_modified_layer_digest(self):
        files, roots, layer = fixture()
        files["blobs/sha256/" + layer["digest"][7:]] = b"tampered"
        with self.assertRaisesRegex(ValueError, "BLOB_DIGEST"):
            inspect(files, roots)

    def test_missing_layer(self):
        files, roots, layer = fixture()
        del files["blobs/sha256/" + layer["digest"][7:]]
        with self.assertRaisesRegex(ValueError, "DESCRIPTOR_SIZE_OR_MISSING"):
            inspect(files, roots)

    def test_descriptor_size_mismatch(self):
        files, roots, _ = fixture(descriptor_size_offset=1)
        with self.assertRaisesRegex(ValueError, "DESCRIPTOR_SIZE_OR_MISSING"):
            inspect(files, roots)

    def test_wrong_config_platform(self):
        files, roots, _ = fixture(architecture="arm64")
        with self.assertRaisesRegex(ValueError, "IMAGE_BUNDLE_PLATFORM$"):
            inspect(files, roots)

    def test_missing_amd64_variant(self):
        files, roots, _ = fixture(indexed=True, architecture="arm64")
        with self.assertRaisesRegex(ValueError, "PLATFORM_SELECTION"):
            inspect(files, roots)

    def test_duplicate_member(self):
        files, roots, _ = fixture()
        with self.assertRaisesRegex(ValueError, "ENTRY_SET"):
            inspect(files, roots, tarfile.TarInfo("index.json"))

    def test_path_traversal(self):
        files, roots, _ = fixture()
        files["../escape"] = b""
        with self.assertRaisesRegex(ValueError, "ENTRY_PATH_OR_TYPE"):
            inspect(files, roots)

    def test_symlink_member(self):
        files, roots, _ = fixture()
        entry = tarfile.TarInfo("link")
        entry.type, entry.linkname = tarfile.SYMTYPE, "../escape"
        with self.assertRaisesRegex(ValueError, "ENTRY_PATH_OR_TYPE"):
            inspect(files, roots, entry)

    def test_mutable_tag(self):
        files, roots, _ = fixture()
        manifest = json.loads(files["manifest.json"])
        manifest[0]["RepoTags"] = ["existing-service:latest"]
        files["manifest.json"] = json.dumps(manifest).encode()
        with self.assertRaisesRegex(ValueError, "MUTABLE_TAGS"):
            inspect(files, roots)

    def test_docker_manifest_mismatch(self):
        files, roots, _ = fixture()
        manifest = json.loads(files["manifest.json"])
        manifest[0]["Layers"] = []
        files["manifest.json"] = json.dumps(manifest).encode()
        with self.assertRaisesRegex(ValueError, "DOCKER_MANIFEST_MISMATCH"):
            inspect(files, roots)

    def test_duplicate_json_key(self):
        files, roots, _ = fixture()
        files["oci-layout"] = b'{"imageLayoutVersion":"1.0.0","imageLayoutVersion":"1.0.0"}'
        with self.assertRaisesRegex(ValueError, "DUPLICATE_JSON_KEY"):
            inspect(files, roots)

    def test_api_provenance(self):
        files, roots, _ = fixture()
        with self.assertRaisesRegex(ValueError, "API_PROVENANCE"):
            inspect(files, {"api": roots["fixture"]})

    def test_cli_has_no_load_action(self):
        with self.assertRaisesRegex(ValueError, "ARGUMENTS"):
            BUNDLE.main(["--load", "images.tar"])

    def test_preview_keeps_deployment_closed(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(BUNDLE.main([]), 0)
        self.assertFalse(json.loads(output.getvalue())["deploymentReady"])

    def test_wrong_size_fails_before_parser(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "images.tar"
            path.write_bytes(b"tiny")
            with patch.object(BUNDLE, "verify_layout") as parser:
                with self.assertRaisesRegex(ValueError, "ARCHIVE_SIZE"):
                    BUNDLE.verify_archive(path)
                parser.assert_not_called()

    def test_wrong_digest_fails_before_parser(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "images.tar"
            path.write_bytes(b"tiny")
            with patch.object(BUNDLE, "ARCHIVE_BYTES", 4), patch.object(BUNDLE, "verify_layout") as parser:
                with self.assertRaisesRegex(ValueError, "ARCHIVE_DIGEST"):
                    BUNDLE.verify_archive(path)
                parser.assert_not_called()

    def test_hardlink_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "images.tar"
            path.write_bytes(b"tiny")
            os.link(path, Path(directory) / "alias.tar")
            with self.assertRaisesRegex(ValueError, "FILE_TYPE"):
                BUNDLE.verify_archive(path)

    def test_growing_stream_is_bounded(self):
        with self.assertRaisesRegex(ValueError, "STREAM_SIZE_CHANGED"):
            BUNDLE.digest_stream(io.BytesIO(b"too long"), 4)

    def test_truncated_stream_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "STREAM_SIZE_CHANGED"):
            BUNDLE.digest_stream(io.BytesIO(b"short"), 10)


if __name__ == "__main__":
    unittest.main()
