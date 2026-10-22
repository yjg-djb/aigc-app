"""Fake Docker command tests for real metadata-checking code, not live proof."""
import copy
import importlib.util
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import MagicMock, Mock, patch

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("review11_boundary", HERE / "review11-database-containment.py")
B = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = B
SPEC.loader.exec_module(B)


class Fixture:
    def __init__(self):
        self.ids = {"app-db": "a" * 64, "identity-db": "b" * 64}
        self.image = "sha256:" + "c" * 64
        self.launcher = "/srv/review11/old-release/service-start.sh"
        self.calls = []
        self.before_command = None
        services, volumes = {}, {}
        for role in B.ROLES:
            env = {"POSTGRES_USER": "postgres", "POSTGRES_DB": "app_fixture"} if role == "app-db" else {
                "POSTGRES_USER": "keycloak", "POSTGRES_DB": "keycloak"}
            services[role] = {"image": self.image, "environment": env, "volumes": [
                {"type": "bind", "source": self.launcher, "target": "/candidate-start.sh", "read_only": True},
                {"type": "volume", "source": role, "target": "/var/lib/postgresql/data"}]}
            volumes[role] = {"name": "fixed-old-" + role, "driver": "local", "labels": {
                "io.ido.mobile-candidate-role": role, "io.ido.mobile-candidate-deployment": "d" * 32}}
        self.template = {"compose": {"services": services}, "volumes": volumes}
        self.template_raw = B.canonical(self.template)
        self.launcher_raw = b"#!/bin/bash\n# public fixed fixture\n"
        self.runtime = self.build_runtime()
        self.images = {self.image: {"Id": self.image, "Os": "linux", "Architecture": "amd64",
                       "Config": {"Env": ["PATH=/usr/local/bin:/usr/bin", "PGDATA=/var/lib/postgresql/data"],
                                  "Labels": {"image-source": "fixed-image"}}}}
        self.volumes, self.containers = {}, {}
        for role in B.ROLES:
            volume = volumes[role]
            point = "/var/lib/docker/volumes/" + volume["name"] + "/_data"
            self.volumes[volume["name"]] = {"Name": volume["name"], "Driver": "local", "Scope": "local",
                "Options": None, "Labels": volume["labels"], "Mountpoint": point}
            labels = {"image-source": "fixed-image", "io.ido.review11-maintenance": "e" * 32,
                "io.ido.review11-maintenance.scope": "f" * 64, "io.ido.review11-maintenance.role": role}
            self.containers[self.ids[role]] = {
                "Id": self.ids[role], "Name": "/ido-review11-maintenance-" + "e" * 32 + "-" + role,
                "Image": self.image, "RestartCount": 0,
                "Config": {"Labels": labels, "Env": ["PATH=/usr/local/bin:/usr/bin", "PGDATA=/var/lib/postgresql/data",
                    *[key + "=" + value for key, value in services[role]["environment"].items()]],
                    "Entrypoint": ["/bin/bash"], "Cmd": ["/candidate-start.sh", role], "User": "",
                    "WorkingDir": "", "OpenStdin": True, "Tty": False},
                "HostConfig": {"NetworkMode": "none", "PortBindings": {}, "PublishAllPorts": False,
                    "Privileged": False, "CapAdd": None, "Devices": [], "DeviceRequests": None,
                    "PidMode": "", "IpcMode": "private", "UTSMode": "", "UsernsMode": "",
                    "VolumesFrom": None, "Links": None, "ExtraHosts": None, "Tmpfs": None, "AutoRemove": False,
                    "SecurityOpt": ["no-new-privileges"], "RestartPolicy": {"Name": "no", "MaximumRetryCount": 0},
                    "LogConfig": {"Type": "none", "Config": {}}, "Memory": 536870912, "PidsLimit": 128},
                "State": {"Status": "running", "Running": True, "Paused": False, "Restarting": False,
                    "Dead": False, "OOMKilled": False, "Error": "", "ExitCode": 0, "StartedAt": "fixed-start-time"},
                "NetworkSettings": {"Ports": {}, "Networks": {"none": {}}},
                "Mounts": [{"Type": "bind", "Source": self.launcher, "Destination": "/candidate-start.sh", "RW": False},
                    {"Type": "volume", "Name": volume["name"], "Source": point,
                     "Destination": "/var/lib/postgresql/data", "RW": True}],
            }

    def build_runtime(self, template_sha=None, launcher_sha=None):
        return B.FixedRuntime.from_bytes(self.template_raw, template_sha or B.sha(self.template_raw),
            self.launcher_raw, launcher_sha or B.sha(self.launcher_raw), self.launcher, "f" * 64, "e" * 32)

    def docker(self, args):
        self.calls.append(list(args))
        if self.before_command:
            self.before_command(args)
        if len(args) == 3 and args[1] == "inspect":
            values = {"container": self.containers, "volume": self.volumes, "image": self.images}[args[0]]
            return B.canonical([copy.deepcopy(values[args[2]])])
        if args[:4] == ["container", "ls", "-aq", "--no-trunc"]:
            ids = set(self.containers)
            if len(args) == 6:
                name = args[5].removeprefix("volume=")
                ids = {identifier for identifier, c in self.containers.items()
                       if any(m.get("Type") == "volume" and m.get("Name") == name for m in c["Mounts"])}
            else:
                assert len(args) == 4
            return ("\n".join(sorted(ids)) + ("\n" if ids else "")).encode()
        raise AssertionError("unexpected or mutating command")

    def boundary(self, lease=lambda: True, source=lambda: True, stopped=lambda: True):
        return B.DatabaseBoundary(self.runtime, self.docker, lease, source, stopped)

    def peer(self, mount=None, network="none"):
        identifier = "1" * 64
        self.containers[identifier] = {"Id": identifier, "Mounts": [] if mount is None else [mount],
                                      "Name": "/unrelated-fixture", "Config": {"Labels": {}},
                                      "HostConfig": {"NetworkMode": network}}
        return identifier


