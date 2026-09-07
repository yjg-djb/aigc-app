"""Target-bound, read-only ingress/storage metadata; never reads service configuration."""
import datetime
import ipaddress
import json
import os
from pathlib import Path
import re
import selectors
import socket
import stat
import subprocess
import sys
import time

HOST, USER = "ido-staging-app-01", "ecs-user"
PORTS = {80, 443, 18443}
CONFIG_PATHS = ("/etc/nginx/nginx.conf", "/etc/nginx/conf.d", "/etc/nginx/sites-enabled",
                "/etc/caddy/Caddyfile", "/etc/haproxy/haproxy.cfg", "/srv/ido/mobile-candidate-v1")
UNITS = ("nginx.service", "caddy.service", "haproxy.service", "docker.service", "containerd.service", "certbot.timer")
ENVIRONMENT = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C", "LC_ALL": "C"}
LIMIT = 65536
DOCKER_INFO = '{"driver":{{json .Driver}},"driverStatus":{{json .DriverStatus}},"root":{{json .DockerRootDir}},"version":{{json .ServerVersion}}}'
CONTAINER_PORTS = '{"id":{{json .Id}},"name":{{json .Name}},"networkMode":{{json .HostConfig.NetworkMode}},"ports":{{json .NetworkSettings.Ports}}}'
CONTAINER_MOUNTS = '{{range .Mounts}}{"type":{{json .Type}},"source":{{json .Source}},"destination":{{json .Destination}},"writable":{{json .RW}}}{{println}}{{end}}'


def target_matches():
    if sys.platform != "linux":
        return False
    import pwd
    return socket.gethostname().split(".")[0] == HOST and pwd.getpwuid(os.geteuid()).pw_name == USER


def text_value(value, maximum=512):
    if not isinstance(value, str) or len(value) > maximum or any(ord(c) < 32 or ord(c) > 126 for c in value):
        raise ValueError("invalid metadata")
    return value


