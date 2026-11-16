"""Publisher catalog + explicit manager fixtures, no service mutations or SQL."""
import copy,json,unittest
from pathlib import Path
import retention_control_sources as S

HERE=Path(__file__).resolve().parent
RAW=(HERE/'control-source-inputs/retention-units.json').read_bytes()
CAT=S.catalog(RAW)

def fixture():
 files={S.SYSTEMD+n:r['content'].encode() for n,r in CAT['units'].items()};configs={}
 for name,row in CAT['units'].items():
  c=dict(Id=name,LoadState='loaded',FragmentPath=S.SYSTEMD+name,DropInPaths=[],Transient=False,NeedDaemonReload=False,RefuseManualStart=False,RefuseManualStop=False,Conditions=[],Asserts=[],BindsTo=[],PartOf=[],OnFailure=[],OnSuccess=[],FailureAction='none',SuccessAction='none',StopWhenUnneeded=False,Requires=['sysinit.target','system.slice'],Wants=[])
  if name.endswith('.service'):
   argv=next(x for x in row['content'].splitlines() if x.startswith('ExecStart=')).split('=',1)[1].split()
   c['service']=dict(Type='oneshot',User='root',Group='',Restart='no',KillMode='control-group',WatchdogUSec=0,ExecStart=[['/usr/bin/python3',argv,False]],ExecStartPre=[],ExecStartPost=[],ExecStop=[],ExecStopPost=[],ExecReload=[])
  else:c['timer']=dict(Unit=name[:-6]+'.service',TimersMonotonic=[],TimersCalendar=[['OnCalendar','*-*-* 04:20:00 Asia/Shanghai']],RandomizedDelayUSec=600000000,Persistent=True,WakeSystem=False)
  configs[name]=c
 return files,configs,sorted(CAT['units'])