class DatabaseContainmentTests(unittest.TestCase):
    def test_real_checker_verifies_both_roles_and_returns_app_source(self):
        f = Fixture()
        owned = f.boundary().verify_owned(f.ids)
        self.assertEqual(owned.source("app-db"), {"containerId": "a" * 64, "image": f.image,
            "user": "postgres", "database": "app_fixture", "volume": "fixed-old-app-db"})
        self.assertEqual(owned.source("identity-db")["user"], "keycloak")
        self.assertTrue(owned.recheck())
        self.assertTrue(all(args[1] in ("inspect", "ls") for args in f.calls))
        self.assertIn(["container", "inspect", f.ids["identity-db"]], f.calls)

    def test_created_and_exited_are_observable_but_cannot_be_sql_sources(self):
        for lifecycle in ("created", "exited"):
            with self.subTest(lifecycle=lifecycle):
                f = Fixture()
                for value in f.containers.values():
                    value["State"].update(Status=lifecycle, Running=False)
                owned = f.boundary().verify_owned(f.ids, lifecycle=lifecycle)
                with self.assertRaisesRegex(B.BoundaryRefused, "NOT_RUNNING"):
                    owned.source("app-db")

    def test_mismatched_public_source_pins_fail_without_docker(self):
        f = Fixture()
        for kwargs in ({"template_sha": "0" * 64}, {"launcher_sha": "0" * 64}):
            with self.subTest(pin=next(iter(kwargs))):
                with self.assertRaisesRegex(B.BoundaryRefused, "SOURCE_PIN"):
                    f.build_runtime(**kwargs)
        self.assertFalse(f.calls)

    def test_missing_or_duplicate_role_binding_refuses(self):
        for bindings in ({"app-db": "a" * 64}, {"app-db": "a" * 64, "identity-db": "a" * 64}):
            with self.subTest(bindings=len(set(bindings.values()))):
                f = Fixture()
                with self.assertRaisesRegex(B.BoundaryRefused, "BINDINGS"):
                    f.boundary().verify_owned(bindings)

    def test_identity_role_drift_is_not_hidden_by_valid_app(self):
        mutations = (
            lambda c: c.update(Image="sha256:" + "0" * 64),
            lambda c: c["Config"]["Labels"].update({"io.ido.review11-maintenance.scope": "0" * 64}),
            lambda c: c["Config"].update(User="postgres"),
            lambda c: c["Config"]["Env"].append("POSTGRES_USER=foreign"),
            lambda c: c["Config"]["Cmd"].append("foreign"),
            lambda c: c["Mounts"][0].update(RW=True),
            lambda c: c["Mounts"][1].update(Name="other-volume"),
            lambda c: c["HostConfig"].update(NetworkMode="host"),
            lambda c: c["HostConfig"].update(Privileged=True),
            lambda c: c["HostConfig"].update(LogConfig={"Type": "json-file"}),
            lambda c: c["HostConfig"].update(PidsLimit=-1),
            lambda c: c["State"].update(Paused=True),
        )
        for index, mutate in enumerate(mutations):
            with self.subTest(case=index):
                f = Fixture()
                mutate(f.containers[f.ids["identity-db"]])
                with self.assertRaises(B.BoundaryRefused):
                    f.boundary().verify_owned(f.ids)

    def test_additional_stopped_volume_owner_refuses(self):
        f = Fixture()
        f.peer({"Type": "volume", "Name": "fixed-old-app-db", "Source": f.volumes["fixed-old-app-db"]["Mountpoint"],
                "Destination": "/private-data", "RW": False})
        with self.assertRaisesRegex(B.BoundaryRefused, "VOLUME_OWNERS"):
            f.boundary().verify_owned(f.ids)

    def test_rw_bind_aliases_to_both_database_volumes_refuse(self):
        for role in B.ROLES:
            for relation in ("exact", "parent", "child"):
                with self.subTest(role=role, relation=relation):
                    f = Fixture()
                    point = f.volumes["fixed-old-" + role]["Mountpoint"]
                    source = point if relation == "exact" else point.rsplit("/", 1)[0] if relation == "parent" else point + "/base"
                    f.peer({"Type": "bind", "Source": source, "Destination": "/foreign", "RW": True})
                    with self.assertRaisesRegex(B.BoundaryRefused, "FOREIGN_DATA_MOUNT"):
                        f.boundary().verify_owned(f.ids)

    def test_shared_network_namespace_aliases_refuse_for_each_role(self):
        for role in B.ROLES:
            for alias in ("id", "prefix", "name"):
                with self.subTest(role=role, alias=alias):
                    f = Fixture()
                    ref = f.ids[role] if alias == "id" else f.ids[role][:12] if alias == "prefix" else f.runtime.container_name(role)
                    f.peer(network="container:" + ref)
                    with self.assertRaisesRegex(B.BoundaryRefused, "FOREIGN_NETWORK_PEER"):
                        f.boundary().verify_owned(f.ids)

    def test_mount_and_environment_enumeration_order_only_is_accepted(self):
        f = Fixture()
        owned = f.boundary().verify_owned(f.ids)
        for value in f.containers.values():
            value["Mounts"].reverse()
            value["Config"]["Env"].reverse()
        self.assertTrue(owned.recheck())

    def test_restart_or_start_generation_change_invalidates_source(self):
        for field, value in (("RestartCount", 1), ("StartedAt", "different-generation")):
            with self.subTest(field=field):
                f = Fixture()
                owned = f.boundary().verify_owned(f.ids)
                c = f.containers[f.ids["app-db"]]
                (c["State"] if field == "StartedAt" else c)[field] = value
                with self.assertRaises(B.BoundaryRefused):
                    owned.source("app-db")

    def test_volume_identity_drift_refuses(self):
        for change in ({"Driver": "foreign"}, {"Options": {"device": "/foreign"}}, {"Labels": {}}, {"Mountpoint": "/bad/../path"}):
            with self.subTest(field=next(iter(change))):
                f = Fixture()
                f.volumes["fixed-old-identity-db"].update(change)
                with self.assertRaises(B.BoundaryRefused):
                    f.boundary().verify_owned(f.ids)

    def test_guard_loss_and_command_exception_are_closed_and_never_retry(self):
        marker = "SYNTHETIC_PRIVATE_COMMAND_ERROR"
        for which in ("lease", "source", "stopped"):
            with self.subTest(guard=which):
                f = Fixture()
                def guard():
                    if f.calls:
                        raise RuntimeError(marker)
                    return True
                with self.assertRaisesRegex(B.BoundaryRefused, "LIVE_GUARD") as caught:
                    f.boundary(**{which: guard}).verify_owned(f.ids)
                self.assertNotIn(marker, str(caught.exception))
                self.assertEqual(len(f.calls), 1)
        f = Fixture()
        f.before_command = lambda args: (_ for _ in ()).throw(RuntimeError(marker))
        with self.assertRaisesRegex(B.BoundaryRefused, "DOCKER_FAILED") as caught:
            f.boundary().verify_owned(f.ids)
        self.assertNotIn(marker, str(caught.exception))
        self.assertEqual(len(f.calls), 1)

    def test_release_checks_both_volumes_and_will_not_remove_the_owners(self):
        f = Fixture()
        with self.assertRaisesRegex(B.BoundaryRefused, "VOLUME_NOT_RELEASED"):
            f.boundary().verify_released()
        self.assertEqual(set(f.containers), set(f.ids.values()))
        f.containers.clear()
        f.peer({"Type": "bind", "Source": "/unrelated", "Destination": "/data", "RW": True})
        self.assertTrue(f.boundary().verify_released())

    def test_release_does_not_ignore_foreign_rw_alias_after_owner_removal(self):
        f = Fixture()
        f.containers.clear()
        f.peer({"Type": "bind", "Source": "/var/lib/docker/volumes", "Destination": "/all-data", "RW": True})
        with self.assertRaisesRegex(B.BoundaryRefused, "FOREIGN_DATA_MOUNT"):
            f.boundary().verify_released()

    def test_release_refuses_detached_execution_container_by_name_or_provenance(self):
        for role in B.ROLES:
            for match in ("name", "labels"):
                with self.subTest(role=role, match=match):
                    f = Fixture()
                    f.containers.clear()
                    peer = f.containers[f.peer()]
                    if match == "name":
                        peer["Name"] = "/" + f.runtime.container_name(role)
                    else:
                        peer["Config"]["Labels"] = {"io.ido.review11-maintenance": f.runtime.execution_id}
                    with self.assertRaisesRegex(B.BoundaryRefused, "OWNER_NOT_REMOVED"):
                        f.boundary().verify_released()

    def test_foreign_tmpfs_is_safe_but_unknown_mount_type_refuses(self):
        for mode in ("owned", "released"):
            with self.subTest(mode=mode):
                f = Fixture()
                if mode == "released":
                    f.containers.clear()
                identifier = f.peer({"Type": "tmpfs", "Source": "", "Destination": "/tmp", "RW": True})
                verify = lambda: f.boundary().verify_owned(f.ids) if mode == "owned" else f.boundary().verify_released()
                self.assertTrue(verify())
                f.containers[identifier]["Mounts"][0]["Type"] = "unknown-plugin"
                with self.assertRaisesRegex(B.BoundaryRefused, "UNKNOWN_MOUNT_TYPE"):
                    verify()

    def test_peer_set_changes_between_passes_refuse(self):
        f = Fixture()
        count = 0
        def change(args):
            nonlocal count
            if args == ["container", "ls", "-aq", "--no-trunc"]:
                count += 1
                if count == 2:
                    f.peer()
        f.before_command = change
        with self.assertRaisesRegex(B.BoundaryRefused, "PEER_SET_CHANGED"):
            f.boundary().verify_owned(f.ids)

    def test_actual_command_adapter_has_no_mutating_command_surface(self):
        # Bypass host constructor only to test the argv rejection before any I/O.
        reader = object.__new__(B.DockerReadOnly)
        for args in (["container", "stop", "a" * 64], ["container", "rm", "a" * 64],
                     ["volume", "rm", "fixed-old-app-db"], ["exec", "a" * 64, "sh"],
                     ["container", "create", "postgres"], ["--host", "tcp://foreign", "ps"]):
            with self.subTest(operation=args[0:2]):
                with self.assertRaisesRegex(B.BoundaryRefused, "READ_ONLY_COMMAND"):
                    reader(args)

    def test_pipe_is_bounded_during_read_and_stderr_never_captured(self):
        for raw, accepted in ((b"{}\n", True), (b"x" * 9, False)):
            with self.subTest(accepted=accepted):
                process = Mock()
                process.poll.return_value = 0 if accepted else None
                process.wait.return_value = 0
                selector = MagicMock()
                selector.__enter__.return_value = selector
                selector.select.return_value = [(None, None)]
                stream = bytearray(raw)
                reads = []
                def read(fd, count):
                    reads.append(count)
                    part = bytes(stream[:count])
                    del stream[:count]
                    return part
                with patch.object(B, "MAX_JSON", 8), patch.object(B.subprocess, "Popen", return_value=process) as spawn, \
                        patch.object(B.selectors, "DefaultSelector", return_value=selector), patch.object(B.os, "read", side_effect=read):
                    reader = object.__new__(B.DockerReadOnly)
                    if accepted:
                        self.assertEqual(reader(["container", "inspect", "a" * 64]), raw)
                    else:
                        with self.assertRaisesRegex(B.BoundaryRefused, "OUTPUT_BOUND"):
                            reader(["container", "inspect", "a" * 64])
                        process.kill.assert_called_once()
                    self.assertEqual(spawn.call_args.kwargs["stderr"], B.subprocess.DEVNULL)
                    self.assertTrue(all(count <= 9 for count in reads))
                    process.stdout.close.assert_called_once()

    def test_pipe_timeout_terminates_command_without_retry(self):
        process = Mock()
        process.poll.return_value = None
        process.wait.return_value = 0
        selector = MagicMock()
        selector.__enter__.return_value = selector
        selector.select.return_value = []
        with patch.object(B.subprocess, "Popen", return_value=process) as spawn, \
                patch.object(B.selectors, "DefaultSelector", return_value=selector):
            reader = object.__new__(B.DockerReadOnly)
            with self.assertRaisesRegex(B.BoundaryRefused, "DOCKER_FAILED"):
                reader(["container", "inspect", "a" * 64])
            spawn.assert_called_once()
            process.kill.assert_called_once()
            process.wait.assert_called_once_with(timeout=2)
            process.stdout.close.assert_called_once()

    def test_pipe_interrupt_closes_process_and_emits_only_closed_code(self):
        for error in (KeyboardInterrupt, SystemExit):
            with self.subTest(error=error.__name__):
                process = Mock()
                process.poll.return_value = None
                process.wait.return_value = 0
                selector = MagicMock()
                selector.__enter__.return_value = selector
                selector.select.return_value = [(None, None)]
                with patch.object(B.subprocess, "Popen", return_value=process) as spawn, \
                        patch.object(B.selectors, "DefaultSelector", return_value=selector), \
                        patch.object(B.os, "read", side_effect=error("PRIVATE_INTERRUPT_CONTENT")):
                    reader = object.__new__(B.DockerReadOnly)
                    with self.assertRaises(B.BoundaryRefused) as caught:
                        reader(["container", "inspect", "a" * 64])
                    self.assertEqual(str(caught.exception), "REVIEW11_DB_DOCKER_FAILED")
                    spawn.assert_called_once()
                    process.kill.assert_called_once()
                    process.wait.assert_called_once_with(timeout=2)
                    process.stdout.close.assert_called_once()


if __name__ == "__main__":
    result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(DatabaseContainmentTests))
    report = {"status": "passed" if result.wasSuccessful() else "failed", "testsRun": result.testsRun,
              "errors": len(result.errors), "failures": len(result.failures), "dockerCommandsExecuted": 0,
              "databaseWrites": 0, "liveContainmentVerified": False, "rolloutReady": False,
              "method": "real-validator-with-fake-Docker-command-responses",
              "sourcePins": {name: {"bytes": (HERE / name).stat().st_size,
                                    "sha256": B.sha((HERE / name).read_bytes())}
                             for name in ("review11-database-containment.py", Path(__file__).name)}}
    (HERE / "local-database-containment-validation.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    raise SystemExit(0 if result.wasSuccessful() else 1)
