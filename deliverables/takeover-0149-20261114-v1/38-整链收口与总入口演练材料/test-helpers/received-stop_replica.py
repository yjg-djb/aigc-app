import json,pathlib,subprocess
P=pathlib.Path(__file__).resolve().parent
scope=P/'replica-evidence/scope.json';v=json.loads(scope.read_bytes());v.pop('completePrepareJobs',None);v.update(prepareAttempts=4,prepareSuccesses=1);scope.write_text(json.dumps(v,ensure_ascii=False,sort_keys=True,separators=(',',':'))+'\n',encoding='utf8')
script=r'''
import json,os,pathlib,subprocess
B=pathlib.Path('/var/lib/ido-0149-replica-20261117-v1')
assert (B/'.owner').read_text()=='0149-host-replica-20261117-v1'
assert os.uname().nodename!='ido-staging-app-01'
unit='ido-0149-replica-20261117-v1.service'
def state():
 return dict(x.split('=',1) for x in subprocess.check_output(['systemctl','show',unit,'--property=MainPID,ActiveState,SubState,Result']).decode().splitlines())
before=state();pid=int(before['MainPID']);assert pid>1
assert pathlib.Path(f'/proc/{pid}/comm').read_text().strip()=='systemd-nspawn'
children=pathlib.Path(f'/proc/{pid}/task/{pid}/children').read_text().split();assert len(children)==1
assert os.path.samestat(pathlib.Path(f'/proc/{children[0]}/root').stat(),(B/'root').stat())
subprocess.run(['systemctl','stop',unit],check=True,capture_output=True,timeout=150)
after=state();assert after['MainPID']=='0' and after['ActiveState'] in ('inactive','failed')
assert not pathlib.Path(f'/proc/{pid}').exists() and not pathlib.Path(f'/proc/{children[0]}').exists()
key=B/'root/etc/ido-alipay/2021006197615874/prepared-20260910/private.pem'
assert key.resolve(strict=True)==key and key.is_relative_to(B/'root/etc') and not key.is_symlink()
key.unlink()
print(json.dumps({'status':'local-replica-stopped','unit':unit,'before':before,'after':after,'namespaceProcessesGone':True,'syntheticSigningKeyRemoved':not key.exists(),'rootFilesAndImagesRetainedForInspection':True,'globalWslShutdown':False,'serverActions':0,'wholePackageRehearsal':False,'deploymentReady':False}))
'''
r=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=180)
(P/'replica-stop.stdout').write_bytes(r.stdout);(P/'replica-stop.stderr').write_bytes(r.stderr)
assert r.returncode==0,r.stderr.decode(errors='replace')[-1000:]
v=json.loads(r.stdout);(P/'replica-stop.json').write_text(json.dumps(v),encoding='utf8');print(json.dumps(v))
