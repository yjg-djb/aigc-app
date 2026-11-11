"""Local-only controller tests. Real quota rehearsal bytes; explicitly synthetic successor IDs.
Never invokes Docker, server commands, a build, paid models or a runtime entry point.
"""
import ast
import copy
import importlib.util
import json
import tempfile
import types
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
HERE=ROOT/'ops/creation-display-release-20261111'
WORK=ROOT/'.tmp/ai-quota-release-20261110-v1'

def load(name,path):
 spec=importlib.util.spec_from_file_location(name,path);value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value

class SwitchTests(unittest.TestCase):
 def setUp(self):
  self.M=load('creation_test_switch',HERE/'switch-creation.py');M=self.M
  self.before_raw=(WORK/'local-image-receipt.json').read_bytes()
  self.before_receipt=json.loads(self.before_raw)
  manifest=(WORK/'runtime/ai-deployment-manifest.json').read_bytes()
  self.before={n:(WORK/'runtime'/n).read_bytes() for n in json.loads(manifest)['files']}
  self.before['ai-deployment-manifest.json']=manifest
  # Successor values are intentionally synthetic: this is not a host/image receipt.
  self.receipt={**self.before_receipt,'apiImage':'sha256:'+'b'*64,'failedApiImage':self.before_receipt['apiImage'],
   'sourceCommit':'c'*40,'sourceManifestSha256':'d'*64}
  M.BEFORE_RECEIPT=self.before_receipt;M.BEFORE_RECEIPT_SHA=M.sha(self.before_raw);M.BEFORE_PINS=M.runtime_pins(self.before)
  M.HOST_RECEIPT=self.receipt;M.HOST_RECEIPT_SHA=M.sha(M.canonical(self.receipt))
  self.after=M.derive_runtime(self.before,M.BEFORE_PINS,self.before_receipt,self.receipt);M.PINS=M.runtime_pins(self.after)
  self.X=types.SimpleNamespace(V7_ROOT=M.BEFORE,V7=M.BEFORE_PINS,FOLDER=M.BEFORE_FOLDER,ID='34bcd68236c945dcaa6c181b1d505867',SCHEMA_HEAD='0148_display_payload_erasure_candidate')
  agent=json.loads(self.before['runtime/linux-runtime-template.json'])['compose']['services']['agent']['image']
  self.D7=types.SimpleNamespace(IMAGE=self.before_receipt['apiImage'],AGENT_IMAGE=agent)
  self.D8=types.SimpleNamespace(IMAGE=self.receipt['apiImage'],AGENT_IMAGE=agent)

 def test_precise_delta_and_all_dependent_hashes(self):
  M=self.M
  self.assertEqual(len(self.before),110);self.assertEqual(set(self.before),set(self.after))
  self.assertEqual(M.sha(self.after[M.EDGE]),M.EDGE_AFTER_SHA)
  old=self.before[M.EDGE];at=old.index(M.EDGE_ANCHOR);new=self.after[M.EDGE]
  self.assertEqual(new[:at],old[:at]);self.assertEqual(new[at+112:],old[at:])
  manifest=json.loads(self.after['ai-deployment-manifest.json']);template=json.loads(self.after['runtime/linux-runtime-template.json'])
  self.assertEqual(manifest['destination'],M.AFTER);self.assertEqual(manifest['parentManifestSha256'],M.BEFORE_PINS['manifest'])
  self.assertEqual(manifest['newTemplateSha256'],M.PINS['template'])
  self.assertIn(M.PINS['template'].encode(),self.after['runtime/linux-runtime.py'])
  for name,pin in manifest['files'].items():self.assertEqual(pin,M.pin(self.after[name]),name)
  for item in template['launchers']:self.assertEqual({k:item[k] for k in ('bytes','sha256')},M.pin(self.after['release/'+self.X.ID+'/'+item['name']]))
  for name,raw in self.before.items():
   if name.startswith('management-web/'):self.assertEqual(raw,self.after[name])
  original=json.loads(self.before['runtime/linux-runtime-template.json'].replace(M.BEFORE.encode(),M.AFTER.encode()))
  original['compose']['services']['api']['image']=self.receipt['apiImage']
  next(x for x in original['launchers'] if x['name']=='remote-edge.mjs').update(M.pin(new))
  self.assertEqual(template,original)
  self.assertEqual(manifest['creationDisplayRepairRelease']['schemaChanges'],0)
  self.assertEqual(manifest['creationDisplayRepairRelease']['agentChanged'],False)

 def test_rejects_altered_baseline_and_lineage(self):
  M=self.M
  for name in [M.EDGE,'runtime/linux-start.py','management-web/index.html','ai-deployment-manifest.json']:
   with self.subTest(name=name):
    altered={**self.before,name:self.before[name]+b' '}
    with self.assertRaises(ValueError):M.derive_runtime(altered,M.BEFORE_PINS,self.before_receipt,self.receipt)
  for values in [dict(failedApiImage='sha256:'+'a'*64),dict(apiImage=self.before_receipt['apiImage']),dict(sourceCommit=self.before_receipt['sourceCommit'])]:
   with self.subTest(values=values),self.assertRaises(ValueError):M.derive_runtime(self.before,M.BEFORE_PINS,self.before_receipt,{**self.receipt,**values})
  with self.assertRaisesRegex(ValueError,'CREATION_EDGE_BASELINE_CHANGED'):M.patch_edge(self.after[M.EDGE])

 def test_reproduces_historical_quota_runtime_without_importing_startup(self):
  M=self.M
  helper=load('creation_legacy_derivation',ROOT/'ops/crowdfunding-cover-20261110/derive-switch.py')
  X,R,U,files,D1,*rest=helper.derive_local();plan_raw=rest[-1]
  web={n.removeprefix('web/'):b for n,b in files.items() if n.startswith('web/')}
  D7,D8,e7,e8=M.derive(X,R,U,files,D1,lambda n:(ROOT/'.tmp/live-runtime/live-review32'/n).read_bytes(),web,plan_raw)
  self.assertEqual(e7,self.before);self.assertEqual(e8,self.after)
  self.assertEqual(D7.IMAGE,self.before_receipt['apiImage']);self.assertEqual(D8.IMAGE,self.receipt['apiImage']);self.assertEqual(D7.AGENT_IMAGE,D8.AGENT_IMAGE)

 def test_unsealed_controller_cannot_execute(self):
  fresh=load('creation_unsealed',HERE/'switch-creation.py')
  for action in ('preflight-creation','switch-creation','prune-creation-review33'):
   with self.subTest(action=action),self.assertRaisesRegex(ValueError,'CREATION_UNSEALED_CONTROLLER'):fresh.main(action)

 def test_success_and_each_failure_phase_keep_single_start_boundary(self):
  M=self.M
  class Base:
   def complete_record(self,key):return dict(schemaChanges=9)
  class Retention:
   def disable_own(self,host):host.events.append('disable-own')
  S=types.SimpleNamespace(RETENTION=Retention())
  for failed in [None,'close','backup','stop','select','start','agent','handover','reopen']:
   with self.subTest(failed=failed),tempfile.TemporaryDirectory() as temp:
    root=Path(temp);C=types.SimpleNamespace(PRIVATE=root,read=lambda p,**k:p.read_bytes(),fsync_directory=lambda p:None)
    K=M.cover_class(Base,S,C,self.X,None,self.D7,self.D8,self.before,self.after,lambda:True)
    class Case(K):
     def __init__(self):
      self.folder=root/'case';self.events=[];self.intent=None;self.initial_raw=b'{}';self.cleanup_mode=False;self.retention_swapped=False;self.key='before';self.open=True
      self.window=types.SimpleNamespace(clock=lambda:0,elapsed=lambda a,b:0);self.reader=types.SimpleNamespace(read=lambda:{})
      self.units=types.SimpleNamespace(UNITS=('owned.service',));gate=root/'gate';gate.mkdir();self.gates={'before':types.SimpleNamespace(DIRECTORY=gate,RECORD=b'open')}
      self.health=types.SimpleNamespace(verify_ready=lambda k,o:k==self.key and o==self.open)
      def write(p,b,mode):p.write_bytes(b);self.open=True
      C.write_new=write
     def lease(self):return True
     def precheck(self):return True
     def live_review(self):return dict(schema='0148')
     def record(self,n,v):(self.folder/(n+'.json')).write_text(json.dumps(v));self.events.append(n)
     def selected(self):return self.key
     def close_gates(self):self.open=False;self.action('close')
     def live_database(self):return True
     def ai_state(self,*a):return True
     def verify_startup_tls(self):return True
     def action(self,n):
      self.events.append(n)
      if n==failed:raise ValueError('TEST_FAILURE')
     def backup(self):self.action('backup')
     def systemctl(self,*a,**k):self.action('stop')
     def stopped(self):return True
     def select(self):self.action('select');self.key='after'
     def start(self,key):self.action('start')
     def agent_capabilities(self):self.action('agent')
     def erasure_catalog(self):return True
     def swap_retention(self):self.retention_swapped=True;self.action('handover')
     def reopen(self,key):self.action('reopen');self.open=True
     def stop_if_needed(self):self.events.append('cleanup-stop')
    case=Case();result=case.switch()
    if failed is None:self.assertEqual(result['status'],'creation-display-live');self.assertTrue(case.open);self.assertEqual(case.events.count('start'),1)
    elif failed in ('close','backup'):self.assertEqual(result['status'],'creation-switch-stopped-before-restart');self.assertTrue(case.open);self.assertNotIn('start',case.events)
    else:
     self.assertEqual(result['status'],'creation-switch-recovery-required');self.assertFalse(case.open);self.assertLessEqual(case.events.count('start'),1);self.assertIn('cleanup-stop',case.events)
    self.assertFalse(any('reverse' in event or 'migrate' in event for event in case.events))

 def predecessor_case(self,temp):
  M=self.M;private=Path(temp);systemd=private/'systemd';systemd.mkdir();previous=private/M.BEFORE_FOLDER;previous.mkdir()
  source=(WORK/'sealed/switch.py').read_bytes();tree=ast.parse(source)
  factory=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='host_class')
  klass=next(n for n in factory.body if isinstance(n,ast.ClassDef));method=next(n for n in klass.body if isinstance(n,ast.FunctionDef) and n.name=='complete_record')
  env={'manifest':M.PINS['manifest']};exec(compile(ast.Module(body=[method],type_ignores=[]),'actual-complete-record','exec'),env)
  Base=type('Base',(),{'complete_record':env['complete_record']})
  R=types.ModuleType('test_retention');exec(compile((WORK/'sealed/retention.py').read_bytes(),'retention.py','exec'),R.__dict__);R.ROOT=systemd
  R.unit_state=lambda host,name:(b'enabled',b'active') if name==R.NAME else (b'disabled',b'inactive')
  C=types.SimpleNamespace(PRIVATE=private,read=lambda p,**k:p.read_bytes());S=types.SimpleNamespace(RETENTION=R)
  K=M.cover_class(Base,S,C,self.X,None,self.D7,self.D8,self.before,self.after,lambda:True)
  host=K();host.C=C;host.systemctl=lambda *a,**k:b'inactive\n'
  oldraw=(WORK/'sealed-switch-local.py').read_bytes();M.PREVIOUS_SCRIPT_SHA=M.sha(oldraw);(previous/'maintenance.py').write_bytes(oldraw)
  expected={**Base.complete_record(host,'after'),'manifestSha256':M.BEFORE_PINS['manifest'],'schemaChanges':0,'crowdfundingCoverFixLive':True,'aiQuotaAccountsLive':True,
   'apiImage':M.BEFORE_RECEIPT['apiImage'],'agentImage':self.D7.AGENT_IMAGE,'agentPolicyChanged':False,'retentionOwner':M.BEFORE_FOLDER,'imageReceiptSha256':M.BEFORE_RECEIPT_SHA}
  (previous/'complete.json').write_text(json.dumps(expected))
  for path,(raw,mode) in host.previous_units().items():path.write_bytes(raw)
  return host,previous,expected,oldraw

 def test_exact_quota_predecessor_and_retention_handoff_inputs(self):
  with tempfile.TemporaryDirectory() as temp:
   host,previous,expected,oldraw=self.predecessor_case(temp);host.verify_previous()
   for key in ('manifestSha256','apiImage','agentImage','aiQuotaAccountsLive','retentionOwner','servicesHealthy','imageReceiptSha256'):
    with self.subTest(key=key):
     (previous/'complete.json').write_text(json.dumps({**expected,key:'wrong'}))
     with self.assertRaisesRegex(ValueError,'CREATION_PREVIOUS_NOT_COMPLETE'):host.verify_previous()
   (previous/'complete.json').write_text(json.dumps(expected));(previous/'maintenance.py').write_bytes(oldraw+b'\n')
   with self.assertRaisesRegex(ValueError,'CREATION_PREVIOUS_RUNNER_CHANGED'):host.verify_previous()
   (previous/'maintenance.py').write_bytes(oldraw);(previous/'failure.json').write_text('{}')
   with self.assertRaisesRegex(ValueError,'CREATION_PREVIOUS_FAILURE'):host.verify_previous()

 def test_all_eight_private_routes_need_exact_cache_header_without_private_reads(self):
  M=self.M
  class Base:
   def model_card_edge_health(self):return True
  C=types.SimpleNamespace(PRIVATE=Path('/synthetic-private'));S=types.SimpleNamespace(RETENTION=object())
  K=M.cover_class(Base,S,C,self.X,None,self.D7,self.D8,self.before,self.after,lambda:True)
  host=K();calls=[]
  for selected,cache in [('before','no-store'),('after','private, no-store')]:
   host.selected=lambda:selected
   def request(method,path):calls.append((method,path));return (404 if '?access_token=' in path else 401),cache
   host.https_cache=request;self.assertTrue(host.model_card_edge_health())
  self.assertEqual(len(calls),20);self.assertTrue(all(method=='GET' for method,path in calls))
  host.https_cache=lambda method,path:(401,'no-store')
  with self.assertRaisesRegex(ValueError,'CREATION_PRIVATE_IMAGE_EDGE_NOT_LIVE'):host.private_image_edge_health()

 def test_full_inherited_labels_and_layer_metadata_not_only_custom_labels(self):
  M=self.M;receipt=self.receipt
  baseline={'Id':receipt['failedApiImage'],'Config':{'Labels':{'base-label':'keep','io.ido.unified.parent-image':'parent'}},'RootFS':{'Layers':['1','2']}}
  labels={**baseline['Config']['Labels'],'io.ido.unified.source-commit':receipt['sourceCommit'],'io.ido.unified.source-manifest':receipt['sourceManifestSha256']}
  receipt={**receipt,'labels':{k:v for k,v in labels.items() if k.startswith('io.ido.unified.')},'layers':2}
  image={'Id':receipt['apiImage'],'Config':{'Labels':labels},'RootFS':{'Layers':['3','4']}}
  self.assertTrue(M.verify_image_metadata(image,baseline,receipt))
  bad=copy.deepcopy(image);bad['Config']['Labels']['base-label']='changed'
  with self.assertRaisesRegex(ValueError,'CREATION_IMAGE_LABELS_CHANGED'):M.verify_image_metadata(bad,baseline,receipt)
  bad=copy.deepcopy(image);bad['RootFS']['Layers'].append('5')
  with self.assertRaisesRegex(ValueError,'CREATION_IMAGE_LAYERS_CHANGED'):M.verify_image_metadata(bad,baseline,receipt)

if __name__=='__main__':unittest.main(verbosity=2)