def command(args, deadline):
    """Bound stdout while reading, not after buffering an unbounded child response."""
    end = min(deadline, time.monotonic() + 8)
    if time.monotonic() >= end:
        raise TimeoutError("collection deadline")
    with subprocess.Popen(args, env=ENVIRONMENT, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as process:
        try:
            output = bytearray()
            with selectors.DefaultSelector() as selector:
                selector.register(process.stdout, selectors.EVENT_READ)
                while True:
                    remaining = end - time.monotonic()
                    if remaining <= 0 or not selector.select(remaining):
                        raise TimeoutError("command timeout")
                    chunk = os.read(process.stdout.fileno(), min(4096, LIMIT + 1 - len(output)))
                    if not chunk:
                        break
                    output.extend(chunk)
                    if len(output) > LIMIT:
                        raise ValueError("command output limit")
            if process.wait(timeout=max(0.001, end - time.monotonic())) != 0:
                raise ValueError("command failed")
            return output.decode("utf-8", errors="strict").strip()
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()


def parse_listeners(raw):
    result = []
    for line in raw.splitlines():
        parts = line.split(None, 5)
        if len(parts) < 5 or parts[0] != "LISTEN":
            raise ValueError("ss row")
        address, port = parts[3].rsplit(":", 1)
        port = int(port)
        if port not in PORTS:
            raise ValueError("unexpected port")
        address = address.strip("[]")
        if address != "*":
            ipaddress.ip_address(address.split("%", 1)[0])
        owners = [{"process": name, "pid": int(pid)} for name, pid in
                  re.findall(r'\("([A-Za-z0-9_.+-]{1,64})",pid=(\d{1,10}),fd=\d+\)', parts[5] if len(parts) == 6 else "")]
        result.append({"address": text_value(address), "port": port, "owners": owners,
                       "ownerEvidence": "visible" if owners else "unavailable"})
    return result


def path_metadata(value):
    """Only lstat/readlink and shallow names. No config, certificate or key content."""
    path = Path(text_value(value))
    if not path.is_absolute() or ".." in path.parts:
        raise ValueError("absolute metadata path required")
    for ancestor in path.parents:
        if ancestor.is_symlink():
            return {"path": str(path), "state": "ancestor-symlink", "ancestor": str(ancestor)}
    try:
        item = path.lstat()
    except FileNotFoundError:
        return {"path": str(path), "state": "absent"}
    kind = "symlink" if stat.S_ISLNK(item.st_mode) else "directory" if stat.S_ISDIR(item.st_mode) else "file" if stat.S_ISREG(item.st_mode) else "other"
    result = {"path": str(path), "state": kind, "mode": oct(stat.S_IMODE(item.st_mode)),
              "uid": item.st_uid, "gid": item.st_gid}
    if kind == "symlink":
        result["target"] = text_value(os.readlink(path))
    return result


def config_metadata(value):
    result = path_metadata(value)
    if result["state"] == "directory" and value in ("/etc/nginx/conf.d", "/etc/nginx/sites-enabled"):
        names = []
        with os.scandir(value) as entries:
            for entry in entries:
                names.append(entry.name)
                if len(names) > 32:
                    raise ValueError("config entry limit")
        result["entries"] = [path_metadata(str(Path(value) / name)) for name in sorted(names)]
    return result


def filesystem(value):
    metadata = path_metadata(value)
    if metadata["state"] != "directory":
        return {"path": value, "state": metadata["state"]}
    info = os.statvfs(value)
    return {"path": value, "state": "observed", "device": os.stat(value).st_dev,
            "totalBytes": info.f_blocks * info.f_frsize, "availableBytes": info.f_bavail * info.f_frsize}


def parse_storage(raw):
    value = json.loads(raw)
    driver_status = {}
    for key, data in value["driverStatus"] or []:
        if key in ("driver-type", "Backing Filesystem", "Supports d_type", "Using metacopy", "Native Overlay Diff", "userxattr"):
            driver_status[key] = text_value(data)
    return {"driver": text_value(value["driver"]), "driverStatus": driver_status,
            "root": text_value(value["root"]), "version": text_value(value["version"]),
            "containerdSnapshotterReported": driver_status.get("driver-type") == "io.containerd.snapshotter.v1",
            "offlineImportVerified": False}


def ingress_container(raw):
    value = json.loads(raw)
    bindings = []
    for target, published in (value["ports"] or {}).items():
        for binding in published or []:
            port = int(binding["HostPort"])
            if port in PORTS:
                bindings.append({"containerPort": text_value(target), "hostAddress": text_value(binding["HostIp"]), "hostPort": port})
    mode = text_value(value["networkMode"])
    if not bindings and mode != "host":
        return None
    if not re.fullmatch(r"[a-f0-9]{64}", value["id"]):
        raise ValueError("container id")
    return {"id": value["id"], "name": text_value(value["name"]), "networkMode": mode,
            "bindings": bindings, "ownership": "needs-config-review"}


def collect():
    started_at = datetime.datetime.now(datetime.timezone.utc).isoformat()
    deadline = time.monotonic() + 75
    errors = []

    def capture(field, action):
        try:
            return action()
        except (OSError, ValueError, KeyError, IndexError, TypeError, subprocess.SubprocessError):
            errors.append(field)
            return None

    def docker(*args):
        return command(["docker", "--host", "unix:///var/run/docker.sock", *args], deadline)

    def systemd_version():
        first = command(["systemctl", "--version"], deadline).splitlines()[0]
        if not re.fullmatch(r"systemd [0-9]+.*", first):
            raise ValueError("systemd version")
        return text_value(first)

    def pid_one():
        with Path("/proc/1/comm").open("rb") as stream:
            return text_value(stream.read(65).decode("ascii").strip(), 64)

    def unit_metadata(unit):
        raw = command(["systemctl", "show", unit, "--no-pager", "--property=LoadState,ActiveState,SubState,FragmentPath"], deadline)
        fields = dict(line.split("=", 1) for line in raw.splitlines())
        if set(fields) != {"LoadState", "ActiveState", "SubState", "FragmentPath"}:
            raise ValueError("unit fields")
        return {key: text_value(value) for key, value in fields.items()}

    def containers():
        ids = docker("container", "ls", "--quiet", "--no-trunc").splitlines()
        if len(ids) > 64 or any(not re.fullmatch(r"[a-f0-9]{64}", item) for item in ids):
            raise ValueError("container inventory limit")
        if not ids:
            return []
        rows = docker("container", "inspect", "--format", CONTAINER_PORTS, *ids).splitlines()
        if len(rows) != len(ids):
            raise ValueError("container count changed")
        result = []
        for raw in rows:
            item = ingress_container(raw)
            if item is not None:
                mounts = docker("container", "inspect", "--format", CONTAINER_MOUNTS, item["id"])
                # Projection excludes Env, Cmd, labels and file contents, including for host-network candidates.
                item["mounts"] = []
                for line in mounts.splitlines():
                    mount = json.loads(line)
                    item["mounts"].append({key: text_value(mount[key]) for key in ("type", "source", "destination")})
                result.append(item)
        return result

    storage = capture("dockerStorage", lambda: parse_storage(docker("info", "--format", DOCKER_INFO)))
    report = {"format": "ido-ingress-inventory-v1", "host": HOST, "user": USER,
              "startedAt": started_at,
              "listeners": capture("listeners", lambda: parse_listeners(command(["ss", "-H", "-lntp", "( sport = :80 or sport = :443 or sport = :18443 )"], deadline))),
              "dockerStorage": storage, "ingressContainers": capture("ingressContainers", containers),
              "serviceManager": {"pidOne": capture("pidOne", pid_one), "systemctlVersion": capture("systemctlVersion", systemd_version)},
              "services": {unit: capture("unit:" + unit, lambda unit=unit: unit_metadata(unit)) for unit in UNITS},
              "configurationPaths": {path: capture("path:" + path, lambda path=path: config_metadata(path)) for path in CONFIG_PATHS},
              "filesystems": {"candidateParent": capture("candidateFilesystem", lambda: filesystem("/srv/ido")),
                              "dockerRoot": capture("dockerFilesystem", lambda: filesystem(storage["root"])) if storage else None,
                              "defaultContainerdPathUnconfirmed": capture("containerdFilesystem", lambda: filesystem("/var/lib/containerd"))},
              "actualContainerdRootVerified": False,
              "configurationContentsRead": False, "mutationsExecuted": False,
              "ingressOwnershipVerified": False, "deploymentReady": False,
              "pending": ["active-vhost-routing-and-conflicts", "public-certificate-and-renewal-owner", "remote-image-receipt-and-import",
                          "linux-credential-provider-and-restart", "offhost-backup-and-forward-capacity"],
              "collectionErrors": errors}
    report["finishedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    report["status"] = "metadata-collected-review-required" if not errors else "partial-metadata"
    return report


def main(args=None):
    args = sys.argv[1:] if args is None else args
    if not args:
        print(json.dumps({"status": "preview", "target": HOST, "user": USER, "collectFlag": "--collect",
                          "inventoryExecuted": False, "configurationContentsRead": False, "deploymentReady": False}))
        return 0
    if args != ["--collect"]:
        print(json.dumps({"status": "invalid-invocation", "inventoryExecuted": False}))
        return 2
    # Must precede every /proc/filesystem inventory and subprocess, even when run as root.
    if not target_matches():
        print(json.dumps({"status": "target-mismatch", "inventoryExecuted": False}))
        return 2
    report = collect()
    print(json.dumps(report, allow_nan=False))
    return 1 if report["collectionErrors"] else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        print(json.dumps({"status": "collection-failed", "inventoryComplete": False}))
        sys.exit(1)
