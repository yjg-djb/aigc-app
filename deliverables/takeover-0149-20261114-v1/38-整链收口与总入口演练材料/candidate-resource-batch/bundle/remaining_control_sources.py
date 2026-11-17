"""Reviewed signer isolation and stop-only certbot controls for 0149.

The 18c observation is evidence, not an executable authority. The fixed input
below contains the reviewed source shapes and exact bytes/digests. This module
never executes the prestart script, opens payment material, or starts certbot.
Signer is retained: its only writable host mount is its own Unix socket folder.
This proves its exclusion from database writers, not payment availability.
"""
import ast, copy, hashlib, json
from pathlib import Path

CATALOG_SHA = '7eef9283ef38281ab84c355c6f13ae191b5c7f31f138d18cf93104a55732a7ea'
SIGNER = 'ido-alipay-signer.service'
NAME = 'ido-alipay-signer-20260910-v1'
IMAGE = 'sha256:d38f7d52ca0fc1e8b160e65f758dbf3eab033f7ec3f58102ea214f52fee2a8ae'
UNIT = '/etc/systemd/system/'+SIGNER
PRESTART = '/etc/ido-alipay-signer/20260910-v1/prepare-runtime.py'
CERTBOT = ('certbot.service', 'certbot.timer')

def require(ok, code):
 if ok is not True: raise ValueError('REMAINING_CONTROL_'+code)
def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(v): return json.dumps(v,sort_keys=True,separators=(',',':'),allow_nan=False).encode()

def structure(raw):
 tree=ast.parse(raw)
 class Redact(ast.NodeTransformer):
  def visit_Constant(self,node):
   if node.value is not None and type(node.value) is not bool:
    data=node.value.encode() if isinstance(node.value,str) else node.value if isinstance(node.value,bytes) else repr(node.value).encode()
    return ast.copy_location(ast.Constant(value='REDACTED:'+str(len(data))+':'+sha(data)),node)
   return node
 return ast.dump(Redact().visit(tree),include_attributes=False)

def catalog(raw):
 require(type(raw) is bytes and 0<len(raw)<=65536 and sha(raw)==CATALOG_SHA,'CATALOG_PIN')
 value=json.loads(raw)
 require(value['format']=='ido-launch0149-reviewed-remaining-controls-v1','CATALOG_FORMAT')
 return value

def configuration(name, c, expected):
 require(c.get('Id')==name and c.get('LoadState')=='loaded' and c.get('Transient') is False
  and c.get('NeedDaemonReload') is False and c.get('RefuseManualStart') is False
  and c.get('RefuseManualStop') is False,'MANAGER_IDENTITY')
 require(c.get('FragmentPath')==expected['path'] and c.get('DropInPaths')==[],'MANAGER_FILES')
 for key in ('Conditions','Asserts','BindsTo','PartOf','OnFailure','OnSuccess'):
  require(c.get(key)==[],'MANAGER_TRIGGER')
 require(c.get('FailureAction')=='none' and c.get('SuccessAction')=='none'
  and c.get('StopWhenUnneeded') is False,'MANAGER_ACTION')
 allowed={'sysinit.target','system.slice','-.mount'} | ({'docker.service'} if name==SIGNER else set())
 require(type(c.get('Requires')) is list and set(c['Requires'])<=allowed
  and type(c.get('Wants')) is list and set(c['Wants'])<=({'tmp.mount'} if name.endswith('.service') else set()),'MANAGER_DEPENDENCIES')
 if name.endswith('.service'):
  s=c['service']; commands=expected['commands']
  for key in ('ExecStartPre','ExecStart','ExecStartPost','ExecStop','ExecStopPost','ExecReload'):
   argv=commands.get(key)
   require(s.get(key)==([[argv[0],argv,False]] if argv else []),'MANAGER_COMMAND')
  require(s.get('Type')==('simple' if name==SIGNER else 'oneshot')
   and s.get('User')==('root' if name==SIGNER else '') and s.get('Group')==('root' if name==SIGNER else '')
   and s.get('Restart')==('on-failure' if name==SIGNER else 'no')
   and s.get('KillMode')=='control-group' and s.get('WatchdogUSec')==0,'MANAGER_SERVICE')
 else:
  t=c['timer'];require(t.get('Unit')=='certbot.service' and t.get('TimersMonotonic')==[]
   and t.get('TimersCalendar')==[['OnCalendar','*-*-* 00,12:00:00']]
   and t.get('RandomizedDelayUSec')==43200000000 and t.get('Persistent') is True
   and t.get('WakeSystem') is False,'MANAGER_TIMER')

