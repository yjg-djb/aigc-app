import copy,hashlib,json,os,sys,tempfile,types,unittest,uuid
from pathlib import Path
from unittest.mock import patch
import agent_image_context as C
import agent_image_build as B
import agent_runtime_check as R
import host_agent_image as H

HERE=Path(__file__).resolve().parent;OLD='sha256:'+'a'*64;FLAT='sha256:'+'b'*64;NEW='sha256:'+'c'*64;JOB='d'*32
class ContextTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):cls.raw=(HERE/'agent-image-inputs/candidate.json.gz').read_bytes();cls.compiled=C.compile_context(cls.raw,FLAT,'ido-launch0149-agent-flat:'+JOB)
 def test_pinned_full_source(self):
  self.assertEqual(self.compiled['sourceFiles'],174);self.assertEqual(self.compiled['sourceCommit'],C.P.SOURCE_COMMIT)
  self.assertIn('payload/app/config/ai_service_admission.py',self.compiled['files'])
 def test_no_dependency_install(self):
  text=self.compiled['files']['Dockerfile'].decode();self.assertEqual(text.count('\nRUN '),1);self.assertNotIn('pip install',text)
 def test_changed_source_refused(self):
  with self.assertRaisesRegex(ValueError,'BUNDLE_PIN'):C.candidate(self.raw+b'x')
 def test_parent_injection_refused(self):
  with self.assertRaisesRegex(ValueError,'PARENT'):C.compile_context(self.raw,FLAT+'\nRUN bad','ido-launch0149-agent-flat:'+JOB)
 def test_remote_parent_tag_refused(self):
  with self.assertRaisesRegex(ValueError,'PARENT'):C.compile_context(self.raw,FLAT,'remote.invalid:latest')
 def images(self,escaped=True):
  config=dict(User='1000:1000',WorkingDir='/app',Env=['A=B'],Cmd=['python','main'],Labels={'old':'kept'})
  if escaped is not None:config['ArgsEscaped']=escaped
  old=dict(Id=OLD,Config=config);flat=dict(Id=FLAT,Config=copy.deepcopy(config),Os='linux',Architecture='amd64',RootFS={'Layers':['flat']})
  out=dict(imageId=FLAT,diffIds=['flat']);new=copy.deepcopy(flat);new['Id']=NEW;new['RootFS']['Layers'].append('candidate')
  new['Config']['Labels'].update({'io.ido.launch.source-commit':C.P.SOURCE_COMMIT,'io.ido.launch.source-manifest':self.compiled['manifestSha256'],'io.ido.launch.base-image':FLAT})
  return old,flat,out,new
 def test_argsescaped_absent_false_true_preserved(self):
  for escaped in (None,False,True):
   old,flat,out,new=self.images(escaped);C.verify_flat(old,flat,out);C.verify_candidate(flat,new,self.compiled)
 def test_argsescaped_dropped_refused(self):
  old,flat,out,new=self.images();del flat['Config']['ArgsEscaped']
  with self.assertRaisesRegex(ValueError,'FLAT_CONFIG'):C.verify_flat(old,flat,out)
 def test_candidate_config_drift_refused(self):
  old,flat,out,new=self.images();new['Config']['Env']=['A=changed']
  with self.assertRaisesRegex(ValueError,'CANDIDATE_CONFIG'):C.verify_candidate(flat,new,self.compiled)
 def test_high_layer_candidate_refused(self):
  old,flat,out,new=self.images();new['RootFS']['Layers']+=['extra','extra2']
  with self.assertRaisesRegex(ValueError,'CANDIDATE_LAYERS'):C.verify_candidate(flat,new,self.compiled)
 def test_wrong_flat_layer_refused(self):
  old,flat,out,new=self.images();flat['RootFS']['Layers']=['different']
  with self.assertRaisesRegex(ValueError,'FLAT_LAYER'):C.verify_flat(old,flat,out)

