"""Render/probe a bounded encrypted-credential diagnostic service; no Docker access.

Rendering never installs or starts units. The probe must be executed by systemd
as ecs-user; it emits public metadata only and waits at most 45 seconds.
"""
import importlib.util
import ctypes
import json
import os
from pathlib import Path
import signal
import socket
import sys
import threading

SPEC = importlib.util.spec_from_file_location("ido_activation_seal", Path(__file__).with_name("linux-seal.py"))
S = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(S)


def unit_name(identifier):
    S.binding(identifier, "0" * 64)
    return "ido-candidate-activation-" + identifier + ".service"


def render(identifier, pin):
    S.binding(identifier, pin)
    name = unit_name(identifier)
    return {"name": name, "unit": "[Unit]\nDescription=IDO encrypted credential diagnostic\n"
            "[Service]\nType=notify\nNotifyAccess=main\nUser=ecs-user\nGroup=ecs-user\nUMask=0077\n"
            "LoadCredentialEncrypted=runtime:/etc/ido-mobile-candidate-v1/runtime.cred\n"
            "LoadCredentialEncrypted=tls:/etc/ido-mobile-candidate-v1/tls.cred\n"
            "ExecStart=/usr/bin/python3 -I -B /srv/ido/mobile-candidate-v1/runtime/linux-activation.py --probe "
            + identifier + " " + pin + "\nNoNewPrivileges=yes\nProtectSystem=strict\nProtectHome=yes\n"
            "PrivateTmp=yes\nPrivateMounts=yes\nRestrictAddressFamilies=AF_UNIX\nLimitCORE=0\n"
            "TimeoutStartSec=30\nTimeoutStopSec=10\nRuntimeMaxSec=60\nKillMode=control-group\n"
            "StandardOutput=journal\nStandardError=null\nRestart=no\n",
            "servicesStarted": False, "deploymentReady": False}


def probe(identifier, pin):
    S.binding(identifier, pin)
    credentials, tls = S.sibling("linux-credentials"), S.sibling("linux-tls")
    S.require(credentials.target_matches() and os.geteuid() != 0, "ACTIVATION_NONROOT_TARGET_REQUIRED")
    # A nonroot process loses permission to its own proc files after disabling
    # dumpability. Set the inherited filter first, then close the dump boundary.
    import resource
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    with open("/proc/self/coredump_filter", "w", encoding="ascii") as stream:
        stream.write("0\n")
    with open("/proc/self/coredump_filter", "r", encoding="ascii") as stream:
        S.require(int(stream.read(32).strip(), 16) == 0, "ACTIVATION_PROCESS_PROTECTION_FAILED")
    libc = ctypes.CDLL(None, use_errno=True)
    S.require(libc.prctl(4, 0, 0, 0, 0) == 0 and libc.prctl(3, 0, 0, 0, 0) == 0,
              "ACTIVATION_PROCESS_PROTECTION_FAILED")
    directory = "/run/credentials/" + unit_name(identifier)
    S.require(os.environ.get("CREDENTIALS_DIRECTORY") == directory, "ACTIVATION_DIRECTORY_MISMATCH")
    credentials.CREDENTIAL_DIRECTORY = directory
    tls.CREDENTIALS.CREDENTIAL_DIRECTORY = directory
    runtime = credentials.read_credentials(identifier)
    material = None
    try:
        material = tls.read_tls(identifier, pin)
        metadata = {}
        for name in ("runtime", "tls"):
            path = directory + "/" + name
            info = os.stat(path, follow_symlinks=False)
            try:
                fd = os.open(path, os.O_WRONLY | os.O_NOFOLLOW)
            except OSError:
                pass
            else:
                os.close(fd)
                raise S.SealError("ACTIVATION_CREDENTIAL_WRITABLE")
            metadata[name] = {"ownerUid": info.st_uid, "mode": oct(info.st_mode & 0o777), "links": info.st_nlink}
        try:
            fd = os.open("/var/lib/systemd/credential.secret", os.O_RDONLY | os.O_NOFOLLOW)
        except PermissionError:
            pass
        else:
            os.close(fd)
            raise S.SealError("ACTIVATION_HOST_KEY_ACCESSIBLE")
        print(json.dumps({"status": "encrypted-credentials-validated-nonroot", "uid": os.geteuid(),
                          "executionId": identifier, "authorityPin": pin, "metadata": metadata,
                          "leafSha256": material.report["leafSha256"], "credentialsReadOnly": True,
                          "hostKeyReadDenied": True, "dumpableDisabled": True, "coreLimitZero": True,
                          "memoryDumpFilterZero": True, "deploymentReady": False}), flush=True)
    finally:
        runtime.close()
        if material is not None:
            material.close()
    stop = threading.Event()
    for number in (signal.SIGTERM, signal.SIGINT):
        signal.signal(number, lambda *_: stop.set())
    address = os.environ.get("NOTIFY_SOCKET", "")
    S.require(address.startswith("/run/") or address.startswith("@"), "ACTIVATION_NOTIFY_INVALID")
    with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as channel:
        channel.connect("\0" + address[1:] if address.startswith("@") else address)
        channel.sendall(b"READY=1")
    stop.wait(45)
    return 0


def main(args=None):
    args = sys.argv[1:] if args is None else args
    if not args:
        print(json.dumps({"status": "preview", "servicesStarted": False, "deploymentReady": False}))
        return 0
    S.require(len(args) == 3 and args[0] in ("--render", "--probe"), "ACTIVATION_INVOCATION_INVALID")
    if args[0] == "--render":
        print(json.dumps(render(*args[1:])))
        return 0
    return probe(*args[1:])


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:
        print(json.dumps({"status": "activation-failed", "code": str(error) if isinstance(error, S.SealError)
                          else "ACTIVATION_UNEXPECTED_FAILURE", "deploymentReady": False}))
        sys.exit(1)
