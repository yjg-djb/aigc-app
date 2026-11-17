"""Retire only an independently verified local pre-maintenance SIGTERM claim."""
import pathlib,json,sys,replica_exec
P=pathlib.Path(__file__).resolve().parent;assert len(sys.argv)==2
run=P/sys.argv[1];assert run.parent==P and run.name.startswith('full-host-entry-')
v=json.loads((run/'validation.json').read_bytes());proof=json.loads((run/'fault-verification.json').read_bytes());base=json.loads((run/'fault-baseline.json').read_bytes())
op=v['entryInstall']['operationId']
assert v['status']=='failed' and v['faultCase']=='prepare-sigterm' and v['faultInjected'] is True
assert proof['status']=='fault-behavior-verified' and proof['operationId']==op and proof['case']=='prepare-sigterm'
assert proof['faultScenarioPassed'] and proof['checks']['oldSixServicesUnchanged'] and proof['checks']['maintenanceNotEntered']
code='op='+repr(op)+'\nbase='+repr(base)+'\n'+r'''
import pathlib,json,subprocess,fcntl,os
f=pathlib.Path('/opt/full-entry-fixture');assert (f/'.owner').read_text()=='0149-full-entry-local-only'
private=pathlib.Path('/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867');work=pathlib.Path('/var/lib/ido-launch0149-execution-'+op.replace('-',''))
claim=pathlib.Path('/etc/ido-account-deletion/launch0149-execution-claim.json');raw=claim.read_bytes();assert json.loads(raw)['operationId']==op
archive=claim.with_name(claim.name+'.retired-local-'+op);assert not archive.exists() and claim.resolve()==claim
assert not (work/'maintenance-scope.json').exists() and not (private/'launch0149-maintenance').exists()
assert json.loads((work/'stop-result.json').read_bytes())['status']=='preparation-stopped-before-maintenance'
assert not pathlib.Path('/var/lib/ido-launch0149-fences-'+op).exists()
sp=pathlib.Path('/var/lib/ido-mobile-candidate-v1/state.json');before=sp.read_bytes()
def check():
 s=json.loads(sp.read_bytes());assert s['status']=='ready' and s['pending'] is None and s['resources']==base['ownerState']['resources'] and len(s['resources']['container'])==6
 assert s['runtimeTemplateSha256']==base['ownerState']['runtimeTemplateSha256']
 for unit in ('ido-launch0149-guardian-'+op.replace('-','')+'.service','ido-mobile-candidate-v1.service'):
  row=dict(x.split('=',1) for x in subprocess.check_output(['systemctl','show',unit,'--property=ActiveState,MainPID,ControlPID,InvocationID,Job']).decode().splitlines())
  assert row['ControlPID']=='0' and not row['Job']
  if unit=='ido-mobile-candidate-v1.service':assert row['ActiveState']=='active' and all(row[k]==base['unit'][k] for k in ('MainPID','InvocationID'))
  else:assert row['ActiveState'] in ('inactive','failed') and row['MainPID']=='0'
 assert sp.read_bytes()==before
check();lock=os.open(private/'lock',os.O_RDWR|os.O_NOFOLLOW);fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
try:
 check();assert claim.read_bytes()==raw
 with (work/'local-prepare-retirement-intent.json').open('x') as out:json.dump(dict(operationId=op,scope='marked-local-replica-only'),out);out.flush();os.fsync(out.fileno())
 claim.rename(archive);fd=os.open(claim.parent,os.O_RDONLY|os.O_DIRECTORY);os.fsync(fd);os.close(fd)
 check();assert archive.read_bytes()==raw and not claim.exists()
 result=dict(status='local-prepare-fault-retired',operationId=op,oldSixServicesUnchanged=True,serverActions=0,databaseWrites=0,servicesChanged=False,originalClaimPreserved=True)
 with (work/'local-prepare-retirement.json').open('x') as out:json.dump(result,out);out.flush();os.fsync(out.fileno())
 print(json.dumps(result))
finally:fcntl.flock(lock,fcntl.LOCK_UN);os.close(lock)
'''
r=replica_exec.run(code,timeout=40);(run/'prepare-fault-retirement.stdout').write_bytes(r.stdout);(run/'prepare-fault-retirement.stderr').write_bytes(r.stderr)
assert r.returncode==0,r.stderr.decode(errors='replace')[-1200:]
(run/'prepare-fault-retirement.json').write_bytes(r.stdout);print(r.stdout.decode())
