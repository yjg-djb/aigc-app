"""Offline orchestration tests; historical image evidence is explicitly replayed.

These tests do not execute Docker or attest host readiness or current image state.
"""
import copy,hashlib,importlib.util,json,os,tempfile,unittest
from pathlib import Path
import release_prepare as P

HERE=Path(__file__).absolute().parent
REPO=Path(os.environ.get('IDO_RELEASE_REPO',str(HERE.parents[1])))
OPS=REPO/'ops/launch-release-20261112'
def module(name,path):
 spec=importlib.util.spec_from_file_location(name,path);value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value
D=module('test_prepare_derive',OPS/'runtime-derive.py');M=module('test_prepare_web',OPS/'management-web-derive.py')

class Replay:
 production=False
 def __init__(self):
  self.files=D.read_runtime(REPO/'.tmp/creation-display-release-20261111-v1/runtime',D.LOCAL_PINS)
  self.api=json.loads((OPS/'api-image-evidence/docker-formal/candidate/result.json').read_bytes())
  self.agent=json.loads((OPS/'agent-image-evidence/docker-formal/result.json').read_bytes())
  self.ledger=(OPS/'api-image-evidence/docker-formal/candidate/ledger.json').read_bytes();self.calls=[];self.captures=0;self.engine_calls=0
  self.report=dict(baselineAuthenticated=True,fullRuntimeTreeVerified=True,manifestSha256=D.LOCAL_PINS['manifest'],templateSha256=D.LOCAL_PINS['template'],apiImage=self.api['originalImage'],apiParentImage=self.api['parentImage'],apiRecordedLayers=self.api['sourceLayers'],agentImage=self.agent['sourceImage'],fixtureOnly=True)
  # Context identity is synthetic here; the existing builder already validates
  # the complete authenticated context. This is not an authority acceptance test.
  self.context={str(n):b'fixture-context' for n in range(154)}
 def capture(self):
  self.captures+=1;return dict(report=dict(self.report,observedAt=str(self.captures)),files=dict(self.files),context=dict(self.context))
 def engine(self):self.engine_calls+=1;return 'explicit-replay-engine'
 def build(self,role):self.calls.append(role);return copy.deepcopy(self.api if role=='api' else self.agent),self.ledger if role=='api' else None
 def verify_candidate(self,role,result):
  # This callback deliberately has no live Docker evidence. Scope stays local.
  P.require(result['candidateImage']==(self.api if role=='api' else self.agent)['candidateImage'],'REPLAY_CANDIDATE')

class PrepareTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory(prefix='ido-prepare-test-');self.job=Path(self.tmp.name);self.a=Replay();self.web=(HERE/'release-prepare-inputs/web.json.gz').read_bytes();self.public=(HERE/'release-prepare-inputs/recipient-public.json').read_bytes()
 def tearDown(self):self.tmp.cleanup()
 def run_prepare(self):return P.prepare(adapter=self.a,job=self.job,D=D,M=M,web_bundle=self.web,recipient_raw=self.public)
 def failure(self):return json.loads((self.job/'failure.json').read_bytes())
 def test_replay_joins_two_results_and_exact_runtime(self):
  result=self.run_prepare();self.assertEqual(self.a.calls,['api','agent']);self.assertFalse(result['productionHostVerified']);self.assertFalse(result['wholePackageRehearsal']);self.assertFalse(result['deploymentReady']);self.assertFalse(result['independentRecoveryCustodyVerified'])
  template=json.loads((self.job/'runtime'/D.TEMPLATE).read_bytes());services=template['compose']['services']
  for role in ('api','agent'):self.assertEqual(services[role]['image'],result['images'][role])
  self.assertEqual(result['recipientId'],json.loads(self.public)['recipientId']);self.assertEqual(result['ledgerEntries'],137)
  actual={p.relative_to(self.job/'runtime').as_posix():p.read_bytes() for p in (self.job/'runtime').rglob('*') if p.is_file()};self.assertEqual(P.verify_output(actual,D),result['runtimePins'])
 def test_agent_failure_retains_api_and_no_runtime(self):
  original=self.a.build
  def fail(role):
   if role=='agent':raise ValueError('TEST_AGENT_TIMEOUT')
   return original(role)
  self.a.build=fail
  with self.assertRaisesRegex(ValueError,'TEST_AGENT_TIMEOUT'):self.run_prepare()
  self.assertEqual(self.failure()['completedBuilds'],['api']);self.assertEqual(self.failure()['pendingIntent'],'build-agent');self.assertFalse(self.failure()['automaticRetry']);self.assertFalse((self.job/'runtime').exists())
 def test_api_failure_never_calls_agent(self):
  self.a.api['status']='refused'
  with self.assertRaisesRegex(ValueError,'BUILD_PROOF'):self.run_prepare()
  self.assertEqual(self.a.calls,['api']);self.assertEqual(self.failure()['completedBuilds'],[])
 def test_cross_source_refused(self):
  self.a.agent['sourceCommit']='0'*40
  with self.assertRaisesRegex(ValueError,'BUILD_PROOF'):self.run_prepare()
  self.assertFalse((self.job/'runtime').exists())
 def test_wrong_baseline_image(self):
  self.a.report['apiImage']='sha256:'+'0'*64
  with self.assertRaisesRegex(ValueError,'API_BASELINE'):self.run_prepare()
  self.assertEqual(self.a.calls,['api'])
 def test_wrong_api_layer_count(self):
  self.a.api['candidateLayers']+=1
  with self.assertRaisesRegex(ValueError,'API_BASELINE'):self.run_prepare()
 def test_wrong_agent_layers(self):
  self.a.agent['candidateLayers']=168
  with self.assertRaisesRegex(ValueError,'AGENT_BASELINE'):self.run_prepare()
 def test_scope_cannot_upgrade_replay(self):
  self.a.production=True
  with self.assertRaisesRegex(ValueError,'BUILD_SCOPE'):self.run_prepare()
 def test_ledger_bytes_mismatch(self):
  self.a.ledger+=b' '
  with self.assertRaisesRegex(ValueError,'LEDGER_BINDING'):self.run_prepare()
 def test_ledger_semantic_mismatch(self):
  ledger=json.loads(self.a.ledger);ledger[-1]['checksum']='0'*64;self.a.ledger=P.canonical(ledger);self.a.api['ledgerSha256']=P.sha(self.a.ledger)
  with self.assertRaises(ValueError):self.run_prepare()
  self.assertEqual(self.a.calls,['api'])
 def test_engine_changes_after_api(self):
  self.a.engine=lambda:'changed-engine' if self.a.calls else 'initial-engine'
  with self.assertRaisesRegex(ValueError,'ENGINE_CHANGED'):self.run_prepare()
  self.assertEqual(self.a.calls,['api'])
 def test_context_changes_after_api(self):
  original=self.a.build
  def change(role):
   result=original(role);self.a.context['0']=b'changed';return result
  self.a.build=change
  with self.assertRaisesRegex(ValueError,'BASELINE_CHANGED'):self.run_prepare()
  self.assertEqual(self.a.calls,['api'])
 def test_runtime_changes_after_api(self):
  original=self.a.build
  def change(role):
   result=original(role);self.a.files[D.TEMPLATE]+=b' ';return result
  self.a.build=change
  with self.assertRaises(ValueError):self.run_prepare()
  self.assertFalse((self.job/'runtime').exists())
 def test_candidate_disappears(self):
  self.a.verify_candidate=lambda role,result:P.require('agent' not in self.a.calls,'TEST_CANDIDATE_MISSING')
  with self.assertRaisesRegex(ValueError,'TEST_CANDIDATE_MISSING'):self.run_prepare()
  self.assertFalse((self.job/'runtime').exists())
 def test_bad_public_refused_before_build(self):
  public=json.loads(self.public);public['recipientId']='0'*64;self.public=P.canonical(public)
  with self.assertRaisesRegex(ValueError,'RECIPIENT_PIN'):self.run_prepare()
  self.assertEqual(self.a.calls,[])
 def test_bad_web_refused_before_build(self):
  import gzip
  data=json.loads(gzip.decompress(self.web));data['sourceCommit']='0'*40;self.web=gzip.compress(P.canonical(data))
  with self.assertRaisesRegex(ValueError,'WEB_BUNDLE_SCHEMA'):self.run_prepare()
  self.assertEqual(self.a.calls,[])
 def test_nonempty_job_refused(self):
  (self.job/'already').write_bytes(b'preserve')
  with self.assertRaisesRegex(ValueError,'FRESH_JOB'):self.run_prepare()
  self.assertEqual((self.job/'already').read_bytes(),b'preserve');self.assertEqual(self.a.calls,[])
 def test_no_service_side_effect_receipt_allowed(self):
  self.a.api['servicesChanged']=True
  with self.assertRaisesRegex(ValueError,'BUILD_SIDE_EFFECTS'):self.run_prepare()
 def test_web_member_corruption(self):
  import base64,gzip
  data=json.loads(gzip.decompress(self.web));name=next(n for n in data['files'] if n.endswith('.js'));data['files'][name]=base64.b64encode(b'corrupt').decode();self.web=gzip.compress(P.canonical(data))
  with self.assertRaises(ValueError):self.run_prepare()
  self.assertEqual(self.a.calls,[])
 def test_host_input_pins(self):
  host=module('test_host_prepare',HERE/'host_release_prepare.py')
  for name,pin in host.CODE_PINS.items():
   path=(HERE if (HERE/name).is_file() else OPS)/name;self.assertEqual(P.sha(path.read_bytes()),pin,name)
  for name,pin in host.INPUT_PINS.items():
   path=(HERE if (HERE/name).is_file() else OPS)/name;raw=path.read_bytes();self.assertEqual(dict(bytes=len(raw),sha256=P.sha(raw)),pin,name)

if __name__=='__main__':unittest.main(verbosity=2)
