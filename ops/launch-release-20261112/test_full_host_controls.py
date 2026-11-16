"""Deterministic source/manager fixtures. No production authority or secret files."""
import copy,json,unittest,uuid
from pathlib import Path
from unittest.mock import patch
import remaining_control_sources as S
import core_control_sources as K
import retention_control_sources as R
import full_host_controls as F
import host_unit_control as H
import test_retention_control_sources as T

HERE=Path(__file__).resolve().parent
REVIEWED=(HERE/'control-source-inputs/remaining-controls.json').read_bytes()

def container():
 return dict(Id='1'*64,Image=S.IMAGE,Name='/'+S.NAME,RestartCount=0,
  State=dict(Running=True,Status='running',Paused=False,Restarting=False,Pid=123),
  Config=dict(Entrypoint=['docker-entrypoint.sh'],Cmd=['node','ops/staging/app-gateway/alipay-signer-entry.mjs'],User='0:0',WorkingDir='/app',Env=['NODE_ENV=production','NODE_VERSION=fixture','PATH=/usr/bin','YARN_VERSION=fixture']),
  HostConfig=dict(NetworkMode='none',PidMode='',IpcMode='private',Privileged=False,ReadonlyRootfs=True,AutoRemove=False,
   RestartPolicy=dict(Name='no',MaximumRetryCount=0),CapAdd=['CAP_SETGID','CAP_SETUID'],CapDrop=['ALL'],SecurityOpt=['no-new-privileges'],Devices=[],DeviceRequests=None),
  NetworkSettings=dict(Networks={'none':{}}),
  Mounts=[dict(Type='bind',Source=s,Destination=d,RW=w,Propagation='rprivate') for s,d,w in (
   ('/etc/ido-alipay-signer/20260910-v1/policy.json','/config/policy.json',False),
   ('/etc/ido-alipay/2021006197615874/prepared-20260910','/material',False),
   ('/run/ido-alipay-signer/socket','/run/ido-payment-socket',True))])

def fixture():
 # The observed raw signer unit/prestart bytes were deliberately not returned.
 # Test-only source substitutions are explicit; production pins stay unchanged.
 cat=S.catalog(REVIEWED);files={};configs={}
 for n,row in cat['units'].items():
  data=row.get('content','[Service]\n# explicit signer unit fixture\n').encode()
  row['sha256']=S.sha(data);files[row['path']]=data
  c=dict(Id=n,LoadState='loaded',FragmentPath=row['path'],DropInPaths=[],Transient=False,NeedDaemonReload=False,
   RefuseManualStart=False,RefuseManualStop=False,Conditions=[],Asserts=[],BindsTo=[],PartOf=[],OnFailure=[],OnSuccess=[],
   FailureAction='none',SuccessAction='none',StopWhenUnneeded=False,Requires=['sysinit.target'],Wants=[])
  if n.endswith('.service'):
   c['service']=dict(Type='simple' if n==S.SIGNER else 'oneshot',User='root' if n==S.SIGNER else '',Group='root' if n==S.SIGNER else '',Restart='on-failure' if n==S.SIGNER else 'no',KillMode='control-group',WatchdogUSec=0)
   for key in ('ExecStartPre','ExecStart','ExecStartPost','ExecStop','ExecStopPost','ExecReload'):
    a=row['commands'].get(key);c['service'][key]=[[a[0],a,False]] if a else []
  else:c['timer']=dict(Unit='certbot.service',TimersMonotonic=[],TimersCalendar=[['OnCalendar','*-*-* 00,12:00:00']],RandomizedDelayUSec=43200000000,Persistent=True,WakeSystem=False)
  configs[n]=c
 data=b'# explicit prestart source fixture\nassert True\n';files[S.PRESTART]=data
 cat['prestart'].update(sha256=S.sha(data),redactedAst=S.structure(data))
 return S.canonical(cat),files,configs,container()

