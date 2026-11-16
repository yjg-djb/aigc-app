import base64,hashlib,importlib.util,json,subprocess,sys
from pathlib import Path
S=Path(__file__).resolve().parent;R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112';F=R/'deliverables/takeover-0149-20261114-v1/18c-签名边界比较修正'
def sha(b):return hashlib.sha256(b).hexdigest()
assert subprocess.check_output(['git','-C',str(R),'rev-parse','HEAD']).decode().strip()==json.loads((S/'baseline.json').read_bytes())['head']
assert subprocess.check_output(['git','-C',str(R),'status','--porcelain=v1','-z'])==(S/'original-status.bin').read_bytes()
assert json.loads((S/'docker-order-fixed-verification.json').read_bytes())['sourceSha256']==sha((S/'signer_boundary_observation.py').read_bytes())
for n in ('signer_boundary_observation.py','test_signer_boundary_observation.py'):
 assert (O/n).read_bytes()==(S/(n+'.before')).read_bytes();(O/n).write_bytes((S/n).read_bytes())
base=(O/'remaining_host_observation.py').read_bytes();assert sha(base)=='86bf333da7587b8fa0603b96f88562c45e58c03ae301f704343071c620167f71'
module=(O/'signer_boundary_observation.py').read_bytes()
combined=("import base64,hashlib,types\n_base=base64.b64decode("+repr(base64.b64encode(base).decode())+")\nassert hashlib.sha256(_base).hexdigest()=="+repr(sha(base))+"\nB=types.ModuleType('pinned_readonly_base');B.__file__='/sealed/remaining_host_observation.py'\nexec(compile(_base,B.__file__,'exec'),B.__dict__)\n").encode()+module+b'\nmain(B)\n'
spec=importlib.util.spec_from_file_location('packager',O/'package_remaining_host_observation.py');factory=importlib.util.module_from_spec(spec);spec.loader.exec_module(factory);factory.DELIMITER='IDO_0149_SIGNER_BOUNDARY_V2_MEMORY_20261116'
wrapper=factory.memory_wrapper(combined);command=factory.command(combined,sudo=True)
F.mkdir();(F/'sealed-signer-observer.py').write_bytes(combined);(F/'memory-wrapper.py').write_bytes(wrapper.encode());(F/'18c-服务器签名服务边界-只读修正版-sudo.txt').write_bytes(command.encode())
meta=dict(format='ido-launch0149-signer-boundary-command-v1',commandSha256=sha(command.encode()),commandBytes=len(command.encode()),combinedSha256=sha(combined),wrapperSha256=sha(wrapper.encode()),modulePins={'remaining_host_observation.py':sha(base),'signer_boundary_observation.py':sha(module)},rootFixedHost=True,serverCommandsExecutedByUser=True,productionHostExecuted=False,sourceAuthenticated=False,deploymentReady=False)
(F/'command-metadata.json').write_bytes((json.dumps(meta,indent=2)+'\n').encode());(S/'delivery.json').write_bytes((json.dumps({'folder':str(F)},ensure_ascii=False)+'\n').encode())
out=S/'signer-validation';out.mkdir()
p=subprocess.run([sys.executable,'-X','utf8','-B','-m','unittest','-v','test_signer_boundary_observation'],cwd=O,capture_output=True,timeout=30)
(out/'formal.stdout').write_bytes(p.stdout);(out/'formal.stderr').write_bytes(p.stderr);assert p.returncode==0 and b'Ran 24 tests' in p.stderr
def wsl(label,script,args):
 p=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec',*args],input=script.encode(),capture_output=True,timeout=30)
 (out/(label+'.stdout')).write_bytes(p.stdout);(out/(label+'.stderr')).write_bytes(p.stderr);(out/(label+'.exit.json')).write_bytes((json.dumps({'exitCode':p.returncode})+'\n').encode());return p
wrong=wsl('wrong-host',"import sys\nsys.argv=['-', 'collect']\n"+wrapper,['/usr/bin/python3','-I','-B','-']);assert wrong.returncode==2 and json.loads(wrong.stdout)['code']=='DETAIL_WRONG_HOST'
bad=wrapper.replace("!= '"+sha(combined)+"'","!= '"+'0'*64+"'");assert bad!=wrapper
tamper=wsl('tampered-digest',"import sys,socket\nsys.argv=['-', 'collect']\nsocket.gethostname=lambda:'ido-staging-app-01' # TEST ONLY\n"+bad,['/usr/bin/python3','-I','-B','-']);assert tamper.returncode==2 and json.loads(tamper.stdout)['code']=='DETAIL_SOURCE_DIGEST_MISMATCH'
shell=wsl('shell-syntax',command,['/bin/bash','-n']);assert shell.returncode==0
proof=dict(status='passed',unitTests=24,wrapperRefusalCases=2,shellSyntaxVerified=True,productionHostExecuted=False,commandSha256=meta['commandSha256'],sourcePins={n:sha((O/n).read_bytes()) for n in ('signer_boundary_observation.py','test_signer_boundary_observation.py')},inspectionFixtureExplicit=True,credentialValuesNotReturned=True,realDockerOrderVerified=True,serverFailureCauseConfirmed=False)
(out/'proof.json').write_bytes((json.dumps(proof,indent=2)+'\n').encode());print(json.dumps(dict(status='packaged-and-tested',folder=str(F),unitTests=24,wrapperRefusalCases=2,commandBytes=meta['commandBytes'])))
