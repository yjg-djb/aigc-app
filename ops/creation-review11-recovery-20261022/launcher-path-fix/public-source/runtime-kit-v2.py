"""Pinned A3 public toolkit, using the independently pinned DW transfer engine.

No runtime imports, installation, activation, network or credential reads.
The sender must provide this verifier's SHA256 over an independent trusted channel.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import types

SOURCE_COMMIT = "95c62c1227bc3ae1a92344e6472f736068531cce"
PINS = {
    "api-start.mjs": {
        "bytes": 1968,
        "gitBlob": "14987062651f1cdcce9532ed57e5d5c9a6e870bc",
        "sha256": "9f3ef5e43e61d74b638ae05009c19165df70c00e911d21c1ea414ed5ac60594f",
        "sourcePath": "ops/mobile-candidate/runtime-public/api-start.mjs"
    },
    "linux-activation.py": {
        "bytes": 5652,
        "gitBlob": "5a7e863d9ee39ba82ecd51957ca6153583d33583",
        "sha256": "35e056f5bf678b05b4cbce57f9a77765df7e1ca7e4590032978461925c21baf5",
        "sourcePath": "ops/mobile-candidate/linux-activation.py"
    },
    "linux-credentials.py": {
        "bytes": 8195,
        "gitBlob": "de4b3fa0c61e2ec0b3a1160e267d3d786672e9b2",
        "sha256": "124b4fc5c371dcf479d4c7993454bea7f3289bae561ad3d39e89c4d77e5376e3",
        "sourcePath": "ops/mobile-candidate/linux-credentials.py"
    },
    "linux-docker.py": {
        "bytes": 22266,
        "gitBlob": "7076693b8078e09780c5260d9135e5cbd15be641",
        "sha256": "b9487a63de29e3bfc6459227d4295aeb4caa8a2bb5f9ae54a118a21d483e1190",
        "sourcePath": "ops/mobile-candidate/linux-docker.py"
    },
    "linux-health.py": {
        "bytes": 9580,
        "gitBlob": "b8ef9c6b4f396261a4c381c5d24d5e2644272718",
        "sha256": "deef54d4522466b0ec041f015230ff5b0c58fab005e0e87e35a3924be5956109",
        "sourcePath": "ops/mobile-candidate/linux-health.py"
    },
    "linux-receive.py": {
        "bytes": 14281,
        "gitBlob": "616a370b3366bd3bb63655d88cc6aa144d62788e",
        "sha256": "7651e02808256123abdcc61c922212e819b300dbf548d9dda01382f48f7e35a3",
        "sourcePath": "ops/mobile-candidate/linux-receive.py"
    },
    "linux-recovery.py": {
        "bytes": 8849,
        "gitBlob": "7dae7f9516c7c01ea66d0caddc7d89a126b61508",
        "sha256": "b64ea8a4a209a0e1beca82c6105fbbccf301c517e8153aa990dd3967e90e3f3b",
        "sourcePath": "ops/mobile-candidate/linux-recovery.py"
    },
    "linux-release.py": {
        "bytes": 9110,
        "gitBlob": "1ae6ed0e742e7dbd69831fbbf56695b42ef87d7d",
        "sha256": "a8984dc3e4ad6704691c12dad4460c861353d4246df2ea18b449a597f226de8d",
        "sourcePath": "ops/mobile-candidate/linux-release.py"
    },
    "linux-runner.py": {
        "bytes": 7315,
        "gitBlob": "31c87fc0b5de64bf859c6ca88285a50994b1110e",
        "sha256": "1f5148efa8ca1d69beaae4069cf16a43df9fa2ba55626cf1e04d8258a2baef3c",
        "sourcePath": "ops/mobile-candidate/linux-runner.py"
    },
    "linux-runtime-template.json": {
        "bytes": 17208,
        "gitBlob": "14353629b0b14142e63c1ca8de12475283c84de5",
        "sha256": "f25a5f6902e23013604f2015724daee5c8257c46334550fce766917c74b94669",
        "sourcePath": "ops/mobile-candidate/linux-runtime-template.json"
    },
    "linux-runtime.py": {
        "bytes": 7887,
        "gitBlob": "ed0b46deab94496bb434d219c537980ba6ab953f",
        "sha256": "42daf7f7697c64fa9f81ba3718fac5d344c27679b8b74689a2ebc49999cc611b",
        "sourcePath": "ops/mobile-candidate/linux-runtime.py"
    },
    "linux-seal.py": {
        "bytes": 16658,
        "gitBlob": "aa4f24c419a2759393e9e41a81698f9d47d1b84d",
        "sha256": "7e4c2cb492b5d9b5e80ce41e39b7ef8016791ba75884016d0c93ba6813f1119c",
        "sourcePath": "ops/mobile-candidate/linux-seal.py"
    },
    "linux-service.py": {
        "bytes": 3201,
        "gitBlob": "fe96673769b1aa918f5d2d8c44c61fb5a7f2c675",
        "sha256": "ce1e20b2c92a959437bfda3bb14db123c0f4bfbbbe1ffea49c0f036643213ee9",
        "sourcePath": "ops/mobile-candidate/linux-service.py"
    },
    "linux-start.py": {
        "bytes": 7685,
        "gitBlob": "6512bfde65336082f49e7b96e5cd945b04aafcd6",
        "sha256": "6b38feb57b11df3dace85d7f6abf214b7e1108d21453ef4ba8eb99b27b83ca93",
        "sourcePath": "ops/mobile-candidate/linux-start.py"
    },
    "linux-state.py": {
        "bytes": 13439,
        "gitBlob": "dc752331b51cad613d234e2242978c1031838e15",
        "sha256": "e7dbdad9213c41127ec93d4ea8d6a570c05df0c4ac3720831a072761683a9b54",
        "sourcePath": "ops/mobile-candidate/linux-state.py"
    },
    "linux-supervisor.py": {
        "bytes": 18008,
        "gitBlob": "bcc91af73e01a1e726381e73c175588d4323e307",
        "sha256": "564ddaaaab5da7ce03063c61e35231205c619b0ed57227cd7dc75cd188adbebe",
        "sourcePath": "ops/mobile-candidate/linux-supervisor.py"
    },
    "linux-tls.py": {
        "bytes": 10432,
        "gitBlob": "3a342c7316ad95a984035f2a9c06d77f5cb0b3b4",
        "sha256": "3cce2835f9a18f6ce4d8b38720e9c764d550b472aab856994793ac469954d033",
        "sourcePath": "ops/mobile-candidate/linux-tls.py"
    },
    "nginx-candidate.http.conf.example": {
        "bytes": 1336,
        "gitBlob": "e5d9d9ea3215adf98b6611ba18a0dd6425fddd57",
        "sha256": "eeaf2fc72e04133ef76e56327df67f0351e54aa658e5237ef9fb781b03442603",
        "sourcePath": "ops/mobile-candidate/nginx-candidate.http.conf.example"
    },
    "nginx-candidate.locations.conf.example": {
        "bytes": 2612,
        "gitBlob": "18d24aa628a14e4e38a1b2383ac3f999429b9ceb",
        "sha256": "626f83c57addbd6463a31b78c9e04002a6e54f85047bcc085081c29d92ebabfe",
        "sourcePath": "ops/mobile-candidate/nginx-candidate.locations.conf.example"
    },
    "nginx-candidate.server.conf.example": {
        "bytes": 1047,
        "gitBlob": "3c67168565a63cb1f1032c17e07600fe4cb612ac",
        "sha256": "82d26a3da55004f4701d535efd328b1f954cdcd47481d060f842491e0ba2d0de",
        "sourcePath": "ops/mobile-candidate/nginx-candidate.server.conf.example"
    },
    "remote-edge.mjs": {
        "bytes": 9832,
        "gitBlob": "aa26df5351ccbb62ceb0661832bb3ff1e92e7c43",
        "sha256": "b18889c55f97da77ad4095b7e73c577d82d005a1b8f4e708e4819e102bd3bb9c",
        "sourcePath": "ops/mobile-candidate/runtime-public/remote-edge.mjs"
    },
    "runtime-kit.py": {
        "bytes": 14281,
        "gitBlob": "0927b5e90739fd137d19c7eabe05c54fb09fbc63",
        "sha256": "4cfcd107265301d5d430bbe9fa0e0f964a1c194e1a6cbbb81c484060906a7f3b",
        "sourcePath": "ops/mobile-candidate/runtime-kit.py"
    },
    "service-start.sh": {
        "bytes": 765,
        "gitBlob": "7a4adba2f0229be77b4ce5909f9d9b52310a8a69",
        "sha256": "14cad8a0ea5ba50f78375c30b69d7537b226c49a40a0995438231a6ff3ed76f2",
        "sourcePath": "ops/mobile-candidate/runtime-public/service-start.sh"
    }
}
TOOL_NAME = "runtime-kit-v2.py"
OPERATIONS = """IDO public Linux runtime toolkit v2 (A3)

