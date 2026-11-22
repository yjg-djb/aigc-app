"""Authenticate the original owner and two cooperating production writer units.

No stop/start/lock/SQL capability. The enclosing loader must supply the freshly
authenticated historical publisher/runtime, not a user-supplied JSON receipt.
This proof covers three domains only; it never grants whole-host quiescence.
"""
import ast,base64,copy,gzip,hashlib,io,json,re,types,uuid
from pathlib import Path

ID='34bcd68236c945dcaa6c181b1d505867'
RETENTION_DATABASE_SYSTEM_IDENTIFIER = '7683155203019587622'
AUTHORITY='646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
BACKUP_COMMIT='05acd84fef5c30fe127f8c8d16ac541a3faa9830'
ROOT='/srv/ido-mobile-candidate-v1/creation-display-20261111-v1'
PRIVATE='/var/lib/ido-ai-deployment-'+ID
CONTROLLER=PRIVATE+'/creation-display-switch-20261111-v1/maintenance.py'
BACKUP_RUNNER='/var/lib/ido-db-backups-'+ID+'/backup.py'
MAIN='ido-mobile-candidate-v1.service';RECOVERY='ido-mobile-candidate-v1-recovery.service'
BACKUP='ido-db-backup-'+ID;RETENTION='ido-creation-review33-retention-'+ID
SYSTEMD='/etc/systemd/system/'
def require(ok,code):
 if ok is not True:raise ValueError('CONTROL_SOURCE_'+code)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
def constants(raw,names):
 require(type(raw) is bytes and len(raw)<=8*1024**2,'SOURCE_SIZE');tree=ast.parse(raw);found={}
 for n in tree.body:
  if isinstance(n,ast.Assign) and len(n.targets)==1 and isinstance(n.targets[0],ast.Name) and n.targets[0].id in names:
   key=n.targets[0].id;require(key not in found,'DUPLICATE_CONSTANT');found[key]=ast.literal_eval(n.value)
 require(set(found)==set(names),'CONSTANT_SET');return found
def module(raw,name):
 value=types.ModuleType(name);value.__file__='/sealed-control-source/'+name+'.py';exec(compile(raw,value.__file__,'exec'),value.__dict__);return value
def backup_source(raw,template,embedded):
 """Authenticate exact publisher substitution, allowing gzip representation only.

The installed embedded string is data until decompression matches the historical
payload. No installed runner is evaluated, and no install/backup action is run.
"""
 require(type(raw) is bytes and len(raw)<=256*1024,'BACKUP_SIZE')
 values=constants(raw,{'BACKUP_MODULE','BACKUP_MODULE_SHA','SOURCE_COMMIT'})
 require(values['SOURCE_COMMIT']==BACKUP_COMMIT and values['BACKUP_MODULE_SHA']==sha(embedded),'BACKUP_BINDING')
 encoded=values['BACKUP_MODULE'];require(type(encoded) is str and len(encoded)<=128*1024,'BACKUP_ENCODING_SIZE')
 packed=base64.b85decode(encoded)
 with gzip.GzipFile(fileobj=io.BytesIO(packed)) as f:decoded=f.read(256*1024+1)
 require(decoded==embedded,'BACKUP_EMBEDDED_BYTES')
 expected=template.decode()
 for key in ('BACKUP_MODULE','BACKUP_MODULE_SHA','SOURCE_COMMIT'):
  marker='\n'+key+' = None';require(expected.count(marker)==1,'BACKUP_TEMPLATE');expected=expected.replace(marker,'\n'+key+' = '+repr(values[key]),1)
 require(raw==expected.encode(),'BACKUP_SOURCE_BYTES');return raw
def command_projection(configuration,name,argv,*,kind,post=None):
 require(configuration.get('Id')==name and configuration.get('LoadState')=='loaded'
  and configuration.get('NeedDaemonReload') is False and configuration.get('Transient') is False
  and configuration.get('RefuseManualStart') is False and configuration.get('RefuseManualStop') is False,'MANAGER_IDENTITY')
 service=configuration['service'];require(service['Type']==kind and service['Restart']=='no','MANAGER_SERVICE')
 require(service['ExecStart']==[['/usr/bin/python3',argv,False]],'MANAGER_START')
 for key in ('ExecStartPre','ExecStartPost','ExecStop','ExecReload'):require(service[key]==[],'MANAGER_EXTRA_COMMAND')
 require(service['ExecStopPost']==([['/usr/bin/python3',post,False]] if post else []),'MANAGER_STOP_POST')
