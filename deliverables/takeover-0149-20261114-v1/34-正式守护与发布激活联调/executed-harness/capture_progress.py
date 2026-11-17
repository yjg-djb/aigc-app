import json,subprocess
from pathlib import Path
P=Path(__file__).resolve().parent
script='''import hashlib,json,pathlib,os,stat
root=pathlib.Path('/run/ido-owner-start-9dd4ee45-ce2d-494a-a8b0-61b13f06187b/release-success')
op='7e8b9d08-b3fb-4133-8c5b-cabf226d308f'
assert json.loads((root/'deployment/launch0149-maintenance/plan.json').read_bytes())['operationId']==op
values={}
for name in ('app-verified.json','identity-verified.json','receipt.json'):
 p=root/'owner-state'/('launch0149-backup-'+op)/name
 if not p.exists():continue
 assert p.resolve()==p
 s=p.lstat();assert stat.S_ISREG(s.st_mode) and s.st_uid==1000 and stat.S_IMODE(s.st_mode)==0o400 and s.st_size<262144
 b=p.read_bytes();after=p.stat()
 same=lambda x:(x.st_dev,x.st_ino,x.st_mode,x.st_uid,x.st_gid,x.st_nlink,x.st_size,x.st_mtime_ns,x.st_ctime_ns)
 assert same(after)==same(s)
 values[name]=dict(sha256=hashlib.sha256(b).hexdigest(),mtimeNs=s.st_mtime_ns,value=json.loads(b))
print(json.dumps(dict(operationId=op,records=values)))
'''
r=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=30)
assert r.returncode==0,r.stderr.decode(errors='replace')[-300:]
v=json.loads(r.stdout);(P/'partial-backup-evidence.json').write_text(json.dumps(v,ensure_ascii=False,indent=2),encoding='utf8')
print(json.dumps(dict(preserved=list(v['records']),operation=v['operationId'])))
