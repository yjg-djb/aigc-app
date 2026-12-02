import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

if sys.platform != "linux":
    raise unittest.SkipTest("publisher intake uses Linux file ownership and locks")

import build_read_intake
import isolated_read_intake as intake


class IntakeTests(unittest.TestCase):
    def setUp(self):
        if os.geteuid() != 0:
            self.skipTest("requires a local Linux test process with root-owned fixture files")
        # execution_bundle.read rejects writable ancestor directories, including /tmp.
        self.area = Path(self.enterContext(tempfile.TemporaryDirectory(dir=Path.home())))
        self.enterContext(patch.object(intake.socket, "gethostname", return_value="ido-staging-app-01"))
        self.publisher, self.restore = self.area / "publisher", self.area / "restore"
        for directory in (self.publisher, self.restore):
            directory.mkdir(mode=0o700)
        self.accepted = self.area / "accepted.json"
        for name, value in (("PUBLISHER", self.publisher), ("RESTORE", self.restore), ("ACCEPTED", self.accepted)):
            self.enterContext(patch.object(intake, name, value))
        volumes = {}
        databases = {}
        self.live = []
        for index, role in enumerate(intake.ROLES):
            name = "ido-iso6296-" + intake.JOB.replace("-", "") + "-" + role
            cid = str(index + 1) * 64
            volumes[role] = {"name": name, "inode": 201 + index}
            databases[role] = {"container": cid, "startedAt": "start" + str(index)}
            mount = {"Type": "volume", "Name": name, "Destination": "/var/lib/postgresql/data"}
            self.live.append(dict(id=cid, job=intake.JOB, running=True, started=databases[role]["startedAt"],
                                  mounts=[mount]))
        request = dict(job=intake.JOB, source=intake.SOURCE, edge=intake.EDGE, volumes=volumes)
        state = dict(job=intake.JOB, edge=intake.EDGE, boot=Path("/proc/sys/kernel/random/boot_id").read_text().strip(),
                     volumes=volumes, containers={k: v["container"] for k, v in databases.items()})
        self.put(self.restore / "job.json", state)
        self.put(self.restore / "restored.json", dict(job=intake.JOB, source=intake.SOURCE,
                 status="signed-databases-restored", volumes=volumes, databases=databases))
        self.put(self.accepted, dict(operationId=intake.SOURCE, status="independent-recovery-accepted",
                                     deploymentReady=False), 0o400)
        raw = self.put(self.restore / "request.json", request)
        self.enterContext(patch.object(intake, "REQUEST_SHA", intake.E.sha(raw)))
        self.enterContext(patch.object(intake, "live_databases", return_value=self.live))

    @staticmethod
    def put(path, value, mode=0o600):
        raw = intake.E.canonical(value)
        path.write_bytes(raw)
        path.chmod(mode)
        return raw

    def test_retry_has_one_identical_pending_entry_and_no_grant(self):
        with self.assertRaises(FileNotFoundError):
            intake.registered_job()
        result = intake.register()
        self.assertEqual(result["status"], "pending-publisher-approval")
        self.assertEqual(result, intake.register())
        entry, = (self.publisher / "isolated-read-requests").iterdir()
        self.assertEqual(entry.name, intake.JOB + ".json")
        self.assertEqual(json.loads(entry.read_bytes()), intake.registered_job())
        self.assertFalse(result["deploymentReady"])

    def test_different_database_or_restart_refused(self):
        for field, value in (("id", "3" * 64), ("job", intake.SOURCE), ("started", "changed"), ("running", False)):
            with self.subTest(field=field), patch.dict(self.live[1], {field: value}):
                with self.assertRaisesRegex(ValueError, "DATABASE_CHANGED"):
                    intake.register()
        self.assertEqual(list(self.publisher.iterdir()), [])

    def test_replaced_volume_or_changed_parent_refused(self):
        with patch.dict(self.live[0]["mounts"][0], Name="different"):
            with self.assertRaisesRegex(ValueError, "DATABASE_CHANGED"):
                intake.register()
        self.accepted.unlink()
        self.put(self.accepted, {"operationId": "other"}, 0o400)
        with self.assertRaisesRegex(ValueError, "SOURCE_RECEIPT"):
            intake.register()

    def test_crash_before_publication_can_retry_without_partial_entry(self):
        with patch.object(intake.os, "rename", side_effect=InterruptedError):
            with self.assertRaises(InterruptedError):
                intake.register()
        self.assertFalse((self.publisher / "isolated-read-requests" / (intake.JOB + ".json")).exists())
        self.assertEqual(intake.register()["job"], intake.JOB)

    def test_changed_receipt_after_intake_and_conflicting_file(self):
        intake.register()
        with patch.dict(self.live[0], started="restarted"):
            with self.assertRaisesRegex(ValueError, "DATABASE_CHANGED"):
                intake.registered_job()
        entry = self.publisher / "isolated-read-requests" / (intake.JOB + ".json")
        entry.unlink()
        original = self.put(entry, {"job": "other"}, 0o400)
        with self.assertRaisesRegex(ValueError, "REQUEST_CONFLICT"):
            intake.register()
        self.assertEqual(entry.read_bytes(), original)

    def test_operator_package_only_dispatches_intake(self):
        path, digest = build_read_intake.build(self.area)
        self.assertEqual((path, digest), build_read_intake.build(self.area))
        self.assertEqual(intake.E.sha(path.read_bytes()), digest)
        with zipfile.ZipFile(path) as archive:
            self.assertEqual(set(archive.namelist()), {"__main__.py", "isolated_read_intake.py", "execution_bundle.py"})
            self.assertEqual(archive.read("isolated_read_intake.py"), Path(intake.__file__).read_bytes())
        result = subprocess.run([sys.executable, "-IB", str(path), "install"], capture_output=True, timeout=5)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b"register-isolated-read", result.stderr)

    def prepare_r3_requests(self):
        intake.register()
        area = self.publisher / "isolated-identity-requests"
        area.mkdir(mode=0o700)
        previous = self.area / "previous"
        previous.mkdir(mode=0o700)
        self.enterContext(patch.object(intake, "R3_PREDECESSOR_ROOT", previous))
        self.put(previous / "capsule.json", {"operationId":intake.R3_PREDECESSOR}, 0o400)
        stop = {"admissionClosed":True, "grantRevoked":True, "ownerUnitStopped":True}
        self.put(previous / "stop-result.json", stop, 0o400)
        pair = {"job":intake.JOB, "requestSha256":intake.R3_REQUEST, "databaseContainer":self.live[1]["id"],
                "clientContainer":"r3"}
        pair_file = area / ("r3-certificate-pair-" + intake.R3_REQUEST + ".json")
        self.put(pair_file, pair)
        self.enterContext(patch.object(intake, "R3_PAIR_SHA", intake.E.sha(pair_file.read_bytes())))
        request = dict(job=intake.JOB, databaseContainer=pair["databaseContainer"], containerName="r3",
                       recoveryAuthorized=False, source="r3.private", databaseRole="check", maximumWindowSeconds=600,
                       maximumCertificateSeconds=180)
        check_file = area / ("phone-r3-withdrawal-request-" + intake.R3_REQUEST + ".json")
        self.put(check_file, request)
        self.enterContext(patch.object(intake, "R3_WITHDRAWAL_REQUEST", intake.E.sha(check_file.read_bytes())))
        return area, previous, stop

    def test_r3_requests_do_not_reactivate_the_stopped_predecessor(self):
        area, previous, stop = self.prepare_r3_requests()
        before = set(area.iterdir())
        self.assertFalse(intake.controller_attachment(submit=False)["registered"])
        self.assertEqual(set(area.iterdir()), before)
        result = intake.controller_attachment(submit=True)
        self.assertTrue(result["registered"])
        self.assertEqual(result["request"]["status"], "awaiting-authenticated-publisher")
        self.assertFalse(result["request"]["databaseAccessGranted"] or result["request"]["formalRecoveryAuthorized"])
        self.assertEqual(result, intake.controller_attachment(submit=True))
        self.assertEqual(result, intake.controller_attachment(submit=False))
        self.assertEqual(len(set(area.iterdir()) - before), 1)
        with patch.dict(self.live[1], running=False), self.assertRaisesRegex(ValueError, "DATABASE_CHANGED"):
            intake.controller_attachment(submit=True)
        (previous / "stop-result.json").unlink()
        self.put(previous / "stop-result.json", dict(stop, grantRevoked=False), 0o400)
        with self.assertRaisesRegex(ValueError, "PREDECESSOR_NOT_CLOSED"):
            intake.controller_attachment(submit=True)

    def test_r3_publication_survives_process_exit(self):
        area, _, _ = self.prepare_r3_requests()
        publish = intake.publish_receipt
        before = set(area.iterdir())

        def publish_then_exit(fd, temporary, destination):
            publish(fd, temporary, destination)
            os._exit(73)

        pid = os.fork()
        if pid == 0:
            try:
                with patch.object(intake, "publish_receipt", side_effect=publish_then_exit):
                    intake.controller_attachment(submit=True)
            finally:
                os._exit(1)
        _, status = os.waitpid(pid, 0)
        self.assertEqual(os.waitstatus_to_exitcode(status), 73)
        receipt, = set(area.iterdir()) - before
        self.assertEqual(receipt.stat().st_nlink, 1)
        result = intake.controller_attachment(submit=False)
        self.assertTrue(result["registered"])
        self.assertEqual(intake.controller_attachment(submit=True), result)

    def test_r3_conflicting_destination_is_preserved(self):
        area, _, _ = self.prepare_r3_requests()
        publish = intake.publish_receipt
        original = b"another record"

        def conflict_before_publish(fd, temporary, destination):
            (area / destination).write_bytes(original)
            (area / destination).chmod(0o400)
            publish(fd, temporary, destination)

        before = set(area.iterdir())
        with patch.object(intake, "publish_receipt", side_effect=conflict_before_publish):
            with self.assertRaises(FileExistsError):
                intake.controller_attachment(submit=True)
        conflict, = set(area.iterdir()) - before
        with self.assertRaisesRegex(ValueError, "R3_ATTACHMENT_CONFLICT"):
            intake.controller_attachment(submit=True)
        self.assertEqual(conflict.read_bytes(), original)

    def test_r3_after_issuance_only_an_existing_receipt_can_be_read(self):
        area, _, _ = self.prepare_r3_requests()
        issued = area / ("r3-certificate-issued-" + intake.R3_REQUEST + ".json")
        self.put(issued, {})
        for submit in (True, False):
            with self.assertRaisesRegex(ValueError, "R3_ISSUANCE_ALREADY_EXISTS"):
                intake.controller_attachment(submit=submit)
        issued.unlink()
        registered = intake.controller_attachment(submit=True)
        self.put(issued, {})
        for submit in (True, False):
            self.assertEqual(intake.controller_attachment(submit=submit), registered)

    def test_resume_requires_existing_registration_and_rechecks_live_bindings(self):
        with self.assertRaises(FileNotFoundError):
            intake.resume()
        self.assertEqual(list(self.publisher.iterdir()), [])
        registered = intake.register()
        directory = self.restore / "gateway"
        (directory / "tls").mkdir(parents=True)
        ca = "-----BEGIN CERTIFICATE-----\nAQID\n-----END CERTIFICATE-----\n"
        (directory / "tls" / "ca.pem").write_text(ca)
        gateway = dict(running=True, name="/" + intake.EDGE_NAME, job=intake.JOB, id="e"*64,
                       image=intake.EDGE_IMAGE, ports={"8443/tcp": [{"HostIp": "127.0.0.1", "HostPort": "60831"}]})
        self.put(directory / "verified.json", dict(status="isolated-edge-verified", job=intake.JOB, port=60831,
                 authoritySha256=intake.E.sha(bytes([1, 2, 3])), container=gateway["id"]))
        self.enterContext(patch.object(intake, "live_gateway", return_value=gateway))
        self.enterContext(patch.object(intake, "check_candidate_release"))
        first = intake.resume()
        self.assertEqual(intake.resume(), first)
        self.assertEqual(first["registrationSha256"], registered["requestSha256"])
        scope, cid = intake.adopted_job()
        self.assertEqual((cid, scope["job"], scope["paths"]), (gateway["id"], intake.JOB, list(intake.SCOPE)))
        with patch.dict(gateway, id="a"*64), self.assertRaisesRegex(ValueError, "EDGE_RECEIPT_CHANGED"):
            intake.resume()
        with patch.dict(self.live[0], running=False), self.assertRaisesRegex(ValueError, "DATABASE_CHANGED"):
            intake.adopted_job()
        changed = self.publisher / "isolated-read-requests" / (intake.JOB + ".resume.json")
        changed.unlink()
        self.put(changed, {"job": intake.SOURCE}, 0o400)
        with self.assertRaisesRegex(ValueError, "RESUME_CONFLICT"):
            intake.resume()
