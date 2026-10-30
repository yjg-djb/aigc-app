"""Prepare the manual upload from verified local media; never contacts the server."""
import argparse,hashlib,io,json,zipfile
from pathlib import Path
HERE=Path(__file__).resolve().parent
sha=lambda b:hashlib.sha256(b).hexdigest()
def package(media,destination):
 m=json.loads((HERE/'manifest.json').read_text(encoding='utf-8'));files={n:(HERE/n).read_bytes() for n in ('publish.sql','verify.sql','withdraw-new.sql','install.py')}
 for n,raw in files.items():assert sha(raw)==m['codePins'][n],n
 for f in m['files']:
  raw=(Path(media)/f['name']).read_bytes();assert len(raw)==f['bytes'] and sha(raw)==f['sha256'];files[f['name']]=raw
 files['manifest.json']=(HERE/'manifest.json').read_bytes();buf=io.BytesIO()
 with zipfile.ZipFile(buf,'w',compression=zipfile.ZIP_STORED) as z:
  for name,raw in sorted(files.items()):
   info=zipfile.ZipInfo(name,(2026,10,30,0,0,0));info.external_attr=0o100644<<16;z.writestr(info,raw)
 raw=buf.getvalue();assert len(raw)<25_000_000;digest=sha(raw);out=Path(destination);out.mkdir(parents=True,exist_ok=True);archive=m['version']+'.zip'
 def save(name,b):
  p=out/name;assert not p.exists() or p.read_bytes()==b,'OUTPUT_CHANGED:'+name;p.write_bytes(b)
 save(archive,raw)
 for number,mode in [('01','preflight'),('02','publish'),('03','status')]:
  wrapper=f'''# 整段执行。本轮固定上传文件：/home/ecs-user/{archive}
sudo -n /usr/bin/python3 -I -B - --archive-sha256 {digest} --mode {mode} <<'IDO_FIVE_VIDEOS'
import hashlib,io,os,stat,zipfile
p='/home/ecs-user/{archive}'
fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
with os.fdopen(fd,'rb') as stream:
 s=os.fstat(stream.fileno())
 if not stat.S_ISREG(s.st_mode) or s.st_nlink!=1 or s.st_size!={len(raw)}:raise SystemExit('UPLOAD_FILE_INVALID')
 raw=stream.read({len(raw)+1})
if len(raw)!={len(raw)} or hashlib.sha256(raw).hexdigest()!='{digest}':raise SystemExit('UPLOAD_CHANGED')
with zipfile.ZipFile(io.BytesIO(raw)) as z:code=z.read('install.py')
exec(compile(code,'verified-five-video-installer','exec'),{{'__name__':'__main__'}})
IDO_FIVE_VIDEOS
'''
  save(number+'-'+mode+'.txt',wrapper.encode())
 save('upload-pins.json',(json.dumps(dict(archive=archive,bytes=len(raw),sha256=digest,videos=5,posted=False,requiredApiSourceSha256=m['requiredApiSourceSha256']),indent=2)+'\n').encode())
 return dict(archive=archive,bytes=len(raw),sha256=digest)
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('media');p.add_argument('destination');a=p.parse_args();print(json.dumps(package(a.media,a.destination)))