def capture_authenticated(B,*,backup_template,read,configuration,stopped=None):
 """Same-process original publisher authentication, then core-unit observations.

 B is the enclosing capsule's fixed-hash host-baseline module. No on-disk
 maintenance source is evaluated until B has reproduced and matched its bytes.
 """
 class Capture(B.Reader):
  def read(self,path,*args,**kwargs):
   raw=super().read(path,*args,**kwargs)
   if str(path)==CONTROLLER:self.controller=raw
   return raw
  def tree(self,expected):super().tree(expected);self.runtime_files=dict(expected)
 reader=Capture()
 try:
  details=B._authenticate(reader);reader.recheck();baseline=dict(details,files=reader.runtime_files)
  require(sha(reader.controller)==details['report']['maintenanceSha256'],'CONTROLLER_NOT_AUTHENTICATED')
  _,_,_,U,_=B.nested_chain(reader.controller);_,payload=U.payload()
  proof=observe(baseline=baseline,controller=reader.controller,payload=payload,backup_template=backup_template,read=read,configuration=configuration,stopped=stopped)
  reader.recheck();proof.verify_sources()
  baseline['report']=dict(baseline['report'],coreControls=proof.summary())
  return baseline,proof
 finally:reader.close()
def stopped_owner_paths(stopped):
 """Derive a fixed list of systemd paths before reading pinned selection bytes."""
 warm='zz-0149-owner.conf'
 tag=uuid.UUID(stopped['operationId']).hex
 slots={warm}
 if len(stopped['filePins'])==4:
  # The first cold release used the UUID-only slot. Later builds order by revision.
  prefix='zz-0149-owner.successor-'
  candidates=[prefix+tag+'.conf',prefix+'v0000006069-'+tag+'.conf']
  matched=[slot for slot in candidates if SYSTEMD+MAIN+'.d/'+slot in stopped['filePins']]
  require(len(matched)==1,'STOPPED_SELECTION_SLOT')
  slots.add(matched[0])
 paths={n:sorted(SYSTEMD+n+'.d/'+slot for slot in slots) for n in (MAIN,RECOVERY)}
 require({p for group in paths.values() for p in group}==set(stopped['filePins']),'STOPPED_SELECTION_PATHS')
 return paths

