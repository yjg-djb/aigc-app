"""Same-process sealed host entry, local nspawn host and real Windows custody.

No verifier replacement, mock acceptance, source monkeypatch or remote host.
"""
import base64,hashlib,json,pathlib,subprocess,sys,time,uuid,replica_exec,os
assert len(sys.argv)==2
fault_case=sys.argv[1]
assert fault_case in ('prepare-sigterm','recovery-root-sigkill','migration-lost-receipt','accepted-owner-sigkill')
fault_process=None;fault_log=None
P=pathlib.Path(__file__).resolve().parent
selection=json.loads((P/'full-entry-selected-fixture.json').read_bytes())
bundle=P/selection['variant']/'bundle';sys.path.insert(0,str(bundle))
import execution_bundle as E,windows_recovery_accept as W
digest=hashlib.sha256((bundle/'manifest.json').read_bytes()).hexdigest();E.verify_bundle(bundle,digest)
run=P/('full-host-entry-'+uuid.uuid4().hex);run.mkdir();recipient=P/'full-entry-temporary-recipient'
status=dict(status='starting',scope='isolated-local-nspawn-and-Windows',bundleSha256=digest,serverActions=0,productionEvidence=False,wholePackageRehearsal=False)
def inner(code,timeout=100):
 r=replica_exec.run(code,timeout=timeout)
 if r.returncode:
  (run/('transport-error-'+uuid.uuid4().hex+'.stderr')).write_bytes(r.stderr)
  raise RuntimeError('LOCAL_REPLICA_COMMAND_FAILED')
 return json.loads(r.stdout)
def entry(action,args):
 code='action='+repr(action)+'\nargs='+repr(args)+'\ndigest='+repr(digest)+'\n'+r'''
import subprocess,json,pathlib
assert (pathlib.Path('/opt/full-entry-fixture')/'.owner').read_text()=='0149-full-entry-local-only'
r=subprocess.run(['/usr/bin/python3','-I','-B','/srv/ido-launch0149-execution-'+digest+'/host_execution_entry.py',action,*args],capture_output=True,timeout=90)
value=json.loads(r.stdout);print(json.dumps(dict(exitCode=r.returncode,result=value)))
'''
  # Return the original main() result, never manufacture an acceptance.
 value=inner(code);assert value['exitCode']==0,value['result'];return value['result']
def probe(install):
 code='operation='+repr(install['operationId'])+'\nunit='+repr(install['unit'])+'\n'+r'''
import pathlib,json,subprocess,time
root=pathlib.Path('/var/lib/ido-launch0149-execution-'+operation.replace('-',''))
guardian=pathlib.Path('/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867')/('guardian-'+operation)
rows={}
for name in ('start-attempt.json','maintenance-scope.json','prefix-result.json','recovery-ready.json','recovery-accepted.json','failure.json','stop-result.json','owner-started.json'):
 p=root/name
 if p.is_file():rows[name]=json.loads(p.read_bytes())
for name in ('production-accepted.json','runtime-accepted.json','lease-released.json','stop-result.json'):
 p=guardian/name
 if p.is_file():rows['guardian/'+name]=json.loads(p.read_bytes())
units={}
for name in (unit,'ido-mobile-candidate-v1.service'):
 raw=subprocess.check_output(['systemctl','show',name,'--property=ActiveState,SubState,MainPID,Result,ExecMainStatus,InvocationID,ControlPID'])
 units[name]=dict(v.split('=',1) for v in raw.decode().splitlines())
public=[]
if units[unit]['ActiveState'] in ('failed','inactive'):
 raw=subprocess.check_output(['journalctl','--no-pager','-u',unit,'-n','12','-o','cat']).decode(errors='replace')
 for line in raw.splitlines():
  if line.startswith('{'):
   try:v=json.loads(line)
   except ValueError:continue
   if v.get('status') in ('execution-refused','execution-failed','preparation-stopped-before-maintenance'):public.append(v)
maintenance={}
journal=guardian.parent/'launch0149-maintenance'
if (journal/'events.json').is_file() and (journal/'plan.json').is_file():
 plan=json.loads((journal/'plan.json').read_bytes());events=json.loads((journal/'events.json').read_bytes())
 if plan['operationId']==operation:
  maintenance=dict(revision=events['revision'],lastAction=events['events'][-1]['action'] if events['events'] else None,lastPhase=events['events'][-1]['phase'] if events['events'] else None,remainingSeconds=int(plan['expiresAt']-time.time()))
print(json.dumps(dict(records=rows,units=units,entryPublicResults=public,maintenance=maintenance)))
'''
 return inner(code)