This is a new independent public-source package. It does not update or replace
the DW kit/archive, deployment, host key, runtime credentials or nginx config.
Runtime inputs are bound to reviewed source commit
95c62c1227bc3ae1a92344e6472f736068531cce by Git blob ID, SHA256 and byte length.
Only CRLF-to-LF source normalization is allowed; received bytes must be exact LF.
The new v2 verifier and this note are derived packaging support, not files claimed
to already exist in that baseline commit. The manifest pins both as exact bytes.

Before executing runtime-kit-v2.py, independently authenticate its SHA256 from
the sender's reviewed receipt. The wrapper verifies the pinned runtime-kit.py
engine before executing that engine, then uses it in a private module namespace.
It never imports/executes the runtime payload during assemble, receive or verify.
Pass the independent manifest SHA256, not a self-asserted digest from the archive.
Canonical USTAR only: flat bounded regular files, exact file set, no links, PAX,
duplicates, special files, noncanonical metadata, truncation or trailing bytes.
Existing/partial destinations and archives are refused. On a write error the
partial new destination remains for review; there is no automatic repair/cleanup.

Commands (all paths are explicit; no command installs or starts a service):
  python3 -I -B runtime-kit-v2.py
  python3 -I -B runtime-kit-v2.py --assemble RUNTIME_DIR PUBLIC_LAUNCHER_DIR NEW_DIR
  python3 -I -B runtime-kit-v2.py --receive ARCHIVE INDEPENDENT_MANIFEST_SHA NEW_DIR
  python3 -I -B runtime-kit-v2.py --verify RECEIVED_DIR INDEPENDENT_MANIFEST_SHA
