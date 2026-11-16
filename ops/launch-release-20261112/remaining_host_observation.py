"""Bounded read-only discovery of the remaining 0149 host control sources.

No deployment grant, source authentication, lock, service mutation or SQL.
Unit files are hashed in memory; credentials and environment files are not opened.
Unknown command arguments are redacted before any result leaves this module.
"""
import datetime,hashlib,json,os,re,socket,stat,subprocess,sys,time
from pathlib import Path

HOST='ido-staging-app-01'
ID='34bcd68236c945dcaa6c181b1d505867'
LEGACY=('feed','mainline-v2','mainline-web','mainline-ai','photos-fix','creation-review5','creation-review32')
EXPECTED={'ido-alipay-signer.service','certbot.service','certbot.timer'}|{'ido-'+p+'-retention-'+ID+s for p in LEGACY for s in ('.service','.timer')}
HOOK='/etc/nginx/ido-production-api/renew-api-certificate.sh'
HOOK_SHA='d527f80d19006a454ad9401d5c2e20a609057b7393d77e38f0ab7857f425a542'  # Filled from the committed reviewed template, not a host receipt.
LIMIT=8*1024*1024
REPORT_LIMIT=196608
SUMMARY_FIELDS=('Id','LoadState','ActiveState','SubState','UnitFileState','NeedDaemonReload','Job','MainPID','ControlPID','InvocationID','Restart')
UNIT_RE=re.compile(r'[A-Za-z0-9_.:@\\-]+\.(service|timer|socket|path)')
FIELDS=('Id','LoadState','ActiveState','SubState','UnitFileState','FragmentPath','DropInPaths','NeedDaemonReload','Job','MainPID','ControlPID','ControlGroup','InvocationID','Type','User','Group','Restart','KillMode','TimeoutStopUSec','Triggers','TriggeredBy','OnFailure','Requires','Wants','BindsTo','PartOf')
EXEC=('ExecStartPre','ExecStart','ExecStartPost','ExecStop','ExecStopPost','ExecReload')
DEADLINE=None
COMMANDS=0

class Refusal(ValueError):pass
def require(ok,code):
 if ok is not True:raise Refusal(code)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
