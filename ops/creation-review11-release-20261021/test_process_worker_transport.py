"""Synthetic Docker control and worker answers; subprocess tests use local Python only."""

import copy
import hashlib
import importlib.util
import json
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("transport", HERE / "process-worker-transport.py")
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)
P = subprocess.Popen
AGGREGATE = Path("/proof/process-components/compatibility-process-scan.py").read_bytes()


class Guard:
    def __init__(self):
        self.checked = 0

    def verify(self):
        self.checked += 1


class FakeDocker:
    def __init__(self):
        self.calls, self.created, self.removed = [], {}, []
        self.bad_create = self.bad_inspect = self.bad_cleanup = False
        self.bad_log_driver = False
        self.guard = Guard()
        self.ns = {
            "CONFIG": "/synthetic/no-config",
            "ENVIRONMENT": {"PATH": "/usr/bin"},
            "run": self.run,
            "no_config": lambda guard: guard.verify(),
        }

    def run(self, guard, args, *, data, timeout, limit):
        self.calls.append(args)
        assert guard is self.guard and data == b"" and timeout == 20 and limit <= 2048
        if args[0] == "create":
            if self.bad_create:
                return b"PRIVATE_UNCERTAIN_ID"
            identifier = format(len(self.created) + 1, "064x")
            label = args[args.index("--label") + 1].split("=", 1)[1]
            image = (
                M.NODE_IMAGE if "node" == args[args.index("--entrypoint") + 1] else M.PYTHON_IMAGE
            )
            self.created[identifier] = {
                "id": identifier,
                "image": image,
                "label": label,
                "status": "created",
                "logDriver": "none",
            }
            return (identifier + "\n").encode()
        if args[0] == "inspect":
            return M.canonical(
                self.created[args[-1]]
                | ({"label": "wrong"} if self.bad_inspect else {})
                | ({"logDriver": "json-file"} if self.bad_log_driver else {})
            )
        if args[0] == "rm":
            if self.bad_cleanup:
                raise RuntimeError("PRIVATE_CLEANUP_ERROR")
            self.removed.append(args[-1])
            return (args[-1] + "\n").encode()
        raise AssertionError("Unexpected Docker command")


def sources():
    # Pins here intentionally seal synthetic bootstrap bodies, not production artifacts.
    result = {name: b"# synthetic-public-file\n" for name in M.PYTHON_PATHS | M.NODE_PATHS}
    result[M.AGGREGATOR] = AGGREGATE
    return result


def pin(bundle):
    return {
        name: {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}
        for name, raw in bundle.items()
    }


def snapshot(aggregate):
    return {
        "format": "ido-review11-process-snapshot-v1",
        "tables": {name: {"rows": [], "totalRows": 0} for name in aggregate["TABLES"]},
    }


def result(transport, data):
    scanned = transport.aggregate["scan_process_records"](data, None, None, None, None)
    return scanned | {
        "workerFormat": "ido-review11-process-worker-v1",
        "pythonModuleProvenanceVerified": True,
        "nodeModuleProvenanceVerified": False,
        "rawZoneVerdictsDigestBound": True,
        "rawZoneVerdictCount": 0,
    }


