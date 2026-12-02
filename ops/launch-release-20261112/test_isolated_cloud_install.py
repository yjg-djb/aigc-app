from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

if sys.platform == "linux":
    import isolated_cloud_install as cloud
    import isolated_existing_install as release


@unittest.skipUnless(sys.platform == "linux" and os.geteuid()==0, "requires disposable Linux root-owned fixtures")
class CloudHandoffTests(unittest.TestCase):
    def setUp(self):
        root=Path(self.enterContext(tempfile.TemporaryDirectory(dir=Path.home())))
        self.area=root/"publisher"
        self.inbox=root/"inbox"
        self.inbox.mkdir(mode=0o700)
        self.enterContext(patch.object(cloud,"AREA",self.area))
        self.enterContext(patch.object(release,"INBOX",self.inbox))
        self.publisher="c"*64
        self.subject=dict(job=release.JOB, database=release.DATABASE, boot="fixture", publisherSha256=self.publisher,
                          artifacts=release.PINS, maximumSeconds=600, maximumInstalls=1,
                          databaseAccessGranted=False,preflightAuthorized=False,formalRecoveryAuthorized=False)
        self.enterContext(patch.object(cloud,"target",side_effect=lambda _: self.subject.copy()))
        self.offer=cloud.prepare(self.publisher)
        self.nonce=self.offer["binding"]["challenge"]
        self.now=datetime.now(timezone.utc)
        stamp=self.now.isoformat().replace("+00:00","Z")
        self.record=dict(Name=self.offer["parameter"],Value=self.offer["value"],Id="p-local1",
            Type="String",ShareType="Private",ParameterVersion=1,CreatedBy="root("+cloud.ACCOUNT+")",
            UpdatedBy="root("+cloud.ACCOUNT+")",CreatedDate=stamp,UpdatedDate=stamp)

    def run_action(self, action):
        return cloud.process(action,self.publisher,self.nonce,lambda decl:
            cloud.owner_record(self.record,decl,datetime.now(timezone.utc)))

    def enroll_review(self):
        self.assertEqual(self.run_action("enroll")["status"],"cloud-install-owner-enrolled")
        self.assertEqual(self.run_action("read")["status"],"cloud-install-owner-read-back")

    def test_untrusted_changed_or_expired_owner_refused(self):
        for changes in (dict(CreatedBy="RAM(other)"),dict(UpdatedBy="other"),dict(Name="prior-read"),
                        dict(ShareType="Public"),dict(ParameterVersion=2),dict(ParameterVersion=True),
                        dict(Value='{"purpose":"readonly-preflight"}'),dict(UpdatedDate="2000-01-01T00:00:00Z")):
            with self.subTest(changes=changes),self.assertRaises(ValueError):
                cloud.owner_record(dict(self.record,**changes),self.offer,self.now)
        for elapsed in (-1,600,601):
            with self.assertRaises(ValueError):
                cloud.owner_record(self.record,self.offer,self.now+timedelta(seconds=elapsed))
        self.assertEqual(cloud.owner_record(self.record,self.offer,self.now+timedelta(seconds=599))["parameterId"],"p-local1")

    def test_reader_stages_source_and_data_only(self):
        for name in ("lib/alibabacloud_credentials/client.py", "lib/certifi/cacert.pem",
                     "lib/tzdata/zoneinfo/Asia/Shanghai", "lib/alibabacloud_tea-0.4.0.dist-info/METADATA",
                     "lib/apscheduler-3.11.3.dist-info/entry_points.txt"):
            self.assertTrue(cloud.reader_member(name), name)
        for name in ("lib/cryptography/__init__.py", "lib/cffi/api.py", "lib/_cffi_backend.cpython-312.so",
                     "lib/cryptography-50.0.2.dist-info/METADATA", "lib/charset_normalizer/md.abi3.so",
                     "lib/multidict/_multidict.cpython-312-x86_64-linux-gnu.so", "__main__.py"):
            self.assertFalse(cloud.reader_member(name), name)

    def test_review_required_before_install(self):
        self.run_action("enroll")
        with patch.object(release,"read_set") as read, self.assertRaises(FileNotFoundError):
            self.run_action("install")
        read.assert_not_called()

    def test_replaced_cloud_record_or_target_refused(self):
        self.enroll_review()
        self.record["Id"]="p-replaced"
        with self.assertRaises(ValueError):
            self.run_action("install")
        self.record["Id"]="p-local1"
        self.subject["database"]="d"*64
        with self.assertRaises(ValueError):
            self.run_action("read")

    def test_publisher_verifies_installed_files_and_exact_used_handoff(self):
        data = [b"identity", b"database", b"intake"]
        names = ("identity.pyz", "database.pyz", "intake.zip")
        files = tuple((name, len(raw), release.E.sha(raw)) for name, raw in zip(names, data))
        pins = {name: dict(bytes=size, sha256=digest) for name, size, digest in files}
        with patch.multiple(release, FILES=files, PINS=pins, SET=release.E.sha(release.E.canonical(pins)),
                            LIMIT=65+sum(map(len, data))):
            self.subject["artifacts"] = pins
            self.offer = cloud.prepare(self.publisher)
            self.nonce = self.offer["binding"]["challenge"]
            self.record.update(Name=self.offer["parameter"], Value=self.offer["value"])
            self.exercise_real_files(data)
            self.assertEqual(release.installed_handoff(), self.record["Id"])
            with patch.dict(self.subject, boot="different-boot"), self.assertRaisesRegex(ValueError, "INSTALL_TARGET_CHANGED"):
                release.installed_handoff()
            member = self.area / ("r3-release-" + release.SET) / names[0]
            member.write_bytes(b"tampered")
            with self.assertRaises(ValueError):
                release.installed_handoff()
            member.write_bytes(data[0])
            (self.area / (self.nonce + ".used.json")).unlink()
            with self.assertRaises(FileNotFoundError):
                release.installed_handoff()

    def test_monotonic_cutoff_and_interruption(self):
        self.enroll_review()
        claim=cloud.read(self.area,self.nonce+".accepted.json")
        with patch.object(cloud.time,"monotonic_ns",return_value=claim["monotonicEndNs"]),self.assertRaises(ValueError):
            self.run_action("install")
        with patch.object(release,"read_set",return_value=[b"fixture"]),patch.object(release,"commit_set",side_effect=OSError("interrupted")):
            with self.assertRaises(OSError):
                self.run_action("install")
            with self.assertRaises(ValueError):
                self.run_action("install")
        self.assertFalse((self.area/("r3-release-"+release.SET)).exists())

    def exercise_real_files(self,data):
        self.enroll_review()
        for (name,_,_),raw in zip(release.FILES,data):
            path=self.inbox/name
            path.write_bytes(raw)
            os.chown(path,1000,1000)
        def finish(_):
            try:
                return self.run_action("install")["status"]
            except ValueError:
                return "refused"
        with ThreadPoolExecutor(max_workers=4) as pool:
            states=list(pool.map(finish,range(4)))
        self.assertEqual(states.count("cloud-handoff-artifacts-installed"),1)
        self.assertEqual(states.count("refused"),3)
        def disabled(_):
            raise AssertionError("Committed install audit must work after the read role is removed")
        receipt=cloud.process("read",self.publisher,self.nonce,disabled)
        self.assertFalse(receipt["databaseAccessGranted"])
        self.assertFalse(receipt["preflightStarted"])
        self.assertEqual(receipt["artifactSetSha256"],release.SET)
        installed=self.area/("r3-release-"+release.SET)
        self.assertEqual(release.read_set(installed,0),list(data))
        self.assertEqual(json.loads((installed/"release.json").read_bytes())["installationHandoff"],receipt["installationHandoff"])

    def test_concurrent_consumption_and_offline_readback(self):
        data=(b"identity",b"database",b"host")
        files=tuple((name,len(raw),release.E.sha(raw)) for name,raw in zip(("a","b","c"),data))
        pins={name:dict(bytes=size,sha256=digest) for name,size,digest in files}
        with patch.multiple(release,FILES=files,PINS=pins,SET=release.E.sha(release.E.canonical(pins)),
                            LIMIT=65+sum(map(len,data))):
            self.subject["artifacts"]=pins
            self.offer=cloud.prepare(self.publisher)
            self.nonce=self.offer["binding"]["challenge"]
            self.record.update(Name=self.offer["parameter"],Value=self.offer["value"])
            self.exercise_real_files(data)