def observe(*,baseline,controller,payload,backup_template,read,configuration,stopped=None):
 """Internal composition: production calls this only after fixed publisher auth.

read must be the existing root/no-link metadata reader; configuration must be
the actual manager projection. Tests mark their substitutes in their evidence.
"""
 require(callable(read) and callable(configuration),'READERS');report=baseline['report'];runtime=baseline['files']
 require(report.get('baselineAuthenticated') is True and report.get('fullRuntimeTreeVerified') is True
  and len(runtime)==110 and sha(controller)==report['maintenanceSha256'],'HISTORICAL_BINDING')
 authority=constants(payload['derive-unified.py'],{'AUTHORITY'})['AUTHORITY'];require(authority==AUTHORITY,'AUTHORITY')
 binding=constants(payload['mobile-candidate/session-review-runtime-binding.py'],{'BASELINE'})['BASELINE']
 require(set(binding)=={MAIN,RECOVERY},'OWNER_UNIT_SET')
 U=module(payload['mobile-candidate/session-review-unit-switch.py'],'unit_generator');U.BEFORE=ROOT;U.AUTHORITY=authority
 generated=U.dropins(ROOT);require(set(generated)=={MAIN,RECOVERY},'DROPIN_SET')
 expected={ROOT+'/'+name:raw for name,raw in runtime.items()};expected[CONTROLLER]=controller
 unit_paths={};controls={MAIN:'fence',RECOVERY:'observe'};roles={}
 for name in (MAIN,RECOVERY):
  require(set(binding[name])=={'unit','theme'},'OWNER_PIN_SET')
  fragment=SYSTEMD+name;theme=fragment+'.d/80-ido-login-theme.conf';override=fragment+'.d/90-ido-ai-experience.conf'
  for path,pin in ((fragment,binding[name]['unit']),(theme,binding[name]['theme'])):
   raw=read(Path(path));require(sha(raw)==pin,'OWNER_BASE_BYTES');expected[path]=raw
  expected[override]=generated[name];unit_paths[name]=(fragment,[theme,override])
 backup_raw=backup_source(read(Path(BACKUP_RUNNER)),backup_template,payload['management/backup-rehearsal.py']);expected[BACKUP_RUNNER]=backup_raw
 # Only the fixed template, not the installed script, is evaluated to render units.
 B=module(backup_template,'backup_generator');R=module(payload['retention.py'],'retention_generator')
 expected.update({str(p):b for p,b in B.units(Path(BACKUP_RUNNER)).items()})
 retention=R.units(RETENTION,'IDO recommendation session and viewing history retention (creation-review-33 runtime)',CONTROLLER,'prune-creation-review33',PRIVATE)
 for suffix,raw in zip(('.service','.timer'),retention):expected[SYSTEMD+RETENTION+suffix]=raw
 for prefix in (BACKUP,RETENTION):
  for suffix in ('.service','.timer'):
   name=prefix+suffix;controls[name]='fence';unit_paths[name]=(SYSTEMD+name,[])
 if stopped is not None:
  for name,paths in stopped_owner_paths(stopped).items():
   for path in paths:
    raw=read(Path(path))
    require(sha(raw)==stopped['filePins'][path],'STOPPED_SELECTION_SOURCE')
    expected[path]=raw
   fragment,overrides=unit_paths[name]
   unit_paths[name]=(fragment,sorted([*overrides,*paths],key=lambda p:Path(p).name))
 source_pins={path:sha(raw) for path,raw in expected.items()}
 def recheck_sources():
  for path,raw in expected.items():require(read(Path(path))==raw,'INSTALLED_SOURCE_CHANGED')
 recheck_sources();configs={name:configuration(name) for name in controls}
 for name,value in configs.items():
  fragment,overrides=unit_paths[name]
  require(value['FragmentPath']==fragment and value['DropInPaths']==overrides,'MANAGER_FRAGMENT_SET')
  require(value['Conditions']==[] and value['Asserts']==[],'MANAGER_CONDITIONS')
  if stopped is not None and name in (MAIN,RECOVERY):
   import cooperative_unit_control as C
   require(C.drained(C.observe(name)), 'STOPPED_OWNER_RUNNING')
   prior=copy.deepcopy(stopped['configurations'][name])
   if (name==MAIN and prior['service']['WatchdogUSec']==300000000 and value['service']['WatchdogUSec']==0):
    prior['service']['WatchdogUSec']=0
   require(value==prior and value['service']['User']=='ecs-user' and value['service']['Restart']=='no',
           'STOPPED_OWNER_CONFIGURATION')
   continue
  if name.endswith('.timer'):
   require(value['Id']==name and value['LoadState']=='loaded' and value['NeedDaemonReload'] is False and value['Transient'] is False and value['RefuseManualStart'] is False and value['RefuseManualStop'] is False,'MANAGER_TIMER')
   require(value['timer']['Unit']==name[:-6]+'.service','MANAGER_TIMER_TARGET')
  else:
   runner=ROOT+'/runtime/linux-runner.py';base=['/usr/bin/python3','-I','-B',runner]
   if name==MAIN:argv=base+['--run',ID,authority];post=base+['--recover',ID,authority];kind='notify';user='ecs-user';kill='mixed'
   elif name==RECOVERY:argv=base+['--recover',ID,authority];post=None;kind='oneshot';user='ecs-user';kill='control-group'
   else:
    argv=['/usr/bin/python3','-I','-B',BACKUP_RUNNER if name==BACKUP+'.service' else CONTROLLER,'backup' if name==BACKUP+'.service' else 'prune-creation-review33'];post=None;kind='oneshot';user='root';kill='control-group'
   command_projection(value,name,argv,kind=kind,post=post);require(value['service']['User']==user and value['service']['KillMode']==kill,'MANAGER_STOP_SEMANTICS')
 # Capture loaded configuration only after all bytes and command semantics match.
 # HostUnitControl later owns the expected fence/configuration changes.
 recheck_sources();require({name:configuration(name) for name in configs}==configs,'MANAGER_CHANGED')
 for role,prefix in (('backup',BACKUP),('review33-retention',RETENTION)):
  subset={path:pin for path,pin in source_pins.items() if path in (BACKUP_RUNNER,CONTROLLER) or path.startswith(SYSTEMD+prefix)}
  roles[role]=dict(role=role,timer=prefix+'.timer',service=prefix+'.service',sourceEvidenceSha256=sha(canonical(subset)),lockProtocol='original-root-lease-before-and-throughout')
 return CoreProof(source_pins,configs,controls,roles,report,read)