def transfer_out(path,target,pin):
 code='path='+repr(path)+'\npin='+repr(pin)+'\n'+r'''
import pathlib,stat,hashlib,base64,json
p=pathlib.Path(path);assert p.parent==pathlib.Path('/home/ecs-user') and p.name.startswith('ido-0149-') and p.name.endswith('-recovery.zip')
s=p.lstat();assert stat.S_ISREG(s.st_mode) and s.st_uid==s.st_gid==1000 and stat.S_IMODE(s.st_mode)==0o600 and 0<s.st_size<64*1024*1024
raw=p.read_bytes();assert hashlib.sha256(raw).hexdigest()==pin
print(json.dumps(dict(content=base64.b64encode(raw).decode())))
'''
 raw=base64.b64decode(inner(code)['content'],validate=True);assert hashlib.sha256(raw).hexdigest()==pin;target.write_bytes(raw)
def transfer_in(operation,raw):
 code='operation='+repr(operation)+'\nencoded='+repr(base64.b64encode(raw).decode())+'\n'+r'''
import pathlib,os,base64,json,stat
parent=pathlib.Path('/home/ecs-user');s=parent.lstat();assert stat.S_ISDIR(s.st_mode) and s.st_uid==1000 and not s.st_mode&0o022
p=parent/('ido-0149-'+operation.replace('-','')+'-signed.json');raw=base64.b64decode(encoded,validate=True);assert len(raw)<131072
value=json.loads(raw);assert set(value)=={'backup','journal'} and all(type(v) is str for v in value.values())
with p.open('xb') as f:f.write(raw);f.flush();os.fsync(f.fileno())
p.chmod(0o600);os.chown(p,1000,1000);print(json.dumps(dict(path=str(p))))
'''
 return inner(code)['path']
