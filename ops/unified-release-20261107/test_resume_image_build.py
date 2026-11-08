import importlib.util,json,os,shutil,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('repair','/tests/resume-image-build.py')
repair=importlib.util.module_from_spec(spec);spec.loader.exec_module(repair)
OLD_FIXTURE=Path('/old-fixture/bundle')
NEW_FIXTURE=Path('/fixture/bundle')
class ResumeBuild(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name);self.old=self.root/'old';self.new=self.root/'new'
  shutil.copytree(OLD_FIXTURE,self.old);os.chmod(self.old,0o700);os.chmod(self.old/'context',0o700);os.chmod(self.old/'build-images.py',0o400)
  (self.old/'progress.log').write_text(json.dumps(repair.FAILURE)+'\n');os.chmod(self.old/'progress.log',0o600)
 def tearDown(self):self.temp.cleanup()
 def test_repair_is_exactly_the_new_exported_runner(self):
  raw=(self.old/'build-images.py').read_bytes()
  self.assertEqual(repair.repaired_bytes(raw),(NEW_FIXTURE/'build-images.py').read_bytes())
 def test_prepare_reuses_verified_context_and_preserves_failed_job(self):
  before=(self.old/'build-images.py').read_bytes();repair.prepare(self.old,self.new)
  self.assertEqual((self.old/'build-images.py').read_bytes(),before)
  self.assertEqual((self.new/'build-images.py').read_bytes(),(NEW_FIXTURE/'build-images.py').read_bytes())
  self.assertFalse((self.new/'context').exists());self.assertFalse((self.new/'receipt.json').exists())
  self.assertEqual((self.new/'build-images.py').stat().st_mode&0o777,0o400)
 def test_changed_script_is_refused_before_new_job(self):
  os.chmod(self.old/'build-images.py',0o600);(self.old/'build-images.py').write_bytes(b'unreviewed')
  with self.assertRaisesRegex(ValueError,'OLD_RUNNER_CHANGED'):repair.prepare(self.old,self.new)
  self.assertFalse(self.new.exists())
 def test_changed_context_is_refused_before_new_job(self):
  (self.old/'context/api/Dockerfile').write_text('FROM other')
  with self.assertRaisesRegex(ValueError,'CONTEXT_CHANGED'):repair.prepare(self.old,self.new)
  self.assertFalse(self.new.exists())
 def test_symlink_script_is_refused(self):
  (self.old/'build-images.py').unlink();(self.old/'build-images.py').symlink_to('/etc/passwd')
  with self.assertRaises(OSError):repair.prepare(self.old,self.new)
  self.assertFalse(self.new.exists())
 def test_other_failure_is_refused(self):
  (self.old/'progress.log').write_text(json.dumps({**repair.FAILURE,'code':'DIFFERENT_FAILURE'}))
  with self.assertRaisesRegex(ValueError,'PREVIOUS_FAILURE_CHANGED'):repair.prepare(self.old,self.new)
 def test_prior_success_is_refused(self):
  (self.old/'receipt.json').write_text('{}')
  with self.assertRaisesRegex(ValueError,'PREVIOUS_SUCCESS'):repair.prepare(self.old,self.new)
 def test_existing_retry_is_not_overwritten(self):
  self.new.mkdir();(self.new/'keep').write_text('existing')
  with self.assertRaises(FileExistsError):repair.prepare(self.old,self.new)
  self.assertEqual((self.new/'keep').read_text(),'existing')
 def test_wrong_host_does_not_query_services(self):
  with patch.object(repair.socket,'gethostname',return_value='other'),patch.object(repair.subprocess,'run') as run:
   with self.assertRaisesRegex(ValueError,'WRONG_HOST'):repair.main()
   run.assert_not_called()
if __name__=='__main__':unittest.main(verbosity=2)
