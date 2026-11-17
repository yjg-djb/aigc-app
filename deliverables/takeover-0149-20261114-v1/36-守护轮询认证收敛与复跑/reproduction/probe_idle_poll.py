"""Synthetic arrival/verification delays over real local Unix frames; no host actions."""
import base64,json,subprocess,sys
from pathlib import Path
P=Path(__file__).resolve().parent;O=Path('C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112')
files={f.name:f.read_bytes() for f in O.iterdir() if f.is_file() and f.suffix=='.py'}
payload=base64.b64encode(json.dumps({n:base64.b64encode(b).decode() for n,b in files.items()}).encode()).decode()
script='PAYLOAD='+repr(payload)+'\n'+'''import base64,json,os,pathlib,shutil,sys,tempfile,threading,time
from unittest.mock import Mock,patch
p=pathlib.Path(tempfile.mkdtemp(prefix='ido-idle-probe-',dir='/run'));p.chmod(0o755)
try:
 for n,b in json.loads(base64.b64decode(PAYLOAD)).items():(p/n).write_bytes(base64.b64decode(b))
 sys.path.insert(0,str(p));os.chdir(p)
 import test_guardian_poll_authority as T
 rows=[]
 for wait in (.2,.5):
  case=T.PollAuthorityTests();case.setUp();original=T.P.select.select
  base=case.authenticate
  def checked():
   result=base();time.sleep(.245);return result
  case.server.authenticate=checked;case.control.guard=Mock(side_effect=checked)
  out={};errors=[]
  def requester():
   try:time.sleep(.35);out['client']=case.request()
   except BaseException as e:errors.append(type(e).__name__)
  worker=threading.Thread(target=requester);start=time.monotonic();worker.start();polls=0
  try:
   with patch.object(T.P.select,'select',side_effect=lambda a,b,c,t:original(a,b,c,wait)):
    while case.server.requests==0:
     assert polls<3;T.G.check_maintenance_authority(case.g,case.control);polls+=1
   worker.join(timeout=2);assert not worker.is_alive() and not errors
   accepted=json.loads(out['client'].recv(16384))['allowed'];assert accepted is True
   rows.append(dict(idleWaitSeconds=wait,polls=polls,authentications=case.events.count('authenticate'),
       elapsedSeconds=time.monotonic()-start,requestAccepted=accepted,requestPreAndPostRetained=True))
  finally:worker.join(timeout=2);case.tearDown()
 print(json.dumps(dict(scope='synthetic-scheduling-over-real-unix-frames',requestArrivalDelaySeconds=.35,
  simulatedAuthenticationSeconds=.245,rows=rows,actualHostPerformanceProven=False)))
finally:shutil.rmtree(p)
'''
r=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=45)
(P/'idle-probe.stdout').write_bytes(r.stdout);(P/'idle-probe.stderr').write_bytes(r.stderr)
print(r.stdout.decode(errors='replace'));print(r.stderr.decode(errors='replace'));sys.exit(r.returncode)
