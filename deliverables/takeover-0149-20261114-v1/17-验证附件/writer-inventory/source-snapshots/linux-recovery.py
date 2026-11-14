"""Recover only a locked journal's recorded or pending resources; never delete data volumes."""
import copy
import importlib.util
import json
from pathlib import Path
import sys
import time


def sibling(name):
    spec = importlib.util.spec_from_file_location("ido_recovery_" + name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


STATE, DOCKER = sibling("linux-state"), sibling("linux-docker")
STOP_ORDER = ("edge", "api", "agent", "identity", "app-db", "identity-db")


class RecoveryError(Exception):
    """Only fixed public error categories."""


def require(value, code="RECOVERY_IDENTITY_MISMATCH"):
    if not value: raise RecoveryError(code)


class Recovery:
    def __init__(self, journal, command=DOCKER.bounded_command):
        self.journal, self.command = journal, command
        self.initial = STATE.validate(journal.snapshot, journal.id, journal.pin)
        self.template = DOCKER.RUNTIME.render_template(journal.id, journal.pin)
        self.client = DOCKER.Resources(journal.id, None, journal.pin, self._call)
        self.events, self.errors, self.volumes = [], [], {}
        self._deadline = None

    def _call(self, args):
        # Check the same locked directory/inode immediately before each operation.
        self.journal.recheck()
        remaining = 30 if self._deadline is None else self._deadline - time.monotonic()
        require(remaining > 0, "RECOVERY_DEADLINE_EXCEEDED")
        limit = 45 if args[:2] == ["container", "stop"] else 30
        return self.command(args, timeout=min(limit, remaining))

    def _present(self, kind, name, expected_id=None):
        args = [kind, "ls"]
        if kind == "container": args += ["--all", "--no-trunc"]
        elif kind == "network": args += ["--no-trunc"]
        raw = self._call([*args, "--format", "{{json .}}"])
        require(len(raw) <= DOCKER.LIMIT, "RECOVERY_INVENTORY_LIMIT")
        matches = []
        for line in raw.splitlines():
            row = DOCKER.RUNTIME.decode(line, DOCKER.LIMIT)
            require(isinstance(row, dict), "RECOVERY_INVENTORY_INVALID")
            actual_name = row.get("Names" if kind == "container" else "Name")
            if expected_id is not None and row.get("ID") == expected_id:
                require(actual_name == name, "RECOVERY_RECORDED_RESOURCE_RENAMED")
            if actual_name == name:
                identifier = name if kind == "volume" else DOCKER.resource_id(row["ID"])
                matches.append(identifier)
        require(len(matches) <= 1, "RECOVERY_INVENTORY_AMBIGUOUS")
        return matches[0] if matches else None

    def _container(self, identifier, role):
        value = self.client._inspect("container", identifier)
        spec = self.template["compose"]["services"][role]
        DOCKER.same(value["Id"], identifier); DOCKER.same(value["Name"], "/" + spec["container_name"])
        DOCKER.same(value["Image"], spec["image"])
        for key, expected in spec["labels"].items(): DOCKER.same(value["Config"]["Labels"].get(key), expected)
        require(type(value["State"]["Running"]) is bool)
        return value

    def _resolve_pending(self):
        pending = self.initial["pending"]
        if pending is None: return
        kind, role = pending["kind"], pending["role"]
        identifier = self._present(kind, STATE.name(self.journal.id, role))
        if identifier is None:
            self.journal.absent_pending(kind, role)
            self.events.append({"event": "pending-create-confirmed-absent", "kind": kind, "role": role})
            return
        if kind == "container": self._container(identifier, role)
        elif kind == "network":
            value = self.client._inspect(kind, identifier)
            members = {item: STATE.name(self.journal.id, owner) for owner, item in self.initial["resources"]["container"].items()}
            DOCKER.verify_network(value, self.template["networks"][role], members)
            DOCKER.same(value["Id"], identifier)
        else:
            DOCKER.verify_volume(self.client._inspect(kind, identifier), self.template["volumes"][role])
        self.journal.acknowledge(kind, role, identifier)
        self.events.append({"event": "pending-create-identity-confirmed", "kind": kind, "role": role})

    def run(self):
        self._deadline = time.monotonic() + 180
        try: self._resolve_pending()
        except Exception: self.errors.append("pending-create")
        # Snapshot once for this bounded pass. Persisted removals are checked again
        # by a later process if interruption occurs between Docker and journal sync.
        try: state = self.journal.snapshot
        except Exception:
            return self._report(False, ["journal-unavailable"])
        for role in STOP_ORDER:
            identifier = state["resources"]["container"].get(role)
            if identifier is None: continue
            try:
                present = self._present("container", STATE.name(self.journal.id, role), identifier)
                if present is not None:
                    require(present == identifier)
                    current = self._container(identifier, role)
                    if current["State"]["Running"]:
                        self._call(["container", "stop", "--time=" + ("3" if role == "edge" else "40" if role in ("api", "agent") else "20"), identifier])
                    stopped = self._container(identifier, role)
                    require(stopped["State"]["Running"] is False, "RECOVERY_STOP_UNCONFIRMED")
                    self.events.append({"event": "container-stopped", "role": role, "exitCode": stopped["State"]["ExitCode"],
                                        "oomKilled": stopped["State"]["OOMKilled"]})
                    DOCKER.same(self._call(["container", "rm", identifier]).decode("ascii").strip(), identifier)
                    require(self._present("container", STATE.name(self.journal.id, role), identifier) is None, "RECOVERY_REMOVE_UNCONFIRMED")
                self.journal.forget("container", role, identifier)
                self.events.append({"event": "container-absence-confirmed", "role": role})
            except Exception: self.errors.append("container-" + role)
        for role, identifier in state["resources"]["network"].items():
            try:
                present = self._present("network", STATE.name(self.journal.id, role), identifier)
                if present is not None:
                    require(present == identifier)
                    current = self.client._inspect("network", identifier)
                    DOCKER.same(current["Id"], identifier)
                    DOCKER.verify_network(current, self.template["networks"][role], {})
                    DOCKER.same(self._call(["network", "rm", identifier]).decode("ascii").strip(), identifier)
                    require(self._present("network", STATE.name(self.journal.id, role), identifier) is None, "RECOVERY_REMOVE_UNCONFIRMED")
                self.journal.forget("network", role, identifier)
            except Exception: self.errors.append("network-" + role)
        for role, name in state["resources"]["volume"].items():
            try:
                require(self._present("volume", name) == name, "RECOVERY_PERSISTENT_VOLUME_MISSING")
                value = self.client._inspect("volume", name)
                DOCKER.verify_volume(value, self.template["volumes"][role])
                self.volumes[role] = value
            except Exception: self.errors.append("volume-" + role)
        try:
            current = self.journal.snapshot
            confirmed = not self.errors and current["pending"] is None and not current["resources"]["container"] and not current["resources"]["network"]
            self.journal.status("stopped" if confirmed else "recovery-required")
        except Exception:
            confirmed = False; self.errors.append("journal-unavailable")
        return self._report(confirmed, self.errors)

    def _report(self, confirmed, errors):
        return {"status": "recovery-stopped" if confirmed else "recovery-unconfirmed", "executionId": self.journal.id,
            "stopConfirmed": confirmed, "errors": list(errors), "events": copy.deepcopy(self.events),
            "persistentVolumesVerified": sorted(self.volumes), "volumeDeletionExecuted": False,
            "servicesRestarted": False, "systemdVerified": False, "deploymentReady": False}


def main(args=None):
    args = sys.argv[1:] if args is None else args
    require(not args, "RECOVERY_INVOCATION_INVALID")
    print(json.dumps({"status": "preview", "stateRead": False, "dockerActionsExecuted": False, "deploymentReady": False}))
    return 0


if __name__ == "__main__":
    try: sys.exit(main())
    except Exception:
        print(json.dumps({"status": "recovery-failed", "code": "RECOVERY_INVOCATION_FAILED", "deploymentReady": False}))
        sys.exit(1)