class RuntimeTests(unittest.TestCase):
 def test_only_fixed_mtime_variation(self):
  R.only_mtime({'etc':({'kind':'directory','mtimeNs':'1'},{'kind':'directory','mtimeNs':'2'})})
 def test_mode_change_refused(self):
  with self.assertRaisesRegex(ValueError,'NON_MTIME'):R.only_mtime({'app':({'mode':420},{'mode':511})})
 def test_missing_path_refused(self):
  with self.assertRaisesRegex(ValueError,'NON_MTIME'):R.only_mtime({'app':({'mode':420},None)})
 def test_hidden_hardlink_alias_refused(self):
  with tempfile.TemporaryDirectory() as d:
   p=Path(d)/'rows';p.write_text(json.dumps(dict(path='file',kind='file',device=1,inode=2,nlink=2))+'\n')
   with self.assertRaisesRegex(ValueError,'NATIVE_NLINK'):R.rows(p)
 def test_visible_hardlinks_preserved(self):
  with tempfile.TemporaryDirectory() as d:
   p=Path(d)/'rows';p.write_text(''.join(json.dumps(dict(path=n,kind='file',device=1,inode=2,nlink=2))+'\n' for n in ('a','b')))
   result=R.rows(p);self.assertEqual(result['a']['hardlinkGroup'],'a');self.assertEqual(result['b']['hardlinkCount'],2)

class Fixture:
 def __init__(self,job):
  self.job=job;self.calls=[];self.auth_count=0;self.tags={};self.states={};self.fail_save=False;self.fail_load=False;self.fail_flat=False;self.drift=False;self.bad_probe=False;self.bad_config=False;self.remote=False;self.mounted=False
  self.source=dict(Id=OLD,Os='linux',Architecture='amd64',RootFS={'Layers':['old']},Config={'User':'1000:1000','WorkingDir':'/app','Labels':{},'ArgsEscaped':True})
  self.flat=copy.deepcopy(self.source);self.flat['Id']=FLAT;self.flat['RootFS']['Layers']=['flat']
  self.new=copy.deepcopy(self.flat);self.new['Id']=NEW;self.new['RootFS']['Layers']+=['new']
  self.deps=dict(status='local-agent-dependency-versions-verified',dependencyFilePins={'fake':'pin'})
  self.caps=dict(status='unified-agent-source-verified',databaseWrites=0,paidCalls=0)
  self.P=types.SimpleNamespace(DEPENDENCY_PINS={'fake':'pin'},SOURCE_COMMIT='source')
  self.A=types.SimpleNamespace(DEFAULT_LIMITS={'archiveBytes':1024,'seconds':1});self.T=None
 def authenticate(self):
  self.auth_count+=1
  return dict(report=dict(baselineAuthenticated=not(self.drift and self.auth_count>1),fullRuntimeTreeVerified=True,agentImage=OLD))
 def candidate(self,raw):pass
 def compile_context(self,*args):return dict(files={'Dockerfile':b'FROM fixture'},sourceCommit='source',manifestSha256='e'*64,sourceFiles=1)
 def verify_flat(self,*args):C.require(not self.bad_config,'FLAT_CONFIG')
 def verify_candidate(self,*args):pass
 def runtime_config(self,*args):pass
 def compare(self,*args):return dict(fullFilesystemEquivalenceVerified=False)
 def flatten_archive(self,source,binding,artifact):
  (artifact/'image.oci.tar').write_bytes(b'flat')
  return dict(artifactComplete=not self.fail_flat,sourceInspection={'archiveSha256':hashlib.sha256(b'archive').hexdigest()},runtimeConfigExact=True,staticArchiveTreeRoundTripEqual=True,outputBinding={'imageId':FLAT,'diffIds':['flat']},ociArchive={'sha256':hashlib.sha256(b'flat').hexdigest()})
 def stream(self,args,path,limit,seconds,input_path=None):
  self.calls.append(args)
  if args[:2]==['image','save']:
   if self.fail_save:raise ValueError('AGENTIMAGE_STREAM_FAILED')
   raw=b'archive'
  else:
   if self.bad_probe:raise ValueError('AGENTIMAGE_STREAM_FAILED')
   name=args[args.index('--name')+1];image=args[args.index('--entrypoint=python')+1]
   self.states[name]=dict(Id=name,Image=image,Config={'Labels':{'io.ido.launch0149.agent-build':JOB}},State={'Running':False,'ExitCode':0})
   program=input_path.read_bytes()
   if program==b'dep':value=self.deps
   elif program==b'cap':value=self.caps
   elif program==b'tree':value={}
   else:value=dict(status='launch-agent-source-verified',sourceCommit='source',files=1,publicAiEnabled=False)
   raw=json.dumps(value).encode()
  path.write_bytes(raw);return dict(sha256=hashlib.sha256(raw).hexdigest(),bytesWritten=len(raw))
 def command(self,args,**kwargs):
  self.calls.append(args);enc=lambda v:json.dumps(v).encode()
  if args[0]=='info':return enc(dict(ID='engine',OSType='linux',Driver='overlayfs'))
  if args[:2]==['buildx','inspect']:return ('Driver: '+('remote' if self.remote else 'docker')+'\nEndpoint: default\n').encode()
  if args[:2]==['image','inspect']:return enc([{OLD:self.source,FLAT:self.flat,NEW:self.new}[self.tags.get(args[2],args[2])]])
  if args[:2]==['container','inspect']:return enc([dict(Id='live',Image=OLD,State={'Running':True}) if args[2]=='live' else self.states[args[2]]])
  if args[:2]==['image','ls']:return b''
  if args[:2]==['image','load']:
   if self.fail_load:raise ValueError('AGENTIMAGE_LOAD_UNKNOWN')
   return b''
  if args[:2]==['image','tag']:self.tags[args[3]]=args[2];return b''
  if args[0]=='build':self.tags[args[args.index('--tag')+1]]=NEW;(self.job/'candidate.id').write_text(NEW);return b''
  if args[:2]==['container','rm']:return b''
  raise AssertionError(args)
 def run(self):
  with patch.object(B.shutil,'disk_usage',return_value=types.SimpleNamespace(free=20*1024**3)):
   return B.build(authenticate=self.authenticate,command=self.command,stream=self.stream,compiler=self,flatten=self,runtime_check=self,bundle=b'',probes={'dependency_probe.py':b'dep','capability_probe.py':b'cap','tree_runtime_probe.py':b'tree'},job=self.job,job_id=JOB,agent_container='live',builder='default',scope='unit-fixture')

