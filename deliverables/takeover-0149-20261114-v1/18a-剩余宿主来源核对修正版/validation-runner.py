import base64,hashlib,json,subprocess,uuid
from pathlib import Path
stage=Path(__file__).absolute().parent;repo=Path('C:/Users/pp/Documents/Codex/ido-account-deletion');ops=repo/'ops/launch-release-20261112'
out=stage/'validation-v1';out.mkdir()
def pin(raw):return dict(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest())
files={n:(ops/n).read_bytes() for n in ('remaining_host_observation.py','test_remaining_host_observation.py')}
payload=dict(root='/run/ido-remaining-tests-'+uuid.uuid4().hex,files={n:base64.b64encode(b).decode() for n,b in files.items()})
script='PAYLOAD='+repr(base64.b64encode(json.dumps(payload).encode()).decode())+'\n'+'''import base64,json,os,pathlib,runpy
p=json.loads(base64.b64decode(PAYLOAD));root=pathlib.Path(p['root']);assert os.geteuid()==0 and root.parent==pathlib.Path('/run') and not root.exists();root.mkdir(mode=0o700)
try:
 for n,b in p['files'].items():
  assert '/' not in n and n.endswith('.py');target=root/n;target.write_bytes(base64.b64decode(b));target.chmod(0o400)
 runpy.run_path(str(root/'test_remaining_host_observation.py'),run_name='__main__')
finally:
 assert set(x.name for x in root.iterdir())==set(p['files'])
 for n,b in p['files'].items():
  target=root/n;assert target.is_file() and not target.is_symlink() and target.read_bytes()==base64.b64decode(b);target.unlink()
 root.rmdir()
'''
def execute(label,source,timeout=180):
 p=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=source.encode(),stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout)
 (out/(label+'.stdout')).write_bytes(p.stdout);(out/(label+'.stderr')).write_bytes(p.stderr);(out/(label+'.exit.json')).write_bytes((json.dumps(dict(exitCode=p.returncode))+'\n').encode());return p
run=execute('linux-tests',script)
assert run.returncode==0,run.stderr.decode(errors='replace')[-7000:]
result=json.loads(run.stdout);assert result['status']=='passed' and result['unitTests']==34 and result['skipped']==0 and result['manager']['realSystemd'] is True
folder=Path(json.loads((stage/'delivery.json').read_bytes())['folder']);wrapper=(folder/'memory-wrapper.py').read_text(encoding='utf8')
shell=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/bin/bash','-n'],input=(folder/'18a-服务器剩余宿主来源-只读-sudo.txt').read_bytes(),capture_output=True,timeout=30)
(out/'shell-check.stdout').write_bytes(shell.stdout);(out/'shell-check.stderr').write_bytes(shell.stderr);assert shell.returncode==0
wrong=execute('wrapper-wrong-host',"import sys\nsys.argv=['-', 'collect']\n"+wrapper);assert wrong.returncode==2;wr=json.loads(wrong.stdout);assert wr['code']=='DETAIL_WRONG_HOST'
preface="import sys,socket\nsys.argv=['-', 'collect']\nsocket.gethostname=lambda:'ido-staging-app-01' # LOCAL WRAPPER TEST ONLY\n"
bad=wrapper.replace("!= '"+pin(files['remaining_host_observation.py'])['sha256']+"'","!= '"+'0'*64+"'")
assert bad!=wrapper
tamper=execute('wrapper-bad-digest',preface+bad);assert tamper.returncode==2 and json.loads(tamper.stdout)['code']=='DETAIL_SOURCE_DIGEST_MISMATCH'
actual=execute('wrapper-local-real-reads',preface+wrapper,timeout=150);assert actual.returncode==0,actual.stderr[-2000:]
observation=json.loads(actual.stdout);assert observation['format']=='ido-launch0149-remaining-host-observation-v1' and observation['sourceAuthenticated'] is False and observation['servicesChanged'] is False and observation['databaseWrites']==0 and observation['filesWritten']==0
assert 'api-renewal-hook' in [r['scope'] for r in observation['blockers']]
for n,b in files.items():assert (ops/n).read_bytes()==b,n
proof=dict(status='passed',unitTests=34,skipped=0,realSystemdReadCases=1,wrapperCases=3,shellSyntaxVerified=True,sourcePins={n:pin(b) for n,b in files.items()},wrapper=pin(wrapper.encode()),tests=dict(linux=result,wrongHostRefused=True,tamperedSourceRefused=True,exactWrapperLocalReadCompleted=True),localWrapperHostnameOverride=True,localMissingProductionUnitsExpected=True,productionHostExecuted=False,sourceAuthenticated=False,servicesChangedOnProduction=False,deploymentReady=False)
(out/'proof.json').write_bytes((json.dumps(proof,indent=2)+'\n').encode());print(json.dumps(proof))
