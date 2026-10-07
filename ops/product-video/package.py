"""Deterministic reviewable archive and exact server launcher. Does not deploy."""
import ast,hashlib,io,json,runpy,struct,zipfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2];HERE=Path(__file__).resolve().parent
OUT=HERE/"delivery";OUT.mkdir(exist_ok=True)
m=json.loads((HERE/"manifest.json").read_text(encoding="utf-8"))
for file in HERE.glob("*.py"):ast.parse(file.read_text(encoding="utf-8"))
video=ROOT/"public/product-videos-v1/ski-black-intro-v1.mp4"
raw=video.read_bytes();atoms=[];offset=0
while offset<len(raw):
 size,tag=struct.unpack_from(">I4s",raw,offset)
 assert size>=8 and offset+size<=len(raw)
 atoms.append(tag.decode("ascii"));offset+=size
assert offset==len(raw) and atoms.index("moov")<atoms.index("mdat")
rehearsal=json.loads((ROOT/"docs/optimizations/2026-10-07/product-video/postgres-rehearsal.json").read_text())
assert rehearsal["status"]=="passed" and rehearsal["removed"]
entries={name:(HERE/name).read_bytes() for name in ["manifest.json","import.sql","withdraw.sql","deploy.py"]}
for item in m["files"]:
 data=(ROOT/"public/product-videos-v1"/item["name"]).read_bytes()
 assert len(data)==item["bytes"] and hashlib.sha256(data).hexdigest()==item["sha256"]
 entries[item["name"]]=data
# Validate the exact bytes before publishing any final archive or command.
for name,key in [("import.sql","importSha256"),("withdraw.sql","withdrawSha256")]:
 if hashlib.sha256(entries[name]).hexdigest()!=m[key]:
  raise ValueError("SOURCE_SQL_DIGEST_MISMATCH:"+name)
archive=OUT/"product-video-20261007-v2.zip"
buffer=io.BytesIO()
with zipfile.ZipFile(buffer,"w",zipfile.ZIP_DEFLATED,compresslevel=6) as z:
 for name,data in sorted(entries.items()):
  info=zipfile.ZipInfo(name,(2026,10,7,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED;info.external_attr=0o100644<<16
  z.writestr(info,data)
packed=buffer.getvalue()
digest=hashlib.sha256(packed).hexdigest()
validate_archive=runpy.run_path(str(HERE/"deploy.py"))["validate_archive"]
validated_manifest,validated_payload=validate_archive(packed,digest)
assert validated_manifest==m and validated_payload==entries
archive.write_bytes(packed)
source_digest=hashlib.sha256(entries["deploy.py"]).hexdigest()
command=f"""# 先将 product-video-20261007-v2.zip 作为文件上传到 /home/ecs-user/。
# 在 ido-staging-app-01 执行整段。新增 1 条首页视频，平滑重载 nginx；不构建 APP。
sudo -n python3 -I -B - <<'IDO_PRODUCT_VIDEO'
import hashlib, io, os, stat, sys, zipfile
path='/home/ecs-user/product-video-20261007-v2.zip'
fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
try:
    info=os.fstat(fd)
    if not stat.S_ISREG(info.st_mode) or info.st_size>10000000: raise SystemExit('上传文件无效')
    with os.fdopen(fd,'rb',closefd=False) as stream: raw=stream.read(10000001)
finally: os.close(fd)
if hashlib.sha256(raw).hexdigest()!='{digest}': raise SystemExit('上传文件不完整或版本不一致')
with zipfile.ZipFile(io.BytesIO(raw)) as z: source=z.read('deploy.py')
if hashlib.sha256(source).hexdigest()!='{source_digest}': raise SystemExit('执行脚本版本不一致')
sys.argv=['deploy.py','--archive-sha256','{digest}']
exec(compile(source,'deploy.py','exec'),{{'__name__':'__main__'}})
IDO_PRODUCT_VIDEO
"""
(OUT/"服务器执行命令-v2.txt").write_text(command,encoding="utf-8",newline="\n")
evidence={"status":"prepared-not-deployed","archive":archive.name,"bytes":archive.stat().st_size,"sha256":digest,
 "deploySourceSha256":source_digest,"videoSha256":m["files"][0]["sha256"],"baseline":"72b3dd442f72422c108c264bb06d9f8beb459e6c",
 "checkpoint":"checkpoint/product-video-package-fix-20261007-72b3dd442","deliveryRevision":2,"archiveValidation":"passed-shared-server-validator","completeDecode":True,"fastStartAtoms":atoms,
 "visualFramesReviewed":[1.5,4.5,7.5,10.5],"postgresRehearsal":rehearsal,
 "serverWrites":0,"nativeAppBuilds":0,"newDependencies":0,"mediaGeneration":"local photo-motion rendering; not an AI video-model run"}
(OUT/"package-v2.json").write_text(json.dumps(evidence,ensure_ascii=False,indent=2)+"\n",encoding="utf-8",newline="\n")
print(json.dumps({"archive":str(archive),"sha256":digest,"bytes":archive.stat().st_size}))
