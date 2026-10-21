"""Actual sealed modules/public Git bundle; fake host, database and worker subprocess I/O.

PROCESS_ENTRY_SOURCE_FIXTURE supplies read-only exported Git blobs as commit/repo-path.
The explicit test tool marker reads only this package's current owned tool files.
This never executes main, Docker, SQL, the real classifiers, or a server operation.
"""

import base64
import contextlib
import io
import hashlib
import json
import os
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import patch

import test_database_observation as database
import test_process_database_observation as process

HERE = Path(__file__).resolve().parent
TOOL = "1" * 40


def load(raw, name, path):
    value = types.ModuleType(name)
    value.__file__ = str(path)
    exec(compile(raw, str(path), "exec"), value.__dict__)
    return value


def package():
    path = HERE / "prepare-process-observation.py"
    exporter = load(path.read_bytes(), "integration_exporter", path)
    fixture = Path(os.environ["PROCESS_ENTRY_SOURCE_FIXTURE"])

    def reader(commit, name):
        if commit == TOOL:
            if name not in {exporter.HERE + item for item in (*exporter.OWN, "compatibility-process-scan.py")}:
                raise AssertionError("unexpected current tool source")
            return (HERE / name.removeprefix(exporter.HERE)).read_bytes()
        return (fixture / commit / name).read_bytes()

    script, manifest, pack = exporter.assemble(TOOL, reader)
    if hashlib.sha256(script).hexdigest() != manifest["script"]["sha256"]:
        raise AssertionError("sealed hash mismatch")
    return script, pack


class FakeHost:
    def __init__(self, case):
        self.case = case
        self.created, self.removed, self.started, self.calls = {}, [], [], []

    def install(self, namespace):
        class Namespace:
            pass

        self.module = Namespace()
        self.module.__dict__ = namespace
        _, state, _, self.guard, self.database = database.fixture(self.module)
        self.resources = state["resources"]
        self.outer = database.result(self.module, namespace["EXPECTED"])
        self.outer["activity"] = dict.fromkeys(namespace["EXPECTED"]["activityKeys"], 0)
        self.namespace = namespace
        namespace["run"] = self.run
        return namespace

    def run(self, guard, args, data=b"", timeout=20, limit=131072):
        assert guard is self.guard and timeout == 20
        self.calls.append((args[0], limit))
        if args[0] == "exec":
            assert limit == 20 * 1024 * 1024
            assert data == self.namespace["sql_for"](self.namespace["EXPECTED"])
            assert data.count(b"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;") == 1
            query = sys.modules["review11_projection"]
            value = process.empty_projection(query)
            if self.case == "projection-refused":
                value.update(status="refused", reason="PROCESS_SERIALIZED_LIMIT", snapshot=None)
                value["limits"].update(serializedMaxRowBytes=1100000, serializedOversizedRows=1)
            return self.namespace["canonical"](
                {
                    "base": self.outer,
                    "process": value,
                }
            )
        assert data == b""
        if args[0] == "create":
            assert limit == 128 and "--pull=never" in args and "--read-only" in args
            assert args[args.index("--network") + 1] == "none"
            assert args[args.index("--log-driver") + 1] == "none"
            identifier = f"{len(self.created) + 1:064x}"
            index = args.index("--entrypoint")
            node = args[index + 1] == "node"
            mode = (
                "node"
                if node
                else "extract-zones"
                if "if 'extract-zones'==" in args[-1]
                else "scan"
            )
            self.created[identifier] = {
                "id": identifier,
                "image": args[index + 2],
                "label": args[args.index("--label") + 1].split("=", 1)[1],
                "status": "created",
                "logDriver": "none",
                "mode": mode,
            }
            return (identifier + "\n").encode()
        if args[0] == "inspect":
            if args[-1] in self.created:
                assert limit == 2048
                value = {k: v for k, v in self.created[args[-1]].items() if k != "mode"}
                return self.namespace["canonical"](value)
            assert limit == 131072
            kind = args[2]
            assert args[-1] in self.resources[kind].values()
            return self.namespace["canonical"](self.database.values[kind])
        if args[0] == "rm":
            assert limit == 128 and args[1] == "--force" and args[2] in self.created
            self.removed.append(args[2])
            return b"unconfirmed\n" if self.case == "cleanup" else (args[2] + "\n").encode()
        raise AssertionError("unexpected command")

    def bounded_start(self, namespace, guard, identifier, packet):
        assert namespace is self.namespace and guard is self.guard
        transport = sys.modules["review11_transport"]
        value = json.loads(packet)
        mode = self.created[identifier]["mode"]
        self.started.append(mode)
        names = transport.NODE_PATHS if mode == "node" else transport.PYTHON_PATHS
        assert set(value) == {"files", "payload"} and set(value["files"]) == names
        for path, encoded in value["files"].items():
            raw = base64.b64decode(encoded, validate=True)
            assert transport.SOURCE_PINS[path] == {
                "bytes": len(raw),
                "sha256": hashlib.sha256(raw).hexdigest(),
            }
        payload = value["payload"]
        if mode == "extract-zones":
            digest = hashlib.sha256(namespace["canonical"](payload["snapshot"])).hexdigest()
            result = {
                "format": "ido-review11-private-zone-inputs-v1",
                "snapshotSha256": digest,
                "zoneInputs": [],
                "internalPipeOnly": True,
                "rolloutReady": False,
            }
        elif mode == "node":
            result = {
                "format": "ido-review11-zone-worker-v1",
                "rawZoneVerdicts": [],
                "oldApiModulesVerified": self.case != "node-proof",
                "rawRowsEmitted": False,
                "oldApiSourceCommit": transport.API_SOURCE,
                "rolloutReady": False,
            }
        else:
            result = process.worker_report(payload["snapshot"], guard)
        return namespace["canonical"](result)


