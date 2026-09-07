"""Verify the reviewed DL image archive. Standard library only; never extract/load/run."""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import tarfile

ARCHIVE_BYTES = 518981120
ARCHIVE_SHA256 = "0e5682b99c924c6108015be008eaad63e013bc97b15299294781f27f6f978e7c"
IMAGES = {
    "api": "sha256:1b9ab89182f2bd7f0ae0a5c102d2bb1139cbfb5dd9fe661a859f09c3e722cc37",
    "edge": "sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df",
    "postgres": "sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94",
    "identity": "sha256:26939e1318d6f008fc2ee6e10cec1cf8f1ba8a21846c1bc81b91ed0506bc2a7a",
}
API_LABELS = {
    "org.opencontainers.image.revision": "a3486fced8d32c09f522cfcd7ef83c380cd4cdc3",
    "io.ido.candidate.archive": "0a431efbd7b1a602e048c6d4e9311ffb21aa812853fe82762cba24c46f14f069",
    "io.ido.candidate.manifest": "2c6656e732f5aa647bd3d2cca61ba3e9f77c097b8fd446de1299f200c3b9e37a",
    "io.ido.candidate.build-input": "848d0643b814e192239bb1af1ec91135d3af463ba4a49394115d204c272b7e11",
}
INDEX_TYPE = "application/vnd.oci.image.index.v1+json"
MANIFEST_TYPE = "application/vnd.oci.image.manifest.v1+json"


def require(condition, code):
    if not condition:
        raise ValueError("IMAGE_BUNDLE_" + code)


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "DUPLICATE_JSON_KEY")
        result[key] = value
    return result


def digest_stream(stream, expected_bytes):
    digest = hashlib.sha256()
    remaining = expected_bytes
    while True:
        chunk = stream.read(min(1024 * 1024, remaining + 1))
        if not chunk:
            require(remaining == 0, "STREAM_SIZE_CHANGED")
            return digest.hexdigest()
        remaining -= len(chunk)
        require(remaining >= 0, "STREAM_SIZE_CHANGED")
        digest.update(chunk)


def file_identity(value):
    # Windows Python can expose different ctime semantics for lstat and fstat.
    # Compare ctime only between observations made through the same API below.
    return (value.st_dev, value.st_ino, value.st_size, value.st_mtime_ns)


