"""Assemble/receive a pinned public runtime kit. No installation or runtime execution."""
import hashlib
import io
import json
import os
from pathlib import Path
import re
import stat
import sys
import tarfile

SOURCE_COMMIT = "d645813654f9d39fdc0473589057d4a80c6eef0c"
PINS = {
    "api-start.mjs": {
        "bytes": 1968,
        "sha256": "9f3ef5e43e61d74b638ae05009c19165df70c00e911d21c1ea414ed5ac60594f"
    },
    "linux-credentials.py": {
        "bytes": 8195,
        "sha256": "124b4fc5c371dcf479d4c7993454bea7f3289bae561ad3d39e89c4d77e5376e3"
    },
    "linux-docker.py": {
        "bytes": 22266,
        "sha256": "b9487a63de29e3bfc6459227d4295aeb4caa8a2bb5f9ae54a118a21d483e1190"
    },
    "linux-health.py": {
        "bytes": 9580,
        "sha256": "deef54d4522466b0ec041f015230ff5b0c58fab005e0e87e35a3924be5956109"
    },
    "linux-recovery.py": {
        "bytes": 8849,
        "sha256": "b64ea8a4a209a0e1beca82c6105fbbccf301c517e8153aa990dd3967e90e3f3b"
    },
    "linux-release.py": {
        "bytes": 9110,
        "sha256": "a8984dc3e4ad6704691c12dad4460c861353d4246df2ea18b449a597f226de8d"
    },
    "linux-runner.py": {
        "bytes": 7315,
        "sha256": "1f5148efa8ca1d69beaae4069cf16a43df9fa2ba55626cf1e04d8258a2baef3c"
    },
    "linux-runtime-template.json": {
        "bytes": 17208,
        "sha256": "f25a5f6902e23013604f2015724daee5c8257c46334550fce766917c74b94669"
    },
    "linux-runtime.py": {
        "bytes": 7887,
        "sha256": "42daf7f7697c64fa9f81ba3718fac5d344c27679b8b74689a2ebc49999cc611b"
    },
    "linux-service.py": {
        "bytes": 3201,
        "sha256": "ce1e20b2c92a959437bfda3bb14db123c0f4bfbbbe1ffea49c0f036643213ee9"
    },
    "linux-start.py": {
        "bytes": 7685,
        "sha256": "6b38feb57b11df3dace85d7f6abf214b7e1108d21453ef4ba8eb99b27b83ca93"
    },
    "linux-state.py": {
        "bytes": 13439,
        "sha256": "e7dbdad9213c41127ec93d4ea8d6a570c05df0c4ac3720831a072761683a9b54"
    },
    "linux-supervisor.py": {
        "bytes": 18008,
        "sha256": "564ddaaaab5da7ce03063c61e35231205c619b0ed57227cd7dc75cd188adbebe"
    },
    "linux-tls.py": {
        "bytes": 10432,
        "sha256": "3cce2835f9a18f6ce4d8b38720e9c764d550b472aab856994793ac469954d033"
    },
    "remote-edge.mjs": {
        "bytes": 9832,
        "sha256": "b18889c55f97da77ad4095b7e73c577d82d005a1b8f4e708e4819e102bd3bb9c"
    },
    "service-start.sh": {
        "bytes": 765,
        "sha256": "14cad8a0ea5ba50f78375c30b69d7537b226c49a40a0995438231a6ff3ed76f2"
    }
}
OPERATIONS = """IDO public Linux runtime kit

This kit contains the reviewed DV runtime, its fixed public template and three
public container launchers. It contains no passwords, TLS key, encrypted host
credential, image binaries, nginx configuration or deployment-specific realm.
No command in this tool installs, enables, starts or stops a service.
Public source text is normalized from CRLF to LF before comparison with the
reviewed LF byte pins. No other source transformation is allowed.

Before running a received Python tool, independently compare its SHA256 with the
sender's trusted report. Supply the manifest SHA256 from that separate report;
a digest shipped only beside the archive is not an authenticity guarantee.
Verify/receive accepts only exact pinned bytes, flat regular files and the
canonical archive. Verification never imports the received runtime modules.

Installation mapping for later reviewed target work:
- Twelve linux-*.py modules and linux-runtime-template.json belong together under
  /srv/ido/mobile-candidate-v1/runtime, owned by root and not writable by the
  service user. The executable is /usr/bin/python3, invoked with -I -B.
- remote-edge.mjs, api-start.mjs and service-start.sh belong under
  /srv/ido/mobile-candidate-v1/release/<execution-id>. The realm must be rendered
  with the same execution id by linux-runtime.py after verification.
- linux-service.py renders two unit definitions using the execution id and
  independently verified CA SHA256. Rendering does not install these units.
- /var/lib/ido-mobile-candidate-v1 must be owned by ecs-user with mode 0700;
  preserve its journal and lock. Do not replace an existing installation/state.
- Encrypted runtime/tls input belongs under /etc/ido-mobile-candidate-v1 and
  requires the target host's credential provider. This public kit provides none.

The target remains ido-staging-app-01, ecs-user, Ubuntu/systemd255 with Docker.
Local systemd259 lifecycle and Windows-driven Linux Docker evidence are separate.
Target encrypted activation, default Linux Docker transport, host restart,
nginx route/certificate ownership, offline image import, offhost recovery,
capacity/cost and current Android/iOS main-app acceptance remain pending.
AI, payment, refund and release gates remain closed. This is not a deployment
approval, backup or proof that the remote environment is ready.
"""
FILE_LIMIT = 65536
ARCHIVE_LIMIT = 524288
TOOL_NAME = "runtime-kit.py"
MANIFEST_NAME = "manifest.json"


