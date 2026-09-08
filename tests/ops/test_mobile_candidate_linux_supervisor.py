"""Startup I/O, health protocol and lifecycle fault contracts; no real Docker here."""
import copy
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import ssl
import socket
import subprocess
import sys
import tarfile
import time
import threading
import types
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("candidate_supervisor", ROOT / "ops/mobile-candidate/linux-supervisor.py")
SUP = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SUP)
START, HEALTH, D = SUP.START, SUP.HEALTH, SUP.DOCKER
ID, PIN = "a" * 32, "b" * 64


def archive(data=b"public", name="entry.mjs", kind=tarfile.REGTYPE, extra=False):
    result = io.BytesIO()
    with tarfile.open(fileobj=result, mode="w") as tar:
        item = tarfile.TarInfo(name); item.size = len(data) if kind == tarfile.REGTYPE else 0; item.type = kind
        if kind in (tarfile.SYMTYPE, tarfile.LNKTYPE): item.linkname = "/etc/shadow"
        tar.addfile(item, io.BytesIO(data) if item.size else None)
        if extra: tar.addfile(tarfile.TarInfo("extra"), io.BytesIO())
    return result.getvalue()


class StartupContracts(unittest.TestCase):
    def setUp(self):
        self.spec = {"name": "entry.mjs", "bytes": 6, "sha256": hashlib.sha256(b"public").hexdigest()}

    def test_exact_public_file_read_without_extraction(self):
        with mock.patch.object(tarfile.TarFile, "extract", side_effect=AssertionError("filesystem extraction")):
            self.assertEqual(START.verify_copied_file(archive(), "/entry.mjs", self.spec)["sha256"], self.spec["sha256"])

    def test_links_directories_extra_members_and_traversal_refused(self):
        for raw in (archive(kind=tarfile.SYMTYPE), archive(kind=tarfile.LNKTYPE), archive(kind=tarfile.DIRTYPE),
                    archive(extra=True), archive(name="../entry.mjs"), archive(name="/entry.mjs")):
            with self.subTest(raw=hashlib.sha256(raw).hexdigest()), self.assertRaises(START.StartError):
                START.verify_copied_file(raw, "/entry.mjs", self.spec)

    def test_wrong_size_digest_and_archive_limit(self):
        for raw in (archive(data=b"wrong!"), archive(data=b"short"), b"broken", b"x" * 65537):
            with self.subTest(bytes=len(raw)), self.assertRaises(START.StartError): START.verify_copied_file(raw, "/entry.mjs", self.spec)

    def test_private_frame_role_shape_binding_and_duplicate_fields(self):
        for role in ("api", "app-db", "identity-db"):
            START.validate_frame(bytearray(b"a" * 64 + b"\n"), role, ID)
        START.validate_frame(bytearray((b"a" * 64 + b"\n") * 3), "identity", ID)
        for raw, role in ((b"a" * 64, "api"), ((b"a" * 64 + b"\n") * 2, "api"), (b"A" * 64 + b"\n", "api"),
                          (b"a" * 64 + b"\n", "identity"), (b"a" * 64 + b"\n", "other")):
            with self.subTest(role=role, length=len(raw)), self.assertRaises(START.StartError): START.validate_frame(bytearray(raw), role, ID)
        value = {"id": ID, "origin": "https://staging.fcztcx.com", "key": "synthetic", "certificate": "synthetic"}
        START.validate_frame(bytearray(json.dumps(value).encode()), "edge", ID)
        for bad in ({**value, "id": "c" * 32}, {**value, "origin": "https://other.invalid"}, {**value, "extra": True}):
            with self.assertRaises(START.StartError): START.validate_frame(bytearray(json.dumps(bad).encode()), "edge", ID)
        with self.assertRaises(START.StartError): START.validate_frame(bytearray(b'{"id":"x","id":"y"}'), "edge", ID)

    def test_only_reviewed_readonly_public_mounts_are_copied(self):
        command = mock.Mock(return_value=archive())
        container = {"Id": "c" * 64}; service = {"volumes": [{"type": "bind", "source": "/release/entry.mjs", "target": "/entry.mjs", "read_only": True}]}
        START.inspect_public_mounts(command, container, service, [self.spec])
        command.assert_called_once_with(["container", "cp", "c" * 64 + ":/entry.mjs", "-"])
        service["volumes"][0]["source"] = "/release/unapproved"
        command.reset_mock()
        with self.assertRaises(START.StartError): START.inspect_public_mounts(command, container, service, [self.spec])
        command.assert_not_called()