def pin(raw):return dict(bytes=len(raw),sha256=sha(raw))
def now():return datetime.datetime.now(datetime.timezone.utc).isoformat()
def run(argv):
 global COMMANDS
 COMMANDS+=1
 require(DEADLINE is not None and time.monotonic()<DEADLINE and COMMANDS<=700,'OBSERVATION_BUDGET')
 p=subprocess.run(argv,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=15,env={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LANG':'C','LC_ALL':'C','SYSTEMD_PAGER':'cat'})
 require(p.returncode==0 and len(p.stdout)<=LIMIT,'READ_COMMAND_FAILED');return p.stdout
def identity(s):return (s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_gid,s.st_nlink,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
def read_file(path):
 """Every ancestor is opened without following links; no repair or chmod."""
 p=Path(path);require(p.is_absolute() and '..' not in p.parts and str(p)==os.path.normpath(str(p)),'PATH')
 fd=os.open('/',os.O_RDONLY|os.O_DIRECTORY|os.O_CLOEXEC)
 try:
  require(os.fstat(fd).st_uid==0 and os.fstat(fd).st_mode&0o022==0,'DIRECTORY_METADATA')
  for part in p.parts[1:-1]:
   nxt=os.open(part,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC,dir_fd=fd)
   s=os.fstat(nxt)
   if not (s.st_uid==0 and s.st_mode&0o022==0):os.close(nxt);raise Refusal('DIRECTORY_METADATA')
   os.close(fd);fd=nxt
  leaf=os.open(p.name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC,dir_fd=fd)
  try:
   s=os.fstat(leaf);require(stat.S_ISREG(s.st_mode) and s.st_uid==0 and s.st_nlink==1 and s.st_mode&0o022==0 and 0<s.st_size<=LIMIT,'FILE_METADATA')
   raw=b''
   while len(raw)<=LIMIT:
    block=os.read(leaf,min(65536,LIMIT+1-len(raw)))
    if not block:break
    raw+=block
   require(len(raw)==s.st_size and identity(s)==identity(os.fstat(leaf))==identity(os.stat(p.name,dir_fd=fd,follow_symlinks=False)),'FILE_CHANGED')
   return raw,dict(uid=s.st_uid,gid=s.st_gid,mode=format(s.st_mode&0o7777,'04o'),**pin(raw))
  finally:os.close(leaf)
 finally:os.close(fd)
def code(error):return str(error) if type(error) is Refusal and re.fullmatch('[A-Z_]{1,60}',str(error)) else 'READ_REFUSED'
def relevant(name):
 return name in EXPECTED or bool(UNIT_RE.fullmatch(name) and (re.fullmatch('ido-[a-z0-9-]+-retention-'+ID+r'\.(service|timer)',name) or name.startswith(('certbot.','certbot-','snap.certbot.','ido-alipay-signer.'))))
def inventory(command=run):
 records={}
 for verb in ('list-unit-files','list-units'):
  args=['/usr/bin/systemctl','--system','--no-pager','--no-legend','--plain',verb,'--type=service,timer,socket,path']
  if verb=='list-units':args.append('--all')
  found=[]
  for line in command(args).decode('utf8').splitlines():
   words=line.split()
   if not words:continue
   name=words[0]
   if relevant(name):
    require(len(name)<=255,'INVENTORY_UNIT_NAME');found.append(name)
  require(len(found)<=100 and len(found)==len(set(found)),'INVENTORY_LIMIT')
  records[verb]=sorted(found)
 # Each of the two discovery lists remains bounded at 100 entries. Discovery
 # is not the detailed inspection budget: historical units must stay visible.
 return records
def unit_state(name,command=run):
 require(bool(UNIT_RE.fullmatch(name)),'UNIT_NAME')
 raw=command(['/usr/bin/systemctl','--system','--no-pager','show',name,'--property='+','.join(FIELDS)])
 require(len(raw)<=65536,'UNIT_OUTPUT_LIMIT');values={}
 for line in raw.decode().splitlines():
  key,sep,value=line.partition('=');require(sep=='=' and key in FIELDS and key not in values and len(value)<=8192 and not any(ord(c)<32 for c in value),'UNIT_FIELDS');values[key]=value
 require(values.get('Id')==name and values.get('LoadState') in ('loaded','not-found','masked','error','bad-setting'),'UNIT_IDENTITY')
 return values
def source_path(value):
 return type(value) is str and len(value)<=256 and bool(re.fullmatch(r'/(srv|opt|var/lib)/ido[A-Za-z0-9_./-]*\.(py|mjs|cjs|js|ts|sh)',value)) and '..' not in Path(value).parts
def public_arg(value):
 if value in ('-I','-B','-u','-m','-q','renew','--quiet','--no-random-sleep-on-renew','--no-self-upgrade') or source_path(value):return value
 if value in ('/usr/bin/python3','/usr/bin/node','/usr/local/bin/node','/usr/bin/certbot','/usr/bin/docker','/bin/sh','/usr/bin/sh','/bin/bash','/usr/bin/bash','/usr/bin/env'):return value
 return {'redacted':True}
def commands(name,command=run):
 path=json.loads(command(['/usr/bin/busctl','--system','--json=short','call','org.freedesktop.systemd1','/org/freedesktop/systemd1','org.freedesktop.systemd1.Manager','LoadUnit','s',name]))
 require(path.get('type')=='o' and type(path.get('data')) is list and len(path['data'])==1 and bool(re.fullmatch(r'/org/freedesktop/systemd1/unit/[A-Za-z0-9_]+',path['data'][0])),'BUS_PATH')
 result={};sources=set()
 for field in EXEC:
  item=json.loads(command(['/usr/bin/busctl','--system','--json=short','get-property','org.freedesktop.systemd1',path['data'][0],'org.freedesktop.systemd1.Service',field]))
  require(item.get('type')=='a(sasbttttuii)' and type(item.get('data')) is list and len(item['data'])<=8,'BUS_EXEC')
  rows=[]
  for row in item['data']:
   require(type(row) is list and len(row)==10 and type(row[0]) is str and type(row[1]) is list and 0<len(row[1])<=64 and all(type(a) is str and len(a)<=65536 for a in row[1]) and type(row[2]) is bool,'BUS_EXEC_SHAPE')
   projected=[row[0],row[1],row[2]]
   rows.append(dict(executable=public_arg(row[0]),argv=[public_arg(a) for a in row[1]],ignoreFailure=row[2],configurationSha256=sha(canonical(projected))))
   for a in [row[0],*row[1]]:
    if source_path(a):sources.add(a)
  result[field]=rows
 require(len(sources)<=12,'SOURCE_LIMIT');return result,sorted(sources)
def unit_file_path(path,name):
 bases=('/etc/systemd/system/','/usr/lib/systemd/system/')
 return any(path==base+name or bool(re.fullmatch(re.escape(base+name)+r'\.d/[A-Za-z0-9_.-]+\.conf',path)) for base in bases)
def directives(raw):
 """Names/counts only. Never emit environment/credential values or script text."""
 found={}
 for line in raw.decode('utf8').splitlines():
  if not line or line[0].isspace() or line.startswith(('#',';','[')):continue
  key,sep,_=line.partition('=')
  if sep and re.fullmatch('[A-Za-z][A-Za-z0-9]+',key):found[key]=found.get(key,0)+1
 return found
def collect_unit(name,*,command=run,read=read_file,include_commands=True):
 state=unit_state(name,command);out=dict(state=state,sourceAuthenticated=False);opened={}
 if state['LoadState']!='loaded':return out,opened
 paths=[state.get('FragmentPath',''),*state.get('DropInPaths','').split()]
 require(len(paths)<=12 and all(unit_file_path(p,name) for p in paths),'UNIT_FILE_PATH')
 files={}
 for path in paths:
  raw,meta=read(path);files[path]=dict(meta,directives=directives(raw));opened[path]=sha(raw)
 out['unitFiles']=files
 if include_commands and name.endswith('.service'):
  cmd,candidates=commands(name,command);out['commands']=cmd;out['commandSources']={}
  for path in candidates:
   try:
    raw,meta=read(path);out['commandSources'][path]=dict(meta,sourceAuthenticated=False);opened[path]=sha(raw)
   except (Refusal,OSError,UnicodeError,ValueError) as error:out['commandSources'][path]=dict(status='refused',code=code(error))
 return out,opened
def collect(*,command=run,read=read_file):
 start=now();before=inventory(command);names=sorted(EXPECTED|set().union(*map(set,before.values())))
 # Exactly the 17 reviewed targets receive command/script-detail queries.
 # All other discovered units receive state and unit-file hashes, and remain
 # explicitly unreviewed. Never truncate the discovery list to pass a gate.
 require(len(EXPECTED)==17,'DETAIL_SELECTION_CHANGED');units={};opened={};blockers=[]
 extra=set(names)-EXPECTED
 if extra:blockers.append(dict(scope='additional-units',code='ADDITIONAL_UNITS_REQUIRE_REVIEW',count=len(extra)))
 for name in names:
  try:
   units[name],sources=collect_unit(name,command=command,read=read,include_commands=name in EXPECTED);opened.update(sources)
   for source,value in units[name].get('commandSources',{}).items():
    if value.get('status')=='refused':blockers.append(dict(scope=name,code='COMMAND_SOURCE_UNREADABLE'))
  except (Refusal,OSError,UnicodeError,ValueError,KeyError,subprocess.SubprocessError) as error:
   units[name]=dict(status='refused',code=code(error));blockers.append(dict(scope=name,code=code(error)))
 hook={}
 try:
  raw,meta=read(HOOK);opened[HOOK]=sha(raw);hook=dict(meta,matchesReviewedTemplate=sha(raw)==HOOK_SHA)
  if hook['matchesReviewedTemplate'] is not True:blockers.append(dict(scope='api-renewal-hook',code='HOOK_SOURCE_MISMATCH'))
 except (Refusal,OSError,UnicodeError,ValueError) as error:hook=dict(status='refused',code=code(error));blockers.append(dict(scope='api-renewal-hook',code=code(error)))
 stable=all('state' in row for row in units.values())
 for path,digest in opened.items():
  try:require(sha(read(path)[0])==digest,'SOURCE_CHANGED')
  except (Refusal,OSError,UnicodeError,ValueError) as error:stable=False;blockers.append(dict(scope='source-recheck',code=code(error)))
 for name,value in units.items():
  if 'state' not in value:continue
  try:
   require(unit_state(name,command)==value['state'],'UNIT_STATE_CHANGED')
   if 'commands' in value:require(commands(name,command)[0]==value['commands'],'UNIT_COMMAND_CHANGED')
   value['snapshotRechecked']=True
  except (Refusal,OSError,UnicodeError,ValueError,KeyError,subprocess.SubprocessError) as error:stable=False;value['snapshotRechecked']=False;blockers.append(dict(scope=name,code=code(error)))
 try:require(inventory(command)==before,'INVENTORY_CHANGED')
 except (Refusal,OSError,UnicodeError,ValueError,subprocess.SubprocessError) as error:stable=False;blockers.append(dict(scope='inventory',code=code(error)))
 additional={}
 for name in sorted(extra):
  row=units.pop(name);state=row.pop('state',None)
  if state is not None:
   row['state']={k:state[k] for k in SUMMARY_FIELDS if k in state};row['fullStateSha256']=sha(canonical(state))
  row.update(detailStatus='unit-file-and-state-only',commandsCollected=False,commandSourceAuthentication=False)
  additional[name]=row
 return dict(format='ido-launch0149-remaining-host-observation-v1',status='observed-with-blockers' if blockers else 'observed',startedAt=start,completedAt=now(),host=HOST,inventory=before,inventoryCounts={k:len(v) for k,v in before.items()},discoveredUniqueUnits=len(set().union(*map(set,before.values()))),detailSelection=sorted(EXPECTED),detailedUnitCount=len(units),additionalUnitCount=len(additional),units=units,additionalUnits=additional,apiRenewalHook=hook,blockers=blockers,snapshotStable=stable,sourceFilesHashed=len(opened),commandArgumentsRedacted=True,environmentFilesOpened=0,credentialFilesOpened=0,sourceAuthenticated=False,completeHostWriterClosure=False,cronAndManualTriggersVerified=False,writerQuiescenceVerified=False,filesWritten=0,servicesChanged=False,databaseWrites=0,dockerCommands=0,paidCalls=0,deploymentReady=False)
def bounded_report(value):
 """Preserve inventory/counts and an explicit omission record on output overflow.

 This is observation only. Compaction cannot certify source/trigger closure.
 """
 raw=canonical(value)+b'\n'
 if len(raw)<=REPORT_LIMIT:return raw
 detailed=value['units'];additional=value['additionalUnits'];blockers=value['blockers']
 compact={k:v for k,v in value.items() if k not in ('units','additionalUnits','blockers')}
 compact.update(status='observed-with-blockers',reportCompacted=True,fullObservationSha256=sha(raw),fullObservationBytes=len(raw),unitDetailsOmitted=True,additionalDetailsOmitted=True,
  units={name:dict(state={k:row.get('state',{}).get(k) for k in ('LoadState','ActiveState','SubState','MainPID','ControlPID')},observationSha256=sha(canonical(row)),sourceAuthenticated=False) for name,row in detailed.items()},
  additionalUnitsSha256=sha(canonical(additional)),originalBlockerCounts={c:sum(1 for b in blockers if b['code']==c) for c in sorted({b['code'] for b in blockers})},
  blockers=[dict(scope='report',code='OUTPUT_DETAILS_OMITTED')])
 result=canonical(compact)+b'\n';require(len(result)<=REPORT_LIMIT,'REPORT_LIMIT');return result
def main():
 global DEADLINE
 require(sys.argv[1:]==['collect'],'ARGUMENTS')
 require(sys.platform=='linux' and os.geteuid()==0 and os.getegid()==0 and socket.gethostname().split('.')[0]==HOST,'ROOT_FIXED_LINUX_HOST_REQUIRED')
 require(sys.flags.isolated==1,'ISOLATED_PYTHON_REQUIRED')
 require(type(HOOK_SHA) is str and bool(re.fullmatch('[a-f0-9]{64}',HOOK_SHA)),'HOOK_PIN_REQUIRED')
 DEADLINE=time.monotonic()+90
 value=collect();raw=bounded_report(value)
 emit(raw)
def emit(raw):
 pending=memoryview(raw)
 while pending:
  written=os.write(globals().get('_DETAIL_OUTPUT_FD',1),pending)
  if written<=0:raise SystemExit(2)
  pending=pending[written:]
if __name__=='__main__':
 try:main()
 except BaseException as error:
  raw=canonical(dict(format='ido-launch0149-remaining-host-observation-v1',status='refused',code=code(error),sourceAuthenticated=False,deploymentReady=False,filesWritten=0,servicesChanged=False,databaseWrites=0))+b'\n'
  emit(raw);raise SystemExit(2)