When bootstrapping a verifier outside the package, transfer runtime-kit-v2.py and
the pinned runtime-kit.py engine together; independently check the wrapper hash.
Use the v2 entrypoint for this package; direct v1 commands still describe DW.

Later installation mapping, requiring separate target review/authorization:
- Keep all fifteen linux-*.py modules plus linux-runtime-template.json together
  under /srv/ido/mobile-candidate-v1/runtime, root-owned and not service-writable.
- remote-edge.mjs, api-start.mjs and service-start.sh belong in the execution-ID
  release directory. These remain the fixed public launchers, not API source or
  an API image; those are assembled separately by the coordinator.
- linux-service.py and linux-activation.py --render only produce reviewable units.
- linux-seal.py / linux-receive.py have explicit privileged operational modes.
  Do not run those modes merely because their source was received. Private input
  comes from an independently authorized provider, never from this public kit.
- Keep the receiver's independent execution-ID / CA / original-bundle SHA binding
  and no-overwrite policy. CA-only remnants or post-commit fsync failures require
  explicit ownership/recovery review; do not auto-delete, overwrite or retry.

nginx-candidate.{http,server,locations}.conf.example are REVIEW EXAMPLES ONLY for
the known staging hostname/path. They require target-specific effective config,
legacy access-log filtering, candidate CA ownership and error-log policy review.
They are never installed, enabled, included, rendered into a live site or tested
against the real server by this packaging tool.