class Tests(unittest.TestCase):
 def setUp(self):
  self.files,self.configs,self.names=fixture();self.reads=[]
  self.service=next(n for n in self.names if not n.startswith(S.CURRENT) and n.endswith('.service'))
  self.timer=self.service[:-8]+'.timer'
 def read(self,p):self.reads.append(p.as_posix());return self.files[p.as_posix()]
 def observe(self):return S.observe(RAW,read=self.read,configuration=lambda n:copy.deepcopy(self.configs[n]),discover=lambda:list(self.names))
 def reject(self,code):
  with self.assertRaisesRegex(ValueError,code):self.observe()
 def test_catalog_is_bound(self):
  for raw in (RAW+b' ',RAW.replace(b'User=root',b'User=test',1)):
   with self.assertRaisesRegex(ValueError,'CATALOG_PIN'):S.catalog(raw)
 def test_80_legacy_current_core_separate(self):
  proof=self.observe();c=proof.contribution();self.assertEqual(len(c['units']),80)
  self.assertTrue(all(x['control']=='stop' for x in c['units']))
  self.assertFalse(any(S.CURRENT in p for p in self.reads))
  self.assertTrue(all(p.startswith('/etc/systemd/system/') for p in self.reads))
  self.assertFalse(proof.summary()['completeHostWriterClosure']);self.assertFalse(proof.summary()['maintenanceScriptsAuthenticated'])
 def test_missing_unit(self):self.names.pop();self.reject('INVENTORY_SET')
 def test_additional_service(self):self.names.append('ido-unknown-retention-'+S.ID+'.service');self.reject('INVENTORY_SET')
 def test_extra_socket(self):self.names.append(self.service[:-8]+'.socket');self.reject('INVENTORY_SET')
 def test_changed_unit_bytes(self):self.files[S.SYSTEMD+self.service]+=b'\nExecStop=/bin/false\n';self.reject('UNIT_BYTES')
 def test_override(self):self.configs[self.service]['DropInPaths']=['/etc/systemd/system/unexpected.conf'];self.reject('MANAGER_FILES')
 def test_transient(self):self.configs[self.service]['Transient']=True;self.reject('MANAGER_IDENTITY')
 def test_need_reload(self):self.configs[self.service]['NeedDaemonReload']=True;self.reject('MANAGER_IDENTITY')
 def test_stop_refused(self):self.configs[self.service]['RefuseManualStop']=True;self.reject('MANAGER_IDENTITY')
 def test_on_failure(self):self.configs[self.service]['OnFailure']=['other.service'];self.reject('MANAGER_EXTRA_TRIGGER')
 def test_requires_application(self):self.configs[self.service]['Requires']+=['other.service'];self.reject('MANAGER_DEPENDENCIES')
 def test_failure_reboot(self):self.configs[self.service]['FailureAction']='reboot';self.reject('MANAGER_ACTION')
 def test_extra_stop(self):self.configs[self.service]['service']['ExecStop']=[['/bin/sh',['/bin/sh','-c','echo unexpected'],False]];self.reject('MANAGER_STOP_OR_EXTRA_COMMAND')
 def test_extra_stop_post(self):self.configs[self.service]['service']['ExecStopPost']=[['/bin/true',['/bin/true'],False]];self.reject('MANAGER_STOP_OR_EXTRA_COMMAND')
 def test_extra_start_pre(self):self.configs[self.service]['service']['ExecStartPre']=[['/bin/true',['/bin/true'],False]];self.reject('MANAGER_STOP_OR_EXTRA_COMMAND')
 def test_changed_start(self):self.configs[self.service]['service']['ExecStart'][0][1].append('--other');self.reject('MANAGER_START')
 def test_restart(self):self.configs[self.service]['service']['Restart']='always';self.reject('MANAGER_SERVICE')
 def test_kill_process_only(self):self.configs[self.service]['service']['KillMode']='process';self.reject('MANAGER_SERVICE')
 def test_wrong_timer_target(self):self.configs[self.timer]['timer']['Unit']='other.service';self.reject('MANAGER_TIMER_TARGET')
 def test_new_timer_schedule(self):self.configs[self.timer]['timer']['TimersMonotonic']=[['OnBootUSec',1]];self.reject('MANAGER_TIMER')
 def test_recheck_unit_drift(self):
  p=self.observe();self.files[S.SYSTEMD+self.service]+=b'\n'
  with self.assertRaisesRegex(ValueError,'SOURCE_CHANGED'):p.recheck()
 def test_recheck_config_drift(self):
  p=self.observe();self.configs[self.service]['service']['Restart']='always'
  with self.assertRaisesRegex(ValueError,'MANAGER_CHANGED'):p.recheck()
 def test_recheck_inventory_drift(self):
  p=self.observe();self.names.pop()
  with self.assertRaisesRegex(ValueError,'INVENTORY_CHANGED'):p.recheck()
 def contract(self):
  p=self.observe();part=p.contribution();inv=dict(format='ido-maintenance-trigger-inventory-v1',domains=[part['domain'],dict(role='review33-retention')]);ir=S.canonical(inv)
  rows=part['units']+[dict(name=S.CURRENT+s,control='fence',configuration=self.configs[S.CURRENT+s]) for s in ('.service','.timer')]
  return p,dict(format='ido-launch0149-host-units-v1',triggerInventorySha256=S.sha(ir),sources=part['sources'],units=rows),ir
 def test_binding_never_full_grant(self):
  p,c,i=self.contract();self.assertEqual(p.verify_binding(S.canonical(c),i),dict(legacyRetentionBindingVerified=True,completeContractAuthenticated=False))
 def test_binding_missing_legacy(self):
  p,c,i=self.contract();c['units'].pop(0)
  with self.assertRaisesRegex(ValueError,'LEGACY_UNIT_OMITTED_OR_CHANGED'):p.verify_binding(S.canonical(c),i)
 def test_binding_changes_stop_to_observe(self):
  p,c,i=self.contract();c['units'][0]['control']='observe'
  with self.assertRaisesRegex(ValueError,'LEGACY_UNIT_OMITTED_OR_CHANGED'):p.verify_binding(S.canonical(c),i)
 def test_binding_missing_current(self):
  p,c,i=self.contract();c['units'].pop()
  with self.assertRaisesRegex(ValueError,'CURRENT_CORE_DOMAIN_REQUIRED'):p.verify_binding(S.canonical(c),i)
 def test_binding_missing_source(self):
  p,c,i=self.contract();c['sources'].pop(next(iter(c['sources'])))
  with self.assertRaisesRegex(ValueError,'LEGACY_SOURCE_OMITTED'):p.verify_binding(S.canonical(c),i)
 def test_inventory_includes_unloaded_units_and_new_triggers(self):
  calls=[]
  def command(a):
   calls.append(a)
   return ('\n'.join(n+' disabled' for n in self.names)+'\n').encode() if 'list-unit-files' in a else b''
  self.assertEqual(S.inventory(command),self.names);self.assertEqual(len(calls),2)
  extra='ido-extra-retention-'+S.ID+'.socket'
  self.assertIn(extra,S.inventory(lambda a:command(a)+(extra+' loaded\n').encode()))
 def test_inventory_budget_rejects(self):
  many='\n'.join('ido-n'+str(i)+'-retention-'+S.ID+'.service disabled' for i in range(129)).encode()
  with self.assertRaisesRegex(ValueError,'INVENTORY_LIMIT'):S.inventory(lambda a:many)

if __name__=='__main__':unittest.main(verbosity=2)