def verify_layout(archive, expected_images):
    """Metadata checks; production caller first authenticates the entire fixed archive hash."""
    entries = {}
    for entry in archive:
        require(len(entries) < 1024 and entry.name not in entries, "ENTRY_SET")
        require(not entry.sparse and not entry.pax_headers, "ENTRY_FORMAT")
        if entry.isdir():
            require(entry.name in ("blobs", "blobs/sha256") and entry.size == 0, "DIRECTORY")
        else:
            require(entry.isfile() and (entry.name in ("oci-layout", "index.json", "manifest.json")
                    or re.fullmatch(r"blobs/sha256/[a-f0-9]{64}", entry.name)), "ENTRY_PATH_OR_TYPE")
        entries[entry.name] = entry
    blobs = {name: entry for name, entry in entries.items() if name.startswith("blobs/sha256/")}
    for name, entry in blobs.items():
        with archive.extractfile(entry) as stream:
            require(digest_stream(stream, entry.size) == name.rsplit("/", 1)[1], "BLOB_DIGEST")

    def read_json(name):
        entry = entries.get(name)
        require(entry is not None and entry.isfile() and 0 < entry.size <= 2 * 1024 * 1024, "JSON_SIZE_OR_MISSING")
        with archive.extractfile(entry) as stream:
            return json.loads(stream.read().decode("utf-8"), object_pairs_hook=unique_object)

    def descriptor_path(descriptor):
        require(isinstance(descriptor, dict) and isinstance(descriptor.get("digest"), str)
                and re.fullmatch(r"sha256:[a-f0-9]{64}", descriptor["digest"]), "DESCRIPTOR")
        name = "blobs/sha256/" + descriptor["digest"][7:]
        require(name in blobs and type(descriptor.get("size")) is int and descriptor["size"] == blobs[name].size,
                "DESCRIPTOR_SIZE_OR_MISSING")
        return name

    require(read_json("oci-layout") == {"imageLayoutVersion": "1.0.0"}, "LAYOUT_VERSION")
    index = read_json("index.json")
    require(index.get("schemaVersion") == 2 and index.get("mediaType") == INDEX_TYPE
            and isinstance(index.get("manifests"), list), "INDEX")
    roots = {}
    for descriptor in index["manifests"]:
        descriptor_path(descriptor)
        require(descriptor["digest"] not in roots, "DUPLICATE_ROOT")
        roots[descriptor["digest"]] = descriptor
    require(set(expected_images.values()).issubset(roots), "FIXED_ROOT_MISSING")
    for digest, descriptor in roots.items():
        if digest not in expected_images.values():
            require(descriptor.get("annotations", {}).get("io.containerd.manifest.subject")
                    in expected_images.values(), "UNEXPECTED_ROOT")
    images = []
    for role, root_digest in expected_images.items():
        descriptor = roots[root_digest]
        manifest = read_json(descriptor_path(descriptor))
        if descriptor.get("mediaType") == INDEX_TYPE:
            require(manifest.get("schemaVersion") == 2 and manifest.get("mediaType") == INDEX_TYPE, "IMAGE_INDEX")
            variants = [row for row in manifest["manifests"]
                        if row.get("platform", {}).get("os") == "linux"
                        and row.get("platform", {}).get("architecture") == "amd64"
                        and row.get("platform", {}).get("variant", "") in ("", "v1")]
            require(len(variants) == 1, "PLATFORM_SELECTION")
            descriptor = variants[0]
            manifest = read_json(descriptor_path(descriptor))
        require(descriptor.get("mediaType") == MANIFEST_TYPE and manifest.get("schemaVersion") == 2
                and manifest.get("mediaType") == MANIFEST_TYPE, "IMAGE_MANIFEST")
        config_name = descriptor_path(manifest["config"])
        config = read_json(config_name)
        require(config.get("os") == "linux" and config.get("architecture") == "amd64", "PLATFORM")
        layers = manifest.get("layers")
        require(isinstance(layers, list) and 0 < len(layers) <= 128, "LAYERS")
        layer_paths = [descriptor_path(layer) for layer in layers]
        diff_ids = config.get("rootfs", {}).get("diff_ids", [])
        require(config.get("rootfs", {}).get("type") == "layers" and len(diff_ids) == len(layers)
                and all(isinstance(item, str) and re.fullmatch(r"sha256:[a-f0-9]{64}", item) for item in diff_ids), "ROOTFS")
        if role == "api":
            runtime = config.get("config", {})
            require(runtime.get("User") == "1000:1000" and runtime.get("Cmd") == ["node", "server/api/app-api.mjs"]
                    and all(runtime.get("Labels", {}).get(key) == value for key, value in API_LABELS.items()), "API_PROVENANCE")
        images.append({"role": role, "rootDigest": root_digest, "platformManifestDigest": descriptor["digest"],
                       "configDigest": manifest["config"]["digest"], "platform": "linux/amd64", "layers": len(layers),
                       "configPath": config_name, "layerPaths": layer_paths})
    legacy = read_json("manifest.json")
    require(isinstance(legacy, list) and len(legacy) == len(images), "DOCKER_MANIFEST")
    expected = {(row["configPath"], tuple(row["layerPaths"])) for row in images}
    received = set()
    for row in legacy:
        require(row.get("RepoTags") in (None, []), "MUTABLE_TAGS")
        received.add((row["Config"], tuple(row["Layers"])))
    require(received == expected and len(received) == len(legacy), "DOCKER_MANIFEST_MISMATCH")
    for row in images:
        del row["configPath"], row["layerPaths"]
    return {"images": images, "entriesVerified": len(entries), "blobsVerified": len(blobs)}


def verify_archive(path):
    path = Path(path).absolute()
    require(path.resolve() == path, "LINK_PATH")
    before = path.lstat()
    require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1, "FILE_TYPE")
    require(before.st_size == ARCHIVE_BYTES, "ARCHIVE_SIZE")
    with path.open("rb") as stream:
        opened = os.fstat(stream.fileno())
        require(file_identity(opened) == file_identity(before), "FILE_CHANGED")
        require(digest_stream(stream, ARCHIVE_BYTES) == ARCHIVE_SHA256, "ARCHIVE_DIGEST")
        stream.seek(0)
        with tarfile.open(fileobj=stream, mode="r:") as archive:
            layout = verify_layout(archive, IMAGES)
        after_fd, after_path = os.fstat(stream.fileno()), path.lstat()
        require(file_identity(after_fd) == file_identity(before) == file_identity(after_path)
                and opened.st_ctime_ns == after_fd.st_ctime_ns and before.st_ctime_ns == after_path.st_ctime_ns
                and after_fd.st_nlink == after_path.st_nlink == 1, "FILE_CHANGED")
    return {"status": "verified-archive-only", "archiveSha256": ARCHIVE_SHA256, "archiveBytes": ARCHIVE_BYTES,
            **layout, "archiveExtracted": False, "networkRequests": 0, "remoteImportVerified": False, "deploymentReady": False}


def main(args):
    if not args:
        print(json.dumps({"status": "preview", "archiveBytes": ARCHIVE_BYTES, "archiveSha256": ARCHIVE_SHA256,
                          "images": IMAGES, "usage": "python3 -I verify-image-bundle.py --archive images.tar",
                          "networkRequests": 0, "deploymentReady": False}, indent=2))
        return 0
    require(len(args) == 2 and args[0] == "--archive", "ARGUMENTS")
    print(json.dumps(verify_archive(args[1]), indent=2))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except (OSError, ValueError, TypeError, KeyError, AttributeError, tarfile.TarError) as error:
        code = str(error)
        print(code if re.fullmatch(r"IMAGE_BUNDLE_[A-Z_]+", code) else "IMAGE_BUNDLE_INVALID", file=sys.stderr)
        sys.exit(1)
