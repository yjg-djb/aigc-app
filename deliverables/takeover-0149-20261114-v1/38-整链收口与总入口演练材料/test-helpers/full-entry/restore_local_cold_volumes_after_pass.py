"""Restore synthetic local DB data for separate fault cases after normal pass.

This is test-fixture restoration, never the production backup/recovery tool.
Current data is renamed aside, never deleted. Failed partial work is retained.
"""
import pathlib,json,sys,replica_exec
P=pathlib.Path(__file__).resolve().parent;assert len(sys.argv)==2
run=P/sys.argv[1];assert run.parent==P and run.name.startswith('full-host-entry-')
v=json.loads((run/'validation.json').read_bytes());proof=json.loads((run/'independent-stop-verification.json').read_bytes())
assert v['status']=='passed' and v['wholePackageRehearsal'] and v['cleanupConfirmed']
op=v['entryInstall']['operationId'];assert proof['operationId']==op and proof['status']=='actual-stopped-resources-verified'
assert all(proof[k] is True for k in ('applicationContainersAbsent','applicationNetworksAbsent','originalVolumesRetained','backgroundUnitsStopped','ownerStateStable'))
code='op='+repr(op)+'\n'+r'''
import pathlib,json,subprocess,hashlib,shutil,stat,os,fcntl
f=pathlib.Path('/opt/full-entry-fixture');assert (f/'.owner').read_text()=='0149-full-entry-local-only'
assert json.loads(pathlib.Path('/etc/ido-account-deletion/launch0149-execution-claim.json').read_bytes())['operationId']==op
work=pathlib.Path('/var/lib/ido-launch0149-execution-'+op.replace('-',''))
assert json.loads((work/'stop-result.json').read_bytes())['status']=='closed-revoked-owner-unit-stopped'
owner=pathlib.Path('/var/lib/ido-mobile-candidate-v1');before=(owner/'state.json').read_bytes();state=json.loads(before)
assert state['status']=='stopped' and state['pending'] is None and state['resources']['container']==state['resources']['network']=={}
scope=json.loads((work/'maintenance-scope.json').read_bytes());assert scope['operationId']==op
units=['ido-launch0149-guardian-'+op.replace('-','')+'.service','ido-mobile-candidate-v1.service','ido-mobile-candidate-v1-recovery.service']
units += ['ido-launch0149-'+op.replace('-','')+'-'+a+'.'+k for a in ('backup','prune','certbot') for k in ('service','timer')]
def stopped():
 for n in units:
  row=dict(x.split('=',1) for x in subprocess.check_output(['systemctl','show',n,'--property=MainPID,ControlPID,ActiveState,Job']).decode().splitlines())
  assert row['ActiveState'] in ('inactive','failed') and not row['Job']
  if n.endswith('.service'):assert row['MainPID']==row['ControlPID']=='0'
 for name in state['resources']['volume'].values():assert not subprocess.check_output(['docker','ps','-aq','--filter','volume='+name]).strip()
 for gate in scope['gates']:assert not (pathlib.Path(gate['path'])/'open.json').exists()
 assert (owner/'state.json').read_bytes()==before
def inventory(root):
 result={}
 for p in root.rglob('*'):
  st=p.lstat();assert not p.is_symlink() and (stat.S_ISREG(st.st_mode) or stat.S_ISDIR(st.st_mode))
  result[p.relative_to(root).as_posix()]=dict(mode=stat.S_IMODE(st.st_mode),uid=st.st_uid,gid=st.st_gid,bytes=st.st_size if p.is_file() else 0,sha256=hashlib.sha256(p.read_bytes()).hexdigest() if p.is_file() else None)
 return result
pins={'app-db':'a0273b402cb0d5c0a42160c3f8d93ddf0fa16e38beb3bd57da34b4e5af2fd731','identity-db':'3bf06ddf4bafe40d6e13aa29c632ee63eedab13aca8bc4ad0e70552b998838ed'}
baseline=f/'cold-database-baseline';targets={};expected={}
stopped()
for role,pin in pins.items():
 name=state['resources']['volume'][role];assert name=='ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-'+role
 rows=json.loads(subprocess.check_output(['docker','volume','inspect',name]));assert len(rows)==1 and rows[0]['Name']==name
 target=pathlib.Path(rows[0]['Mountpoint']);assert target==pathlib.Path('/var/lib/docker/volumes')/name/'_data' and target.resolve()==target
 assert not (target/'postmaster.pid').exists() and not (baseline/role/'postmaster.pid').exists()
 data=json.loads((baseline/(role+'-inventory.json')).read_bytes())
 assert hashlib.sha256(json.dumps(data,sort_keys=True).encode()).hexdigest()==pin and inventory(baseline/role)==data
 stage=target.with_name('_data.restore-'+op);archive=target.with_name('_data.retired-local-'+op)
 assert not stage.exists() and not archive.exists() and stage.parent.resolve()==target.parent and archive.parent.resolve()==target.parent
 targets[role]=(target,stage,archive);expected[role]=data
lock=os.open(scope['lockPath'],os.O_RDWR|os.O_NOFOLLOW);fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
ownerlock=os.open(owner/'owner.lock',os.O_RDWR|os.O_NOFOLLOW);fcntl.flock(ownerlock,fcntl.LOCK_EX|fcntl.LOCK_NB)
try:
 stopped()
 with (work/'local-cold-restore-intent.json').open('x') as out:json.dump(dict(operationId=op,scope='synthetic-local-only',pins=pins),out);out.flush();os.fsync(out.fileno())
 for role,(target,stage,archive) in targets.items():
  source=baseline/role;shutil.copytree(source,stage,copy_function=shutil.copy2)
  for p in [stage,*stage.rglob('*')]:
   src=source/p.relative_to(stage);st=src.lstat();os.chown(p,st.st_uid,st.st_gid)
  assert inventory(stage)==expected[role]==inventory(source)
  stopped();target.rename(archive);stage.rename(target)
  fd=os.open(target.parent,os.O_RDONLY|os.O_DIRECTORY);os.fsync(fd);os.close(fd)
  assert inventory(target)==expected[role]
 stopped()
 result=dict(status='synthetic-cold-volumes-restored',operationId=op,scope='marked-local-replica-only',restoredInventorySha256=pins,previousDataPreserved=True,originalVolumeNamesRetained=True,serverActions=0,productionRecoveryEvidence=False)
 with (work/'local-cold-restore-complete.json').open('x') as out:json.dump(result,out);out.flush();os.fsync(out.fileno())
 print(json.dumps(result))
finally:
 fcntl.flock(ownerlock,fcntl.LOCK_UN);os.close(ownerlock);fcntl.flock(lock,fcntl.LOCK_UN);os.close(lock)
'''
r=replica_exec.run(code,timeout=240);(run/'cold-fixture-restore.stdout').write_bytes(r.stdout);(run/'cold-fixture-restore.stderr').write_bytes(r.stderr)
assert r.returncode==0,r.stderr.decode(errors='replace')[-1400:]
(run/'cold-fixture-restore.json').write_bytes(r.stdout);print(r.stdout.decode())