@unittest.skipUnless(sys.platform == "linux", "Linux pipe selector and process group checks")
class LinuxAttachmentContracts(unittest.TestCase):
    def attachment(self, code):
        original = subprocess.Popen
        def spawn(args, **kwargs):
            self.assertEqual(args[0], "/usr/bin/docker")
            self.assertEqual(args[3:9], ["--host", "unix:///var/run/docker.sock", "container", "start", "--attach", "--interactive"])
            self.assertEqual(kwargs["env"], D.ENVIRONMENT)
            self.assertEqual(kwargs["stdout"], subprocess.DEVNULL); self.assertEqual(kwargs["stderr"], subprocess.DEVNULL)
            self.config = args[2]
            return original([sys.executable, "-I", "-B", "-c", code], **kwargs)
        with mock.patch.object(START.subprocess, "Popen", side_effect=spawn): return START.Attachment("c" * 64)

    def test_one_use_exact_input_eof_and_buffer_erasure(self):
        attached = self.attachment("import sys;data=sys.stdin.buffer.read();sys.exit(0 if data==b'a'*64+b'\\n' else 17)")
        frame = bytearray(b"a" * 64 + b"\n")
        try:
            attached.send(frame, "api", ID)
            self.assertEqual(frame, b"\0" * 65)
            self.assertEqual(attached._process.wait(timeout=2), 0)
            with self.assertRaisesRegex(START.StartError, "ALREADY_USED"): attached.send(bytearray(b"a" * 64 + b"\n"), "api", ID)
        finally: attached.close(); attached.close()
        self.assertFalse(Path(self.config).exists())

    def test_invalid_frame_is_erased_without_writing(self):
        attached = self.attachment("import time;time.sleep(30)")
        frame = bytearray(b"invalid-secret")
        try:
            with self.assertRaises(START.StartError): attached.send(frame, "api", ID)
            self.assertEqual(frame, b"\0" * len(frame))
            self.assertFalse(attached._sent)
        finally: attached.close()

    def test_slow_pipe_times_out_and_erases_frame(self):
        attached = self.attachment("import time;time.sleep(30)")
        import fcntl
        fcntl.fcntl(attached._process.stdin.fileno(), fcntl.F_SETPIPE_SZ, 4096)
        frame = bytearray(json.dumps({"id": ID, "origin": "https://staging.fcztcx.com", "key": "x" * 30000, "certificate": "x"}).encode())
        start = time.monotonic()
        try:
            with self.assertRaisesRegex(START.StartError, "INPUT_TIMEOUT"): attached.send(frame, "edge", ID, timeout=.15)
            self.assertEqual(set(frame), {0})
        finally: attached.close()
        self.assertLess(time.monotonic() - start, 3)

    def test_exited_receiver_refused_and_no_child_output_reported(self):
        attached = self.attachment("import sys;sys.stderr.write('PRIVATE_SENTINEL');sys.exit(2)")
        attached._process.wait(timeout=2); frame = bytearray(b"a" * 64 + b"\n")
        try:
            with self.assertRaises(START.StartError) as raised: attached.send(frame, "api", ID)
            self.assertNotIn("PRIVATE", str(raised.exception)); self.assertEqual(set(frame), {0})
        finally: attached.close()


class ProtocolConnection:
    def __init__(self, wire): self.wire = wire; self.closed = False; self.request = None
    def settimeout(self, value): assert 0 < value <= 5
    def getpeercert(self, binary_form=False): return b"fixture-certificate"
    def makefile(self, mode, buffering): assert mode == "rb" and buffering == 0; return io.BytesIO(self.wire)
    def sendall(self, raw): self.request = raw
    def close(self): self.closed = True