class KitError(Exception):
    """Only fixed public error codes are printed."""


def require(value, code):
    if not value: raise KitError(code)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def pin(value):
    require(isinstance(value, str) and re.fullmatch(r"[a-f0-9]{64}", value), "KIT_MANIFEST_PIN_INVALID")
    return value


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False).encode("ascii") + b"\n"


def public_text(raw):
    raw.decode("utf-8", errors="strict")
    normalized = raw.replace(b"\r\n", b"\n")
    require(b"\r" not in normalized, "KIT_TEXT_LINE_ENDING_INVALID")
    return normalized


def metadata(item):
    return (item.st_dev, item.st_ino, item.st_mode, item.st_nlink, item.st_size, item.st_mtime_ns, item.st_ctime_ns)


def no_link(item):
    return not stat.S_ISLNK(item.st_mode) and not getattr(item, "st_file_attributes", 0) & 0x400


def read_file(path, limit=FILE_LIMIT):
    """Bounded fd read, refusing links/reparse points, special files and replacements."""
    path = Path(path)
    before = path.lstat()
    require(no_link(before) and stat.S_ISREG(before.st_mode) and before.st_nlink == 1
            and 0 < before.st_size <= limit, "KIT_FILE_INVALID")
    flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    handle = os.open(path, flags)
    try:
        opened = os.fstat(handle)
        # Python/Windows lstat ctime is creation time, while fstat may report
        # modification time. Compare the shared identity fields across APIs,
        # then independently recheck each API's complete snapshot below.
        compared = 6 if os.name == "nt" else 7
        require(metadata(opened)[:compared] == metadata(before)[:compared], "KIT_FILE_CHANGED")
        raw = bytearray()
        while len(raw) <= limit:
            chunk = os.read(handle, min(8192, limit + 1 - len(raw)))
            if not chunk: break
            raw.extend(chunk)
        require(metadata(os.fstat(handle)) == metadata(opened) and metadata(before) == metadata(path.lstat()) and len(raw) == before.st_size,
                "KIT_FILE_CHANGED")
        return bytes(raw)
    finally:
        os.close(handle)


def trusted_support():
    return {TOOL_NAME: public_text(read_file(Path(__file__))), "OPERATIONS.md": OPERATIONS.encode("utf-8")}


def expected_records():
    records = dict(PINS)
    records.update({name: {"bytes": len(raw), "sha256": digest(raw)} for name, raw in trusted_support().items()})
    return records


def manifest_bytes():
    return canonical({"format": "ido-linux-public-runtime-kit-v1", "sourceCommit": SOURCE_COMMIT,
                      "deploymentReady": False, "files": [{"name": name, **row} for name, row in sorted(expected_records().items())]})


def verify_contents(contents, manifest_pin):
    pin(manifest_pin)
    expected = expected_records()
    require(set(contents) == set(expected) | {MANIFEST_NAME}, "KIT_FILE_SET_INVALID")
    require(digest(contents[MANIFEST_NAME]) == manifest_pin, "KIT_MANIFEST_PIN_MISMATCH")
    require(contents[MANIFEST_NAME] == manifest_bytes(), "KIT_MANIFEST_CONTENT_MISMATCH")
    for name, row in expected.items():
        raw = contents[name]
        require(len(raw) == row["bytes"] and digest(raw) == row["sha256"], "KIT_FILE_DIGEST_MISMATCH")
    return {"status": "public-kit-verified", "fileCount": len(expected), "manifestSha256": manifest_pin,
            "sourceCommit": SOURCE_COMMIT, "runtimeExecuted": False, "installed": False, "deploymentReady": False}


def verify_directory(directory, manifest_pin):
    pin(manifest_pin)
    directory = Path(directory)
    before = directory.lstat()
    require(no_link(before) and stat.S_ISDIR(before.st_mode), "KIT_DIRECTORY_INVALID")
    names = set(expected_records()) | {MANIFEST_NAME}
    require({path.name for path in directory.iterdir()} == names, "KIT_FILE_SET_INVALID")
    contents = {name: read_file(directory / name) for name in sorted(names)}
    require(metadata(directory.lstat()) == metadata(before), "KIT_DIRECTORY_CHANGED")
    return verify_contents(contents, manifest_pin)