status['faultCase']=fault_case
install=None;passed=False
try:
 actor=inner("import pathlib,json\nprint(json.dumps(dict(actor=json.loads(pathlib.Path('/opt/full-entry-fixture/database-seed.json').read_bytes())['actor'])))")['actor']
 baseline=inner("import pathlib,json,subprocess\ns=json.loads(pathlib.Path('/var/lib/ido-mobile-candidate-v1/state.json').read_bytes())\nu=dict(x.split('=',1) for x in subprocess.check_output(['systemctl','show','ido-mobile-candidate-v1.service','--property=MainPID,InvocationID,ActiveState']).decode().splitlines())\nassert s['status']=='ready' and len(s['resources']['container'])==6 and u['ActiveState']=='active'\nprint(json.dumps(dict(ownerState=s,unit=u)))")
 (run/'fault-baseline.json').write_bytes(E.canonical(baseline))
 install=entry('install',[digest,actor]);(run/'install.json').write_bytes(E.canonical(install))
 (run/'fault-designation.json').write_bytes(E.canonical(dict(operationId=install['operationId'],case=fault_case,scope='isolated-local-fault-rehearsal')))
 fault_log=(run/'fault-injector.log').open('xb')
 fault_process=subprocess.Popen([sys.executable,'-X','utf8','-B',str(P/'inject_full_entry_fault.py'),run.name,fault_case],stdout=fault_log,stderr=subprocess.STDOUT,creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
 print(json.dumps(dict(status='actual-full-entry-dispatched',run=str(run),operation=install['operationId'])),flush=True)
 deadline=time.monotonic()+10800;accepted=False;stable_since=None;last=None
 while time.monotonic()<deadline:
  value=probe(install);(run/'latest.json').write_bytes(E.canonical(value));records=value['records'];unit=value['units'][install['unit']]
  stage=(tuple(sorted(records)),value['maintenance'].get('revision'))
  if stage!=last:print(json.dumps(dict(status='full-entry-progress',records=stage[0],unit=unit['ActiveState'],maintenance=value['maintenance'])),flush=True);last=stage
  if 'failure.json' in records:raise ValueError(records['failure.json']['code'])
  if unit['ActiveState'] in ('failed','inactive'):
   failures=[r['code'] for r in value['entryPublicResults'] if 'code' in r]
   raise ValueError(failures[-1] if failures else 'FULL_ENTRY_UNIT_TERMINATED')
  if 'recovery-ready.json' in records and not accepted and fault_case!='recovery-root-sigkill':
   exported=entry('export',[install['capsule'],install['capsuleSha256']]);transfer_out(exported['path'],run/'recovery.zip',exported['sha256'])
   result=W.accept(E,bundle,digest,run/'recovery.zip',install['operationId'],install['capsuleSha256'],recipient,run/'signed.json')
   result.pop('encryptedCustodyDirectory',None);status['windows']=result
   incoming=transfer_in(install['operationId'],(run/'signed.json').read_bytes())
   entry('import',[install['capsule'],install['capsuleSha256'],incoming]);accepted=True
   print(json.dumps(dict(status='real-windows-recovery-returned',operation=install['operationId'])),flush=True)
  if all(n in records for n in ('recovery-accepted.json','guardian/production-accepted.json','guardian/runtime-accepted.json','guardian/lease-released.json')):
   if stable_since is None:stable_since=time.monotonic()
   elif time.monotonic()-stable_since>=15:
    assert accepted and unit['ActiveState']=='active' and value['units']['ido-mobile-candidate-v1.service']['ActiveState']=='active'
    (run/'accepted.json').write_bytes(E.canonical(value));passed=True;break
  time.sleep(3)
 else:raise TimeoutError('FULL_ENTRY_TIMEOUT')
except BaseException as error:
 status.update(status='failed',errorType=type(error).__name__,code=str(error) if isinstance(error,ValueError) else type(error).__name__)
 print(json.dumps(dict(status='full-entry-failed',errorType=type(error).__name__,code=status['code'])),flush=True)
finally:
 if install is not None:
  stop=inner('unit='+repr(install['unit'])+'\n'+"import subprocess,json\nr=subprocess.run(['systemctl','stop','--no-block',unit],capture_output=True);print(json.dumps(dict(dispatched=r.returncode==0)))")
  assert stop['dispatched']
  deadline=time.monotonic()+420
  while time.monotonic()<deadline:
   terminal=probe(install);u=terminal['units'][install['unit']]
   if u['MainPID']=='0' and u['ControlPID']=='0' and u['ActiveState'] in ('inactive','failed'):break
   time.sleep(3)
  (run/'terminal.json').write_bytes(E.canonical(terminal))
  result=terminal['records'].get('stop-result.json',{})
  cleanup=result.get('status')=='closed-revoked-owner-unit-stopped' and terminal['units']['ido-mobile-candidate-v1.service']['MainPID']=='0'
  status.update(cleanupConfirmed=cleanup,entryInstall=install)
  if passed and cleanup:status.update(status='unexpected-normal-success-in-fault-run',wholePackageRehearsal=False)
 if fault_process is not None:
  try:status['faultInjectorExitCode']=fault_process.wait(timeout=20)
  except subprocess.TimeoutExpired:status['faultInjectorStillRunning']=True
 if fault_log is not None:fault_log.close()
 status['faultInjected']=(run/'fault-injection.json').is_file()
 status['serverActions']=0;status['productionEvidence']=False
 (run/'validation.json').write_bytes(E.canonical(status));print(json.dumps(dict(status=status['status'],run=str(run),cleanupConfirmed=status.get('cleanupConfirmed'),wholePackageRehearsal=status['wholePackageRehearsal'])),flush=True)
assert status['status']=='failed' and status.get('faultInjected') is True and status.get('faultInjectorExitCode')==0,run
print(json.dumps(dict(status='fault-run-ended-awaiting-independent-verification',run=str(run),case=fault_case)))
