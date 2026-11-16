"""Explicit local WSL test driver; no SSH, Docker, server or secret access."""
import base64
import hashlib
import json
import os
import subprocess
import sys
import uuid
from pathlib import Path

def main():
    assert sys.platform=='win32'
    ops=Path(__file__).resolve().parent;root=Path(os.environ.get('IDO_STAGED_TEST_REPOSITORY',str(ops.parents[1])))
    artifacts=Path(os.environ.get('IDO_STAGED_TEST_ARTIFACTS',str(root/'.tmp'))).resolve(strict=True)
    assert '.tmp' in artifacts.parts
    names=('root_runtime_control.py','runtime_guardian.py','runtime_guardian_entry.py','runtime_guardian_adapter_fixture.py',
        'runtime_guardian_owner_fixture.py','test_runtime_guardian_linux.py',
        'production_release_finish.py','production_http_acceptance.py','release_activation.py','maintenance_backup.py','deployment_lease.py','staged-protocol.py')
    paths={n:ops/n for n in names}
    paths['linux-admission.py']=root/'.tmp/creation-display-release-20261111-v1/runtime/runtime/linux-admission.py'
    raw={n:p.read_bytes() for n,p in paths.items()}
    pins={n:dict(bytes=len(v),sha256=hashlib.sha256(v).hexdigest()) for n,v in raw.items()}
    identifier=uuid.uuid4().hex;run=artifacts/('runtime-guardian-'+identifier);run.mkdir()
    cases=tuple(filter(None,os.environ.get('IDO_GUARDIAN_TEST_CASES','').split(',')))
    assert not cases or len(set(cases))==len(cases) and set(cases)<={'graceful','crash','before-grant','owner-crash','lock-busy','hung','successor','prior-attempt','before-open'}
    payload=dict(id=identifier,pins=pins,cases=cases,files={n:base64.b64encode(v).decode() for n,v in raw.items()})
    bootstrap=r'''
import base64,grp,hashlib,json,os,pathlib,pwd,stat,subprocess,sys,traceback
P=json.loads(base64.b64decode(PAYLOAD));root=pathlib.Path('/run/ido-root-local-'+P['id'])
assert os.geteuid()==0 and not root.exists() and not root.is_symlink()
assert pathlib.Path('/proc/1/comm').read_text().strip()=='systemd'
boot=pathlib.Path('/proc/sys/kernel/random/boot_id').read_text().strip()
try:pwd.getpwuid(1000)
except KeyError:pass
else:raise ValueError('FIXTURE_UID_ALREADY_EXISTS')
try:grp.getgrgid(1000)
except KeyError:pass
else:raise ValueError('FIXTURE_GID_ALREADY_EXISTS')
user='ido-fixture-'+P['id'][:12]
root.mkdir(mode=0o755);(root/'code').mkdir(mode=0o755)
identity=lambda s:(s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_gid,s.st_nlink,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
root_id=identity(root.lstat())[:5]
for name,encoded in P['files'].items():
 raw=base64.b64decode(encoded,validate=True);assert hashlib.sha256(raw).hexdigest()==P['pins'][name]['sha256']
 with (root/'code'/name).open('xb') as out:out.write(raw)
 (root/'code'/name).chmod(0o444)
error=None;cleanup=dict(directoryRemoved=False);group_created=False;user_created=False
def account(args):
 p=subprocess.run(args,capture_output=True,timeout=15)
 assert p.returncode==0,dict(accountCommand=args[0],exit=p.returncode)
try:
 account(['/usr/sbin/groupadd','--gid','1000',user]);group_created=True
 account(['/usr/sbin/useradd','--uid','1000','--gid',user,'--no-create-home','--no-log-init',
          '--home-dir','/nonexistent','--shell','/usr/sbin/nologin',user]);user_created=True
 assert pwd.getpwnam(user).pw_uid==1000 and grp.getgrnam(user).gr_gid==1000
 source=(root/'code/test_runtime_guardian_linux.py').read_bytes()
 exec(compile(source,str(root/'code/test_runtime_guardian_linux.py'),'exec'),
      {'__name__':'__main__','__fixture_root__':str(root),'__source_pins__':P['pins'],'__fixture_user__':user,'__selected_cases__':P['cases']})
except BaseException as e:
 error=dict(type=type(e).__name__,detail=str(e),frames=[dict(file=pathlib.Path(f.filename).name,line=f.lineno) for f in traceback.extract_tb(e.__traceback__)])
 print('ERROR_JSON='+json.dumps(error),flush=True)
finally:
 try:
  assert boot==pathlib.Path('/proc/sys/kernel/random/boot_id').read_text().strip()
  allowed={'code/'+name for name in P['files']}
  for case in ('graceful','crash','before-grant','owner-crash','lock-busy','hung','successor','prior-attempt','before-open'):
   config=root/case/'config.json'
   if not config.exists():continue
   c=json.loads(config.read_bytes());unit=c['unit'];operation=c['operation']
   guardian=root/case/'guardian-config.json'
   extra_units=[json.loads(guardian.read_bytes())['guardianUnit']] if guardian.exists() else []
   for unit in [unit,*extra_units]:
    assert unit.startswith('ido-root-local-') and unit.endswith('.service') and len(unit)==55
    out=subprocess.run(['/usr/bin/systemctl','show','--property=LoadState,MainPID,ActiveState','--',unit],capture_output=True,timeout=10)
    fields=dict(line.split('=',1) for line in out.stdout.decode().splitlines())
    assert fields['LoadState']=='not-found' and fields['ActiveState']=='inactive' and fields.get('MainPID','0')=='0',fields
    assert not (pathlib.Path('/run/systemd/system')/unit).exists()
    assert not (pathlib.Path('/run/systemd/system')/(unit+'.d')).exists()
   allowed.update(case+'/'+name for name in ('config.json','guardian-config.json','go','gate-open','finish','admission/open.json','endpoint/control.sock','endpoint/runtime-grant.json','endpoint/runtime-grant.revoked.json',
      'owner/state.json','owner/launch0149-phase-'+operation+'.json','deployment/lock','deployment/progress.json',
      *('results/'+n+'.json' for n in ('ready','granted','final','error','foreign-before','foreign-after','callbacks'))))
   allowed.update(case+'/owner/launch0149-activation-'+operation+'/'+n+'.json' for n in ('verified','handoff-intent','handoff-accepted','handoff-failure'))
   allowed.update(case+'/deployment/runtime-control-'+operation+'/'+n+'.json' for n in ('selection','release-config-attempt','release-configuration','restore-workers-attempt','workers-restored','prepare-attempt','property-before','property-after','grant-attempt','grant-confirmed'))
   allowed.update(case+'/package/'+n for n in ('capsule.json','runtime_guardian_adapter.py','runtime_guardian.py','runtime_guardian_entry.py',
      'root_runtime_control.py','production_release_finish.py','production_http_acceptance.py','release_activation.py','maintenance_backup.py','deployment_lease.py','staged-protocol.py','linux-admission.py'))
   allowed.update(case+'/deployment/guardian/'+n+'.json' for n in ('arm','ready','runtime-accepted','lease-released','stop-attempt','stop-result'))
  allowed_dirs={'code'}
  for name in allowed:allowed_dirs.update(p.as_posix() for p in pathlib.PurePosixPath(name).parents if str(p)!='.')
  entries={p.relative_to(root).as_posix():p for p in root.rglob('*')};files={}
  for name,path in entries.items():
   s=path.lstat();assert s.st_uid in (0,1000) and s.st_gid in (0,1000)
   if stat.S_ISDIR(s.st_mode):assert name in allowed_dirs and not s.st_mode&0o022
   else:
    assert name in allowed and s.st_nlink==1 and (stat.S_ISREG(s.st_mode) or (name.endswith('/endpoint/control.sock') and stat.S_ISSOCK(s.st_mode)))
    files[name]=(identity(s),hashlib.sha256(path.read_bytes()).hexdigest() if stat.S_ISREG(s.st_mode) else None)
  for name,pin in P['pins'].items():assert files['code/'+name][1]==pin['sha256']
  assert set(entries)=={p.relative_to(root).as_posix() for p in root.rglob('*')}
  for name,(meta,digest) in files.items():
   path=root/name;assert identity(path.lstat())==meta
   if digest is not None:assert hashlib.sha256(path.read_bytes()).hexdigest()==digest
   path.unlink()
  for path in sorted((p for p in entries.values() if p.is_dir()),key=lambda p:len(p.parts),reverse=True):path.rmdir()
  assert identity(root.lstat())[:5]==root_id;root.rmdir()
  if user_created:
   entry=pwd.getpwnam(user);assert entry.pw_uid==entry.pw_gid==1000 and entry.pw_dir=='/nonexistent' and entry.pw_shell=='/usr/sbin/nologin'
   account(['/usr/sbin/userdel',user])
  if group_created:
   try:remaining_group=grp.getgrnam(user)
   except KeyError:remaining_group=None  # userdel may remove its empty user group.
   if remaining_group is not None:
    assert remaining_group.gr_gid==1000
    account(['/usr/sbin/groupdel',user])
  try:grp.getgrgid(1000)
  except KeyError:pass
  else:raise ValueError('FIXTURE_GROUP_CLEANUP')
  try:pwd.getpwuid(1000)
  except KeyError:pass
  else:raise ValueError('FIXTURE_ACCOUNT_CLEANUP')
  cleanup=dict(directoryRemoved=True,verifiedFiles=len(files),unitsRemoved=True,unexpectedObjects=False,temporaryAccountRemoved=True)
 except BaseException as e:cleanup.update(errorType=type(e).__name__,detail=str(e))
 print('CLEANUP_JSON='+json.dumps(cleanup),flush=True)
 if error or not cleanup['directoryRemoved']:raise SystemExit(1)
'''
    script='PAYLOAD='+repr(base64.b64encode(json.dumps(payload).encode()).decode())+'\n'+bootstrap
    (run/'source-pins.json').write_bytes(json.dumps(pins,indent=2).encode()+b'\n')
    result=subprocess.run(['C:/Windows/System32/wsl.exe','--distribution','Ubuntu','--user','root','--exec','/usr/bin/python3','-I','-B','-'],
        input=script.encode(),capture_output=True,timeout=600)
    (run/'stdout.txt').write_bytes(result.stdout);(run/'stderr.txt').write_bytes(result.stderr)
    lines=result.stdout.decode(errors='replace').splitlines()
    reports=[json.loads(v) for v in lines if v.startswith('{')]
    cleanup=[json.loads(v[len('CLEANUP_JSON='):]) for v in lines if v.startswith('CLEANUP_JSON=')]
    errors=[json.loads(v[len('ERROR_JSON='):]) for v in lines if v.startswith('ERROR_JSON=')]
    assert all(p.read_bytes()==raw[n] for n,p in paths.items()),'Source changed during test'
    proof=dict(status='passed' if result.returncode==0 and len(reports)==1 else 'failed',exitCode=result.returncode,
        reports=reports,cleanup=cleanup,errors=errors,sourcePins=pins,sourceUnchanged=True,driverSha256=hashlib.sha256(Path(__file__).read_bytes()).hexdigest())
    (run/'proof.json').write_bytes(json.dumps(proof,indent=2).encode()+b'\n')
    print(json.dumps(dict(status=proof['status'],proof=str(run/'proof.json'),errors=errors,cleanup=cleanup)))
    assert proof['status']=='passed' and len(cleanup)==1 and cleanup[0]['directoryRemoved']

if __name__=='__main__':main()
