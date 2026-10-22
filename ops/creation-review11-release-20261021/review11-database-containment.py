"""Real read-only Docker containment and handoff checks for R11 maintenance DBs.

No synthetic Proof interface and no mutation, CLI, retry, credentials or SQL.
The caller supplies authenticated runtime pins and live lease/window, source,
stopped-writer guards. Container IDs MUST come from durable R11 create/binding
claims; labels alone never authorize adoption. Both database roles are checked.

DockerReadOnly performs actual fixed-endpoint inspect/ls commands when explicitly
constructed on the production host. Injecting a fake command is for unit tests,
not evidence of a live database boundary. DB system_identifier/OID/ledger/catalog
are verified separately by the maintenance collector, not by this module.
"""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
from pathlib import PurePosixPath
import re
import socket
import subprocess
import selectors
import sys
import os
import time
from typing import Callable


ROLES = ("app-db", "identity-db")
HEX = re.compile(r"[0-9a-f]{64}\Z")
EXECUTION = re.compile(r"[0-9a-f]{32}\Z")
NAME = re.compile(r"[a-z0-9][a-z0-9_.-]{0,127}\Z")
PUBLIC_ENV = re.compile(r"[a-zA-Z0-9_]+\Z")
MAX_JSON = 4 * 1024 * 1024
MAX_CONTAINERS = 4096


class BoundaryRefused(ValueError):
    pass


