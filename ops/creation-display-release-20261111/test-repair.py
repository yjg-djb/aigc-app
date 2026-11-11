"""Real Linux metadata/patch tests with a synthetic, strictly isolated systemd boundary."""
import hashlib,importlib.util,json,subprocess
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2];HERE=ROOT/'ops/creation-display-release-20261111'
WORK=ROOT/'.tmp/creation-display-release-20261111-v2'
spec=importlib.util.spec_from_file_location('repair_export',HERE/'export-repair.py');X=importlib.util.module_from_spec(spec);spec.loader.exec_module(X)
E,old,new,patch,_=X.inputs()
raw=X.command(old,new,patch);WORK.mkdir(exist_ok=True)
(WORK/'original-entry.py').write_bytes(old);(WORK/'test-bootstrap.py').write_text(raw,encoding='utf-8',newline='\n')
program=r'''
import hashlib,importlib.util,json,os,shutil,stat,subprocess,types
from pathlib import Path
P=Path('/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867')
OLD=P/'ido-creation-display-release-20261111-v1';NEW=P/'ido-creation-display-release-20261111-v2'
original=Path('/input/old.py').read_bytes();command=Path('/input/launch.py').read_text()
state=dict(ActiveState='failed',SubState='failed',Result='exit-code',ExecMainCode='1',ExecMainStatus='1',MainPID='0',ControlPID='0')
calls=[];result_code=0
def run(args,**kwargs):
 assert args[0] in ('/usr/bin/systemctl','/usr/bin/systemd-run'),args
 calls.append(args)
 if args[0].endswith('systemctl'):
  assert args[1:4]==['show','ido-creation-display-release-20261111-v1.service','--no-pager']
  return types.SimpleNamespace(returncode=0,stdout=('\n'.join(k+'='+v for k,v in state.items())+'\n').encode())
 assert '--unit=ido-creation-display-release-20261111-v2' in args and '--property=Restart=no' in args
 return types.SimpleNamespace(returncode=result_code)
subprocess.run=run
def file(p,data,mode):
 if p.exists():p.chmod(0o600)
 p.write_bytes(data);p.chmod(mode)
def reset():
 for base in (P,Path('/var/tmp'),Path('/srv/ido-mobile-candidate-v1')):
  for p in base.iterdir():
   if p.is_dir() and not p.is_symlink():shutil.rmtree(p)
   else:p.unlink()
 P.chmod(0o700);OLD.mkdir(mode=0o700)
 file(OLD/'run.py',original,0o400)
 file(OLD/'progress.log',json.dumps(dict(status='creation-release-incomplete',code='CREATION_PRIOR_BINDING_CHANGED',automaticRetry=False,mobileBuilds=0)).encode()+b'\n',0o600)
def launch():exec(compile(command,'bootstrap.py','exec'),{'__name__':'__main__'})
def reject(fn):
 try:fn()
 except (ValueError,SystemExit,OSError,SyntaxError):return
 raise AssertionError('negative accepted')
reset();launch()
assert NEW.is_dir() and {p.name for p in NEW.iterdir()}=={'run.py','progress.log'}
assert stat.S_IMODE(NEW.stat().st_mode)==0o700 and stat.S_IMODE((NEW/'run.py').stat().st_mode)==0o400 and stat.S_IMODE((NEW/'progress.log').stat().st_mode)==0o600
generated=(NEW/'run.py').read_bytes();assert hashlib.sha256(generated).hexdigest()=='@NEW_SHA@'
assert (OLD/'run.py').read_bytes()==original
count=len([c for c in calls if c[0].endswith('systemd-run')]);reject(launch)
assert len([c for c in calls if c[0].endswith('systemd-run')])==count
Q=types.ModuleType('guard_under_test');Q.__file__=str(NEW/'run.py');exec(compile(generated,Q.__file__,'exec'),Q.__dict__)
negative=0
def bad(change):
 global negative
 reset();change();reject(Q.verify_previous_refusal);assert not NEW.exists();negative+=1
bad(lambda:(OLD/'run.py').chmod(0o600))
bad(lambda:(OLD/'progress.log').chmod(0o400))
bad(lambda:OLD.chmod(0o755))
bad(lambda:file(OLD/'run.py',original+b'\n',0o400))
bad(lambda:file(OLD/'extra',b'x',0o400))
bad(lambda:file(OLD/'progress.log',b'{}\n',0o600))
bad(lambda:file(OLD/'progress.log',(OLD/'progress.log').read_bytes()+b'{}\n',0o600))
bad(lambda:os.link(OLD/'run.py',P/'second-link'))
def linked():
 (OLD/'run.py').rename(P/'original');os.symlink(P/'original',OLD/'run.py')
bad(linked)
for key,value in dict(ActiveState='active',SubState='running',Result='success',ExecMainCode='0',ExecMainStatus='0',MainPID='12',ControlPID='34').items():
 saved=state[key]
 try:bad(lambda:state.update({key:value}))
 finally:state[key]=saved
for path in (Path('/var/tmp/ido-creation-display-api-20261111-v1'),P/'creation-display-switch-20261111-v1',Path('/srv/ido-mobile-candidate-v1/creation-display-20261111-v1')):
 bad(lambda:path.mkdir())
 bad(lambda:os.symlink('/missing',path))
reset();result_code=1;before=len([c for c in calls if c[0].endswith('systemd-run')]);reject(launch)
assert NEW.exists();reject(launch)
assert len([c for c in calls if c[0].endswith('systemd-run')])==before+1
print(json.dumps(dict(status='linux-repair-launch-passed',negativeGuardCases=negative,exactPatch=True,originalUnchanged=True,repeatRefused=True,launchFailureNotRetried=True,actualServiceCalls=0,systemdBoundary='synthetic',businessPayloadUnchanged=True)))
'''.replace('@NEW_SHA@',X.sha(new))
image=subprocess.check_output(['docker','image','inspect','ido-quota-fullstart-20261110-agent:local','--format','{{.Id}}'],text=True).strip()
result=subprocess.run(['docker','run','--rm','-i','--pull=never','--network=none','--read-only','--user=0:0','--hostname=ido-staging-app-01','--cap-drop=ALL','--security-opt=no-new-privileges',
 '--tmpfs','/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867:rw,mode=700','--tmpfs','/var/tmp:rw,mode=700','--tmpfs','/srv/ido-mobile-candidate-v1:rw,mode=700',
 '--volume',str(WORK/'original-entry.py')+':/input/old.py:ro','--volume',str(WORK/'test-bootstrap.py')+':/input/launch.py:ro',
 '--entrypoint','python',image,'-I','-B','-'],input=program.encode(),capture_output=True,timeout=90)
assert result.returncode==0,result.stderr.decode(errors='replace')[-4000:]
report=json.loads(result.stdout.decode().splitlines()[-1]);report.update(entrySourceSha256=X.sha((HERE/'release-entry.py').read_bytes().replace(b'\r\n',b'\n')),exportSourceSha256=X.sha((HERE/'export-repair.py').read_bytes().replace(b'\r\n',b'\n')),testSourceSha256=X.sha(Path(__file__).read_bytes().replace(b'\r\n',b'\n')),serverChanged=False,mobileBuilds=0)
(WORK/'repair-proof.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8',newline='\n')
print(json.dumps(report))
