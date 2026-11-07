"""Offline Linux tests: real archive and context bytes; no host service or Docker actions."""
import copy,hashlib,importlib.util,io,json,os,shutil,tarfile,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
FIXTURE=Path('/fixture')
def load(name,path):
 spec=importlib.util.spec_from_file_location(name,path);mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod);return mod
runner=load('runner',FIXTURE/'bundle/build-images.py')
launcher=load('launcher',FIXTURE/'launcher.py')
INPUTS=json.loads((FIXTURE/'bundle/context/inputs.json').read_bytes())
INPUT_SHA=hashlib.sha256((FIXTURE/'bundle/context/inputs.json').read_bytes()).hexdigest()
OBSERVED=json.loads(Path('/observed-image-receipt.json').read_bytes())
class ImageHandoff(unittest.TestCase):
 def setUp(self):self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name)
 def tearDown(self):self.tmp.cleanup()
 def context(self):
  dest=self.root/'context';shutil.copytree(FIXTURE/'bundle/context',dest);return dest
 def archive(self,members):
  buffer=io.BytesIO()
  with tarfile.open(fileobj=buffer,mode='w:gz') as tar:
   for info,data in members:tar.addfile(info,io.BytesIO(data))
  return buffer.getvalue()
 def test_actual_archive_extracts_and_context_verifies(self):
  packed=Path('/upload/unified-release-images-20261107-v1.tar.gz').read_bytes()
  self.assertEqual(len(packed),launcher.ARCHIVE_BYTES);self.assertEqual(hashlib.sha256(packed).hexdigest(),launcher.ARCHIVE_SHA)
  launcher.unpack(packed,self.root)
  self.assertEqual(runner.context(self.root/'context',INPUT_SHA),INPUTS)
  self.assertEqual((self.root/'build-images.py').read_bytes(),(FIXTURE/'bundle/build-images.py').read_bytes())
 def test_context_rejects_changed_file(self):
  path=self.context();(path/'api/Dockerfile').write_text('FROM malicious')
  with self.assertRaisesRegex(ValueError,'CONTEXT_CHANGED'):runner.context(path,INPUT_SHA)
 def test_historical_parent_proofs_remain_exact_observed_receipts(self):
  self.assertEqual(runner.API_PARENT_PROOF,OBSERVED['apiProof'])
  self.assertEqual(runner.AGENT_PARENT_PROOF,OBSERVED['agentProof'])
 def test_context_rejects_missing_file(self):
  path=self.context();(path/'api/Dockerfile').unlink()
  with self.assertRaisesRegex(ValueError,'CONTEXT_MISSING'):runner.context(path,INPUT_SHA)
 def test_context_rejects_extra_file(self):
  path=self.context();(path/'unreviewed').write_text('unreviewed')
  with self.assertRaisesRegex(ValueError,'CONTEXT_CHANGED'):runner.context(path,INPUT_SHA)
 def test_context_rejects_symlink(self):
  path=self.context();(path/'api/Dockerfile').unlink();(path/'api/Dockerfile').symlink_to('/etc/passwd')
  with self.assertRaisesRegex(ValueError,'CONTEXT_SYMLINK'):runner.context(path,INPUT_SHA)
 def test_context_rejects_modified_input(self):
  path=self.context();(path/'inputs.json').write_text('{}')
  with self.assertRaisesRegex(ValueError,'INPUTS_CHANGED'):runner.context(path,INPUT_SHA)
 def test_archive_rejects_traversal(self):
  info=tarfile.TarInfo('../outside');info.size=1
  with self.assertRaises(SystemExit):launcher.unpack(self.archive([(info,b'x')]),self.root)
 def test_archive_rejects_link(self):
  info=tarfile.TarInfo('context/link');info.type=tarfile.SYMTYPE;info.linkname='/etc/passwd'
  with self.assertRaises(SystemExit):launcher.unpack(self.archive([(info,b'')]),self.root)
 def test_archive_rejects_duplicate(self):
  info=tarfile.TarInfo('build-images.py');info.size=1
  with self.assertRaises(SystemExit):launcher.unpack(self.archive([(info,b'x'),(info,b'x')]),self.root)
 def test_successor_preserves_every_runtime_setting(self):
  parent={'Os':'linux','Architecture':'amd64','RootFS':{'Layers':['base']},'Config':dict.fromkeys(runner.CONFIG_KEYS)}
  parent['Config'].update(User='1000:1000',Env=['UNCHANGED=1'],Labels={'old':'yes'})
  next=copy.deepcopy(parent);next['RootFS']['Layers'].append('overlay');next['Config']['Labels'].update({'new':'yes'})
  runner.verify_successor(parent,next,{'new':'yes'})
  for key in runner.CONFIG_KEYS:
   changed=copy.deepcopy(next);changed['Config'][key]='unreviewed'
   with self.assertRaisesRegex(ValueError,'IMAGE_CONFIG_CHANGED'):runner.verify_successor(parent,changed,{'new':'yes'})
 def test_successor_rejects_replaced_parent_layers(self):
  parent={'Os':'linux','Architecture':'amd64','RootFS':{'Layers':['base']},'Config':{}}
  changed=copy.deepcopy(parent);changed['RootFS']['Layers']=['other','overlay']
  with self.assertRaisesRegex(ValueError,'PARENT_LAYERS'):runner.verify_successor(parent,changed,{})
 def test_build_uses_only_offline_images_and_writes_receipt_after_both_proofs(self):
  runtime={'verifiedFiles':107};result_images={'api':'sha256:'+'a'*64,'agent':'sha256:'+'b'*64};events=[]
  def live(role):return dict(image=runner.API_PARENT if role=='api' else runner.AGENT_PARENT,running=True,deployment=runner.DEPLOYMENT,role=role)
  def image(identity):return {'Id':identity,'Config':{'User':'1000:1000'}}
  def offline(identity,entry,*args):
   events.append(('proof',identity))
   return {runner.API_PARENT:OBSERVED['apiProof'],runner.AGENT_PARENT:OBSERVED['agentProof'],
    result_images['api']:INPUTS['api']['expectedProof'],result_images['agent']:INPUTS['agent']['expectedProof']}[identity]
  def build(path):events.append(('build',path.name));return result_images[path.name]
  with patch.object(runner.socket,'gethostname',return_value='ido-staging-app-01'),patch.object(runner,'public_runtime',return_value=runtime),\
   patch.object(runner,'live',side_effect=live),patch.object(runner,'image',side_effect=image),patch.object(runner,'offline',side_effect=offline),\
   patch.object(runner,'alias_parent'),patch.object(runner,'build_one',side_effect=build),patch.object(runner,'verify_successor'):
   receipt=self.root/'receipt.json';result=runner.build(FIXTURE/'bundle/context',INPUT_SHA,receipt)
  self.assertEqual(json.loads(receipt.read_bytes()),result);self.assertEqual(receipt.stat().st_mode&0o777,0o600)
  self.assertEqual(events,[('proof',runner.API_PARENT),('proof',runner.AGENT_PARENT),('build','agent'),('proof',result_images['agent']),('build','api'),('proof',result_images['api'])])
  self.assertEqual(result['imagesBuilt'],2);self.assertFalse(result['servicesChanged']);self.assertEqual(result['databaseWrites'],0)
 def test_build_refuses_changed_live_api_before_build(self):
  with patch.object(runner.socket,'gethostname',return_value='ido-staging-app-01'),patch.object(runner,'public_runtime',return_value={}),\
   patch.object(runner,'live',return_value={}),patch.object(runner,'build_one') as build:
   with self.assertRaisesRegex(ValueError,'LIVE_API_CHANGED'):runner.build(FIXTURE/'bundle/context',INPUT_SHA,self.root/'receipt.json')
   build.assert_not_called();self.assertFalse((self.root/'receipt.json').exists())
 def test_build_refuses_wrong_machine(self):
  with patch.object(runner.socket,'gethostname',return_value='production-other'),patch.object(runner,'build_one') as build:
   with self.assertRaisesRegex(ValueError,'WRONG_HOST'):runner.build(FIXTURE/'bundle/context',INPUT_SHA,self.root/'receipt.json')
   build.assert_not_called()
 def test_no_source_dependencies_or_runtime_configuration_changed(self):
  api=(FIXTURE/'bundle/context/api/Dockerfile').read_text();engine=(FIXTURE/'bundle/context/agent/Dockerfile').read_text()
  for text in (api,engine):
   self.assertNotIn('npm install',text);self.assertNotIn('pip install',text);self.assertNotIn('ENV ',text);self.assertNotIn('CMD ',text);self.assertNotIn('ENTRYPOINT ',text)
  self.assertIn('RUN python -I -B /app/verify-unified-agent.py parent',engine)
if __name__=='__main__':unittest.main(verbosity=2)
