"""Freeze the reviewed, public-only wardrobe package and its Workbench command."""
import hashlib
import json
import stat
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
EXECUTION = "34bcd68236c945dcaa6c181b1d505867"
files = ["assets-manifest.json", "catalog-manifest.json", "catalog.sql", "import-wardrobe.py", "README.md"]
assets = json.loads((HERE / "assets-manifest.json").read_text("utf-8"))
source = (HERE / "import-wardrobe.py").read_text("utf-8")
assert "PENDING_FINAL" not in source, "Importer is not frozen yet."
compile(source, "import-wardrobe.py", "exec")
catalog = json.loads((HERE / "catalog-manifest.json").read_text("utf-8"))
sql = (HERE / "catalog.sql").read_bytes()
assert len(sql) == catalog["sql"]["bytes"] and hashlib.sha256(sql).hexdigest() == catalog["sql"]["sha256"]
files.extend("assets/" + item["name"] for item in assets["files"])
assert len(files) == 14 and len(set(files)) == 14
output = HERE / "delivery"
output.mkdir(exist_ok=True)
archive = output / "ido-wardrobe-v1.zip"
assert not archive.exists(), "Delivery is already frozen; inspect it before creating a new revision."
with zipfile.ZipFile(archive, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as stream:
    for name in files:
        raw = (HERE / name).read_bytes()
        info = zipfile.ZipInfo(name, date_time=(2026, 9, 8, 0, 0, 0))
        info.create_system = 3
        info.external_attr = (stat.S_IFREG | 0o600) << 16
        info.compress_type = zipfile.ZIP_DEFLATED
        stream.writestr(info, raw)
raw = archive.read_bytes()
digest = hashlib.sha256(raw).hexdigest()
assert len(raw) < 1048576
members = {name: hashlib.sha256((HERE / name).read_bytes()).hexdigest() for name in files}
script = '''sudo -n /usr/bin/python3 -I -B - <<'IDO_WARDROBE'
import hashlib,io,json,os,socket,stat,subprocess,sys,zipfile
from pathlib import Path
code='WRONG_SERVER'
try:
 assert sys.platform=='linux' and os.geteuid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01'
 upload=Path('/home/ecs-user/ido-device-upload-EXECUTION/ido-wardrobe-v1.zip')
 code='UPLOAD_NOT_FOUND_OR_CHANGED'
 assert upload.parent.resolve()==upload.parent and upload.parent.is_dir()
 fd=os.open(upload,os.O_RDONLY|os.O_NOFOLLOW)
 with os.fdopen(fd,'rb') as f:
  s=os.fstat(f.fileno());assert stat.S_ISREG(s.st_mode) and s.st_nlink==1 and s.st_uid in (0,1000) and s.st_size==ARCHIVE_BYTES
  raw=f.read(1048577)
 assert len(raw)==ARCHIVE_BYTES and hashlib.sha256(raw).hexdigest()=='ARCHIVE_SHA'
 code='PACKAGE_CONTENT_INVALID'
 expected=MEMBERS
 with zipfile.ZipFile(io.BytesIO(raw)) as z:
  assert z.namelist()==list(expected) and all(stat.S_ISREG(i.external_attr>>16) for i in z.infolist())
  contents={name:z.read(name) for name in expected}
 assert all(hashlib.sha256(contents[n]).hexdigest()==h for n,h in expected.items())
 code='STAGING_DIRECTORY_NOT_READY'
 parent=Path('/var/lib');assert parent.resolve()==parent and parent.lstat().st_uid==0 and not parent.lstat().st_mode&0o022
 stage=parent/'ido-wardrobe-import-ARCHIVE_SHORT'
 if not stage.exists():stage.mkdir(mode=0o700)
 s=stage.lstat();assert stat.S_ISDIR(s.st_mode) and not stat.S_ISLNK(s.st_mode) and s.st_uid==0 and stat.S_IMODE(s.st_mode)==0o700
 asset=stage/'assets'
 if not asset.exists():asset.mkdir(mode=0o700)
 s=asset.lstat();assert stat.S_ISDIR(s.st_mode) and not stat.S_ISLNK(s.st_mode) and s.st_uid==0 and stat.S_IMODE(s.st_mode)==0o700
 for name,data in contents.items():
  p=stage/name
  if p.exists() or p.is_symlink():
   s=p.lstat();assert stat.S_ISREG(s.st_mode) and s.st_uid==0 and s.st_nlink==1 and not s.st_mode&0o077 and p.read_bytes()==data
  else:
   fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
   with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
 print(json.dumps({'status':'wardrobe-package-verified','fileCount':len(contents)}),flush=True)
 code='IMPORT_COMMAND_FAILED'
 result=subprocess.run(['/usr/bin/python3','-I','-B',str(stage/'import-wardrobe.py'),'--import'],stdin=subprocess.DEVNULL,env={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LANG':'C','LC_ALL':'C'},timeout=600)
 sys.exit(result.returncode)
except Exception:
 print(json.dumps({'status':'wardrobe-upload-step-failed','code':code,'stopHere':True}));sys.exit(1)
IDO_WARDROBE
'''
script = (script.replace('EXECUTION', EXECUTION).replace('ARCHIVE_BYTES', str(len(raw)))
          .replace('ARCHIVE_SHA', digest).replace('ARCHIVE_SHORT', digest[:16])
          .replace('MEMBERS', repr(members)))
(output / "导入服装素材.txt").write_text(script, encoding="utf-8", newline="\n")
receipt = {"format": "ido-wardrobe-delivery-v1", "executionId": EXECUTION,
           "archive": archive.name, "bytes": len(raw), "sha256": digest, "members": members,
           "remoteApplied": False, "realDeviceVerified": False}
(output / "delivery-receipt.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
print(json.dumps({"archive": str(archive), "bytes": len(raw), "sha256": digest, "fileCount": len(files)}))
