"""Compare the same real source trees / Unix frames with explicit authority fixtures."""
import base64,json,subprocess,sys
from pathlib import Path
P=Path(__file__).resolve().parent;O=Path('C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112')
files={f.name:f.read_bytes() for f in O.iterdir() if f.is_file() and f.suffix=='.py'}
for f in (P/'sources').glob('*.py'):files[f.name]=f.read_bytes()
payload=base64.b64encode(json.dumps({n:base64.b64encode(b).decode() for n,b in files.items()}).encode()).decode()
script='PAYLOAD='+repr(payload)+'\n'+'''import base64,json,os,pathlib,shutil,sys,tempfile,time
p=pathlib.Path(tempfile.mkdtemp(prefix='ido-validation-bench-',dir='/run'));p.chmod(0o755)
try:
 for n,b in json.loads(base64.b64decode(PAYLOAD)).items():(p/n).write_bytes(base64.b64decode(b))
 sys.path.insert(0,str(p));os.chdir(p);import test_readonly_validation as T
 rows=[]
 for index,mode in enumerate(('before','after','after','before','before','after')):
  case=T.ChannelTests();case.setUp()
  if mode=='before':
   case.server.guard=case.guardian.original_channel_guard
   case.server.authenticate=lambda:case.guardian._authenticate({})
  try:
   started=time.perf_counter()
   for _ in range(30):
    peer=case.request();assert json.loads(peer.recv(16384))['allowed'] is True
   elapsed=time.perf_counter()-started
   assert not case.server.failed and case.server.requests==30
   rows.append(dict(mode=mode,requests=30,seconds=elapsed,sourceScans=list(case.files.scans()),
                    perRequestPreAndPostGuardRetained=True))
  finally:case.doCleanups()
 print(json.dumps(dict(scope='focused-real-files-and-unix-frames',hostIdentityIsFixture=True,
   wholePackageRehearsal=False,actualWholeRunSpeedupProven=False,rows=rows)))
finally:shutil.rmtree(p)
'''
r=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=120)
assert not (P/'benchmark.stdout').exists()
(P/'benchmark.stdout').write_bytes(r.stdout);(P/'benchmark.stderr').write_bytes(r.stderr)
print(r.stdout.decode(errors='replace'));print(r.stderr.decode(errors='replace')[-2000:]);sys.exit(r.returncode)
