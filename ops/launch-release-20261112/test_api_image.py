import base64,copy,gzip,json,os,stat,sys,tempfile,unittest,uuid
from pathlib import Path
from unittest.mock import patch
import api_image_context as C
import api_image_build as B
import host_api_image as H
from image_command import Command

HERE=Path(__file__).resolve().parent
PARENT='sha256:'+'a'*64;OLD='sha256:'+'b'*64;NEW='sha256:'+'c'*64;JOB='d'*32

class CompilerTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.bundle=(HERE/'api-image-inputs/api-candidate.json.gz').read_bytes()
  cls.original={n:base64.b85decode(v) for n,v in json.loads(gzip.decompress((HERE/'api-image-inputs/original-context.fixture.json.gz').read_bytes())).items()}
  cls.compiled=C.compile_context(cls.original,cls.bundle,PARENT,'ido-launch0149-api-parent:'+JOB)
 def test_tampered_bundle_refused(self):
  with self.assertRaisesRegex(ValueError,'CANDIDATE_PIN'):C.candidate(self.bundle[:-1]+b'!')
 def test_original_payload_retained(self):
  result=self.compiled['files'];self.assertTrue(set(self.original)<=set(result))
  for name,raw in self.original.items():
   if name not in result or name=='Dockerfile':continue
   if name.startswith('payload/server/') and name.removeprefix('payload/') not in self.compiled['changedServerFiles']:self.assertEqual(raw,result[name])
 def test_frozen_source_and_operations(self):
  self.assertEqual(self.compiled['sourceCommit'],C.P.SOURCE_COMMIT)
  for name in C.P.OPERATION_PATHS:self.assertIn('payload/'+name,self.compiled['files'])
  self.assertEqual(self.compiled['sourceManifest']['schemaChanges'],1)
 def test_no_dependency_install_or_extra_layer_command(self):
  lines=self.compiled['files']['Dockerfile'].decode().splitlines()
  self.assertEqual(sum(line.startswith('COPY ') for line in lines),1)
  self.assertEqual([x for x in lines if x.startswith('RUN ')],[])
 def test_missing_original_file_refused(self):
  original=dict(self.original);original.pop('payload/verify-checkout-bootstrap.mjs')
  with self.assertRaisesRegex(ValueError,'ORIGINAL_CONTEXT_PIN'):C.compile_context(original,self.bundle,PARENT,'ido-launch0149-api-parent:'+JOB)
 def test_parent_id_injection_refused(self):
  with self.assertRaisesRegex(ValueError,'PARENT_ID'):C.compile_context(self.original,self.bundle,PARENT+'\nRUN bad','ido-launch0149-api-parent:'+JOB)
 def test_tag_injection_refused(self):
  with self.assertRaisesRegex(ValueError,'PARENT_TAG'):C.compile_context(self.original,self.bundle,PARENT,'registry.invalid/latest')
 def test_extra_path_refused(self):
  with self.assertRaisesRegex(ValueError,'ORIGINAL_CONTEXT'):C.compile_context({**self.original,'../bad':b'x'},self.bundle,PARENT,'ido-launch0149-api-parent:'+JOB)
 def images(self):
  config=dict(User='1000:1000',Env=['A=B'],Cmd=['node','entry.mjs'],Entrypoint=['node'],WorkingDir='/app',Labels={'io.ido.unified.source-commit':C.P.BEFORE_COMMIT,'io.ido.unified.source-manifest':C.P.BEFORE_MANIFEST,'io.ido.unified.parent-image':PARENT})
  old=dict(Id=OLD,Os='linux',Architecture='amd64',Config=config,RootFS=dict(Layers=['base','old']))
  parent=dict(Id=PARENT,Os='linux',Architecture='amd64',Config={},RootFS=dict(Layers=['base']))
  new=copy.deepcopy(old);new['Id']=NEW;new['RootFS']['Layers']=['base','new'];new['Config']['Labels'].update({'io.ido.unified.source-commit':C.P.SOURCE_COMMIT,'io.ido.unified.source-manifest':self.compiled['manifestSha256']})
  return old,parent,new
 def test_same_parent_and_same_count(self):self.assertTrue(C.verify_image(*self.images(),self.compiled)['sameLayerCount'])
 def test_added_layer_refused(self):
  old,parent,new=self.images();new['RootFS']['Layers'].append('extra')
  with self.assertRaisesRegex(ValueError,'SIBLING_LAYERS'):C.verify_image(old,parent,new,self.compiled)
 def test_wrong_parent_refused(self):
  old,parent,new=self.images();new['RootFS']['Layers'][0]='other'
  with self.assertRaisesRegex(ValueError,'SIBLING_LAYERS'):C.verify_image(old,parent,new,self.compiled)
 def test_config_drift_refused(self):
  for field,value in [('Env',['SECRET=x']),('User','root'),('Cmd',['other']),('Entrypoint',[]),('WorkingDir','/')]:
   with self.subTest(field=field):
    old,parent,new=self.images();new['Config'][field]=value
    with self.assertRaisesRegex(ValueError,'CONFIG_CHANGED'):C.verify_image(old,parent,new,self.compiled)
 def test_platform_change_refused(self):
  old,parent,new=self.images();new['Architecture']='arm64'
  with self.assertRaisesRegex(ValueError,'IMAGE_PLATFORM'):C.verify_image(old,parent,new,self.compiled)
 def test_mutable_bookkeeping_not_identity(self):
  old,_,_=self.images();changed=copy.deepcopy(old);changed.update(Metadata=dict(LastTagTime='new'),Descriptor=dict(digest='manifest'),RepoTags=['tag'])
  self.assertEqual(B.image_identity(old),B.image_identity(changed))
  changed['RootFS']['Layers'].append('bad');self.assertNotEqual(B.image_identity(old),B.image_identity(changed))
 def test_no_removed_server_or_dependency_changes(self):
  data=C.candidate(self.bundle);data.pop(next(n for n in json.loads(self.original['payload/unified-release-source.json'])['files']))
  with patch.object(C,'candidate',return_value=data),self.assertRaisesRegex(ValueError,'REMOVED_SERVER_FILES'):C.compile_context(self.original,self.bundle,PARENT,'ido-launch0149-api-parent:'+JOB)

