"""Authenticate the exact historical retention units for suppression only.

The pinned catalog is reproduced from committed publishers, not populated from
host hashes. No old maintenance entry is executed or authenticated here. Exact
unit bytes and loaded stop semantics permit fencing/stopping these units; they
do not permit starting them or claiming that direct root invocations are fenced.
"""
import copy, hashlib, json, re
from pathlib import Path

ID='34bcd68236c945dcaa6c181b1d505867'
CURRENT='ido-creation-review33-retention-'+ID
CATALOG_SHA='58a5cfd078456528abc5ae129451e6a24d503ea1ef60af0d8e627d92726a4c4f'
SYSTEMD='/etc/systemd/system/'

def require(ok,code):
 if ok is not True:raise ValueError('RETENTION_CONTROL_'+code)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode()

def catalog(raw):
 require(type(raw) is bytes and 0<len(raw)<=256*1024 and sha(raw)==CATALOG_SHA,'CATALOG_PIN')
 value=json.loads(raw)
 require(value['format']=='ido-launch0149-retention-unit-catalog-v1' and len(value['units'])==82,'CATALOG_SHAPE')
 return value

def inventory(command):
 """Complete retention-name set in the selected service/timer/socket/path types.

 This intentionally has no live-state predicate: disabled/unloaded units stay in
 scope. An added socket/path trigger also causes refusal, rather than omission.
 """
 result=set()
 for verb in ('list-unit-files','list-units'):
  args=['/usr/bin/systemctl','--system','--no-pager','--no-legend','--plain',verb,'--type=service,timer,socket,path']
  if verb=='list-units':args.append('--all')
  # Keep the deployment pattern open to new service, timer, socket and path names.
  args.append('*-retention-'+ID+'*')
  raw=command(args);require(type(raw) is bytes and len(raw)<=8*1024**2,'INVENTORY_OUTPUT')
  rows=[]
  for line in raw.decode().splitlines():
   words=line.split()
   if not words:continue
   name=words[0]
   if name.startswith('ido-') and '-retention-'+ID in name:
    require(len(name)<=255 and re.fullmatch(r'[A-Za-z0-9_.:@\\-]+\.(service|timer|socket|path)',name) is not None,'INVENTORY_NAME')
    rows.append(name)
  require(len(rows)<=128 and len(rows)==len(set(rows)),'INVENTORY_LIMIT')
  result.update(rows)
 return sorted(result)

def validate_configuration(name,config,unit):
 require(config.get('Id')==name and config.get('LoadState')=='loaded'
  and config.get('Transient') is False and config.get('NeedDaemonReload') is False
  and config.get('RefuseManualStart') is False and config.get('RefuseManualStop') is False,'MANAGER_IDENTITY')
 require(config.get('FragmentPath')==SYSTEMD+name and config.get('DropInPaths')==[],'MANAGER_FILES')
 for key in ('Conditions','Asserts','BindsTo','PartOf','OnFailure','OnSuccess'):
  require(config.get(key)==[],'MANAGER_EXTRA_TRIGGER')
 for key in ('FailureAction','SuccessAction'):require(config.get(key)=='none','MANAGER_ACTION')
 require(config.get('StopWhenUnneeded') is False,'MANAGER_STOP_WHEN_UNNEEDED')
 # Allow only systemd's fixed default dependencies, never another application.
 allowed={'sysinit.target','system.slice','-.mount'}
 require(type(config.get('Requires')) is list and set(config['Requires'])<=allowed
  and config.get('Wants')==[],'MANAGER_DEPENDENCIES')
 if name.endswith('.service'):
  s=config['service'];line=next(x for x in unit.splitlines() if x.startswith('ExecStart='));argv=line.partition('=')[2].split()
  require(s.get('Type')=='oneshot' and s.get('User')=='root' and s.get('Group')==''
   and s.get('Restart')=='no' and s.get('KillMode')=='control-group' and s.get('WatchdogUSec')==0,'MANAGER_SERVICE')
  require(s.get('ExecStart')==[['/usr/bin/python3',argv,False]],'MANAGER_START')
  for key in ('ExecStartPre','ExecStartPost','ExecStop','ExecStopPost','ExecReload'):
   require(s.get(key)==[],'MANAGER_STOP_OR_EXTRA_COMMAND')
 else:
  t=config['timer'];require(t.get('Unit')==name[:-6]+'.service','MANAGER_TIMER_TARGET')
  require(t.get('TimersMonotonic')==[] and t.get('TimersCalendar')==[['OnCalendar','*-*-* 04:20:00 Asia/Shanghai']]
   and t.get('RandomizedDelayUSec')==600000000 and t.get('Persistent') is True
   and t.get('WakeSystem') is False,'MANAGER_TIMER')