def require(ok, code="REVIEW11_DB_BOUNDARY_REFUSED"):
    if ok is not True:
        raise BoundaryRefused(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def decode(raw):
    def pairs(items):
        result = {}
        for key, value in items:
            require(key not in result, "REVIEW11_DB_DUPLICATE_KEY")
            result[key] = value
        return result
    def invalid(_):
        raise BoundaryRefused("REVIEW11_DB_JSON")
    require(type(raw) is bytes and 0 < len(raw) <= MAX_JSON, "REVIEW11_DB_OUTPUT_BOUND")
    try:
        return json.loads(raw, object_pairs_hook=pairs, parse_constant=invalid)
    except (ValueError, UnicodeError, RecursionError):
        raise BoundaryRefused("REVIEW11_DB_JSON") from None


def mapping(value):
    require(type(value) is dict)
    return value


def string_pairs(value):
    require(type(value) is dict and all(type(k) is str and type(v) is str for k, v in value.items()))
    return tuple(sorted(value.items()))


def absolute_path(value):
    require(type(value) is str and value.startswith("/") and "\x00" not in value and "\\" not in value)
    path = PurePosixPath(value)
    require(str(path) == value and value != "/" and ".." not in path.parts)
    return path


def environment(value):
    require(type(value) is list and all(type(item) is str and "=" in item for item in value))
    result = {}
    for item in value:
        key, val = item.split("=", 1)
        require(key not in result and bool(key), "REVIEW11_DB_ENVIRONMENT")
        result[key] = val
    return result


@dataclass(frozen=True)
class RuntimeRole:
    role: str
    image: str
    volume: str
    volume_labels: tuple[tuple[str, str], ...]
    environment: tuple[tuple[str, str], ...]


@dataclass(frozen=True)
class FixedRuntime:
    execution_id: str
    scope_sha256: str
    template_sha256: str
    launcher_sha256: str
    launcher_path: str
    template_bytes: bytes
    launcher_bytes: bytes
    roles: tuple[RuntimeRole, ...]

    @classmethod
    def from_bytes(cls, template_raw, expected_template_sha256, launcher_raw,
                   expected_launcher_sha256, launcher_path, scope_sha256, execution_id):
        require(type(execution_id) is str and EXECUTION.fullmatch(execution_id) is not None)
        require(all(type(value) is str and HEX.fullmatch(value) for value in
                    (scope_sha256, expected_template_sha256, expected_launcher_sha256)))
        require(type(template_raw) is bytes and type(launcher_raw) is bytes
                and 0 < len(launcher_raw) <= MAX_JSON)
        require(sha(template_raw) == expected_template_sha256 and sha(launcher_raw) == expected_launcher_sha256,
                "REVIEW11_DB_SOURCE_PIN")
        absolute_path(launcher_path)
        template = mapping(decode(template_raw))
        services = mapping(mapping(template.get("compose")).get("services"))
        volumes = mapping(template.get("volumes"))
        roles = []
        for role in ROLES:
            service, volume = mapping(services.get(role)), mapping(volumes.get(role))
            image = service.get("image")
            require(type(image) is str and image.startswith("sha256:") and HEX.fullmatch(image[7:]) is not None)
            overrides = mapping(service.get("environment"))
            require(set(overrides) == {"POSTGRES_USER", "POSTGRES_DB"}
                    and all(type(v) is str and PUBLIC_ENV.fullmatch(v) for v in overrides.values()))
            require(volume.get("driver") == "local" and type(volume.get("name")) is str
                    and NAME.fullmatch(volume["name"]) is not None)
            labels = string_pairs(volume.get("labels"))
            require(dict(labels).get("io.ido.mobile-candidate-role") == role,
                    "REVIEW11_DB_VOLUME_ROLE")
            mounts = service.get("volumes")
            require(type(mounts) is list and len(mounts) == 2)
            indexed = {m.get("target"): m for m in mounts if type(m) is dict}
            require(len(indexed) == 2 and set(indexed) == {"/candidate-start.sh", "/var/lib/postgresql/data"})
            launch, data = indexed["/candidate-start.sh"], indexed["/var/lib/postgresql/data"]
            require(launch.get("type") == "bind" and launch.get("source") == launcher_path
                    and launch.get("read_only") is True and data.get("type") == "volume"
                    and data.get("source") == role and data.get("read_only", False) is False)
            roles.append(RuntimeRole(role, image, volume["name"], labels, string_pairs(overrides)))
        require(len({item.volume for item in roles}) == 2, "REVIEW11_DB_DUPLICATE_VOLUME")
        return cls(execution_id, scope_sha256, expected_template_sha256, expected_launcher_sha256,
                   launcher_path, template_raw, launcher_raw, tuple(roles))

    def verify(self):
        rebuilt = type(self).from_bytes(self.template_bytes, self.template_sha256,
            self.launcher_bytes, self.launcher_sha256, self.launcher_path, self.scope_sha256, self.execution_id)
        require(rebuilt == self, "REVIEW11_DB_RUNTIME_CHANGED")
        return True

    def role(self, role):
        require(role in ROLES, "REVIEW11_DB_ROLE")
        return next(item for item in self.roles if item.role == role)

    def container_name(self, role):
        self.role(role)
        return "ido-review11-maintenance-" + self.execution_id + "-" + role


class DockerReadOnly:
    """Optional actual-host command adapter. No arbitrary argv or remote endpoint."""
    def __init__(self):
        require(sys.platform == "linux" and os.geteuid() == 0
                and socket.gethostname().split(".")[0] == "ido-staging-app-01", "REVIEW11_DB_HOST")

    def __call__(self, args):
        try:
            return self._read(args)
        except BoundaryRefused:
            raise
        except BaseException:
            raise BoundaryRefused("REVIEW11_DB_DOCKER_FAILED") from None

    def _read(self, args):
        require(type(args) is list and all(type(value) is str for value in args))
        inspect = (len(args) == 3 and args[1] == "inspect" and (
            (args[0] == "image" and args[2].startswith("sha256:") and HEX.fullmatch(args[2][7:]))
            or (args[0] == "container" and HEX.fullmatch(args[2]))
            or (args[0] == "volume" and NAME.fullmatch(args[2]))))
        listing = args == ["container", "ls", "-aq", "--no-trunc"] or (
            len(args) == 6 and args[:5] == ["container", "ls", "-aq", "--no-trunc", "--filter"]
            and args[5].startswith("volume=") and NAME.fullmatch(args[5][7:]))
        require(bool(inspect or listing), "REVIEW11_DB_READ_ONLY_COMMAND")
        # No shell, input, inherited Docker host/context or credential configuration.
        process = None
        try:
            process = subprocess.Popen(["/usr/bin/docker", "--host", "unix:///var/run/docker.sock", *args],
                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                env={"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8", "HOME": "/nonexistent",
                     "DOCKER_CONFIG": "/nonexistent"})
            deadline = time.monotonic() + 20
            chunks, count = [], 0
            with selectors.DefaultSelector() as selector:
                selector.register(process.stdout, selectors.EVENT_READ)
                while True:
                    remaining = deadline - time.monotonic()
                    require(remaining > 0, "REVIEW11_DB_DOCKER_FAILED")
                    require(bool(selector.select(remaining)), "REVIEW11_DB_DOCKER_FAILED")
                    # At most the bound plus one sentinel byte can be read.
                    raw = os.read(process.stdout.fileno(), min(65536, MAX_JSON - count + 1))
                    if not raw:
                        break
                    count += len(raw)
                    require(count <= MAX_JSON, "REVIEW11_DB_OUTPUT_BOUND")
                    chunks.append(raw)
            remaining = deadline - time.monotonic()
            require(remaining > 0 and process.wait(timeout=remaining) == 0,
                    "REVIEW11_DB_DOCKER_FAILED")
            return b"".join(chunks)
        except (OSError, subprocess.SubprocessError):
            raise BoundaryRefused("REVIEW11_DB_DOCKER_FAILED") from None
        finally:
            if process is not None:
                try:
                    if process.poll() is None:
                        process.kill()
                        process.wait(timeout=2)
                except (OSError, subprocess.SubprocessError):
                    raise BoundaryRefused("REVIEW11_DB_DOCKER_FAILED") from None
                finally:
                    if process.stdout is not None:
                        process.stdout.close()


class DatabaseBoundary:
    """Actual metadata validation, with explicit source/lease/stopped guards.

    Guards must check live lease ownership and deadline, current pinned runtime/
    launcher files and immutable claims, entry closed, runtime units stopped and
    maintenance timers/processes stopped. They must not call this verifier
    recursively. No container is adopted based solely on the observed labels.
    """
    def __init__(self, runtime, docker_command, lease_guard, source_guard, stopped_guard):
        require(type(runtime) is FixedRuntime and runtime.verify() is True)
        require(all(callable(value) for value in (docker_command, lease_guard, source_guard, stopped_guard)))
        self.runtime, self._docker = runtime, docker_command
        self._guards = (lease_guard, source_guard, stopped_guard)

    def guard(self):
        require(self.runtime.verify() is True)
        for guard in self._guards:
            try:
                require(guard() is True, "REVIEW11_DB_LIVE_GUARD")
            except BaseException:
                raise BoundaryRefused("REVIEW11_DB_LIVE_GUARD") from None
        return True

    def _command(self, args):
        self.guard()
        try:
            result = self._docker(args)
        except BaseException:
            raise BoundaryRefused("REVIEW11_DB_DOCKER_FAILED") from None
        self.guard()
        require(type(result) is bytes and len(result) <= MAX_JSON, "REVIEW11_DB_OUTPUT_BOUND")
        return result

    def _inspect(self, kind, identifier):
        values = decode(self._command([kind, "inspect", identifier]))
        require(type(values) is list and len(values) == 1 and type(values[0]) is dict,
                "REVIEW11_DB_INSPECT_SHAPE")
        return values[0]

    def _rows(self, volume=None):
        args = ["container", "ls", "-aq", "--no-trunc"]
        if volume is not None:
            require(type(volume) is str and NAME.fullmatch(volume) is not None)
            args += ["--filter", "volume=" + volume]
        try:
            rows = self._command(args).decode("ascii").split()
        except UnicodeError:
            raise BoundaryRefused("REVIEW11_DB_CONTAINER_LIST") from None
        require(len(rows) <= MAX_CONTAINERS and len(set(rows)) == len(rows)
                and all(HEX.fullmatch(value) is not None for value in rows), "REVIEW11_DB_CONTAINER_LIST")
        return set(rows)

    def _volume(self, spec):
        volume = self._inspect("volume", spec.volume)
        require(volume.get("Name") == spec.volume and volume.get("Driver") == "local"
                and volume.get("Scope") == "local" and volume.get("Options") in (None, {})
                and volume.get("Labels") == dict(spec.volume_labels), "REVIEW11_DB_VOLUME_CHANGED")
        absolute_path(volume.get("Mountpoint"))
        return volume

    def _image(self, spec):
        image = self._inspect("image", spec.image)
        require(image.get("Id") == spec.image and image.get("Os") == "linux"
                and image.get("Architecture") == "amd64", "REVIEW11_DB_IMAGE_CHANGED")
        config = mapping(image.get("Config"))
        env = environment(config.get("Env") or [])
        env.update(dict(spec.environment))
        labels = dict(string_pairs(config.get("Labels") or {}))
        labels.update({"io.ido.review11-maintenance": self.runtime.execution_id,
                       "io.ido.review11-maintenance.scope": self.runtime.scope_sha256,
                       "io.ido.review11-maintenance.role": spec.role})
        return env, labels

    def _owned(self, role, identifier, lifecycle, volume):
        spec = self.runtime.role(role)
        expected_env, labels = self._image(spec)
        value = self._inspect("container", identifier)
        config, host, state = (mapping(value.get(key)) for key in ("Config", "HostConfig", "State"))
        require(value.get("Id") == identifier and value.get("Name") == "/" + self.runtime.container_name(role)
                and value.get("Image") == spec.image, "REVIEW11_DB_OWNER_CHANGED")
        require(config.get("Labels") == labels and environment(config.get("Env")) == expected_env
                and config.get("Entrypoint") == ["/bin/bash"]
                and config.get("Cmd") == ["/candidate-start.sh", role]
                and config.get("User") == "" and config.get("WorkingDir") == ""
                and config.get("OpenStdin") is True and config.get("Tty") is False,
                "REVIEW11_DB_CONTAINER_CONFIG")
        require(state.get("Status") == lifecycle and state.get("Running") is (lifecycle == "running")
                and all(state.get(key) is False for key in ("Paused", "Restarting", "Dead", "OOMKilled"))
                and state.get("Error", "") == "" and type(state.get("ExitCode")) is int
                and state["ExitCode"] == 0 and type(value.get("RestartCount")) is int
                and value["RestartCount"] == 0, "REVIEW11_DB_CONTAINER_STATE")
        require(type(state.get("StartedAt")) is str and bool(state["StartedAt"]), "REVIEW11_DB_CONTAINER_STATE")
        require(host.get("NetworkMode") == "none" and not host.get("PortBindings")
                and host.get("PublishAllPorts") is False and host.get("Privileged") is False
                and not host.get("CapAdd") and not host.get("Devices") and not host.get("DeviceRequests")
                and host.get("PidMode", "") == "" and host.get("IpcMode") == "private"
                and host.get("UTSMode", "") == "" and host.get("UsernsMode", "") == ""
                and not host.get("VolumesFrom") and not host.get("Links") and not host.get("ExtraHosts")
                and not host.get("Tmpfs") and host.get("AutoRemove") is False
                and host.get("SecurityOpt") in (["no-new-privileges"], ["no-new-privileges=true"])
                and mapping(host.get("RestartPolicy")).get("Name") == "no"
                and mapping(host.get("LogConfig")).get("Type") == "none"
                and host.get("Memory") == 512 * 1024 * 1024 and host.get("PidsLimit") == 128,
                "REVIEW11_DB_CONTAINER_ISOLATION")
        network = mapping(value.get("NetworkSettings"))
        require(not network.get("Ports") and set(mapping(network.get("Networks"))) == {"none"},
                "REVIEW11_DB_CONTAINER_NETWORK")
        mounts = value.get("Mounts")
        require(type(mounts) is list and len(mounts) == 2 and all(type(m) is dict for m in mounts),
                "REVIEW11_DB_CONTAINER_MOUNTS")
        indexed = {mount.get("Destination"): mount for mount in mounts}
        require(set(indexed) == {"/candidate-start.sh", "/var/lib/postgresql/data"},
                "REVIEW11_DB_CONTAINER_MOUNTS")
        launcher, data = indexed["/candidate-start.sh"], indexed["/var/lib/postgresql/data"]
        require(launcher.get("Type") == "bind" and launcher.get("Source") == self.runtime.launcher_path
                and launcher.get("RW") is False and data.get("Type") == "volume"
                and data.get("Name") == spec.volume and data.get("RW") is True
                and data.get("Source") == volume["Mountpoint"], "REVIEW11_DB_CONTAINER_MOUNTS")
        require(self._rows(spec.volume) == {identifier}, "REVIEW11_DB_VOLUME_OWNERS")
        # Compare normalized mount and environment ordering only; all stored
        # values, including source path/access, remain part of the compared snapshot.
        config = {**config, "Env": dict(sorted(expected_env.items()))}
        return {"Id": identifier, "Image": value["Image"], "Name": value["Name"], "Config": config,
                "HostConfig": host, "State": state, "RestartCount": value["RestartCount"],
                "NetworkSettings": network, "Mounts": indexed}

    def _foreign_peers(self, ids, volumes, owners, released=False):
        points = [absolute_path(value["Mountpoint"]) for value in volumes.values()]
        aliases = {identifier: self.runtime.container_name(role) for role, identifier in owners.items()}
        for identifier in sorted(ids - set(owners.values())):
            peer = self._inspect("container", identifier)
            require(peer.get("Id") == identifier, "REVIEW11_DB_PEER_CHANGED")
            if released:
                require(peer.get("Name") not in
                        {"/" + self.runtime.container_name(role) for role in ROLES},
                        "REVIEW11_DB_OWNER_NOT_REMOVED")
                labels = mapping(mapping(peer.get("Config")).get("Labels") or {})
                require(labels.get("io.ido.review11-maintenance") != self.runtime.execution_id,
                        "REVIEW11_DB_OWNER_NOT_REMOVED")
            mounts = peer.get("Mounts")
            require(type(mounts) is list and all(type(value) is dict for value in mounts))
            for mount in mounts:
                require(mount.get("Type") in ("bind", "volume", "tmpfs"),
                        "REVIEW11_DB_UNKNOWN_MOUNT_TYPE")
                require(type(mount.get("RW")) is bool)
                if mount["RW"] is not True:
                    continue
                if mount["Type"] == "tmpfs":
                    require(mount.get("Source") in (None, ""), "REVIEW11_DB_UNKNOWN_MOUNT_TYPE")
                    continue
                source = absolute_path(mount.get("Source"))
                require(not any(source == point or source in point.parents or point in source.parents
                                for point in points), "REVIEW11_DB_FOREIGN_DATA_MOUNT")
            mode = mapping(peer.get("HostConfig")).get("NetworkMode")
            require(type(mode) is str)
            if mode.startswith("container:"):
                reference = mode.split(":", 1)[1].removeprefix("/")
                require(not any(reference == name or (re.fullmatch(r"[0-9a-f]{1,64}", reference)
                        and owned.startswith(reference)) for owned, name in aliases.items()),
                        "REVIEW11_DB_FOREIGN_NETWORK_PEER")

    def _verify_owned(self, bindings, lifecycle):
        self.guard()
        require(type(bindings) is dict and set(bindings) == set(ROLES)
                and all(type(value) is str and HEX.fullmatch(value) for value in bindings.values())
                and len(set(bindings.values())) == 2, "REVIEW11_DB_BINDINGS")
        require(lifecycle in ("created", "running", "exited"), "REVIEW11_DB_LIFECYCLE")
        first_ids = self._rows()
        require(set(bindings.values()) <= first_ids, "REVIEW11_DB_OWNER_MISSING")
        volumes, containers = {}, {}
        for role in ROLES:
            volumes[role] = self._volume(self.runtime.role(role))
            containers[role] = self._owned(role, bindings[role], lifecycle, volumes[role])
        self._foreign_peers(first_ids, volumes, bindings)
        for role in ROLES:
            require(self._volume(self.runtime.role(role)) == volumes[role], "REVIEW11_DB_VOLUME_CHANGED")
            require(self._owned(role, bindings[role], lifecycle, volumes[role]) == containers[role],
                    "REVIEW11_DB_BINDING_CHANGED")
        require(self._rows() == first_ids, "REVIEW11_DB_PEER_SET_CHANGED")
        self.guard()
        return sha(canonical({"containers": containers, "volumes": volumes}))

    def verify_owned(self, bindings, lifecycle="running"):
        try:
            signature = self._verify_owned(bindings, lifecycle)
            return VerifiedOwned(self, tuple(sorted(bindings.items())), lifecycle, signature)
        except BoundaryRefused:
            raise
        except BaseException:
            raise BoundaryRefused("REVIEW11_DB_BOUNDARY_REFUSED") from None

    def verify_released(self):
        """Observe BOTH volumes released. Never stop/remove any container or volume."""
        try:
            self.guard()
            first_ids = self._rows()
            volumes = {role: self._volume(self.runtime.role(role)) for role in ROLES}
            for spec in self.runtime.roles:
                require(not self._rows(spec.volume), "REVIEW11_DB_VOLUME_NOT_RELEASED")
            self._foreign_peers(first_ids, volumes, {}, released=True)
            for role in ROLES:
                require(self._volume(self.runtime.role(role)) == volumes[role], "REVIEW11_DB_VOLUME_CHANGED")
                require(not self._rows(self.runtime.role(role).volume), "REVIEW11_DB_VOLUME_NOT_RELEASED")
            require(self._rows() == first_ids, "REVIEW11_DB_PEER_SET_CHANGED")
            self.guard()
            return True
        except BoundaryRefused:
            raise
        except BaseException:
            raise BoundaryRefused("REVIEW11_DB_BOUNDARY_REFUSED") from None


@dataclass(frozen=True)
class VerifiedOwned:
    boundary: DatabaseBoundary
    bindings: tuple[tuple[str, str], ...]
    lifecycle: str
    signature: str

    def recheck(self):
        try:
            current = self.boundary._verify_owned(dict(self.bindings), self.lifecycle)
            require(current == self.signature, "REVIEW11_DB_BINDING_CHANGED")
            return True
        except BoundaryRefused:
            raise
        except BaseException:
            raise BoundaryRefused("REVIEW11_DB_BOUNDARY_REFUSED") from None

    def source(self, role):
        require(self.lifecycle == "running", "REVIEW11_DB_NOT_RUNNING")
        self.recheck()
        spec = self.boundary.runtime.role(role)
        env = dict(spec.environment)
        return {"containerId": dict(self.bindings)[role], "image": spec.image,
                "user": env["POSTGRES_USER"], "database": env["POSTGRES_DB"], "volume": spec.volume}


if __name__ == "__main__":
    raise SystemExit("REVIEW11_DATABASE_BOUNDARY_LIBRARY_ONLY_NO_ACTION")
