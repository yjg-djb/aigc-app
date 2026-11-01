import hashlib,importlib.util,json,os,tempfile,unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location('erasure_observer',Path(__file__).with_name('observe.py'))
observer=importlib.util.module_from_spec(spec);spec.loader.exec_module(observer)

class ObserverBoundaries(unittest.TestCase):
 def fixture(self):
  temporary=tempfile.TemporaryDirectory(dir=os.environ.get('IDO_OBSERVER_TEST_TMPDIR'))
  base=Path(temporary.name).resolve();expected=Path(os.environ.get('IDO_OBSERVER_TEST_TMPDIR',tempfile.gettempdir())).resolve()
  self.assertTrue(base.is_relative_to(expected));self.addCleanup(temporary.cleanup)
  root=base/'synthetic-release';(root/'runtime').mkdir(parents=True)
  template={'compose':{'services':{'api':{'environment':{'AGENT_APP_STORAGE_PROVIDER':'aliyun-oss','AGENT_APP_OSS_BUCKET':'synthetic-only-bucket','AGENT_APP_OSS_REGION':'cn-shenzhen','AGENT_APP_OSS_EXPECTED_OWNER':'123456789012','AGENT_APP_OSS_SECRET_ACCESS_KEY':'DO-NOT-EMIT-SYNTHETIC-SECRET'}}}}}
  template_raw=json.dumps(template).encode();template_hash=hashlib.sha256(template_raw).hexdigest()
  manifest_raw=json.dumps({'destination':str(root),'newTemplateSha256':template_hash}).encode()
  for path,raw in [(root/'ai-deployment-manifest.json',manifest_raw),(root/'runtime/linux-runtime-template.json',template_raw)]:
   with path.open('wb') as stream:stream.write(raw);stream.flush();os.fsync(stream.fileno())
   os.chmod(path,0o600)
  return base,root,[('synthetic-release',hashlib.sha256(manifest_raw).hexdigest(),template_hash)]
 def test_snapshot_whitelist_never_emits_other_environment_fields(self):
  base,root,pins=self.fixture();template=json.loads((root/'runtime/linux-runtime-template.json').read_bytes());values,identity=observer.storage_values(template['compose']['services']['api']['environment'])
  self.assertRegex(identity,r'^oss-v1:[a-f0-9]{64}$');self.assertNotIn('SECRET',json.dumps(values));self.assertEqual(set(values),{'AGENT_APP_STORAGE_PROVIDER','AGENT_APP_OSS_BUCKET','AGENT_APP_OSS_REGION','AGENT_APP_OSS_EXPECTED_OWNER'})
 def test_altered_or_missing_snapshot_is_not_used(self):
  base,root,pins=self.fixture();(root/'runtime/linux-runtime-template.json').write_text('{}')
  report=observer.deployment_snapshots(base,pins);self.assertEqual(report[0]['status'],'snapshot-refused');self.assertNotIn('storage',report[0])
  self.assertEqual(observer.deployment_snapshots(base,[('missing',pins[0][1],pins[0][2])])[0]['status'],'snapshot-not-present')
 def test_input_rejection_precedes_any_command(self):
  for database,docker,container in [('bad;sql','docker',None),('valid','not-docker',None),('valid','docker','--help')]:
   with self.assertRaises(ValueError):observer.observe(database,docker,container)
if __name__=='__main__':unittest.main()