class FlowTests(unittest.TestCase):
 def setUp(self):self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.f=Fixture(Path(self.temp.name))
 def test_complete_flow_no_production_claim(self):
  p=self.f.run();self.assertEqual(p['probesPassed'],9);self.assertFalse(p['productionHostVerified']);self.assertFalse(p['deploymentReady'])
  self.assertFalse(any(c[0] in ('exec','stop','restart','volume','network') for c in self.f.calls))
 def test_baseline_drift_before_probe(self):
  self.f.drift=True
  with self.assertRaisesRegex(ValueError,'BASELINE'):self.f.run()
  self.assertFalse(any(c[0]=='run' for c in self.f.calls))
 def test_remote_builder_before_save(self):
  self.f.remote=True
  with self.assertRaisesRegex(ValueError,'BUILDER'):self.f.run()
  self.assertFalse(any(c[:2]==['image','save'] for c in self.f.calls))
 def test_volume_before_mutation(self):
  self.f.source['Config']['Volumes']={'/app':{}}
  with self.assertRaisesRegex(ValueError,'SOURCE_CONFIG'):self.f.run()
 def test_save_failure_not_reused(self):
  self.f.fail_save=True
  with self.assertRaisesRegex(ValueError,'STREAM'):self.f.run()
  self.assertFalse(any(c[:2]==['image','load'] for c in self.f.calls))
 def test_flat_refusal_does_not_load(self):
  self.f.fail_flat=True
  with self.assertRaisesRegex(ValueError,'FLATTEN'):self.f.run()
  self.assertFalse(any(c[:2]==['image','load'] for c in self.f.calls))
 def test_unknown_load_no_retry_or_cleanup(self):
  self.f.fail_load=True
  with self.assertRaisesRegex(ValueError,'LOAD_UNKNOWN'):self.f.run()
  self.assertEqual(sum(c[:2]==['image','load'] for c in self.f.calls),1)
  p=json.loads((self.f.job/'failure.json').read_bytes());self.assertTrue(p['outcomeRequiresInspection']);self.assertFalse(p['automaticCleanup']);self.assertFalse(p['automaticRetry'])
 def test_loaded_config_drift_before_build(self):
  self.f.bad_config=True
  with self.assertRaisesRegex(ValueError,'FLAT_CONFIG'):self.f.run()
  self.assertFalse(any(c[0]=='build' for c in self.f.calls))
 def test_failed_probe_keeps_intent(self):
  self.f.bad_probe=True
  with self.assertRaisesRegex(ValueError,'STREAM'):self.f.run()
  self.assertTrue((self.f.job/'probe-0-intent.json').exists());self.assertFalse((self.f.job/'result.json').exists())