def archive_bytes(contents):
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w", format=tarfile.USTAR_FORMAT) as archive:
        for name, raw in sorted(contents.items()):
            item = tarfile.TarInfo(name); item.size = len(raw); item.mode = 0o644
            archive.addfile(item, io.BytesIO(raw))
    raw = stream.getvalue()
    require(len(raw) <= ARCHIVE_LIMIT, "KIT_ARCHIVE_LIMIT")
    return raw


def verify_archive(raw, manifest_pin):
    pin(manifest_pin)
    require(isinstance(raw, bytes) and 0 < len(raw) <= ARCHIVE_LIMIT, "KIT_ARCHIVE_LIMIT")
    expected = expected_records(); expected[MANIFEST_NAME] = {"bytes": len(manifest_bytes())}
    contents, offset = {}, 0
    # Never extractall: retain only bounded bytes in memory after exact member checks.
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as archive:
        for item in archive:
            require(item.name in expected and item.name not in contents, "KIT_ARCHIVE_FILE_SET_INVALID")
            require(item.type == tarfile.REGTYPE and not item.pax_headers and not item.linkname
                    and item.size == expected[item.name]["bytes"] and item.size <= FILE_LIMIT,
                    "KIT_ARCHIVE_MEMBER_INVALID")
            require(item.offset == offset and item.offset_data == offset + 512, "KIT_ARCHIVE_LAYOUT_INVALID")
            offset += 512 + ((item.size + 511) // 512) * 512
            with archive.extractfile(item) as stream:
                contents[item.name] = stream.read(item.size + 1)
                require(len(contents[item.name]) == item.size, "KIT_ARCHIVE_TRUNCATED")
    result = verify_contents(contents, manifest_pin)
    require(raw == archive_bytes(contents), "KIT_ARCHIVE_NONCANONICAL")
    return contents, {**result, "archiveSha256": digest(raw), "archiveBytes": len(raw)}


def new_directory(destination, contents):
    """Only a caller-named new directory; existing/partial destinations are never replaced."""
    destination = Path(destination)
    parent = destination.parent.lstat()
    require(no_link(parent) and stat.S_ISDIR(parent.st_mode), "KIT_OUTPUT_PARENT_INVALID")
    require(not destination.exists() and not destination.is_symlink(), "KIT_OUTPUT_EXISTS")
    destination.mkdir(mode=0o755)
    for name, raw in sorted(contents.items()):
        require(Path(name).name == name and name not in (".", ".."), "KIT_OUTPUT_NAME_INVALID")
        with (destination / name).open("xb") as stream:
            stream.write(raw); stream.flush(); os.fsync(stream.fileno())
    # On a write error, leave the partial directory for explicit review, not silent repair.


def assemble(runtime_directory, launcher_directory, destination):
    destination = Path(destination); archive_path = destination.with_name(destination.name + ".tar")
    require(not archive_path.exists() and not archive_path.is_symlink(), "KIT_OUTPUT_EXISTS")
    contents = trusted_support()
    for name, row in PINS.items():
        source = Path(launcher_directory if name in ("remote-edge.mjs", "api-start.mjs", "service-start.sh") else runtime_directory) / name
        raw = public_text(read_file(source))
        require(len(raw) == row["bytes"] and digest(raw) == row["sha256"], "KIT_SOURCE_MISMATCH")
        contents[name] = raw
    contents[MANIFEST_NAME] = manifest_bytes(); manifest_pin = digest(contents[MANIFEST_NAME])
    verify_contents(contents, manifest_pin)
    raw = archive_bytes(contents); verify_archive(raw, manifest_pin)
    new_directory(destination, contents)
    with archive_path.open("xb") as stream:
        stream.write(raw); stream.flush(); os.fsync(stream.fileno())
    result = verify_directory(destination, manifest_pin)
    return {**result, "status": "public-kit-assembled", "archiveSha256": digest(raw), "archiveBytes": len(raw),
            "verifierSha256": digest(contents[TOOL_NAME])}


def receive(archive_path, manifest_pin, destination):
    pin(manifest_pin)
    contents, result = verify_archive(read_file(archive_path, ARCHIVE_LIMIT), manifest_pin)
    new_directory(destination, contents)
    verify_directory(destination, manifest_pin)
    return {**result, "status": "public-kit-received"}


def main(args=None):
    args = sys.argv[1:] if args is None else args
    if not args:
        result = {"status": "preview", "filesRead": False, "installed": False, "runtimeExecuted": False}
    elif len(args) == 4 and args[0] == "--assemble": result = assemble(*args[1:])
    elif len(args) == 4 and args[0] == "--receive": result = receive(*args[1:])
    elif len(args) == 3 and args[0] == "--verify": result = verify_directory(*args[1:])
    else: raise KitError("KIT_INVOCATION_INVALID")
    print(json.dumps(result)); return 0


if __name__ == "__main__":
    try: sys.exit(main())
    except Exception as error:
        code = str(error) if isinstance(error, KitError) else "KIT_OPERATION_FAILED"
        print(json.dumps({"status": "public-kit-failed", "code": code, "installed": False, "deploymentReady": False}))
        sys.exit(1)