class RemainingTests(unittest.TestCase):
 def setUp(self):self.raw,self.files,self.configs,self.c=fixture();self.reads=[]
 def read(self,p):self.reads.append(p.as_posix());return self.files[p.as_posix()]
 def observe(self):
  with patch.object(S,'CATALOG_SHA',S.sha(self.raw)):
   return S.observe(self.raw,read=self.read,manager=lambda n:copy.deepcopy(self.configs[n]),inspect=lambda:copy.deepcopy(self.c))
 def reject(self,code):
  with self.assertRaisesRegex(ValueError,code):self.observe()
 def test_reviewed_catalog_pin(self):
  self.assertEqual(S.catalog(REVIEWED)['evidenceBasis'],'reviewed-observed-source-not-historical-publisher-authentication')
  with self.assertRaisesRegex(ValueError,'CATALOG_PIN'):S.catalog(REVIEWED+b' ')
 def test_source_access_is_four_public_files_only(self):
  p=self.observe();self.assertEqual(set(self.reads),set(self.files));self.assertEqual(len(set(self.reads)),4)
  self.assertEqual([r['control'] for r in p.contribution()['units']],['stop','stop','observe'])
  self.assertFalse(p.summary()['historicalPublisherAuthenticated']);self.assertFalse(p.summary()['deploymentReady'])
 def test_prestart_bytes_changed(self):self.files[S.PRESTART]+=b'pass\n';self.reject('PRESTART_SOURCE')
 def test_unit_bytes_changed(self):self.files[S.UNIT]+=b'\n';self.reject('UNIT_BYTES')
 def test_manually_altered_loaded_stop(self):self.configs['certbot.service']['service']['ExecStop']=[['/bin/true',['/bin/true'],False]];self.reject('MANAGER_COMMAND')
 def test_additional_trigger(self):self.configs['certbot.timer']['OnFailure']=['other.service'];self.reject('MANAGER_TRIGGER')
 def test_unreviewed_override(self):self.configs[S.SIGNER]['DropInPaths']=['/unreviewed.conf'];self.reject('MANAGER_FILES')
 def test_namespace_sharing(self):self.c['HostConfig']['PidMode']='host';self.reject('SIGNER_ISOLATION')
 def test_network_added(self):self.c['NetworkSettings']['Networks']['backend']={};self.reject('SIGNER_NETWORKS')
 def test_network_mode(self):self.c['HostConfig']['NetworkMode']='host';self.reject('SIGNER_ISOLATION')
 def test_writable_material(self):self.c['Mounts'][1]['RW']=True;self.reject('SIGNER_MOUNTS')
 def test_extra_database_mount(self):self.c['Mounts'].append(dict(Type='bind',Source='/var/lib/db',Destination='/db',RW=True));self.reject('SIGNER_MOUNTS')
 def test_socket_redirected(self):self.c['Mounts'][2]['Source']='/run/docker.sock';self.reject('SIGNER_MOUNTS')
 def test_mount_order_is_not_drift(self):
  p=self.observe();self.c['Mounts'].reverse();self.assertTrue(p.verify_sources())
 def test_command_order_not_normalized(self):self.c['Config']['Cmd'].reverse();self.reject('SIGNER_COMMAND')
 def test_arbitrary_image(self):self.c['Image']='sha256:'+'2'*64;self.reject('SIGNER_IMAGE_OR_NAME')
 def test_environment_injection(self):self.c['Config']['Env'].append('NODE_OPTIONS=--import=/material/x');self.reject('SIGNER_ENV')
 def test_env_change_after_capture_is_rejected_without_returning_value(self):
  p=self.observe();self.c['Config']['Env'][0]='NODE_ENV=changed'
  with self.assertRaisesRegex(ValueError,'SIGNER_CHANGED'):p.verify_sources()
  self.assertNotIn('NODE_ENV',json.dumps(p.summary()))
 def test_device_access(self):self.c['HostConfig']['DeviceRequests']=[{'Driver':'fixture'}];self.reject('SIGNER_ACCESS')
 def test_changed_container_identity(self):
  p=self.observe();self.c['Id']='2'*64
  with self.assertRaisesRegex(ValueError,'SIGNER_CHANGED'):p.verify_sources()
 def test_stopped_signer(self):self.c['State']['Running']=False;self.reject('SIGNER_STATE')
 def test_config_drift_recheck(self):
  p=self.observe();self.configs[S.SIGNER]['service']['Restart']='always'
  with self.assertRaisesRegex(ValueError,'MANAGER_CHANGED'):p.recheck()
 def test_stopped_notify_watchdog_is_runtime_state(self):
  expected=dict(service=dict(Type='notify',WatchdogUSec=300000000,ExecStart=['fixture']))
  observed=copy.deepcopy(expected);observed['service']['WatchdogUSec']=0
  with patch.object(H.C,'observe',return_value={'fixture':True}),patch.object(H.C,'drained',return_value=True):
   self.assertEqual(H.stopped_configuration('fixture.service',expected,observed),observed)
  self.assertEqual(expected['service']['WatchdogUSec'],300000000)
 def test_zero_watchdog_requires_independent_drain(self):
  expected=dict(service=dict(Type='notify',WatchdogUSec=300000000));observed=dict(service=dict(Type='notify',WatchdogUSec=0))
  with patch.object(H.C,'observe',return_value={'fixture':True}),patch.object(H.C,'drained',return_value=False):
   with self.assertRaisesRegex(ValueError,'WATCHDOG_ZERO_WITH_LIVE_PROCESS'):H.stopped_configuration('fixture.service',expected,observed)
 def test_watchdog_different_positive_interval_stays_mismatch(self):
  expected=dict(service=dict(Type='notify',WatchdogUSec=300000000));observed=dict(service=dict(Type='notify',WatchdogUSec=100000000))
  self.assertNotEqual(H.stopped_configuration('fixture.service',expected,observed),observed)