def signer_container(v):
 """Inspect-only strict write boundary. No environment values leave this call."""
 require(type(v) is dict and v.get('Name')=='/'+NAME and v.get('Image')==IMAGE,'SIGNER_IMAGE_OR_NAME')
 require(type(v.get('Id')) is str and len(v['Id'])==64 and all(x in '0123456789abcdef' for x in v['Id']),'SIGNER_ID')
 c=v['Config'];h=v['HostConfig'];s=v['State']
 require(s.get('Running') is True and s.get('Status')=='running' and s.get('Paused') is False
  and s.get('Restarting') is False and type(s.get('Pid')) is int and s['Pid']>0,'SIGNER_STATE')
 require(c.get('Entrypoint')==['docker-entrypoint.sh']
  and c.get('Cmd')==['node','ops/staging/app-gateway/alipay-signer-entry.mjs']
  and c.get('User')=='0:0' and c.get('WorkingDir')=='/app','SIGNER_COMMAND')
 names=[]
 for e in c.get('Env') or []:
  require(type(e) is str and '=' in e,'SIGNER_ENV');names.append(e.split('=',1)[0])
 require(sorted(names)==['NODE_ENV','NODE_VERSION','PATH','YARN_VERSION'],'SIGNER_ENV')
 require(h.get('NetworkMode')=='none' and h.get('PidMode')=='' and h.get('IpcMode')=='private'
  and h.get('Privileged') is False and h.get('ReadonlyRootfs') is True
  and h.get('AutoRemove') is False and h.get('RestartPolicy')==dict(Name='no',MaximumRetryCount=0)
  and sorted(h.get('CapAdd') or [])==['CAP_SETGID','CAP_SETUID'] and h.get('CapDrop')==['ALL']
  and h.get('SecurityOpt') in (['no-new-privileges'],['no-new-privileges:true']),'SIGNER_ISOLATION')
 require(not h.get('Devices') and not h.get('DeviceRequests') and not h.get('VolumesFrom')
  and not h.get('Links') and not h.get('DeviceCgroupRules'),'SIGNER_ACCESS')
 require(set(v['NetworkSettings']['Networks'])=={'none'},'SIGNER_NETWORKS')
 mounts=[{k:m.get(k) for k in ('Type','Source','Destination','RW','Propagation')} for m in v['Mounts']]
 expected=[dict(Type='bind',Source=source,Destination=dest,RW=rw,Propagation='rprivate') for source,dest,rw in (
  ('/etc/ido-alipay-signer/20260910-v1/policy.json','/config/policy.json',False),
  ('/etc/ido-alipay/2021006197615874/prepared-20260910','/material',False),
  ('/run/ido-alipay-signer/socket','/run/ido-payment-socket',True))]
 require(sorted(mounts,key=canonical)==sorted(expected,key=canonical),'SIGNER_MOUNTS')
 # Capture a digest of complete non-secret configuration to detect changes such
 # as environment values or label assertions without returning those values.
 return dict(id=v['Id'],image=IMAGE,pid=s['Pid'],restartCount=v['RestartCount'],
  configurationSha256=sha(canonical(dict(config=c,host=h,mounts=sorted(mounts,key=canonical)))),
  onlyWritableHostPath='/run/ido-alipay-signer/socket',databaseWriter=False)

def observe(raw, *, read, manager, inspect):
 value=catalog(raw);pins={};configs={}
 for name,row in value['units'].items():
  data=read(Path(row['path']));require(sha(data)==row['sha256'],'UNIT_BYTES')
  if 'content' in row: require(data==row['content'].encode(),'UNIT_BYTES')
  pins[row['path']]=sha(data);cfg=manager(name);configuration(name,cfg,row);configs[name]=cfg
 data=read(Path(PRESTART));require(sha(data)==value['prestart']['sha256'] and structure(data)==value['prestart']['redactedAst'],'PRESTART_SOURCE')
 pins[PRESTART]=sha(data)
 proof=RemainingProof(pins,configs,signer_container(inspect()),read,manager,inspect)
 proof.recheck();return proof

class RemainingProof:
 def __init__(self,pins,configs,container,read,manager,inspect):
  self.sources=copy.deepcopy(pins);self.configs=copy.deepcopy(configs);self.container=copy.deepcopy(container)
  self.read,self.manager,self.inspect=read,manager,inspect
 def verify_sources(self):
  for path,digest in self.sources.items():require(sha(self.read(Path(path)))==digest,'SOURCE_CHANGED')
  require(signer_container(self.inspect())==self.container,'SIGNER_CHANGED')
  return True
 def recheck(self):
  self.verify_sources();require({n:self.manager(n) for n in self.configs}==self.configs,'MANAGER_CHANGED');return True
 def summary(self):
  return dict(format='ido-launch0149-remaining-controls-v1',status='remaining-suppression-boundaries-reviewed',units=3,
   sourceFiles=len(self.sources),sourcesSha256=sha(canonical(self.sources)),configurationsSha256=sha(canonical(self.configs)),
   signerBoundarySha256=sha(canonical(self.container)),historicalPublisherAuthenticated=False,
   signerDatabaseWriter=False,signerAvailabilityVerified=False,completeHostWriterClosure=False,
   credentialFilesRead=False,servicesChanged=False,deploymentReady=False)
 def contribution(self):
  self.recheck()
  return dict(sources=copy.deepcopy(self.sources),units=[dict(name=n,control='observe' if n==SIGNER else 'stop',configuration=copy.deepcopy(self.configs[n])) for n in sorted(self.configs)],
   domains=[dict(role='signer',control='verify-isolated-no-database-writes',units=[SIGNER]),
    dict(role='certbot',control='stop-noncooperating-units',units=list(CERTBOT))])
