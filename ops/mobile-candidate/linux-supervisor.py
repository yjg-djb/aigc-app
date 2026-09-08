"""Candidate startup/stop lifecycle library. Default CLI remains a non-mutating preview."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
import time
import re


def sibling(name):
    spec = importlib.util.spec_from_file_location("ido_supervisor_" + name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


START, HEALTH = sibling("linux-start"), sibling("linux-health")
DOCKER = START.DOCKER
STOP_ORDER = ("edge", "api", "identity", "app-db", "identity-db")


class SupervisorError(Exception):
    """Report only a constant failure category, never child output or material."""


def require(value, code):
    if not value:
        raise SupervisorError(code)


class Session:
    """One in-process owner. Restart recreates containers/networks and reuses two volumes.

    An optional locked journal records create intents and acknowledgements. Separate
    recovery must remove journalled containers/networks before a new Session starts.
    """
    def __init__(self, execution_id, authority_sha256, credentials, tls_material, release,
                 command=DOCKER.bounded_command, attachment=START.Attachment, health=None, cancelled=lambda: False, journal=None):
        DOCKER.RUNTIME.identifier(execution_id); DOCKER.RUNTIME.digest(authority_sha256)
        require(credentials.execution_id == execution_id and release.execution_id == execution_id, "SUPERVISOR_INPUT_BINDING")
        require(tls_material.execution_id == execution_id and tls_material.report["authoritySha256"] == authority_sha256, "SUPERVISOR_TLS_BINDING")
        template = DOCKER.RUNTIME.render_template(execution_id, authority_sha256)
        realm = DOCKER.RUNTIME.canonical(template["realm"]) + b"\n"
        expected_files = [*template["launchers"], {"name": f"ido-candidate-{execution_id}-realm.json", "bytes": len(realm),
                                                "sha256": hashlib.sha256(realm).hexdigest()}]
        DOCKER.same(release.report["files"], expected_files)
        self.id, self.pin = execution_id, authority_sha256
        self.credentials, self.tls, self.release = credentials, tls_material, release
        self._command, self._attachment, self.cancelled = command, attachment, cancelled
        self.health = health if health is not None else HEALTH.EdgeHealth(execution_id, tls_material)
        self.state = "new"
        self.networks, self.volumes, self.containers, self.attachments, self.images = {}, {}, {}, {}, {}
        self.journal = journal
        if journal is not None:
            require(journal.id == self.id and journal.pin == self.pin, "SUPERVISOR_JOURNAL_BINDING")
            recorded = journal.snapshot
            require(recorded is not None and recorded["status"] in ("prepared", "stopped") and recorded["pending"] is None
                    and not recorded["resources"]["container"] and not recorded["resources"]["network"], "SUPERVISOR_RECOVERY_REQUIRED")
            self.volumes = {role: {"Name": name} for role, name in recorded["resources"]["volume"].items()}
        self._pending_containers, self._pending_networks = {}, {}
        self._created_volume_names = set()
        self._unknown_creates = False
        self._events = []
        self._deadline = None
        self._closed = False
        self._stop_confirmed = True
        self._cycle = 0
        self.client = DOCKER.Resources(self.id, None, self.pin, self._call)

    @property
    def report(self):
        return {"status": self.state, "executionId": self.id, "cycles": self._cycle,
            "events": copy.deepcopy(self._events), "stopConfirmed": self._stop_confirmed,
            "persistentVolumes": sorted(self._created_volume_names.union(value["Name"] for value in self.volumes.values())),
            "creationOutcomeUnknown": self._unknown_creates,
            "volumeDeletionExecuted": False, "systemdVerified": False, "remoteVerified": False, "deploymentReady": False}

    def _guard(self):
        require(not self._closed, "SUPERVISOR_CLOSED")
        require(not self.cancelled(), "SUPERVISOR_CANCELLED")
        if self._deadline is not None:
            require(time.monotonic() < self._deadline, "SUPERVISOR_START_TIMEOUT")

    def _call(self, args):
        if self.state == "starting":
            self._guard()
        remaining = 30 if self._deadline is None else min(30, self._deadline - time.monotonic())
        require(remaining > 0, "SUPERVISOR_OPERATION_TIMEOUT")
        creation = args[:2] in (["container", "create"], ["network", "create"], ["volume", "create"])
        role = None
        if self.journal is not None:
            self.journal.recheck()
            if creation:
                template = DOCKER.RUNTIME.render_template(self.id, self.pin)
                candidate_name = args[args.index("--name") + 1] if args[0] == "container" else args[-1]
                specs = template["compose"]["services"] if args[0] == "container" else template[args[0] + "s"]
                role = next((key for key, item in specs.items() if item.get("container_name", item.get("name")) == candidate_name), None)
                require(role is not None, "SUPERVISOR_CREATE_TARGET_INVALID")
                self.journal.begin(args[0], role)
        try:
            raw = self._command(args, timeout=remaining)
            # Parsing is part of acknowledgement: even exit 0 cannot confirm a
            # create whose returned identity is missing or malformed.
            if args[:2] == ["container", "create"]:
                identifier = DOCKER.resource_id(raw.decode("ascii").strip())
                name = args[args.index("--name") + 1]
                self._pending_containers[identifier] = name
            elif args[:2] == ["network", "create"]:
                identifier = DOCKER.resource_id(raw.decode("ascii").strip())
                self._pending_networks[identifier] = args[-1]
            elif args[:2] == ["volume", "create"]:
                DOCKER.same(raw.decode("ascii").strip(), args[-1])
                self._created_volume_names.add(args[-1])
                identifier = args[-1]
            if self.journal is not None and creation:
                self.journal.acknowledge(args[0], role, identifier)
        except Exception:
            if args[:2] in (["container", "create"], ["network", "create"], ["volume", "create"]):
                self._unknown_creates = True
                self._events.append({"event": "create-outcome-unconfirmed", "kind": args[0]})
            raise
        return raw

    def _networks(self):
        current = {}
        members = {value["Id"]: value["Name"][1:] for value in self.containers.values()}
        for role, previous in self.networks.items():
            value = self.client._inspect("network", previous["Id"])
            DOCKER.verify_network(value, self.client.plan["networks"][role], members)
            DOCKER.same(value["Id"], previous["Id"])
            current[role] = value
        return current

    def _inspect_role(self, role, *, pending=False):
        expected = self.containers[role]
        value = self.client._inspect("container", expected["Id"])
        DOCKER.same(value["Id"], expected["Id"])
        if pending and value["State"]["Status"] == "created":
            # The attach/start request can expose a provisional ep-* endpoint
            # before Docker associates it with the container ID. Recheck the
            # created contract against the already verified network identities;
            # never accept provisional endpoints as owned network members.
            DOCKER.verify_container(value, self.client.plan, role, self.images[role], self.networks, self.volumes)
            return None
        DOCKER.verify_container(value, self.client.plan, role, self.images[role], self._networks(), self.volumes, running=True)
        return value

    def _wait(self, role, operation, seconds):
        end = min(self._deadline, time.monotonic() + seconds)
        while time.monotonic() < end:
            self._guard()
            require(self.attachments[role].poll() in (None, 0), "SUPERVISOR_ATTACH_EXITED")
            current = self._inspect_role(role, pending=True)
            if current is None:
                time.sleep(.25)
                continue
            for started in self.containers:
                self._inspect_role(started)
            if current is not None:
                try:
                    if operation(current):
                        return
                except HEALTH.Pending:
                    pass
            time.sleep(.25)
        raise SupervisorError("SUPERVISOR_HEALTH_TIMEOUT")

    def _start_role(self, role):
        self._guard()
        self.release.recheck()
        self.images[role] = self.client.image(role)
        value = self.client.create_container(role, self.networks, self.volumes)
        self.containers[role] = value
        plan = self.client.plan
        files = self.release.report["files"]
        mount_checks = START.inspect_public_mounts(self._call, value, plan["compose"]["services"][role], files)
        self.release.recheck()
        frame = self.tls.edge_frame() if role == "edge" else self.credentials.frame(role)
        try:
            START.validate_frame(frame, role, self.id)
            self._guard()
            self.attachments[role] = self._attachment(value["Id"])
            self.attachments[role].send(frame, role, self.id)
        finally:
            frame[:] = b"\0" * len(frame)
        self._events.append({"event": "startup-input-sent", "role": role, "publicMountsVerified": len(mount_checks)})

    def start(self):
        require(self.state in ("new", "stopped") and self._stop_confirmed, "SUPERVISOR_STATE_INVALID")
        self._guard()
        self.state = "starting"
        self._deadline = time.monotonic() + 300
        self.client = DOCKER.Resources(self.id, None, self.pin, self._call)
        self._cycle += 1
        try:
            if self.journal is not None: self.journal.status("starting")
            self.release.recheck()
            # All images and names are checked before the first Docker mutation.
            template = DOCKER.RUNTIME.render_template(self.id, self.pin)
            for spec in template["compose"]["services"].values():
                DOCKER.verify_image(self.client._inspect("image", spec["image"]), spec["image"])
                self.client._absent("container", spec["container_name"])
            for spec in template["networks"].values():
                self.client._absent("network", spec["name"])
            for role, spec in template["volumes"].items():
                if role in self.volumes:
                    DOCKER.verify_volume(self.client._inspect("volume", spec["name"]), spec)
                else:
                    self.client._absent("volume", spec["name"])
            for role in ("edge", "backend"):
                self.networks[role] = self.client.create_network(role)
            self._start_role("edge")
            self._wait("edge", lambda _value: self.health.check_edge() is None, 25)
            proxy = self.client.bind_running_edge(self.containers["edge"]["Id"], self.networks)
            self._events.append({"event": "actual-proxy-bound", "address": proxy})
            for role in ("app-data", "identity-data"):
                self.networks[role] = self.client.create_network(role)
            for role in ("app-db", "identity-db"):
                self.volumes[role] = self.client.volume(role, create=role not in self.volumes)
            for role in ("app-db", "identity-db"):
                self._start_role(role)
                self._wait(role, lambda value: value["State"].get("Health", {}).get("Status") == "healthy", 90)
            self._start_role("identity")
            self._wait("identity", lambda _value: self.health.check_identity() is None, 150)
            self._start_role("api")
            self._wait("api", lambda _value: bool(self.health.check_api()), 90)
            self._check()
            if self.journal is not None: self.journal.status("ready")
            self.state = "ready"
            self._events.append({"event": "all-services-ready"})
            return self.report
        except Exception as error:
            self._record_failure(error)
            stopped = self.stop()
            self.state = "failed"
            if not stopped["stopConfirmed"]:
                raise SupervisorError("SUPERVISOR_STOP_UNCONFIRMED") from None
            raise SupervisorError("SUPERVISOR_START_FAILED") from None
        finally:
            self._deadline = None

    def _record_failure(self, error):
        known = isinstance(error, (SupervisorError, DOCKER.DockerError, START.StartError, HEALTH.HealthError, HEALTH.Pending))
        code = str(error) if known else "SUPERVISOR_UNEXPECTED_FAILURE"
        if not re.fullmatch(r"(?:DOCKER|START|HEALTH|SUPERVISOR)_[A-Z_]{1,80}", code):
            code = "SUPERVISOR_UNEXPECTED_FAILURE"
        self._events.append({"event": "failure", "code": code})

    def _check(self):
        require(self.state in ("starting", "ready"), "SUPERVISOR_STATE_INVALID")
        self._guard()
        for role in STOP_ORDER:
            self._inspect_role(role)
        self.release.recheck()
        self.health.check_edge()
        self.health.check_identity()
        return self.health.check_api()

    def check(self):
        self._deadline = time.monotonic() + 45
        try:
            return self._check()
        except Exception as error:
            self._record_failure(error)
            self.stop()
            self.state = "failed"
            raise SupervisorError("SUPERVISOR_HEALTH_FAILED") from None
        finally:
            self._deadline = None

    def stop(self):
        self.state = "stopping"
        self._deadline = time.monotonic() + 180
        errors = []
        template = DOCKER.RUNTIME.render_template(self.id, self.pin)
        # Cleanup requires the exact IDs returned to this process, matching owner,
        # name and image. Configuration drift cannot authorize touching strangers.
        for role in STOP_ORDER:
            spec = template["compose"]["services"][role]
            identifiers = [key for key, name in self._pending_containers.items() if name == spec["container_name"]]
            for identifier in identifiers:
                try:
                    current = self.client._inspect("container", identifier)
                    DOCKER.same(current["Id"], identifier); DOCKER.same(current["Name"], "/" + spec["container_name"])
                    DOCKER.same(current["Image"], spec["image"])
                    for name, value in spec["labels"].items(): DOCKER.same(current["Config"]["Labels"].get(name), value)
                    if current["State"]["Running"]:
                        self._call(["container", "stop", "--time=" + ("3" if role == "edge" else "20"), identifier])
                    stopped = self.client._inspect("container", identifier)
                    require(stopped["State"]["Running"] is False, "SUPERVISOR_CONTAINER_STILL_RUNNING")
                    self._events.append({"event": "container-stopped", "role": role, "exitCode": stopped["State"]["ExitCode"],
                                         "oomKilled": stopped["State"]["OOMKilled"]})
                    DOCKER.same(self._call(["container", "rm", identifier]).decode("ascii").strip(), identifier)
                    self.client._absent("container", spec["container_name"])
                    self._pending_containers.pop(identifier)
                    self.containers.pop(role, None)
                    if self.journal is not None: self.journal.forget("container", role, identifier)
                except Exception:
                    errors.append("container-" + role)
            if role in self.attachments:
                try:
                    self.attachments[role].close()
                    self.attachments.pop(role)
                except Exception:
                    errors.append("attachment-" + role)
        for identifier, name in list(self._pending_networks.items()):
            try:
                role = next(role for role, spec in template["networks"].items() if spec["name"] == name)
                current = self.client._inspect("network", identifier)
                DOCKER.verify_network(current, template["networks"][role], {})
                DOCKER.same(current["Id"], identifier)
                DOCKER.same(self._call(["network", "rm", identifier]).decode("ascii").strip(), identifier)
                self.client._absent("network", name)
                self._pending_networks.pop(identifier)
                self.networks.pop(role, None)
                if self.journal is not None: self.journal.forget("network", role, identifier)
            except Exception:
                errors.append("network")
        self._stop_confirmed = not errors and not self._pending_containers and not self._pending_networks and not self._unknown_creates
        if self.journal is not None:
            try: self.journal.status("stopped" if self._stop_confirmed else "recovery-required")
            except Exception:
                errors.append("journal"); self._stop_confirmed = False
        self.state = "stopped" if self._stop_confirmed else "stop-unconfirmed"
        self._events.append({"event": "stop-complete", "confirmed": self._stop_confirmed, "errors": list(errors)})
        self._deadline = None
        return self.report

    def close(self):
        if self._closed:
            return self.report
        result = self.stop()
        self._closed = True
        for material in (self.credentials, self.tls, self.release):
            material.close()
        return result


def main(args=None):
    args = sys.argv[1:] if args is None else args
    require(not args, "SUPERVISOR_INVOCATION_INVALID")
    print(json.dumps({"status": "preview", "credentialsRead": False, "containersStarted": False,
                      "systemdVerified": False, "deploymentReady": False}))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        print(json.dumps({"status": "supervisor-failed", "code": "SUPERVISOR_INVOCATION_FAILED", "deploymentReady": False}))
        sys.exit(1)
