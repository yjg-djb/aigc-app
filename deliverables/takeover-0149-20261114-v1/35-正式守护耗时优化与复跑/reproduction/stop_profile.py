import json,subprocess
from pathlib import Path
P=Path(__file__).resolve().parent
script=r'''
import hashlib,json,os,subprocess
from pathlib import Path
root=Path('/run/ido-owner-start-ca9a127e-b521-4fa3-866c-b7dd0fe18455')
op='93e48892-ae78-4f9c-be8b-bfbc0bc973f1';unit='ido-launch0149-guardian-'+op.replace('-','')+'.service'
exchange=json.loads((root/'fixture-exchange.json').read_bytes())['path']
assert '/0149-guardian-timing-20261117-v1/before/cross-os-ee84e81f59b64bb0af2da5f34d606d3a/exchange' in exchange
arm=json.loads((root/'release-success/deployment'/('guardian-'+op)/'arm.json').read_bytes())
assert arm['operationId']==op
def command(args):
 r=subprocess.run(['/usr/bin/systemctl','--no-pager',*args],capture_output=True,check=True,timeout=30);return r.stdout
assert hashlib.sha256(command(['cat','--',unit])).hexdigest()==arm['guardianUnitSha256']
state=dict(line.split('=',1) for line in command(['show','--property=Id,User,MainPID,InvocationID,ActiveState,Restart','--',unit]).decode().splitlines())
assert state['Id']==unit and state['User']=='root' and state['ActiveState']=='active' and state['Restart']=='no'
assert state['InvocationID']==arm['guardianInvocationId'] and int(state['MainPID'])>0
assert Path('/proc/sys/kernel/random/boot_id').read_text().strip()==arm['bootId']
command(['stop','--no-block','--',unit])
print(json.dumps(dict(status='controlled-profile-stop-dispatched',reason='sufficient-profile-samples-before-original-window-expiry',operationId=op,unit=unit,unitIdentityVerified=True,sourceUnitHashVerified=True,cleanupConfirmed=False,serverActions=0)))
'''
r=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=45)
(P/'profile-stop.stdout').write_bytes(r.stdout);(P/'profile-stop.stderr').write_bytes(r.stderr)
assert r.returncode==0,r.stderr.decode(errors='replace');print(r.stdout.decode())