class FakeBoundary:
 def __init__(self,job):
  self.job=job;self.calls=[];self.auth_calls=0;self.tags={};self.container='live';self.fail_build=False;self.drift=False;self.wrong_builder=False;self.extra_layers=False;self.bad_probe=False;self.bad_ledger=False
  self.old=dict(Id=OLD,Os='linux',Architecture='amd64',RootFS=dict(Layers=['base','old']),Config={})
  self.parent=dict(Id=PARENT,Os='linux',Architecture='amd64',RootFS=dict(Layers=['base']),Config={})
  self.new=dict(Id=NEW,Os='linux',Architecture='amd64',RootFS=dict(Layers=['base','new']),Config={})
 def authenticate(self):
  self.auth_calls+=1
  return dict(report=dict(baselineAuthenticated=not(self.drift and self.auth_calls>1),fullRuntimeTreeVerified=True,apiImage=OLD,apiParentImage=PARENT,apiRecordedLayers=2),context={})
 def compile_context(self,*args):return dict(files={'Dockerfile':b'FROM fixture\n'},sourceCommit='fixed',manifestSha256='e'*64,contextPins={},parentImage=PARENT)
 def verify_image(self,*args):
  B.require(not self.extra_layers,'SIBLING_LAYERS');return dict(sameParent=True,sameLayerCount=True)
 def command(self,args,**kw):
  self.calls.append(args);encode=lambda v:json.dumps(v).encode()
  if args[0]=='info':return encode(dict(ID='local-engine',OSType='linux'))
  if args[:2]==['buildx','inspect']:return ('Driver: '+('remote' if self.wrong_builder else 'docker')+'\nEndpoint: default\n').encode()
  if args[:2]==['image','ls']:return b''
  if args[:2]==['image','inspect']:
   image=self.tags.get(args[2],args[2]);return encode([{OLD:self.old,PARENT:self.parent,NEW:self.new}[image]])
  if args[:2]==['image','tag']:self.tags[args[3]]=args[2];return b''
  if args[:2]==['container','inspect']:
   if args[2]=='live':return encode([dict(Id='live-id',Image=OLD,State=dict(Running=True))])
   return encode([dict(Id='probe-id',Image=NEW,Config=dict(Labels={'io.ido.launch0149.api-build':JOB}),State=dict(Running=False,ExitCode=0))])
  if args[0]=='build':
   if self.fail_build:raise ValueError('APIIMAGE_COMMAND_TIMEOUT')
   self.tags[args[args.index('--tag')+1]]=NEW;(self.job/'image.id').write_text(NEW);return b''
  if args[0]=='run':
   if self.bad_probe:raise ValueError('APIIMAGE_COMMAND_EXIT_1')
   if args[-1]=='/app/launch-ledger.mjs':return encode([] if self.bad_ledger else [dict(id=str(i) if i<136 else '0149_ai_experience_admission',checksum='f'*64) for i in range(137)])
   return b'{}'
  if args[:2]==['container','rm']:return b''
  raise AssertionError(args)
 def run(self):return B.build(authenticate=self.authenticate,command=self.command,compiler=self,bundle=b'',job=self.job,job_id=JOB,api_container='live',builder='default',scope='unit-fixture')

