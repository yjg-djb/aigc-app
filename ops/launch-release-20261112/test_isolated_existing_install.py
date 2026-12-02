import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

if sys.platform == "linux":
    import isolated_existing_install as install


@unittest.skipUnless(sys.platform == "linux" and os.geteuid() == 0, "uses a private Linux root-owned release directory")
class ExistingInstallTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory(dir=Path.home())))
        self.parts = (b"identity", b"database", b"host")
        files = tuple((name, len(raw), install.E.sha(raw)) for name, raw in zip(("i", "d", "h"), self.parts))
        pins = {name: dict(bytes=n, sha256=sha) for name,n,sha in files}
        self.enterContext(patch.multiple(install, ROOT=self.root, FILES=files, PINS=pins,
            SET=install.E.sha(install.E.canonical(pins)), LIMIT=65+sum(map(len, self.parts))))
        self.invocation = "a"*32
        self.binding = dict(job=install.JOB, database=install.DATABASE, invocation=self.invocation,
                            publisherPid=os.getpid(), artifacts=pins, releaseSha256="b"*64)
        self.state = install.Installation(lambda: self.binding.copy())
        self.dest = self.root / ("r3-release-" + install.SET)

    def packet(self):
        ticket = self.state.respond(b"inspect")["ticket"]
        return b"P" + ticket.encode() + b"".join(self.parts)

    def test_install_and_retry_read_all_members(self):
        data = self.packet()
        self.assertFalse(self.dest.exists())
        self.assertEqual(self.state.respond(data), self.state.respond(data))
        self.assertEqual(install.read_set(self.dest, 0), list(self.parts))
        self.assertEqual(json.loads((self.dest/"release.json").read_bytes())["database"], install.DATABASE)

    def test_wrong_expired_or_unreviewed_ticket_does_not_write(self):
        fake = b"P" + b"0"*64 + b"".join(self.parts)
        for data in (fake, self.packet()[:-1], fake):
            with self.assertRaises(ValueError):
                self.state.respond(data)
        data = self.packet()
        self.state.until = time.monotonic()-1
        with self.assertRaises(ValueError):
            self.state.respond(data)
        self.assertEqual(list(self.root.iterdir()), [])

    def test_changed_owner_or_damaged_bytes_abort_batch(self):
        data = self.packet()
        self.binding["capsuleSha256"] = "c"*64
        with self.assertRaises(ValueError):
            self.state.respond(data)
        data = self.packet()
        with self.assertRaises(ValueError):
            self.state.respond(data[:-1]+b"x")
        with patch.object(self.state, "authenticate", side_effect=[self.binding, {}]):
            with self.assertRaises(ValueError):
                self.state.respond(data)
        self.assertEqual(list(self.root.iterdir()), [])

    def test_conflicting_destination_preserved(self):
        self.dest.mkdir()
        token = self.dest / "unrelated"
        token.write_bytes(b"preserve")
        with self.assertRaises(ValueError):
            self.state.respond(self.packet())
        self.assertEqual(list(self.dest.iterdir()), [token])
        self.assertEqual(token.read_bytes(), b"preserve")

    def test_host_verifies_owner_before_reading_inbox(self):
        with patch.object(install, "manager", side_effect=ValueError("missing")), patch.object(install, "read_set") as read:
            with self.assertRaises(ValueError):
                install.request("install-existing-r3", self.binding["releaseSha256"], "d"*64)
            read.assert_not_called()

    def test_native_binding_rejects_other_job_or_database(self):
        ids = {"app-db": "9"*64, "identity-db": install.DATABASE}
        ready = dict(databaseReady=True, databaseIds=ids)
        owner = SimpleNamespace(s={"operationId":install.JOB}, newer=None, server=SimpleNamespace(ready=ready),
            resources=SimpleNamespace(read_state=lambda _: {}), verify_ready=lambda _:ready)
        package = SimpleNamespace(value={"operationId":install.JOB,"bundleSha256":"b"*64}, root=self.root,
            digest="c"*64, self_unit=lambda _: {"InvocationID":self.invocation})
        gate = SimpleNamespace(verify=lambda:False)
        guardian = SimpleNamespace(operation=install.JOB, package=package, selected_owner=owner,
            config={"selection":{}}, authenticate=lambda _:True, restore_attempted=False, process={},
            context=SimpleNamespace(newer=SimpleNamespace(modules={"linux-admission":gate})))
        with patch.object(install.intake,"registered_job", return_value=dict(databases=ids,job=install.JOB,boot="boot")):
            self.assertEqual(install.binding_for(guardian)["database"],install.DATABASE)
            ids["identity-db"] = "a"*64
            with self.assertRaises(ValueError):
                install.binding_for(guardian)
            guardian.operation=install.intake.R3_PREDECESSOR
            with self.assertRaises(ValueError):
                install.binding_for(guardian)

    def test_real_local_socket_inspect_and_install(self):
        started, stop = threading.Event(), threading.Event()
        def run():
            started.set()
            while not stop.is_set():
                guardian.poll_maintenance_and_authenticate()
                stop.wait(.005)
        guardian = SimpleNamespace(poll_maintenance_and_authenticate=lambda:True, run=run)
        self.enterContext(patch.dict(os.environ, INVOCATION_ID=self.invocation))
        self.enterContext(patch.object(install, "manager", return_value=(os.getpid(), self.invocation)))
        self.enterContext(patch.object(install, "binding_for", return_value=self.binding))
        thread = threading.Thread(target=install.serve,args=(guardian,))
        thread.start()
        try:
            self.assertTrue(started.wait(3))
            release = self.binding["releaseSha256"]
            proof = install.request("review-existing-r3",release)
            with patch.object(install,"read_set",wraps=install.read_set) as read:
                with self.assertRaises(ValueError):
                    install.request("install-existing-r3",release,"0"*64)
                read.assert_not_called()
            inbox = self.root / "incoming"
            inbox.mkdir(mode=0o755)
            for (name,_,_), data in zip(install.FILES,self.parts):
                (inbox/name).write_bytes(data)
                os.chown(inbox/name,1000,1000)
            with patch.object(install,"INBOX",inbox):
                ack=install.request("install-existing-r3",release,proof["ticket"])
            self.assertFalse(ack["databaseAccessGranted"])
            self.assertEqual(ack["binding"],proof["binding"])
            self.assertEqual(install.read_set(self.dest,0), list(self.parts))
        finally:
            stop.set()
            thread.join(3)
        self.assertFalse(thread.is_alive())
        self.assertFalse(Path(install.endpoint(self.invocation)).exists())