class TransportTests(unittest.TestCase):
    def setUp(self):
        self.bundle = sources()
        self.patcher = patch.object(M, "SOURCE_PINS", pin(self.bundle))
        self.patcher.start()
        self.addCleanup(self.patcher.stop)
        self.docker = FakeDocker()
        self.worker = M.WorkerTransport(self.docker.ns, self.docker.guard, self.bundle)
        self.data = snapshot(self.worker.aggregate)

    def stub_start(self, ns, guard, identifier, raw):
        self.assertIs(ns, self.docker.ns)
        self.assertIs(guard, self.docker.guard)
        packet = json.loads(raw)
        create = next(
            args
            for args in self.docker.calls
            if args[0] == "create"
            and args[args.index("--label") + 1].endswith(self.docker.created[identifier]["label"])
        )
        mode = (
            "node"
            if self.docker.created[identifier]["image"] == M.NODE_IMAGE
            else ("extract-zones" if "if 'extract-zones'" in create[-1] else "scan")
        )
        self.assertEqual(set(packet["files"]), M.NODE_PATHS if mode == "node" else M.PYTHON_PATHS)
        if mode == "extract-zones":
            self.assertEqual(packet["payload"], {"snapshot": self.data})
            return M.canonical(
                {
                    "format": "ido-review11-private-zone-inputs-v1",
                    "snapshotSha256": self.worker.bounded(self.data)[1],
                    "zoneInputs": [],
                    "internalPipeOnly": True,
                    "rolloutReady": False,
                }
            )
        if mode == "node":
            self.assertEqual(packet["payload"], {"inputs": []})
            return M.canonical(
                {
                    "format": "ido-review11-zone-worker-v1",
                    "rawZoneVerdicts": [],
                    "oldApiModulesVerified": True,
                    "oldApiSourceCommit": M.API_SOURCE,
                    "rawRowsEmitted": False,
                    "rolloutReady": False,
                }
            )
        self.assertEqual(packet["payload"], {"snapshot": self.data, "rawZoneVerdicts": []})
        return M.canonical(result(self.worker, self.data))

    def test_three_phases_fixed_isolation_and_same_snapshot(self):
        original = copy.deepcopy(self.data)
        original_run = self.docker.ns["run"]
        with patch.object(M, "bounded_start", side_effect=self.stub_start):
            receipt = self.worker.classify(self.data)
        self.assertEqual(self.data, original)
        self.assertIs(self.docker.ns["run"], original_run)
        self.assertEqual(set(self.docker.created), set(self.docker.removed))
        self.assertEqual(len(self.docker.created), 3)
        self.assertEqual(len({row["label"] for row in self.docker.created.values()}), 3)
        for args in self.docker.calls:
            if args[0] == "create":
                for key, value in (
                    ("--network", "none"),
                    ("--cap-drop", "ALL"),
                    ("--security-opt", "no-new-privileges"),
                    ("--pids-limit", "32"),
                    ("--memory", "384m"),
                    ("--cpus", "1"),
                    ("--user", "1000:1000"),
                ):
                    self.assertEqual(args[args.index(key) + 1], value)
                self.assertIn("--read-only", args)
                self.assertEqual(args[args.index("--log-driver") + 1], "none")
                self.assertIn("--pull=never", args)
                self.assertFalse({"--env", "--mount", "--volume", "--publish"} & set(args))
                self.assertIn("size=16777216", args[args.index("--tmpfs") + 1])
        self.assertFalse(receipt["rolloutReady"])
        self.assertFalse(receipt["nodeModuleProvenanceVerified"])
        self.assertGreaterEqual(self.docker.guard.checked, 2)

    def test_unknown_create_never_inspects_starts_retries_or_removes(self):
        self.docker.bad_create = True
        with patch.object(M, "bounded_start") as start:
            with self.assertRaisesRegex(M.TransportRefused, "CREATE_RESULT"):
                self.worker.classify(self.data)
            start.assert_not_called()
        self.assertEqual([args[0] for args in self.docker.calls], ["create"])

    def test_wrong_label_never_starts_or_removes_unconfirmed_id(self):
        self.docker.bad_inspect = True
        with patch.object(M, "bounded_start") as start:
            with self.assertRaisesRegex(M.TransportRefused, "CONTAINER_BINDING"):
                self.worker.classify(self.data)
            start.assert_not_called()
        self.assertEqual(self.docker.removed, [])

    def test_default_logging_is_rejected_before_private_input(self):
        self.docker.bad_log_driver = True
        with patch.object(M, "bounded_start") as start:
            with self.assertRaisesRegex(M.TransportRefused, "CONTAINER_BINDING"):
                self.worker.classify(self.data)
            start.assert_not_called()
        self.assertEqual(self.docker.removed, [])
        self.assertIn(".HostConfig.LogConfig.Type", M.INSPECT)

    def test_owned_container_removed_on_worker_failure_without_raw_error(self):
        with patch.object(M, "bounded_start", side_effect=RuntimeError("PRIVATE_WORKER")):
            with self.assertRaisesRegex(M.TransportRefused, "COMMAND_FAILED") as caught:
                self.worker.classify(self.data)
        self.assertNotIn("PRIVATE", str(caught.exception))
        self.assertEqual(set(self.docker.created), set(self.docker.removed))

    def test_cleanup_failure_blocks_receipt(self):
        self.docker.bad_cleanup = True
        with patch.object(M, "bounded_start", side_effect=self.stub_start):
            with self.assertRaisesRegex(M.TransportRefused, "CLEANUP_UNCONFIRMED"):
                self.worker.classify(self.data)

    def test_source_pin_path_size_and_type_fail_before_docker(self):
        for bundle in (
            self.bundle | {"/tmp/evil": b"x"},
            self.bundle | {M.PYTHON_WORKER: b"evil"},
            {k: v for k, v in self.bundle.items() if k != M.NODE_WORKER},
        ):
            with self.assertRaises(M.TransportRefused):
                M.WorkerTransport(self.docker.ns, self.docker.guard, bundle)
        with patch.object(M, "SOURCE_PINS", None):
            with self.assertRaises(M.TransportRefused):
                M.WorkerTransport(self.docker.ns, self.docker.guard, self.bundle)
        self.assertEqual(self.docker.calls, [])

    def test_sources_are_held_and_pins_copied(self):
        self.bundle[M.PYTHON_WORKER] = b"evil"
        M.SOURCE_PINS[M.PYTHON_WORKER]["sha256"] = "0" * 64
        self.assertEqual(self.worker.sources[M.PYTHON_WORKER], b"# synthetic-public-file\n")
        self.assertNotEqual(self.worker.pins[M.PYTHON_WORKER]["sha256"], "0" * 64)

    def test_wrong_digest_and_node_source_or_flags_rejected(self):
        for position, field, value in (
            (0, "snapshotSha256", "0" * 64),
            (1, "oldApiSourceCommit", "0" * 40),
            (1, "oldApiModulesVerified", 1),
            (1, "rawRowsEmitted", True),
        ):
            self.docker = FakeDocker()
            self.worker = M.WorkerTransport(self.docker.ns, self.docker.guard, self.bundle)
            count = 0

            def changed(*args, position=position, field=field, value=value):
                nonlocal count
                output = json.loads(self.stub_start(*args))
                if count == position:
                    output[field] = value
                count += 1
                return M.canonical(output)

            with patch.object(M, "bounded_start", side_effect=changed):
                with self.assertRaises(M.TransportRefused):
                    self.worker.classify(self.data)
            self.assertEqual(set(self.docker.created), set(self.docker.removed))

    def test_scan_receipt_rejects_extra_raw_fields_bad_counts_and_true_flags(self):
        digest = self.worker.bounded(self.data)[1]
        for change in (
            {"raw": "PRIVATE"},
            {"rolloutReady": True},
            {"rowsClassified": True},
            {"nodeModuleProvenanceVerified": True},
            {"snapshotSha256": "0" * 64},
        ):
            receipt = result(self.worker, self.data) | change
            with self.assertRaises(M.TransportRefused):
                self.worker.validate_result(receipt, self.data, digest, 0)

    def test_snapshot_limits_and_guard_failure_before_create(self):
        with self.assertRaises(M.TransportRefused):
            self.worker.classify(["x" * 1024 * 1024] * 25)
        with patch.object(self.docker.guard, "verify", side_effect=RuntimeError("PRIVATE")):
            with self.assertRaisesRegex(M.TransportRefused, "REFUSED"):
                self.worker.classify(self.data)
        self.assertEqual(self.docker.calls, [])

    def test_full_payload_and_source_bundle_fit_packet_without_trimming(self):
        bundle = sources()
        names = sorted(set(bundle) - {M.AGGREGATOR})
        remaining = 1024 * 1024 - len(bundle[M.AGGREGATOR])
        size, extra = divmod(remaining, len(names))
        for index, name in enumerate(names):
            bundle[name] = b"#" * (size + int(index < extra))
        self.assertEqual(sum(map(len, bundle.values())), 1024 * 1024)
        with patch.object(M, "SOURCE_PINS", pin(bundle)):
            worker = M.WorkerTransport(self.docker.ns, self.docker.guard, bundle)
        payload = {"fixture": "x" * (24 * 1024 * 1024 - 14)}
        encoded = M.canonical(payload)
        self.assertEqual(len(encoded), 24 * 1024 * 1024)
        seen = []

        def start(_ns, _guard, _identifier, raw):
            self.assertGreater(len(raw), len(encoded))
            self.assertLessEqual(len(raw), M.MAX_INPUT)
            packet = json.loads(raw)
            self.assertEqual(packet["payload"], payload)
            self.assertEqual(set(packet["files"]), M.PYTHON_PATHS)
            seen.append(len(raw))
            return b"{}"

        with patch.object(M, "bounded_start", side_effect=start):
            self.assertEqual(worker.invoke("extract-zones", payload), {})
        self.assertEqual(len(seen), 1)
        self.assertEqual(set(self.docker.created), set(self.docker.removed))
        self.assertEqual((M.MAX_INPUT, M.MAX_OUTPUT), (32 * 1024 * 1024, 26 * 1024 * 1024))

    def test_bootstrap_byte_limits_match_transport_capacity(self):
        self.assertIn("read(33554433)", M.PYTHON_BOOTSTRAP)
        self.assertIn("len(raw)<=33554432", M.PYTHON_BOOTSTRAP)
        self.assertIn("len(raw)<=25165824", M.PYTHON_BOOTSTRAP)
        self.assertIn("size>33554432", M.NODE_BOOTSTRAP)
        self.assertIn("Buffer.byteLength(raw)>25165824", M.NODE_BOOTSTRAP)

    def test_python_bootstraps_compile_without_execution(self):
        pins = {key: self.worker.pins[key] for key in M.PYTHON_PATHS}
        for mode in ("extract-zones", "scan"):
            raw = M.PYTHON_BOOTSTRAP.replace("__PINS__", json.dumps(pins)).replace(
                "__MODE__", repr(mode)
            )
            compile(raw, "synthetic-bootstrap", "exec")

    def local_process(self, code, data=b"synthetic", max_output=None):
        created = []

        def spawn(args, **kwargs):
            self.assertEqual(args[-4:-1], ["start", "--attach", "--interactive"])
            self.assertEqual(kwargs["stderr"], subprocess.DEVNULL)
            process = P([sys.executable, "-I", "-B", "-c", code], **kwargs)
            created.append(process)
            return process

        with (
            patch.object(M.subprocess, "Popen", side_effect=spawn),
            patch.object(M, "MAX_OUTPUT", M.MAX_OUTPUT if max_output is None else max_output),
        ):
            try:
                return M.bounded_start(self.docker.ns, self.docker.guard, "1" * 64, data)
            finally:
                for process in created:
                    self.assertIsNotNone(process.poll())

    def test_bounded_pipe_uses_local_child_only_and_drops_stderr(self):
        raw = self.local_process(
            "import sys; x=sys.stdin.buffer.read(); sys.stderr.write('PRIVATE'); "
            "sys.stdout.buffer.write(x)"
        )
        self.assertEqual(raw, b"synthetic")

    def test_pipe_limits_and_nonzero_exit_close_own_process(self):
        with patch.object(M.subprocess, "Popen") as spawn:
            with self.assertRaisesRegex(M.TransportRefused, "INPUT_LIMIT"):
                M.bounded_start(
                    self.docker.ns, self.docker.guard, "1" * 64, b"x" * (M.MAX_INPUT + 1)
                )
            spawn.assert_not_called()
        with self.assertRaisesRegex(M.TransportRefused, "OUTPUT_LIMIT"):
            self.local_process(
                "import sys; sys.stdin.buffer.read(); sys.stdout.write('x'*1024)", max_output=128
            )
        with self.assertRaisesRegex(M.TransportRefused, "WORKER_FAILED"):
            self.local_process("import sys; sys.stdin.buffer.read(); sys.exit(2)")

    def test_pipe_timeout_is_closed_and_reaped(self):
        with patch.object(M.time, "monotonic", side_effect=[0, 61]):
            with self.assertRaisesRegex(M.TransportRefused, "TIMEOUT"):
                self.local_process("import time; time.sleep(2)")


if __name__ == "__main__":
    unittest.main()