class HealthContracts(unittest.TestCase):
    def setUp(self):
        self.context = mock.Mock()
        material = types.SimpleNamespace(client_context=lambda: self.context,
            report={"leafSha256": hashlib.sha256(b"fixture-certificate").hexdigest(), "authoritySha256": PIN})
        self.health = HEALTH.EdgeHealth(ID, material)

    def request(self, wire, operation=None):
        connection = ProtocolConnection(wire); self.context.wrap_socket.return_value = connection
        with mock.patch.object(HEALTH.socket, "create_connection") as connect:
            try:
                value = (operation or (lambda: self.health.request("health")))()
                connect.assert_called_once_with(("127.0.0.1", 18443), timeout=3)
                self.context.wrap_socket.assert_called_with(connect.return_value, server_hostname=HEALTH.HOST)
                self.assertIn(b"Host: staging.fcztcx.com\r\n", connection.request)
                return value
            finally: self.assertTrue(connection.closed)

    def wire(self, body=b'{}', status=200, headers=None):
        values = headers if headers is not None else ["Content-Type: application/json", "X-Request-Id: request-1234", "Content-Length: " + str(len(body))]
        return (f"HTTP/1.1 {status} Test\r\n" + "\r\n".join(values) + "\r\n\r\n").encode() + body

    def test_fixed_loopback_authority_and_json_evidence(self):
        self.assertEqual(self.request(self.wire(b'{"ok":true}'), lambda: self.health.json_probe("health")), {"ok": True})

    def test_chunked_body_supported(self):
        raw = self.wire(b'2\r\n{}\r\n0\r\n\r\n', headers=["Content-Type: application/json", "X-Request-Id: request-1234", "Transfer-Encoding: chunked"])
        self.assertEqual(self.request(raw, lambda: self.health.json_probe("health")), {})

    def test_slow_socket_trickle_cannot_extend_total_read_deadline(self):
        for operation in ("read", "readline"):
            with self.subTest(operation=operation):
                receiver, sender = socket.socketpair()
                stopped = threading.Event()
                def trickle():
                    try:
                        while not stopped.wait(.03):
                            sender.sendall(b"x")
                    except OSError:
                        pass  # The test closes its own socket after the deadline.
                writer = threading.Thread(target=trickle, daemon=True)
                writer.start()
                stream = receiver.makefile("rb", buffering=0)
                start = time.monotonic()
                reader = HEALTH.BoundedReader(stream, receiver, start + .15)
                try:
                    with self.assertRaises(TimeoutError): getattr(reader, operation)(100)
                    self.assertLess(time.monotonic() - start, .8)
                finally:
                    stopped.set(); sender.close(); stream.close(); receiver.close(); writer.join(timeout=1)
                self.assertFalse(writer.is_alive())

    def test_header_body_and_ambiguous_framing_rejected(self):
        for headers in (["Content-Length: 65537"], ["Content-Length: 1", "Content-Length: 1"],
                        ["Content-Length: 1", "Transfer-Encoding: chunked"], ["Content-Length: -1"],
                        ["X-Large: " + "x" * 8193], ["X-H" + str(i) + ": " + "x" * 400 for i in range(50)]):
            with self.subTest(headers=len(headers)), self.assertRaises(HEALTH.HealthError): self.request(self.wire(headers=headers))
        raw = self.wire(b"x" * 65537, headers=["Connection: close"])
        with self.assertRaisesRegex(HEALTH.HealthError, "BODY_LIMIT"): self.request(raw)

    def test_redirect_wrong_content_type_missing_evidence_and_json_rejected(self):
        cases = [self.wire(status=302), self.wire(headers=["Content-Length: 2"]), self.wire(b'{"x":1,"x":2}'), self.wire(b'invalid')]
        for raw in cases:
            with self.subTest(raw=len(raw)), self.assertRaises(HEALTH.HealthError): self.request(raw, lambda: self.health.json_probe("health"))

    def test_only_startup_502_503_are_pending(self):
        for status in (502, 503):
            with self.subTest(status=status), self.assertRaises(HEALTH.Pending): self.request(self.wire(status=status), lambda: self.health.json_probe("health"))
        with self.assertRaises(HEALTH.HealthError): self.request(self.wire(status=401), lambda: self.health.json_probe("health"))

    def test_wrong_leaf_and_certificate_failure_are_fatal(self):
        self.health.leaf = "f" * 64
        with self.assertRaisesRegex(HEALTH.HealthError, "LEAF_CHANGED"): self.request(self.wire())
        self.context.wrap_socket.side_effect = ssl.SSLCertVerificationError("untrusted private details")
        with mock.patch.object(HEALTH.socket, "create_connection"), self.assertRaisesRegex(HEALTH.HealthError, "^HEALTH_TLS_VERIFICATION_FAILED$"):
            self.health.request("health")

    def test_unknown_probe_never_connects(self):
        with mock.patch.object(HEALTH.socket, "create_connection") as connect:
            with self.assertRaises(HEALTH.HealthError): self.health.request("https://other.invalid")
            connect.assert_not_called()

    def baseline(self):
        return {"health": {"ok": True, "runtimeMode": "staging", "apiContractVersion": HEALTH.API_CONTRACT,
            "configured": {"postgres": True, "identity": True}, "paymentConfigured": False, "refundConfigured": False,
            "aiRealUserTrafficAllowed": False, "releaseSha": self.health.release, "expectedSchemaVersion": self.health.schema},
            "readiness": {"ok": True, "status": "ready", "schemaCompatible": True, "releaseSha": self.health.release,
                "expectedSchemaVersion": self.health.schema, "databaseSchemaVersion": self.health.schema}}

    def test_api_exact_release_schema_and_closed_traffic(self):
        baseline = self.baseline()
        with mock.patch.object(self.health, "json_probe", side_effect=lambda name: baseline[name]):
            self.assertEqual(self.health.check_api()["schema"], self.health.schema)
        for area, field, bad in (("health", "paymentConfigured", True), ("health", "refundConfigured", None),
                ("health", "aiRealUserTrafficAllowed", True), ("health", "releaseSha", "c" * 40),
                ("health", "apiContractVersion", "old"), ("readiness", "databaseSchemaVersion", "old"),
                ("readiness", "schemaCompatible", 1), ("readiness", "status", "starting")):
            value = copy.deepcopy(baseline); value[area][field] = bad
            with self.subTest(field=field), mock.patch.object(self.health, "json_probe", side_effect=lambda name: value[name]), self.assertRaises(HEALTH.HealthError): self.health.check_api()

    def test_identity_authority_and_pkce(self):
        issuer = self.health.issuer
        baseline = {"issuer": issuer, "authorization_endpoint": issuer + "/protocol/openid-connect/auth",
            "token_endpoint": issuer + "/protocol/openid-connect/token", "jwks_uri": issuer + "/protocol/openid-connect/certs",
            "code_challenge_methods_supported": ["S256"]}
        with mock.patch.object(self.health, "json_probe", return_value=baseline): self.health.check_identity()
        for field in baseline:
            value = {**baseline, field: [] if field == "code_challenge_methods_supported" else "https://other.invalid"}
            with self.subTest(field=field), mock.patch.object(self.health, "json_probe", return_value=value), self.assertRaises(HEALTH.HealthError): self.health.check_identity()
        with mock.patch.object(self.health, "json_probe", return_value={**baseline, "code_challenge_methods_supported": "S256"}), self.assertRaises(HEALTH.HealthError):
            self.health.check_identity()