class BoundaryTests(unittest.TestCase):
 def setUp(self):self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.job=Path(self.temp.name);self.f=FakeBoundary(self.job)
 def test_complete_order_and_no_deployment(self):
  proof=self.f.run();self.assertFalse(proof['deploymentReady']);self.assertFalse(proof['productionHostVerified']);self.assertEqual(proof['probesPassed'],2)
  self.assertGreaterEqual(self.f.auth_calls,5);self.assertTrue((self.job/'ledger.json').is_file())
  probes=[c for c in self.f.calls if c[0]=='run']
  self.assertEqual([c[-2:] for c in probes], [['/app/verify-unified-image.mjs','e'*64], [NEW,'/app/launch-ledger.mjs']])
  for call in probes:
   self.assertIn('--read-only',call);self.assertIn('--network=none',call)
   self.assertIn('--cap-drop=ALL',call)
  self.assertLess(next(i for i,c in enumerate(self.f.calls) if c[0]=='build'),next(i for i,c in enumerate(self.f.calls) if c[0]=='run'))
  self.assertFalse(any(c[0] in ('exec','stop','restart','volume','network') for c in self.f.calls))
 def test_baseline_change_before_mutation(self):
  self.f.drift=True
  with self.assertRaisesRegex(ValueError,'BASELINE'):self.f.run()
  self.assertFalse(any(c[:2]==['image','tag'] for c in self.f.calls))
 def test_remote_builder_before_mutation(self):
  self.f.wrong_builder=True
  with self.assertRaisesRegex(ValueError,'BUILDER'):self.f.run()
  self.assertFalse((self.job/'parent-tag-intent.json').exists())
 def test_implicit_volume_before_mutation(self):
  self.f.old['Config']['Volumes']={'/app':{}}
  with self.assertRaisesRegex(ValueError,'IMPLICIT_IMAGE_ACTIONS'):self.f.run()
  self.assertFalse((self.job/'parent-tag-intent.json').exists())
 def test_build_timeout_no_automatic_retry_or_cleanup(self):
  self.f.fail_build=True
  with self.assertRaisesRegex(ValueError,'TIMEOUT'):self.f.run()
  self.assertEqual(sum(c[0]=='build' for c in self.f.calls),1)
  proof=json.loads((self.job/'failure.json').read_bytes());self.assertTrue(proof['outcomeRequiresInspection']);self.assertFalse(proof['automaticCleanup']);self.assertFalse((self.job/'result.json').exists())
 def test_layer_drift_does_not_run_candidate(self):
  self.f.extra_layers=True
  with self.assertRaisesRegex(ValueError,'SIBLING_LAYERS'):self.f.run()
  self.assertFalse(any(c[0]=='run' for c in self.f.calls))
 def test_probe_failure_retains_intent(self):
  self.f.bad_probe=True
  with self.assertRaisesRegex(ValueError,'COMMAND_EXIT'):self.f.run()
  self.assertTrue((self.job/'probe-0-intent.json').exists());self.assertFalse((self.job/'result.json').exists())
 def test_incomplete_ledger_refused(self):
  self.f.bad_ledger=True
  with self.assertRaisesRegex(ValueError,'LEDGER'):self.f.run()
  self.assertFalse((self.job/'result.json').exists())
 def test_existing_job_not_overwritten(self):
  (self.job/'inputs.json').write_bytes(b'existing')
  with self.assertRaises(FileExistsError):self.f.run()
  self.assertEqual((self.job/'inputs.json').read_bytes(),b'existing')

