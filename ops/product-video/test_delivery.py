"""Regression checks for actual delivery bytes; no database, nginx or network access."""
import hashlib,io,json,runpy,shutil,subprocess,sys,tempfile,unittest,zipfile
from pathlib import Path
from unittest.mock import patch
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
DEPLOY=runpy.run_path(str(HERE/"deploy.py"))
validate=DEPLOY["validate_archive"]
sha=lambda raw:hashlib.sha256(raw).hexdigest()
def repack(payload):
 out=io.BytesIO()
 with zipfile.ZipFile(out,"w",zipfile.ZIP_DEFLATED) as z:
  for name,data in payload.items():z.writestr(name,data)
 return out.getvalue()
class DeliveryTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.raw=(HERE/"delivery/product-video-20261007-v2.zip").read_bytes()
  cls.manifest,cls.payload=validate(cls.raw,sha(cls.raw))
 def test_original_delivery_reproduces_failure(self):
  raw=(HERE/"delivery/product-video-20261007-v1.zip").read_bytes()
  with self.assertRaisesRegex(RuntimeError,"SQL_DIGEST_MISMATCH"):validate(raw,sha(raw))
 def test_exact_v2_archive_passes_server_validator(self):
  self.assertEqual(validate(self.raw,sha(self.raw))[0],self.manifest)
  for name,key in [("import.sql","importSha256"),("withdraw.sql","withdrawSha256")]:
   self.assertEqual(sha(self.payload[name]),self.manifest[key])
   self.assertNotIn(b"\r\n",self.payload[name])
 def test_wrong_outer_digest_rejected(self):
  with self.assertRaisesRegex(RuntimeError,"ARCHIVE_DIGEST_MISMATCH"):validate(self.raw,"0"*64)
 def test_sql_mutation_rejected_even_with_new_archive_digest(self):
  payload=dict(self.payload);payload["import.sql"]+=b"-- altered\n";raw=repack(payload)
  with self.assertRaisesRegex(RuntimeError,"SQL_DIGEST_MISMATCH"):validate(raw,sha(raw))
 def test_crlf_translation_is_not_silently_normalized(self):
  payload=dict(self.payload);payload["withdraw.sql"]=payload["withdraw.sql"].replace(b"\n",b"\r\n");raw=repack(payload)
  with self.assertRaisesRegex(RuntimeError,"SQL_DIGEST_MISMATCH"):validate(raw,sha(raw))
 def test_video_mutation_rejected_even_with_new_archive_digest(self):
  payload=dict(self.payload);payload["ski-black-intro-v1.mp4"]+=b"x";raw=repack(payload)
  with self.assertRaisesRegex(RuntimeError,"MEDIA_DIGEST_MISMATCH"):validate(raw,sha(raw))
 def test_unexpected_member_rejected(self):
  payload=dict(self.payload);payload["unexpected.txt"]=b"x";raw=repack(payload)
  with self.assertRaisesRegex(RuntimeError,"ARCHIVE_MEMBERS_INVALID"):validate(raw,sha(raw))
 def test_bad_sql_stops_main_before_server_commands(self):
  raw=(HERE/"delivery/product-video-20261007-v1.zip").read_bytes()
  main=DEPLOY["main"];g=main.__globals__
  with patch.object(g["os"],"geteuid",return_value=0,create=True),patch.object(g["socket"],"gethostname",return_value="ido-staging-app-01"),patch.object(sys,"argv",["deploy.py","--archive-sha256",sha(raw)]):
   with patch.dict(g,{"read":lambda *_:raw,"sql":lambda *_:self.fail("database called"),"run":lambda *_:self.fail("server command called")}):
    with self.assertRaisesRegex(RuntimeError,"SQL_DIGEST_MISMATCH"):main()
 def test_preparation_hashes_the_bytes_written_on_this_os(self):
  with tempfile.TemporaryDirectory(prefix="product-video-prepare-") as folder:
   here=Path(folder)/"ops/product-video";here.mkdir(parents=True)
   shutil.copyfile(HERE/"prepare.py",here/"prepare.py");shutil.copyfile(HERE/"manifest.json",here/"manifest.json")
   result=subprocess.run([sys.executable,"-I","-B","-X","utf8",str(here/"prepare.py")],capture_output=True)
   self.assertEqual(result.returncode,0,result.stderr.decode(errors="replace"))
   manifest=json.loads((here/"manifest.json").read_bytes())
   for name,key in [("import.sql","importSha256"),("withdraw.sql","withdrawSha256")]:
    self.assertEqual(sha((here/name).read_bytes()),manifest[key])
    self.assertNotIn(b"\r\n",(here/name).read_bytes())
 def test_packaging_rejects_bad_source_before_publishing_archive(self):
  with tempfile.TemporaryDirectory(prefix="product-video-package-") as folder:
   root=Path(folder);here=root/"ops/product-video";here.mkdir(parents=True)
   for name in ["package.py","deploy.py","manifest.json","import.sql","withdraw.sql"]:shutil.copyfile(HERE/name,here/name)
   media=root/"public/product-videos-v1";media.mkdir(parents=True)
   for file in self.manifest["files"]:shutil.copyfile(ROOT/"public/product-videos-v1"/file["name"],media/file["name"])
   evidence=root/"docs/optimizations/2026-10-07/product-video";evidence.mkdir(parents=True)
   shutil.copyfile(ROOT/"docs/optimizations/2026-10-07/product-video/postgres-rehearsal.json",evidence/"postgres-rehearsal.json")
   (here/"import.sql").write_bytes((here/"import.sql").read_bytes().replace(b"\n",b"\r\n"))
   result=subprocess.run([sys.executable,"-I","-B","-X","utf8",str(here/"package.py")],capture_output=True)
   self.assertNotEqual(result.returncode,0)
   self.assertIn(b"SOURCE_SQL_DIGEST_MISMATCH",result.stderr)
   self.assertFalse((here/"delivery/product-video-20261007-v2.zip").exists())
if __name__=="__main__":unittest.main()
