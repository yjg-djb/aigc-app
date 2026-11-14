"""Read-only current observation of three exact historical local fixture paths."""
from pathlib import Path
import hashlib,json,subprocess

ROOT=Path(__file__).resolve().parent
source=r'''import json,os,pathlib,subprocess
ids=('006101a3-8b8b-48b2-b004-c4993f5ce583','b3a6d362-9e29-4a52-b4d2-2f5c633c5d62','cb712524-2c91-4b34-8cd6-842076b27ce8')
out={'format':'ido-stage16-historical-path-current-observation-v1','pathContentRead':False,'filesystemWrites':False,'unitMutations':False,'observations':[]}
for identifier in ids:
 prefix='ido-maintenance-local-'+identifier
 path='/run/'+prefix
 try:
  item=os.lstat(path);observation={'observedAbsent':False,'metadata':{'mode':item.st_mode,'uid':item.st_uid,'gid':item.st_gid,'device':item.st_dev,'inode':item.st_ino}}
 except FileNotFoundError:observation={'observedAbsent':True}
 units={}
 for role in ('handoff','main','recovery'):
  unit=prefix+'-'+role+'.service'
  value=subprocess.run(['systemctl','show',unit,'--property=LoadState,ActiveState,SubState,MainPID','--no-pager'],capture_output=True,timeout=10)
  units[unit]={'exitCode':value.returncode,'properties':dict(line.split('=',1) for line in value.stdout.decode().splitlines() if '=' in line)}
 out['observations'].append({'path':path,**observation,'cleanupAttribution':'unknown; current absence is not a claim of performed cleanup','units':units})
out['bootId']=pathlib.Path('/proc/sys/kernel/random/boot_id').read_text().strip()
out['initStartTime']=pathlib.Path('/proc/1/stat').read_text().split(') ',1)[1].split()[19]
print(json.dumps(out,sort_keys=True))
'''
value=subprocess.run(['C:/Windows/System32/wsl.exe','--distribution','Ubuntu','--user','root','--exec','/usr/bin/python3','-I','-B','-'],
                     input=source.encode(),capture_output=True,timeout=120)
(ROOT/'prior-owned-paths.stdout.txt').write_bytes(value.stdout)
(ROOT/'prior-owned-paths.stderr.txt').write_bytes(value.stderr)
assert value.returncode==0
result=json.loads(value.stdout)
result['commandExitCode']=value.returncode
result['sourceSha256']=hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
result['allKnownHistoricalPathsObservedAbsent']=all(row['observedAbsent'] for row in result['observations'])
result['allKnownHistoricalUnitsNotFound']=all(unit['properties'].get('LoadState')=='not-found' for row in result['observations'] for unit in row['units'].values())
(ROOT/'prior-owned-paths-observation.json').write_bytes((json.dumps(result,sort_keys=True,indent=2)+'\n').encode())
print(json.dumps({key:result[key] for key in ('allKnownHistoricalPathsObservedAbsent','allKnownHistoricalUnitsNotFound')}))
