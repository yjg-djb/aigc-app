"""Fixed candidate Docker resources. No credential reads, start, exec, or data deletion.

The command builders consume the content-pinned runtime plan. Inspection is mandatory
after creation and again before a future supervisor supplies any private stdin.
"""
import copy
import functools
import importlib.util
import ipaddress
import json
import os
from pathlib import Path
import re
import selectors
import signal
import subprocess
import sys
import tempfile
import time

SPEC = importlib.util.spec_from_file_location("ido_docker_runtime", Path(__file__).with_name("linux-runtime.py"))
RUNTIME = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUNTIME)
LIMIT = 1048576
ENVIRONMENT = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C", "LC_ALL": "C"}


class DockerError(Exception):
    """Errors carry constant codes, never Docker output, paths, or environment values."""


def inspected(operation):
    @functools.wraps(operation)
    def checked(*args, **kwargs):
        try:
            return operation(*args, **kwargs)
        except (KeyError, TypeError, ValueError, IndexError, RecursionError, RUNTIME.RuntimePlanError):
            raise DockerError("DOCKER_INSPECT_INVALID") from None
    return checked


def require(condition, code="DOCKER_RESOURCE_MISMATCH"):
    if not condition:
        raise DockerError(code)


def same(actual, expected):
    # JSON comparison deliberately distinguishes booleans from integers.
    require(RUNTIME.canonical(actual) == RUNTIME.canonical(expected))


def resource_id(value):
    require(isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value), "DOCKER_ID_INVALID")
    return value


