"""Read-only Linux host inventory. No installation, secrets, database reads or mutations."""
import datetime
import json
import os
from pathlib import Path
import platform
import socket
import subprocess
import sys

HOST = "ido-staging-app-01"
USER = "ecs-user"
PROJECT = "ido-mobile-candidate-v1"
IMAGES = [
    "sha256:1b9ab89182f2bd7f0ae0a5c102d2bb1139cbfb5dd9fe661a859f09c3e722cc37",
    "sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df",
    "sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94",
    "sha256:26939e1318d6f008fc2ee6e10cec1cf8f1ba8a21846c1bc81b91ed0506bc2a7a",
]


def main():
    # This check precedes /proc, filesystem inventory and every subprocess.
    actual_user = None
    if sys.platform == "linux":
        import pwd
        actual_user = pwd.getpwuid(os.geteuid()).pw_name
    if sys.platform != "linux" or socket.gethostname().split(".")[0] != HOST or actual_user != USER:
        print(json.dumps({"status": "target-mismatch", "inventoryExecuted": False}))
        return 2
    errors = []
    environment = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C", "LC_ALL": "C"}

    def capture(field, operation):
        try:
            return operation()
        except (OSError, ValueError, KeyError, IndexError, subprocess.SubprocessError):
            errors.append(field)
            return None

    def command(args):
        # timeout bounds execution; stdout is restricted to Docker/ss metadata formats below.
        result = subprocess.run(args, env=environment, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, timeout=20, check=True)
        if len(result.stdout) > 1048576:
            raise ValueError("output limit")
        return result.stdout.decode("utf-8", errors="strict").strip()

    def docker(*args):
        # Never inherit a Docker context, remote host, credentials or caller's .env.
        return command(["docker", "--host", "unix:///var/run/docker.sock", *args])

    def memory():
        values = {}
        for line in Path("/proc/meminfo").read_text().splitlines():
            parts = line.split()
            if parts[0] in ("MemTotal:", "MemAvailable:"):
                if len(parts) != 3 or parts[2] != "kB":
                    raise ValueError("memory unit")
                values[parts[0][:-1]] = int(parts[1])
        return {"totalKiB": values["MemTotal"], "availableKiB": values["MemAvailable"]}

    def filesystem(path):
        current = Path(path)
        if not current.is_absolute():
            raise ValueError("absolute path required")
        for ancestor in [current, *current.parents]:
            if ancestor.is_symlink():
                raise ValueError("symlink")
        value = os.statvfs(current)
        return {"totalBytes": value.f_blocks * value.f_frsize, "availableBytes": value.f_bavail * value.f_frsize}

    def directory_state():
        path = Path("/srv/ido/mobile-candidate-v1")
        # Check every existing ancestor, including dangling symlinks.
        for ancestor in [path, *path.parents]:
            if ancestor.is_symlink():
                return "symlink"
        try:
            path.lstat()
            return "exists"
        except FileNotFoundError:
            if not path.parent.is_dir():
                raise ValueError("parent absent")
            return "absent"

    def listening():
        endpoints = []
        for line in command(["ss", "-H", "-lnt"]).splitlines():
            fields = line.split()
            if len(fields) < 5 or fields[0] != "LISTEN":
                raise ValueError("unrecognized ss row")
            endpoints.append(int(fields[3].rsplit(":", 1)[1]))
        return 18443 in endpoints

    docker_root = capture("dockerRoot", lambda: docker("info", "--format", "{{.DockerRootDir}}"))
    image_ids = capture("images", lambda: set(docker("image", "ls", "--quiet", "--no-trunc").splitlines()))
    networks = capture("networks", lambda: set(docker("network", "ls", "--format", "{{.Name}}").splitlines()))
    volumes = capture("volumes", lambda: set(docker("volume", "ls", "--format", "{{.Name}}").splitlines()))
    existing = capture("containers", lambda: docker("container", "ls", "--all", "--quiet", "--filter", "label=com.docker.compose.project=" + PROJECT))
    report = {
        "format": "ido-remote-inventory-v1", "observedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "host": HOST, "user": USER, "architecture": platform.machine(),
        "logicalCpus": capture("logicalCpus", lambda: os.sysconf("SC_NPROCESSORS_ONLN")),
        "memory": capture("memory", memory), "load": capture("load", lambda: list(os.getloadavg())),
        "candidateFilesystem": capture("candidateFilesystem", lambda: filesystem("/srv/ido")),
        "dockerFilesystem": capture("dockerFilesystem", lambda: filesystem(docker_root)) if docker_root else None,
        "dockerVersion": capture("dockerVersion", lambda: docker("version", "--format", "{{.Server.Version}}")),
        "composeVersion": capture("composeVersion", lambda: docker("compose", "version", "--short")),
        "candidateDirectory": capture("candidateDirectory", directory_state),
        "ingressPortListening": capture("ingressPortListening", listening),
        "candidateContainerCount": len(existing.splitlines()) if existing is not None else None,
        "candidateNetworkCount": sum(name == PROJECT or name.startswith((PROJECT + "-", PROJECT + "_")) for name in networks) if networks is not None else None,
        "candidateVolumeCount": sum(name == PROJECT or name.startswith((PROJECT + "-", PROJECT + "_")) for name in volumes) if volumes is not None else None,
        "requiredImagesPresent": [value in image_ids for value in IMAGES] if image_ids is not None else None,
        "collectionErrors": errors,
    }
    print(json.dumps(report, allow_nan=False))
    return 0 if not errors else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        # Unexpected failure must not print raw process output or partial inventory as success.
        print(json.dumps({"status": "collection-failed", "inventoryComplete": False}))
        sys.exit(1)
