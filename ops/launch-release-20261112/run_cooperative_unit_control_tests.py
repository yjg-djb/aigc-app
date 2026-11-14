"""Explicit Windows→local WSL regression; never a host deployment command."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import uuid


def sha(raw): return hashlib.sha256(raw).hexdigest()


def main():
    parser=argparse.ArgumentParser()
    choice=parser.add_mutually_exclusive_group(required=True)
    choice.add_argument('--prepare-only',action='store_true')
    choice.add_argument('--local',action='store_true')
    parser.add_argument('--module-directory',type=Path)
    parser.add_argument('--artifacts',type=Path)
    args=parser.parse_args()
    own=Path(__file__).resolve().parent
    dependencies=(args.module_directory or own).resolve(strict=True)
    sources={name:own/name for name in ('cooperative_unit_control.py','test_cooperative_unit_control_linux.py')}
    sources.update({name:dependencies/name for name in ('deployment_lease.py','maintenance_journal.py')})
    raw={name:path.read_bytes() for name,path in sources.items()}
    for name,data in raw.items():
        assert not sources[name].is_symlink() and b'\r' not in data
        compile(data,name,'exec')
    pins={name:dict(bytes=len(data),sha256=sha(data)) for name,data in raw.items()}
    driver=Path(__file__).read_bytes()
    if args.prepare_only:
        print(json.dumps(dict(status='prepared-read-only',sourcePins=pins,driverSha256=sha(driver),
                             wslInvoked=False,filesWritten=False,productionEvidence=False)));return
    assert sys.platform=='win32'
    if args.artifacts:
        artifacts=args.artifacts.resolve(strict=True)
    else:
        assert own.name=='launch-release-20261112' and own.parent.name=='ops', 'Use --artifacts for a pre-copy working directory'
        artifacts=own.parents[1]/'.tmp'
    assert artifacts.is_dir() and '.tmp' in artifacts.parts and not artifacts.is_symlink()
    run=artifacts/('cooperative-unit-validation-'+uuid.uuid4().hex);run.mkdir(exist_ok=False)
    identifier=str(uuid.uuid4());root='/run/ido-cooperative-local-'+identifier
    payload=dict(root=root,pins=pins,files={name:base64.b64encode(data).decode() for name,data in raw.items()})
    bootstrap=r'''import base64,hashlib,json,os,pathlib,stat,sys
P=json.loads(base64.b64decode(PAYLOAD));root=pathlib.Path(P['root'])
assert os.geteuid()==0 and root.parent==pathlib.Path('/run') and not root.exists()
os.mkdir(root,0o700);root_identity=(root.stat().st_dev,root.stat().st_ino,root.stat().st_mode)
(root/'code').mkdir(mode=0o700)
for name,encoded in P['files'].items():
 raw=base64.b64decode(encoded,validate=True);assert hashlib.sha256(raw).hexdigest()==P['pins'][name]['sha256']
 with (root/'code'/name).open('xb') as stream:stream.write(raw)
 (root/'code'/name).chmod(0o444)
sys.path.insert(0,str(root/'code'))
code=(root/'code'/'test_cooperative_unit_control_linux.py').read_bytes()
error=None
try:
 exec(compile(code,str(root/'code'/'test_cooperative_unit_control_linux.py'),'exec'),{'__name__':'__main__','__fixture_root__':str(root),'__source_pins__':P['pins']})
except BaseException as caught:
 error=type(caught).__name__
finally:
 cleanup={'format':'ido-cooperative-local-cleanup-v1','root':str(root),'directoryRemoved':False,'errorType':error}
 try:
  cases=('real-manager-normal','real-manager-response-unknown','parent-and-child-guard-revocation','parent-completion-callback-boundary','existing-child-never-writable','real-fsync-unknown','missing-cgroup-events')
  allowed={'code/'+name for name in P['files']}
  for case in cases:
   allowed.update(case+'/'+p for p in ('deployment/lock','deployment/progress.json','fixture-admission-closed','lease-busy','deployment/launch0149-maintenance/plan.json','deployment/launch0149-maintenance/events.json'))
   allowed.update(case+'/deployment/launch0149-maintenance/cooperating-unit-actions/'+p for p in ('scope.json','000.attempt.json','000.observation.json','001.attempt.json','001.observation.json'))
  entries={p.relative_to(root).as_posix():p for p in root.rglob('*')}
  allowed_dirs={'code'}
  for name in allowed:
   allowed_dirs.update(p.as_posix() for p in pathlib.PurePosixPath(name).parents if str(p)!='.')
  allowed_dirs.update({'missing-cgroup-events/fixture-cgroup','missing-cgroup-events/fixture-cgroup/scope'})
  files={}
  for name,path in entries.items():
   s=path.lstat();assert s.st_uid==0 and s.st_gid==0
   if stat.S_ISDIR(s.st_mode):assert name in allowed_dirs and not s.st_mode&0o022
   else:
    assert name in allowed and stat.S_ISREG(s.st_mode) and s.st_nlink==1
    files[name]=((s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_gid,s.st_size,s.st_mtime_ns,s.st_ctime_ns),hashlib.sha256(path.read_bytes()).hexdigest())
  for name,pin in P['pins'].items():assert files['code/'+name][1]==pin['sha256']
  assert set(entries)=={p.relative_to(root).as_posix() for p in root.rglob('*')}
  for name,(identity,digest) in files.items():
   path=root/name;s=path.lstat()
   assert (s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_gid,s.st_size,s.st_mtime_ns,s.st_ctime_ns)==identity
   assert hashlib.sha256(path.read_bytes()).hexdigest()==digest
   path.unlink()
  for path in sorted((p for p in entries.values() if p.is_dir()),key=lambda p:len(p.parts),reverse=True):path.rmdir()
  s=root.lstat();assert (s.st_dev,s.st_ino,s.st_mode)==root_identity
  root.rmdir();cleanup.update(directoryRemoved=True,verifiedFiles=len(files),unexpectedObjects=False)
 except BaseException as caught:cleanup['cleanupErrorType']=type(caught).__name__
 print('CLEANUP_JSON='+json.dumps(cleanup,sort_keys=True),flush=True)
 if error or not cleanup['directoryRemoved']:raise SystemExit(1)
'''
    script='PAYLOAD='+repr(base64.b64encode(json.dumps(payload).encode()).decode())+'\n'+bootstrap
    (run/'source-pins.json').write_text(json.dumps(pins,sort_keys=True,indent=2)+'\n',encoding='utf-8')
    value=subprocess.run(['C:/Windows/System32/wsl.exe','--distribution','Ubuntu','--user','root','--exec','/usr/bin/python3','-I','-B','-'],
                         input=script.encode(),capture_output=True,timeout=240)
    (run/'stdout.txt').write_bytes(value.stdout);(run/'stderr.txt').write_bytes(value.stderr)
    rows=value.stdout.decode().splitlines()
    reports=[json.loads(line) for line in rows if line.startswith('{')]
    clean=[json.loads(line[len('CLEANUP_JSON='):]) for line in rows if line.startswith('CLEANUP_JSON=')]
    assert len(reports)==len(clean)==1, 'See preserved explicit local stdout/stderr'
    report=reports[0];report['cleanup']=clean[0];report['exitCode']=value.returncode
    report['driverSha256']=sha(driver)
    assert all(path.read_bytes()==raw[name] for name,path in sources.items())
    report['sourceUnchanged']=True
    (run/'proof.json').write_bytes((json.dumps(report,sort_keys=True,indent=2)+'\n').encode())
    print(json.dumps(dict(status=report['status'],proof=str(run/'proof.json'),exitCode=value.returncode,
                         cleanupConfirmed=clean[0]['directoryRemoved'])))
    assert value.returncode==0 and report['status']=='passed' and clean[0]['directoryRemoved']


if __name__=='__main__':main()