The package contains no environment file, passwords, CA/private TLS key, host
credential.secret, encrypted credentials, image archive, database or real realm.
It is neither a backup nor evidence that the target host can decrypt credentials.
Local synthetic systemd259 tests remain separate from target255, remote nginx,
default Linux Docker, five-service activation, host restart, offhost recovery,
real material/CA rotation and current Android/iOS app acceptance. All remain
pending unless separately verified. DeploymentReady is always false here.
"""
_ENGINE = None


def engine():
    """Authenticate engine bytes before exec; do not mutate the on-disk v1 tool."""
    global _ENGINE
    if _ENGINE is not None:
        return _ENGINE
    path = Path(__file__).with_name("runtime-kit.py")
    before = path.lstat()
    if (not stat.S_ISREG(before.st_mode) or before.st_nlink != 1
            or getattr(before, "st_file_attributes", 0) & 0x400 or not 0 < before.st_size <= 65536):
        raise ValueError("KIT_V2_ENGINE_UNSAFE")
    fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0)
                 | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_BINARY", 0))
    try:
        opened = os.fstat(fd)
        identity = lambda item: (item.st_dev, item.st_ino, item.st_mode, item.st_nlink, item.st_size, item.st_mtime_ns)
        if identity(before) != identity(opened):
            raise ValueError("KIT_V2_ENGINE_CHANGED")
        raw = bytearray()
        while len(raw) <= 65536:
            chunk = os.read(fd, min(8192, 65537 - len(raw)))
            if not chunk:
                break
            raw.extend(chunk)
        if (len(raw) != before.st_size or identity(os.fstat(fd)) != identity(opened)
                or identity(path.lstat()) != identity(before)):
            raise ValueError("KIT_V2_ENGINE_CHANGED")
    finally:
        os.close(fd)
    source = bytes(raw).replace(b"\r\n", b"\n")
    pin = PINS["runtime-kit.py"]
    if b"\r" in source or len(source) != pin["bytes"] or hashlib.sha256(source).hexdigest() != pin["sha256"]:
        raise ValueError("KIT_V2_ENGINE_DIGEST_MISMATCH")
    module = types.ModuleType("ido_authenticated_dw_engine_for_v2")
    module.__file__ = str(path)
    exec(compile(source, str(path), "exec"), module.__dict__)
    module.PINS = dict(PINS)
    module.SOURCE_COMMIT = SOURCE_COMMIT
    module.TOOL_NAME = TOOL_NAME
    module.trusted_support = lambda: {
        TOOL_NAME: module.public_text(module.read_file(Path(__file__))),
        "OPERATIONS-v2.md": OPERATIONS.encode("utf-8")}
    module.manifest_bytes = lambda: module.canonical({
        "format": "ido-linux-public-runtime-kit-v2", "sourceCommit": SOURCE_COMMIT,
        "sourceNormalization": "git-blob-LF-only", "deploymentReady": False,
        "files": [{"name": name, **row} for name, row in sorted(module.expected_records().items())]})
    _ENGINE = module
    return module


def main(args=None):
    args = sys.argv[1:] if args is None else args
    if not args:
        print(json.dumps({"status": "preview", "filesRead": False, "installed": False,
                          "runtimeExecuted": False, "deploymentReady": False}))
        return 0
    if not ((len(args) == 4 and args[0] in ("--assemble", "--receive"))
            or (len(args) == 3 and args[0] == "--verify")):
        raise ValueError("KIT_V2_INVOCATION_INVALID")
    if args[0] in ("--receive", "--verify") and not re.fullmatch(r"[a-f0-9]{64}", args[2]):
        raise ValueError("KIT_V2_MANIFEST_PIN_INVALID")
    return engine().main(args)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        print(json.dumps({"status": "public-kit-v2-failed", "code": "KIT_V2_OPERATION_FAILED",
                          "installed": False, "runtimeExecuted": False, "deploymentReady": False}))
        sys.exit(1)
