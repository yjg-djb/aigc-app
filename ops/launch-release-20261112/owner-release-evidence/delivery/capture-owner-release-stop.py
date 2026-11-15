"""Supplemental read-only capture; never substitutes for pinned test evidence."""
import argparse,json,subprocess
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument('root');p.add_argument('artifacts',type=Path);a=p.parse_args()
assert a.root.startswith('/run/ido-owner-start-') and len(a.root.split('/'))==3
code=r'''
import base64,json,sys,time
from pathlib import Path
root=Path(sys.argv[1]);assert root.is_dir() and not root.is_symlink()
records={};deadline=time.monotonic()+2400
while root.exists():
    assert time.monotonic()<deadline
    for scenario in ('release-success','release-root-loss'):
        for name in ('release-root-results.jsonl','release-root-stderr.txt','release-deadline-verified.json'):
            path=root/scenario/name
            try:
                assert not path.is_symlink()
                raw=path.read_bytes()
            except FileNotFoundError:continue
            assert len(raw)<=131072
            if raw:records[scenario+'/'+name]={'observedAt':time.time(),'base64':base64.b64encode(raw).decode()}
    time.sleep(1)
print(json.dumps({'format':'ido-owner-release-supplemental-stop-capture-v1','root':str(root),
 'records':records,'rootAbsentAtCompletion':True,'acceptanceEvidence':False}))
'''
r=subprocess.run(['wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-c',code,a.root],capture_output=True,timeout=2450)
target=a.artifacts/'supplemental-stop-logs.json';assert not target.exists()
if r.returncode:
 print(json.dumps({'exitCode':r.returncode,'error':r.stderr.decode('utf8','replace')[-500:]}));raise SystemExit(r.returncode)
value=json.loads(r.stdout);target.write_bytes(r.stdout)
print(json.dumps({'saved':str(target),'records':list(value['records']),'rootAbsentAtCompletion':value['rootAbsentAtCompletion']}))