def observe(catalog_raw,*,read,configuration,discover):
 value=catalog(catalog_raw);units=value['units'];names=sorted(units)
 require(discover()==names,'INVENTORY_SET')
 legacy={n:row for n,row in units.items() if not n.startswith(CURRENT+'.')}
 require(len(legacy)==80,'LEGACY_SET')
 pins={};configs={}
 for name,row in legacy.items():
  path=SYSTEMD+name;raw=read(Path(path));require(raw==row['content'].encode(),'UNIT_BYTES')
  pins[path]=sha(raw);cfg=configuration(name);validate_configuration(name,cfg,row['content']);configs[name]=cfg
 proof=RetentionProof(pins,configs,names,read,configuration,discover)
 proof.recheck();return proof

class RetentionProof:
 def __init__(self,pins,configs,names,read,configuration,discover):
  self.sources=copy.deepcopy(pins);self.configs=copy.deepcopy(configs);self.names=list(names)
  self.read=read;self.configuration=configuration;self.discover=discover
 def verify_sources(self):
  require(self.discover()==self.names,'INVENTORY_CHANGED')
  for path,digest in self.sources.items():require(sha(self.read(Path(path)))==digest,'SOURCE_CHANGED')
  return True
 def recheck(self):
  self.verify_sources()
  require({n:self.configuration(n) for n in self.configs}==self.configs,'MANAGER_CHANGED')
  return True
 def summary(self):
  return dict(format='ido-launch0149-legacy-retention-controls-v1',status='legacy-retention-suppression-sources-authenticated',historicalUnits=80,historicalPairs=40,currentPairDelegatedToCore=True,sourcesSha256=sha(canonical(self.sources)),configurationsSha256=sha(canonical(self.configs)),catalogSha256=CATALOG_SHA,maintenanceScriptsAuthenticated=False,directScriptInvocationsFenced=False,completeHostWriterClosure=False,writerQuiescenceVerified=False,servicesChanged=False,deploymentReady=False)
 def contribution(self):
  self.recheck()
  return dict(sources=copy.deepcopy(self.sources),units=[dict(name=n,control='stop',configuration=copy.deepcopy(self.configs[n])) for n in sorted(self.configs)],domain=dict(role='legacy-retention',control='stop-noncooperating-units',units=sorted(self.configs)))
 def verify_binding(self,contract_raw,inventory_raw):
  self.verify_sources();return self._verify_binding(contract_raw,inventory_raw)
 def _verify_binding(self,contract_raw,inventory_raw):
  contract=json.loads(contract_raw);inv=json.loads(inventory_raw)
  require(canonical(contract)==contract_raw and canonical(inv)==inventory_raw,'BINDING_ENCODING')
  require(contract.get('format')=='ido-launch0149-host-units-v1' and inv.get('format')=='ido-maintenance-trigger-inventory-v1','BINDING_FORMAT')
  require(contract.get('triggerInventorySha256')==sha(inventory_raw),'INVENTORY_BINDING')
  rows={r['name']:r for r in contract['units']};require(len(rows)==len(contract['units']),'DUPLICATE_UNIT')
  for name,cfg in self.configs.items():require(rows.get(name)==dict(name=name,control='stop',configuration=cfg),'LEGACY_UNIT_OMITTED_OR_CHANGED')
  require(all(contract['sources'].get(p)==h for p,h in self.sources.items()),'LEGACY_SOURCE_OMITTED')
  domains={d['role']:d for d in inv['domains']};require(len(domains)==len(inv['domains']),'DUPLICATE_DOMAIN')
  require(domains.get('legacy-retention')==dict(role='legacy-retention',control='stop-noncooperating-units',units=sorted(self.configs)),'LEGACY_DOMAIN')
  require('review33-retention' in domains and all(CURRENT+s in rows for s in ('.service','.timer')),'CURRENT_CORE_DOMAIN_REQUIRED')
  return dict(legacyRetentionBindingVerified=True,completeContractAuthenticated=False)