class FaultEngine:
    """Scripted Docker outcomes solely for lifecycle failure/cleanup tests."""
    def __init__(self, data):
        self.data = copy.deepcopy(data); self.calls = []; self.fail_role = None; self.uncertain_create = False
        self.containers = {row["Id"]: row for row in self.data["containers"].values()}
        self.networks = {row["Id"]: row for row in self.data["networks"].values()}
        self.volumes = {row["Name"]: row for row in self.data["volumes"].values()}
        for row in self.containers.values():
            row["State"]["Running"] = True
            for name in row["NetworkSettings"]["Networks"]:
                network = next(item for item in self.networks.values() if item["Name"] == name)
                network.setdefault("Containers", {})[row["Id"]] = {"Name": row["Name"][1:]}

    def __call__(self, args, timeout=30):
        self.calls.append(args)
        kind, action = args[:2]
        if action == "inspect":
            if kind == "image": value = next(row for row in self.data["images"].values() if row["Id"] == args[2])
            else: value = getattr(self, kind + "s")[args[2]]
            return json.dumps([value]).encode()
        if action == "ls":
            key = "Names" if kind == "container" else "Name"
            return b"\n".join(json.dumps({key: row["Name"].lstrip("/")}).encode() for row in getattr(self, kind + "s").values())
        if action == "create" and self.uncertain_create: raise D.DockerError("DOCKER_COMMAND_TIMEOUT")
        if kind == "container" and action == "stop":
            row = self.containers[args[-1]]; role = row["Config"]["Labels"]["io.ido.mobile-candidate-role"]
            if role == self.fail_role: raise D.DockerError("DOCKER_COMMAND_FAILED")
            row["State"].update(Running=False, ExitCode=0)
            return (args[-1] + "\n").encode()
        if action == "rm" and kind in ("container", "network"):
            del getattr(self, kind + "s")[args[2]]
            if kind == "container":
                for network in self.networks.values(): network["Containers"].pop(args[2], None)
            return (args[2] + "\n").encode()
        raise AssertionError("unexpected scripted action")