class EntryIntegrationTests(unittest.TestCase):
    def configured(self, case="success"):
        raw, pack = package()
        self.assertEqual(len(pack["files"]), 18)
        self.assertEqual(len(pack["workerPaths"]), 13)
        entry = load(raw, "integration_sealed_entry", HERE / "sealed-fixture.py")
        host = FakeHost(case)
        original_module = entry.module

        def module(source, name):
            value = original_module(source, name)
            if name == "review11_gates":
                original_load = value.load_base
                value.load_base = lambda held: host.install(original_load(held))
            elif name == "review11_transport":
                value.bounded_start = host.bounded_start
            return value

        entry.module = module
        namespace = entry.configure(pack)
        transport = sys.modules["review11_transport"]
        self.assertEqual(set(transport.SOURCE_PINS), transport.PYTHON_PATHS | transport.NODE_PATHS)
        self.assertEqual(len(transport.SOURCE_PINS), 13)
        self.assertLess(len(namespace["sql_for"](namespace["EXPECTED"])), 32768)
        return namespace, host

    def test_real_sealed_entry_collector_transport_success_with_fake_io(self):
        namespace, host = self.configured()
        result = namespace["collect"](
            host.guard, namespace["Docker"](host.guard), namespace["EXPECTED"]
        )
        self.assertEqual(host.started, ["extract-zones", "node", "scan"])
        self.assertEqual(set(host.removed), set(host.created))
        self.assertEqual(len(host.created), 3)
        self.assertEqual(sum(name == "exec" for name, _ in host.calls), 1)
        self.assertEqual(len(host.calls), 19)
        self.assertTrue(result["addedProcessRollbackCompatibleOnlyAtSnapshot"])
        self.assertTrue(result["processModuleSourcesVerified"])
        self.assertFalse(result["processScan"]["nodeModuleProvenanceVerified"])
        self.assertEqual(result["blockerCodes"], [])
        for name in (
            "rolloutReady",
            "formalPreflightPassed",
            "writerBarrierEstablished",
            "fullDatabaseIntegrityAudited",
            "rawDatabaseRowsEmitted",
        ):
            self.assertFalse(result[name])

    def test_refusal_main_keeps_exit_code_and_adds_only_safe_detail(self):
        namespace, host = self.configured("projection-refused")
        namespace["Snapshot"] = lambda: contextlib.nullcontext(host.guard)
        output = io.StringIO()
        with patch("sys.argv", ["check"]), patch("socket.gethostname", return_value="ido-staging-app-01"), contextlib.redirect_stdout(output):
            code = namespace["main"]()
        messages = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual(code, 1)
        self.assertEqual(len(messages), 2)
        self.assertEqual(messages[0]["code"], "REVIEW11_DATABASE_PROCESS_PROJECTION_REFUSED")
        self.assertEqual(messages[1]["limits"]["serializedOversizedRows"], 1)
        self.assertFalse(messages[1]["postQueryBindingsRechecked"])
        self.assertFalse(host.created or host.started)
        self.assertNotIn("snapshot", messages[1])
        # Reusing main cannot repeat stale detail if a prior host guard refuses.
        output = io.StringIO()
        with patch("sys.argv", ["check"]), patch("socket.gethostname", return_value="wrong-host"), contextlib.redirect_stdout(output):
            self.assertEqual(namespace["main"](), 1)
        self.assertEqual(len(output.getvalue().splitlines()), 1)

    def test_node_proof_failure_is_not_success_and_owned_containers_cleaned(self):
        namespace, host = self.configured("node-proof")
        with self.assertRaisesRegex(ValueError, "PROCESS_CLASSIFIER_FAILED"):
            namespace["collect"](host.guard, namespace["Docker"](host.guard), namespace["EXPECTED"])
        self.assertEqual(host.started, ["extract-zones", "node"])
        self.assertEqual(set(host.removed), set(host.created))

    def test_cleanup_uncertainty_is_not_success(self):
        namespace, host = self.configured("cleanup")
        with self.assertRaisesRegex(ValueError, "PROCESS_CLASSIFIER_FAILED"):
            namespace["collect"](host.guard, namespace["Docker"](host.guard), namespace["EXPECTED"])
        self.assertEqual(host.started, ["extract-zones"])
        self.assertEqual(len(host.removed), 1)


if __name__ == "__main__":
    unittest.main()