def environment(rows):
    require(isinstance(rows, list) and len(rows) <= 128)
    result = {}
    for row in rows:
        require(isinstance(row, str) and "=" in row and len(row) <= 4096)
        name, value = row.split("=", 1)
        require(re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", name) and name not in result)
        result[name] = value
    return result


def labels_args(labels):
    return [part for name, value in sorted(labels.items()) for part in ("--label", name + "=" + value)]


def megabytes(value):
    require(isinstance(value, str) and re.fullmatch(r"[1-9][0-9]*[mg]", value))
    return int(value[:-1]) * (1024 ** (2 if value[-1] == "m" else 3))


@inspected
def verify_image(value, expected):
    same(value["Id"], expected)
    same((value["Os"], value["Architecture"]), ("linux", "amd64"))
    require(isinstance(value["Config"], dict))
    environment(value["Config"].get("Env", []))
    return copy.deepcopy(value)


@inspected
def verify_network(value, spec, members):
    resource_id(value["Id"])
    for field, expected in {"Name": spec["name"], "Driver": "bridge", "Scope": "local",
                            "Internal": spec["internal"], "EnableIPv6": False,
                            "Attachable": False, "Ingress": False, "Labels": spec["labels"]}.items():
        same(value[field], expected)
    options = value.get("Options") or {}
    require(set(options).issubset({"com.docker.network.enable_ipv4", "com.docker.network.enable_ipv6"}))
    for name, setting in options.items():
        same(setting, "true" if name.endswith("ipv4") else "false")
    same(value.get("EnableIPv4", True), True)
    same(value.get("ConfigOnly", False), False)
    same(value.get("ConfigFrom") or {"Network": ""}, {"Network": ""})
    ipam = value["IPAM"]
    same(ipam["Driver"], "default")
    same(ipam.get("Options") or {}, {})
    require(isinstance(ipam["Config"], list) and len(ipam["Config"]) == 1)
    allocation = ipam["Config"][0]
    # Docker 29.1 serializes an unset range as an empty string; later engines
    # omit it. Neither representation authorizes a restricted/custom range.
    require(set(allocation) in ({"Subnet", "Gateway"}, {"Subnet", "Gateway", "IPRange"}))
    require(allocation.get("IPRange", "") == "")
    try:
        subnet = ipaddress.IPv4Network(allocation["Subnet"])
        require(subnet.prefixlen <= 30 and any(subnet.subnet_of(item) for item in RUNTIME.PRIVATE_NETWORKS))
        require(ipaddress.IPv4Address(RUNTIME.proxy_address(allocation["Gateway"])) in subnet)
    except ValueError:
        raise DockerError("DOCKER_NETWORK_ALLOCATION_INVALID") from None
    actual = value.get("Containers") or {}
    require(set(actual).issubset(members), "DOCKER_FOREIGN_NETWORK_MEMBER")
    for identifier, item in actual.items():
        same(item["Name"], members[identifier])
    return value["Id"]


@inspected
def verify_volume(value, spec):
    for field, expected in {"Name": spec["name"], "Driver": "local", "Scope": "local", "Labels": spec["labels"]}.items():
        same(value[field], expected)
    same(value.get("Options") or {}, {})
    require(isinstance(value["Mountpoint"], str) and value["Mountpoint"].startswith("/"))
    return value["Name"]


def container_arguments(plan, role):
    """Only library callers with a trusted, rebuilt plan use this low-level builder."""
    service = plan["compose"]["services"][role]
    args = ["container", "create", "--pull=never", "--platform=linux/amd64", "--interactive",
            "--name", service["container_name"], "--restart=no", "--memory", service["mem_limit"],
            "--log-driver=local", "--log-opt=max-size=10m", "--log-opt=max-file=3"]
    args += labels_args(service["labels"])
    for flag, field in (("--user", "user"), ("--pids-limit", "pids_limit")):
        if field in service:
            args += [flag, str(service[field])]
    for flag, field in (("--read-only", "read_only"), ("--init", "init")):
        if service.get(field):
            args.append(flag)
    for flag, field in (("--security-opt", "security_opt"), ("--cap-drop", "cap_drop"), ("--tmpfs", "tmpfs")):
        for value in service.get(field, []):
            args += [flag, value]
    for name, value in sorted(service.get("environment", {}).items()):
        args += ["--env", name + "=" + value]
    for network in service["networks"]:
        args += ["--network", "name=" + plan["networks"][network]["name"] + ",alias=" + role]
    for mount in service.get("volumes", []):
        source = mount["source"] if mount["type"] == "bind" else plan["volumes"][mount["source"]]["name"]
        require("," not in source and "," not in mount["target"])
        args += ["--mount", "type=" + mount["type"] + ",source=" + source + ",target=" + mount["target"] +
                 (",readonly" if mount.get("read_only") else "")]
    for port in service.get("ports", []):
        args += ["--publish", port["host_ip"] + ":" + port["published"] + ":" + str(port["target"]) + "/tcp"]
    if "healthcheck" in service:
        health = service["healthcheck"]
        require(health["test"][0] == "CMD-SHELL")
        args += ["--health-cmd", health["test"][1], "--health-interval", health["interval"],
                 "--health-timeout", health["timeout"], "--health-retries", str(health["retries"])]
    entry = service["entrypoint"]
    return args + ["--entrypoint", entry[0], service["image"], *entry[1:], *service.get("command", [])]


@inspected
def verify_container(value, plan, role, image, networks, volumes, *, running=False):
    service = plan["compose"]["services"][role]
    resource_id(value["Id"])
    same(value["Name"], "/" + service["container_name"])
    verify_image(image, service["image"])
    same(value["Image"], image["Id"])
    config, host, state = value["Config"], value["HostConfig"], value["State"]
    same(config["Image"], service["image"])
    same(config["Labels"], {**(image["Config"].get("Labels") or {}), **service["labels"]})
    same(environment(config["Env"]), {**environment(image["Config"].get("Env", [])), **service.get("environment", {})})
    entry = service["entrypoint"]
    same(config["Entrypoint"], entry[:1])
    same(config["Cmd"] or [], entry[1:] + service.get("command", []))
    same(config["User"], service.get("user", image["Config"].get("User", "")))
    same(config["WorkingDir"], image["Config"].get("WorkingDir") or "")
    # docker create --interactive closes this one startup stream on detach.
    # Restarts must recreate the container and attach a fresh credential frame.
    for field, expected in {"OpenStdin": True, "StdinOnce": True, "Tty": False, "Domainname": ""}.items():
        same(config[field], expected)
    expected_exposed = {**(image["Config"].get("ExposedPorts") or {})}
    for port in service.get("ports", []):
        expected_exposed[str(port["target"]) + "/tcp"] = {}
    same(config.get("ExposedPorts") or {}, expected_exposed)
    if "healthcheck" in service:
        health = service["healthcheck"]
        same(config["Healthcheck"], {"Test": health["test"], "Interval": 1000000000, "Timeout": 3000000000, "Retries": 60})
    else:
        same(config.get("Healthcheck"), image["Config"].get("Healthcheck"))
    for field, expected in {"Privileged": False, "ReadonlyRootfs": service.get("read_only", False),
            "AutoRemove": False, "PublishAllPorts": False, "Memory": megabytes(service["mem_limit"]),
            "MemorySwap": megabytes(service["mem_limit"]) * 2, "MemoryReservation": 0,
            "RestartPolicy": {"Name": "no", "MaximumRetryCount": 0},
            "SecurityOpt": service["security_opt"], "LogConfig": {"Type": "local", "Config": service["logging"]["options"]},
            "NetworkMode": plan["networks"][service["networks"][0]]["name"], "PidMode": "", "UTSMode": "",
            "IpcMode": "private", "UsernsMode": "", "CgroupnsMode": "private", "Runtime": "runc"}.items():
        same(host[field], expected)
    # Engine may normalize the unset cgroup OOM override from false to null on start.
    require(host["OomKillDisable"] is None or host["OomKillDisable"] is False)
    same(host.get("Init") or False, service.get("init", False))
    same(host.get("PidsLimit") or 0, service.get("pids_limit", 0))
    same(host.get("CapDrop") or [], service.get("cap_drop", []))
    for field in ("CapAdd", "Devices", "DeviceRequests", "DeviceCgroupRules", "VolumesFrom", "Links", "Binds",
                  "ExtraHosts", "Dns", "DnsOptions", "DnsSearch", "GroupAdd", "Ulimits"):
        same(host.get(field) or [], [])
    for field in ("Sysctls", "StorageOpt"):
        same(host.get(field) or {}, {})
    require({"/proc/acpi", "/proc/kcore", "/proc/keys", "/proc/timer_list", "/sys/firmware"}.issubset(host["MaskedPaths"]))
    require({"/proc/bus", "/proc/fs", "/proc/irq", "/proc/sys", "/proc/sysrq-trigger"}.issubset(host["ReadonlyPaths"]))
    expected_tmpfs = dict(item.split(":", 1) for item in service.get("tmpfs", []))
    same(host.get("Tmpfs") or {}, expected_tmpfs)
    ports = {str(port["target"]) + "/tcp": [{"HostIp": port["host_ip"], "HostPort": port["published"]}]
             for port in service.get("ports", [])}
    same(host.get("PortBindings") or {}, ports)
    # Resolve only named volumes we have independently inspected, not arbitrary Mountpoint input.
    expected_mounts = {}
    for mount in service.get("volumes", []):
        item = {"Type": mount["type"], "Source": mount["source"], "RW": not mount.get("read_only", False)}
        if mount["type"] == "volume":
            volume = volumes[mount["source"]]
            verify_volume(volume, plan["volumes"][mount["source"]])
            item.update(Source=volume["Mountpoint"], Name=volume["Name"], Driver="local")
        else:
            item["Propagation"] = "rprivate"
        expected_mounts[mount["target"]] = item
    actual_mounts = value["Mounts"]
    configured_mounts = host.get("Mounts") or []
    require(len(configured_mounts) == len(expected_mounts))
    configured_targets = set()
    for mount in configured_mounts:
        require(set(mount).issubset({"Type", "Source", "Target", "ReadOnly"}))
        require(mount["Target"] in expected_mounts and mount["Target"] not in configured_targets)
        configured_targets.add(mount["Target"])
        expected = expected_mounts[mount["Target"]]
        same(mount["Type"], expected["Type"])
        same(mount["Source"], expected.get("Name", expected["Source"]))
        same(mount.get("ReadOnly", False), not expected["RW"])
    require(len(actual_mounts) == len(expected_mounts))
    require({mount["Destination"] for mount in actual_mounts} == set(expected_mounts))
    for mount in actual_mounts:
        for field, expected in expected_mounts[mount["Destination"]].items():
            same(mount[field], expected)
    actual_networks = value["NetworkSettings"]["Networks"]
    same(sorted(actual_networks), sorted(plan["networks"][name]["name"] for name in service["networks"]))
    for network_role in service["networks"]:
        network = networks[network_role]
        same(network["Name"], plan["networks"][network_role]["name"])
        endpoint = actual_networks[network["Name"]]
        if running:
            same(endpoint["NetworkID"], resource_id(network["Id"]))
            RUNTIME.proxy_address(endpoint["IPAddress"])
        else:
            require(endpoint["NetworkID"] in ("", network["Id"]))
        same(endpoint.get("Aliases") or [], [role])
        require(not endpoint.get("Links") and not endpoint.get("GlobalIPv6Address") and not endpoint.get("IPv6Gateway"))
        same(endpoint.get("IPAMConfig"), None)
        same(endpoint.get("DriverOpts") or {}, {})
        same(endpoint.get("GwPriority", 0), 0)
        if running:
            same(sorted(endpoint["DNSNames"]), sorted([service["container_name"], role, value["Id"][:12]]))
    if running:
        same(state["Status"], "running")
        same(state["Running"], True)
        require(not state["Paused"] and not state["Restarting"] and not state["OOMKilled"] and not state["Dead"] and not state["Error"])
        effective_ports = {key: rows for key, rows in (value["NetworkSettings"].get("Ports") or {}).items() if rows}
        same(effective_ports, ports)
    else:
        same(state["Status"], "created")
        same(state["Running"], False)
    return value["Id"]


@inspected
def verified_edge_address(value, plan, image, networks, volumes):
    identifier = verify_container(value, plan, "edge", image, networks, volumes, running=True)
    for role in ("edge", "backend"):
        verify_network(networks[role], plan["networks"][role], {identifier: value["Name"][1:]})
    network = networks["backend"]
    endpoint = value["NetworkSettings"]["Networks"][network["Name"]]
    address = RUNTIME.proxy_address(endpoint["IPAddress"])
    member = (network.get("Containers") or {}).get(identifier)
    require(isinstance(member, dict), "DOCKER_EDGE_MEMBER_MISSING")
    same(member["Name"], plan["compose"]["services"]["edge"]["container_name"])
    same(member["IPv4Address"], address + "/" + str(endpoint["IPPrefixLen"]))
    subnet = ipaddress.IPv4Network(network["IPAM"]["Config"][0]["Subnet"])
    require(ipaddress.IPv4Address(address) in subnet and endpoint["IPPrefixLen"] == subnet.prefixlen)
    return address


def bounded_command(args, timeout=30):
    """Linux only. Empty private CLI config prevents ambient proxy/auth injection."""
    require(sys.platform == "linux", "DOCKER_LINUX_REQUIRED")
    require(0 < timeout <= 45 and isinstance(args, list) and all(isinstance(item, str) for item in args))
    end = time.monotonic() + timeout
    with tempfile.TemporaryDirectory(prefix="ido-docker-") as config:
        process = None
        failed = True
        try:
            process = subprocess.Popen(["/usr/bin/docker", "--config", config, "--host", "unix:///var/run/docker.sock", *args],
                env=ENVIRONMENT, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                start_new_session=True)
            output = bytearray()
            with selectors.DefaultSelector() as selector:
                selector.register(process.stdout, selectors.EVENT_READ)
                while True:
                    remaining = end - time.monotonic()
                    require(remaining > 0 and selector.select(remaining), "DOCKER_COMMAND_TIMEOUT")
                    chunk = os.read(process.stdout.fileno(), min(4096, LIMIT + 1 - len(output)))
                    if not chunk:
                        break
                    output.extend(chunk)
                    require(len(output) <= LIMIT, "DOCKER_OUTPUT_LIMIT")
            require(process.wait(timeout=max(0.001, end - time.monotonic())) == 0, "DOCKER_COMMAND_FAILED")
            failed = False
            return bytes(output)
        except DockerError:
            raise
        except subprocess.TimeoutExpired:
            raise DockerError("DOCKER_COMMAND_TIMEOUT") from None
        except (OSError, ValueError, subprocess.SubprocessError):
            raise DockerError("DOCKER_COMMAND_FAILED") from None
        finally:
            if process is not None:
                try:
                    if failed or process.poll() is None:
                        try:
                            os.killpg(process.pid, signal.SIGKILL)
                        except ProcessLookupError:
                            pass
                        process.wait(timeout=2)
                except (OSError, subprocess.SubprocessError):
                    raise DockerError("DOCKER_COMMAND_CLEANUP_FAILED") from None
                finally:
                    process.stdout.close()


class Resources:
    """Creation requires absence; persistent volume reuse requires exact ownership.

    This is a library for the upcoming supervisor, not a deployment CLI. No method
    starts containers, accepts secrets, removes volumes, or changes existing resources.
    """
    def __init__(self, execution_id, proxy, authority_sha256, command=bounded_command):
        self._plan = (RUNTIME.edge_bootstrap(execution_id, authority_sha256) if proxy is None
                      else RUNTIME.build_runtime_plan(execution_id, proxy, authority_sha256))
        self._command = command
        self._containers = {}

    @property
    def plan(self):
        return copy.deepcopy(self._plan)

    def bind_running_edge(self, identifier, networks):
        """Complete backend configuration only after inspecting our actual edge."""
        resource_id(identifier)
        require(identifier in self._containers, "DOCKER_EDGE_NOT_OWNED")
        actual = self._inspect("container", identifier)
        current = {role: self._inspect("network", resource_id(networks[role]["Id"])) for role in ("edge", "backend")}
        proxy = verified_edge_address(actual, self._plan, self.image("edge"), current, {})
        full = RUNTIME.build_runtime_plan(self._plan["executionId"], proxy, self._plan["credentials"]["tlsAuthoritySha256"])
        same(full["compose"]["services"]["edge"], self._plan["compose"]["services"]["edge"])
        self._plan = full
        return proxy

    def _inspect(self, kind, name):
        raw = self._command([kind, "inspect", name])
        try:
            value = RUNTIME.decode(raw, LIMIT)
            require(isinstance(value, list) and len(value) == 1 and isinstance(value[0], dict))
            return value[0]
        except (RUNTIME.RuntimePlanError, KeyError, TypeError, ValueError):
            raise DockerError("DOCKER_INSPECT_INVALID") from None

    def _absent(self, kind, name):
        raw = self._command([kind, "ls", *(["--all"] if kind == "container" else []), "--format", "{{json .}}"])
        require(len(raw) <= LIMIT, "DOCKER_OUTPUT_LIMIT")
        for line in raw.splitlines():
            row = RUNTIME.decode(line, LIMIT)
            actual = row["Names"] if kind == "container" else row["Name"]
            require(actual != name, "DOCKER_NAME_ALREADY_EXISTS")

    def image(self, role):
        expected = self._plan["compose"]["services"][role]["image"]
        return verify_image(self._inspect("image", expected), expected)

    def create_network(self, role):
        spec = self._plan["networks"][role]
        self._absent("network", spec["name"])
        args = ["network", "create", "--driver=bridge", *labels_args(spec["labels"])]
        if spec["internal"]:
            args.append("--internal")
        identifier = self._command([*args, spec["name"]]).decode("ascii").strip()
        resource_id(identifier)
        actual = self._inspect("network", identifier)
        same(verify_network(actual, spec, {}), identifier)
        return actual

    def volume(self, role, *, create=False):
        spec = self._plan["volumes"][role]
        if create:
            self._absent("volume", spec["name"])
            name = self._command(["volume", "create", "--driver=local", *labels_args(spec["labels"]), spec["name"]]).decode("ascii").strip()
            same(name, spec["name"])
        actual = self._inspect("volume", spec["name"])
        verify_volume(actual, spec)
        return actual

    def create_container(self, role, networks, volumes):
        spec = self._plan["compose"]["services"][role]
        image = self.image(role)
        self._absent("container", spec["container_name"])
        # Inspect existing members by IDs supplied by the supervising owner; never adopt strangers.
        for name in spec["networks"]:
            network = networks[name]
            actual_network = self._inspect("network", resource_id(network["Id"]))
            verify_network(actual_network, self._plan["networks"][name], self._containers)
            same(actual_network["Id"], network["Id"])
        for mount in spec.get("volumes", []):
            if mount["type"] == "volume":
                current = self.volume(mount["source"])
                same(current, volumes[mount["source"]])
        identifier = self._command(container_arguments(self._plan, role)).decode("ascii").strip()
        resource_id(identifier)
        actual = self._inspect("container", identifier)
        same(verify_container(actual, self._plan, role, image, networks, volumes), identifier)
        self._containers[identifier] = spec["container_name"]
        return actual


def main(args=None):
    args = sys.argv[1:] if args is None else args
    require(not args, "DOCKER_INVOCATION_INVALID")
    print(json.dumps({"status": "preview", "dockerActionsExecuted": False, "credentialsRead": False,
            "supervisorImplemented": False, "deploymentReady": False}))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        print(json.dumps({"status": "docker-resource-failed", "code": "DOCKER_INVOCATION_FAILED", "deploymentReady": False}))
        sys.exit(1)