class LifecycleFaultContracts(unittest.TestCase):
    def setUp(self):
        self.data = json.loads((ROOT / "tests/fixtures/mobile-candidate-docker-inspect.json").read_text())
        self.plan = D.RUNTIME.build_runtime_plan(ID, "172.19.0.4", PIN)
        self.engine = FaultEngine(self.data)
        self.credentials = types.SimpleNamespace(execution_id=ID, close=mock.Mock())
        self.tls = types.SimpleNamespace(execution_id=ID, report={"authoritySha256": PIN}, close=mock.Mock())
        self.release = types.SimpleNamespace(execution_id=ID, report={"files": self.plan["releaseFiles"]}, recheck=mock.Mock(), close=mock.Mock())
        self.session = SUP.Session(ID, PIN, self.credentials, self.tls, self.release, command=self.engine, health=mock.Mock())

    def owned(self):
        self.session.containers = copy.deepcopy(self.data["containers"])
        self.session.networks = copy.deepcopy(self.data["networks"])
        self.session.volumes = copy.deepcopy(self.data["volumes"])
        self.session._pending_containers = {row["Id"]: row["Name"][1:] for row in self.data["containers"].values()}
        self.session._pending_networks = {row["Id"]: row["Name"] for row in self.data["networks"].values()}

    def test_start_waits_for_container_identity_then_still_rejects_foreign_members(self):
        for foreign in (False, True):
            ready = False
            created = copy.deepcopy(self.data["containers"]["edge"])
            created["State"]["Status"] = "created"
            live = copy.deepcopy(self.data["edgeRunning"])
            networks = copy.deepcopy(self.data["liveNetworks"])
            if foreign:
                networks["edge"]["Containers"]["f" * 64] = {"Name": "foreign"}
            self.session.containers = {"edge": created}
            self.session.networks = {role: self.data["networks"][role] for role in ("edge", "backend")}
            self.session.images = {"edge": self.data["images"]["edge"]}
            self.session.attachments = {"edge": mock.Mock(poll=mock.Mock(return_value=None))}
            self.session._deadline = time.monotonic() + 2
            probe = mock.Mock(return_value=True)
            def inspect(kind, identifier):
                if kind == "container": return live if ready else created
                self.assertTrue(ready, "provisional start must not be adopted as network membership")
                return next(item for item in networks.values() if item["Id"] == identifier)
            def tick(_delay):
                nonlocal ready
                probe.assert_not_called()
                ready = True
            with self.subTest(foreign=foreign), mock.patch.object(self.session.client, "_inspect", side_effect=inspect), mock.patch.object(SUP.time, "sleep", side_effect=tick):
                if foreign:
                    with self.assertRaisesRegex(D.DockerError, "DOCKER_FOREIGN_NETWORK_MEMBER"):
                        self.session._wait("edge", probe, 1)
                    probe.assert_not_called()
                else:
                    self.session._wait("edge", probe, 1)
                    probe.assert_called_once()

    def test_stop_is_ingress_first_and_never_deletes_volumes(self):
        self.owned(); report = self.session.stop()
        self.assertTrue(report["stopConfirmed"])
        self.assertEqual([row["role"] for row in report["events"] if row["event"] == "container-stopped"], list(SUP.STOP_ORDER))
        self.assertFalse(self.engine.containers); self.assertFalse(self.engine.networks); self.assertEqual(len(self.engine.volumes), 2)
        self.assertFalse(any(args[:2] == ["volume", "rm"] for args in self.engine.calls))

    def test_stop_failure_is_reported_and_remaining_roles_are_stopped(self):
        self.owned(); self.engine.fail_role = "api"
        report = self.session.stop(); self.assertFalse(report["stopConfirmed"])
        self.assertEqual(len(self.engine.containers), 1)
        self.assertEqual(next(iter(self.engine.containers.values()))["Config"]["Labels"]["io.ido.mobile-candidate-role"], "api")
        self.engine.fail_role = None
        self.assertTrue(self.session.stop()["stopConfirmed"])

    def test_foreign_identity_is_not_stopped_or_deleted(self):
        self.owned(); edge = self.data["containers"]["edge"]["Id"]
        self.engine.containers[edge]["Config"]["Labels"]["io.ido.mobile-candidate-deployment"] = "f" * 32
        self.assertFalse(self.session.stop()["stopConfirmed"])
        self.assertFalse(any(args[0] == "container" and args[1] in ("stop", "rm") and args[-1] == edge for args in self.engine.calls))

    def test_existing_container_preflight_failure_has_no_mutation(self):
        with self.assertRaises(SUP.SupervisorError): self.session.start()
        self.assertEqual(len(self.engine.containers), 5)
        self.assertFalse(any(args[1] in ("create", "stop", "rm") for args in self.engine.calls))

    def test_uncertain_create_does_not_retry_or_claim_clean(self):
        self.engine.containers.clear(); self.engine.networks.clear(); self.engine.volumes.clear(); self.engine.uncertain_create = True
        with self.assertRaisesRegex(SUP.SupervisorError, "STOP_UNCONFIRMED"): self.session.start()
        self.assertTrue(self.session.report["creationOutcomeUnknown"])
        self.assertEqual(sum(args[1] == "create" for args in self.engine.calls), 1)
        self.assertFalse(self.session.report["stopConfirmed"])

    def test_malformed_successful_create_acknowledgement_stays_unknown(self):
        cases = (["container", "create", "--name", "candidate"], ["network", "create", "candidate"],
                 ["volume", "create", "candidate"])
        for args in cases:
            with self.subTest(kind=args[0]):
                self.session._unknown_creates = False
                with mock.patch.object(self.session, "_command", return_value=b"invalid acknowledgement") as command:
                    with self.assertRaises(D.DockerError): self.session._call(args)
                    command.assert_called_once()
                self.assertTrue(self.session.report["creationOutcomeUnknown"])
                self.assertFalse(self.session.stop()["stopConfirmed"])

    def test_health_failure_closes_owned_services_and_preserves_failure_code(self):
        self.owned(); self.session.state = "ready"
        with mock.patch.object(self.session, "_check", side_effect=HEALTH.HealthError("HEALTH_REAL_TRAFFIC_OPEN")):
            with self.assertRaisesRegex(SUP.SupervisorError, "HEALTH_FAILED"): self.session.check()
        self.assertEqual(self.session.state, "failed"); self.assertTrue(self.session.report["stopConfirmed"])
        self.assertIn({"event": "failure", "code": "HEALTH_REAL_TRAFFIC_OPEN"}, self.session.report["events"])

    def test_report_copy_and_untrusted_error_text(self):
        self.session.stop(); report = self.session.report; report["events"][-1]["errors"].append("forged")
        self.assertEqual(self.session.report["events"][-1]["errors"], [])
        self.session._record_failure(D.DockerError("private unexpected data"))
        self.assertEqual(self.session.report["events"][-1]["code"], "SUPERVISOR_UNEXPECTED_FAILURE")

    def test_input_binding_and_public_files_checked_before_any_command(self):
        self.tls.execution_id = "c" * 32
        with self.assertRaises(SUP.SupervisorError): SUP.Session(ID, PIN, self.credentials, self.tls, self.release, command=self.engine, health=mock.Mock())
        self.tls.execution_id = ID; self.release.report["files"][0]["sha256"] = "c" * 64
        with self.assertRaises(D.DockerError): SUP.Session(ID, PIN, self.credentials, self.tls, self.release, command=self.engine, health=mock.Mock())
        self.assertFalse(self.engine.calls)


if __name__ == "__main__":
    unittest.main()