class HostGateTests(unittest.TestCase):
 def test_pinned_modules_match_exact_files(self):
  self.assertEqual(len(H.CODE_PINS),13)
  for name,digest in H.CODE_PINS.items():self.assertEqual(hashlib.sha256((HERE/name).read_bytes()).hexdigest(),digest,name)
 def test_extra_receipt_argument_refused(self):
  with patch.object(sys,'argv',['entry','build-agent','--receipt','fake']),self.assertRaisesRegex(ValueError,'ARGUMENTS'):H.main()
 def test_wrong_host_before_io(self):
  with patch.object(sys,'argv',['entry','build-agent']),patch.object(H.socket,'gethostname',return_value='local-fixture'),self.assertRaisesRegex(ValueError,'WRONG_HOST'):H.main()

@unittest.skipUnless(sys.platform=='linux' and os.geteuid()==0,'Linux root filesystem required')
class HostFileTests(unittest.TestCase):
 def setUp(self):self.root=Path('/run')/('agent-image-test-'+uuid.uuid4().hex);self.root.mkdir(mode=0o700);self.path=self.root/'file';self.path.write_bytes(b'fixed');self.path.chmod(0o600)
 def tearDown(self):
  for p in self.root.iterdir():p.unlink()
  self.root.rmdir()
 def test_private_file(self):self.assertEqual(H.read_source(self.path,5,C.sha(b'fixed')),b'fixed')
 def test_pin_refused(self):
  with self.assertRaisesRegex(ValueError,'PIN'):H.read_source(self.path,5,'0'*64)
 def test_symlink_refused(self):
  p=self.root/'link';p.symlink_to(self.path)
  with self.assertRaises(OSError):H.read_source(p,5,C.sha(b'fixed'))
 def test_hardlink_refused(self):
  os.link(self.path,self.root/'link')
  with self.assertRaisesRegex(ValueError,'FILE'):H.read_source(self.path,5,C.sha(b'fixed'))
 def test_writable_ancestor_refused(self):
  self.root.chmod(0o720)
  with self.assertRaisesRegex(ValueError,'DIRECTORY'):H.read_source(self.path,5,C.sha(b'fixed'))
 def test_writable_file_refused(self):
  self.path.chmod(0o620)
  with self.assertRaisesRegex(ValueError,'FILE'):H.read_source(self.path,5,C.sha(b'fixed'))
 def test_wrong_owner_refused(self):
  os.chown(self.path,1000,1000)
  with self.assertRaisesRegex(ValueError,'FILE'):H.read_source(self.path,5,C.sha(b'fixed'))
 def test_size_refused(self):
  with self.assertRaisesRegex(ValueError,'FILE'):H.read_source(self.path,4,C.sha(b'fixed'))

if __name__=='__main__':unittest.main(verbosity=2)