class CoreProof:
 """An authenticated component of a future FULL contract, never a full grant."""
 def __init__(self,pins,configs,controls,roles,report,read):
  self.sources=copy.deepcopy(pins);self.configs=copy.deepcopy(configs);self.controls=dict(controls);self.roles=copy.deepcopy(roles);self.report=copy.deepcopy(report);self.read=read
 def verify_sources(self):
  for path,digest in self.sources.items():require(sha(self.read(Path(path)))==digest,'SOURCE_CHANGED_AFTER_CAPTURE')
  return True
 def summary(self):
  return dict(format='ido-launch0149-core-controls-v1',status='three-core-domains-authenticated',authoritySha256=AUTHORITY,domains=['old-owner','backup','review33-retention'],units=6,sourceFiles=len(self.sources),sourcesSha256=sha(canonical(self.sources)),configurationsSha256=sha(canonical(self.configs)),completeHostWriterClosure=False,writerQuiescenceVerified=False,servicesChanged=False,credentialFilesRead=False,deploymentReady=False)
 def contribution(self):
  self.verify_sources();return dict(sources=copy.deepcopy(self.sources),units=[dict(name=n,control=self.controls[n],configuration=copy.deepcopy(self.configs[n])) for n in sorted(self.configs)],cooperativeSelection=dict(format='ido-cooperating-unit-inventory-v1',domains=[copy.deepcopy(self.roles[n]) for n in sorted(self.roles)]))
 def verify_binding(self,contract_raw,full_inventory_raw,plan):
  self.verify_sources();return self._verify_binding(contract_raw,full_inventory_raw,plan)
 def _verify_binding(self,contract_raw,full_inventory_raw,plan):
  """Only verifies this component. A final loader must ALSO verify other domains.

  The result deliberately uses a typed scope report rather than boolean True, so
  it cannot directly satisfy HostUnitControl.authenticate_contract by accident.
  """
  contract=json.loads(contract_raw);inventory=json.loads(full_inventory_raw)
  require(canonical(contract)==contract_raw and canonical(inventory)==full_inventory_raw,'NONCANONICAL_BINDING')
  require(contract.get('format')=='ido-launch0149-host-units-v1' and inventory.get('format')=='ido-maintenance-trigger-inventory-v1','BINDING_FORMAT')
  import maintenance_journal as M
  require(plan['authoritySha256']==AUTHORITY and M.historical_pins(plan)==dict(manifest=self.report['manifestSha256'],template=self.report['templateSha256']),'PLAN_BASELINE')
  require(contract['operationId']==plan['operationId'] and str(uuid.UUID(plan['operationId']))==plan['operationId'] and contract['triggerInventorySha256']==plan['triggerInventorySha256']==sha(full_inventory_raw),'CONTRACT_BINDING')
  rows={n['name']:n for n in contract['units']};require(len(rows)==len(contract['units']),'DUPLICATE_UNIT')
  for name,config in self.configs.items():require(rows.get(name)==dict(name=name,control=self.controls[name],configuration=config),'CORE_UNIT_OMITTED_OR_CHANGED')
  require(all(contract['sources'].get(p)==h for p,h in self.sources.items()),'CORE_SOURCE_OMITTED')
  domains={n['role']:n for n in inventory['domains']};require(len(domains)==len(inventory['domains']),'DUPLICATE_DOMAIN')
  require(domains.get('old-owner')==dict(role='old-owner',control='stop-old-owner',main=MAIN,recovery=RECOVERY),'OWNER_DOMAIN')
  for role,row in self.roles.items():require(domains.get(role)==row,'COOPERATIVE_DOMAIN')
  require(bool(set(domains)-{'old-owner',*self.roles}),'OTHER_DOMAINS_MUST_REMAIN')
  return dict(coreBindingVerified=True,completeContractAuthenticated=False,unverifiedDomains=sorted(set(domains)-{'old-owner',*self.roles}))