class CommandTests(unittest.TestCase):
 def command(self,code,**kw):return Command([sys.executable,'-I','-c',code],os.environ)([],**kw)
 def test_stdout_and_exit(self):self.assertEqual(self.command('print("ok")').strip(),b'ok')
 def test_nonzero_exit(self):
  with self.assertRaisesRegex(ValueError,'COMMAND_EXIT_7'):self.command('raise SystemExit(7)')
 def test_bounded_output(self):
  with self.assertRaisesRegex(ValueError,'OUTPUT_LIMIT'):self.command('print("x"*65536)',limit=1024)
 def test_timeout_reaps_client(self):
  with self.assertRaisesRegex(ValueError,'TIMEOUT'):self.command('import time;time.sleep(60)',seconds=.15)

@unittest.skipUnless(sys.platform=='linux' and os.geteuid()==0,'requires isolated Linux root filesystem')
class HostFileTests(unittest.TestCase):
 def setUp(self):
  self.root=Path('/run')/('ido-api-file-test-'+uuid.uuid4().hex);self.root.mkdir(mode=0o700);self.path=self.root/'input';self.path.write_bytes(b'fixed');self.path.chmod(0o600)
 def tearDown(self):
  for path in self.root.iterdir():path.unlink()
  self.root.rmdir()
 def test_read_regular_and_pin(self):self.assertEqual(H.safe_read(self.path,5,C.sha(b'fixed')),b'fixed')
 def test_wrong_pin(self):
  with self.assertRaisesRegex(ValueError,'FILE_PIN'):H.safe_read(self.path,5,'0'*64)
 def test_symlink(self):
  link=self.root/'link';link.symlink_to(self.path)
  with self.assertRaises(OSError):H.safe_read(link,5)
 def test_hardlink(self):
  os.link(self.path,self.root/'link')
  with self.assertRaisesRegex(ValueError,'FILE_METADATA'):H.safe_read(self.path,5)
 def test_group_writable(self):
  self.path.chmod(0o620)
  with self.assertRaisesRegex(ValueError,'FILE_METADATA'):H.safe_read(self.path,5)
 def test_directory_writable(self):
  self.root.chmod(0o720)
  with self.assertRaisesRegex(ValueError,'DIRECTORY_METADATA'):H.safe_read(self.path,5)
 def test_size_limit(self):
  with self.assertRaisesRegex(ValueError,'FILE_METADATA'):H.safe_read(self.path,4)
 def test_wrong_owner(self):
  os.chown(self.path,1000,1000)
  with self.assertRaisesRegex(ValueError,'FILE_METADATA'):H.safe_read(self.path,5)
 def test_fifo_does_not_block(self):
  fifo=self.root/'fifo';os.mkfifo(fifo)
  with self.assertRaisesRegex(ValueError,'FILE_METADATA'):H.safe_read(fifo,5)

class HostGateTests(unittest.TestCase):
 def test_no_receipt_or_arbitrary_flags(self):
  with patch.object(sys,'argv',['entry','build-api','--receipt','fake']),self.assertRaisesRegex(ValueError,'ARGUMENTS'):H.main()
 def test_wrong_host_refused_before_loading(self):
  with patch.object(sys,'argv',['entry','build-api']),patch.object(H.socket,'gethostname',return_value='isolated-test'),self.assertRaisesRegex(ValueError,'WRONG_HOST'):H.main()

if __name__=='__main__':unittest.main(verbosity=2)