class CompositionTests(unittest.TestCase):
 setUp,read,observe=RemainingTests.setUp,RemainingTests.read,RemainingTests.observe
 def compose(self):
  remaining=self.observe();files,cfg,names=T.fixture()
  legacy=R.observe(T.RAW,read=lambda p:files[p.as_posix()],configuration=lambda n:copy.deepcopy(cfg[n]),discover=lambda:list(names))
  core_names=[K.MAIN,K.RECOVERY,K.BACKUP+'.service',K.BACKUP+'.timer',K.RETENTION+'.service',K.RETENTION+'.timer']
  core_sources={'/fixture/runtime/'+str(i):S.sha(b'fixture') for i in range(122)}
  roles={role:dict(role=role,timer=prefix+'.timer',service=prefix+'.service',sourceEvidenceSha256='1'*64,lockProtocol='original-root-lease-before-and-throughout') for role,prefix in (('backup',K.BACKUP),('review33-retention',K.RETENTION))}
  core=K.CoreProof(core_sources,{n:dict(Id=n) for n in core_names},{n:'observe' if n==K.RECOVERY else 'fence' for n in core_names},roles,dict(manifestSha256='2'*64,templateSha256='3'*64),lambda p:b'fixture')
  proof=F.FullProof(core,legacy,remaining)
  plan=dict(operationId=str(uuid.uuid4()),authoritySha256=K.AUTHORITY,fromManifestSha256='2'*64,fromTemplateSha256='3'*64,triggerInventorySha256=S.sha(proof.inventory_raw))
  return proof,plan,files
 def test_exact_full_scope(self):
  p,plan,_=self.compose();raw=p.contract(plan)
  self.assertTrue(p.authenticate_contract(raw,plan));self.assertTrue(p.authenticate_inventory(p.inventory_raw,p.selection))
  self.assertEqual(len(p.units),89);self.assertEqual(len(p.sources),206);self.assertEqual(len(p.inventory['domains']),6)
  self.assertEqual(sum(x['control']=='stop' for x in p.units),82)
  self.assertEqual(sum(x['control']=='fence' for x in p.units),5)
  self.assertFalse(p.summary()['completeHostWriterClosure'])
 def change(self,fn):
  p,plan,_=self.compose();v=json.loads(p.contract(plan));fn(v)
  with self.assertRaisesRegex(ValueError,'CONTRACT_EXACT_SET'):p.authenticate_contract(S.canonical(v),plan)
 def test_missing_one_old_disabled_unit(self):self.change(lambda v:v['units'].pop(12))
 def test_extra_unit(self):self.change(lambda v:v['units'].append(dict(name='unknown.service')))
 def test_missing_source(self):self.change(lambda v:v['sources'].pop(next(iter(v['sources']))))
 def test_extra_source_cannot_self_authorize(self):self.change(lambda v:v['sources'].update({'/unreviewed.py':'0'*64}))
 def test_changed_control(self):self.change(lambda v:v['units'][0].update(control='observe'))
 def test_changed_operation(self):self.change(lambda v:v.update(operationId=str(uuid.uuid4())))
 def test_changed_plan_baseline(self):
  p,plan,_=self.compose();plan['fromTemplateSha256']='4'*64
  with self.assertRaisesRegex(ValueError,'PLAN_BASELINE'):p.authenticate_contract(p.contract(plan),plan)
 def test_changed_inventory_not_accepted(self):
  p,_,_=self.compose()
  with self.assertRaisesRegex(ValueError,'INVENTORY_EXACT_SET'):p.authenticate_inventory(p.inventory_raw+b' ',p.selection)
 def test_source_drift_after_composition(self):
  p,plan,files=self.compose();files[next(iter(p.legacy.sources))]+=b'\n'
  with self.assertRaisesRegex(ValueError,'SOURCE_CHANGED'):p.authenticate_contract(p.contract(plan),plan)
 def test_snapshot_is_not_authority(self):
  with self.assertRaisesRegex(ValueError,'AUTHENTICATED_COMPONENTS'):F.FullProof({}, {}, {})
 def controls(self):
  from types import SimpleNamespace
  p,plan,_=self.compose();journal=SimpleNamespace(plan=plan)
  class ExplicitFixture:
   def __init__(self,j,raw,auth):
    self.applied=False;self.raw=raw;self.journal=j;self.fail=False
    assert j is journal and auth(raw,j.plan) is True
   def verify(self):return True
   def verify_stopped(self):
    if self.fail:raise ValueError('FIXTURE_REACTIVATED')
    return True
   def apply(self,j,t):assert j is journal;self.applied=True;return dict(explicitFixture=True)
  with patch.object(F.H,'HostUnitControl',ExplicitFixture):c=F.MaintenanceControls(p,journal)
  return c,journal
 def test_callbacks_share_same_parent_and_inventory(self):
  c,j=self.controls();a=c.flow_arguments()
  self.assertEqual(a['selection'],c.proof.selection);self.assertEqual(a['full_inventory_raw'],c.proof.inventory_raw)
  self.assertTrue(a['authenticate_inventory'](a['full_inventory_raw'],a['selection']))
  self.assertEqual(a['prepare_other_controls'](j,None),dict(explicitFixture=True));self.assertTrue(c.host.applied)
 def test_controls_are_ready_before_suppression(self):
  c,_=self.controls();v=c.other_controls(c.proof.inventory_raw)
  self.assertEqual({k:r['state'] for k,r in v.items()},{'legacy-retention':'ready-to-suppress','certbot':'ready-to-suppress','signer':'verified-no-writes'})
 def test_suppressed_requires_live_fence_and_drain_check(self):
  c,_=self.controls();c.host.applied=True
  self.assertEqual(c.other_controls(c.proof.inventory_raw)['certbot']['state'],'suppressed')
  c.host.fail=True
  with self.assertRaisesRegex(ValueError,'FIXTURE_REACTIVATED'):c.other_controls(c.proof.inventory_raw)

if __name__=='__main__':
 suite=unittest.TestSuite([unittest.defaultTestLoader.loadTestsFromTestCase(RemainingTests),
  unittest.TestSuite(CompositionTests(n) for n in CompositionTests.__dict__ if n.startswith('test_'))])
 result=unittest.TextTestRunner(verbosity=2).run(suite)
 raise SystemExit(not result.wasSuccessful())
