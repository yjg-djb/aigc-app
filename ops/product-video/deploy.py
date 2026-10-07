"""Fixed staging-only additive video delivery. No service switch, schema migration or app build."""
import argparse,hashlib,http.client,json,os,socket,ssl,stat,subprocess,time,zipfile
from pathlib import Path
HOST="staging.fcztcx.com"
DB="ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867"
CONTAINER="ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-app-db"
VERSION="product-video-20261007-v1"
ROOT=Path("/srv/ido-mobile-candidate-v1/static/product-videos-v1")
CONF=Path("/etc/nginx/ido-mobile-candidate/experience-20260916-v1.conf")
BACKUP=Path("/var/backups/ido-product-video-20261007-v1")
ARCHIVE=Path("/home/ecs-user/product-video-20261007-v2.zip")
ENV={"PATH":"/usr/sbin:/usr/bin:/sbin:/bin","LANG":"C.UTF-8","LC_ALL":"C.UTF-8"}
sha=lambda raw:hashlib.sha256(raw).hexdigest()
def need(value,code):
 if not value: raise RuntimeError(code)
def read(path,limit):
 fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
 try:
  info=os.fstat(fd);need(stat.S_ISREG(info.st_mode) and info.st_size<=limit,"FILE_INVALID")
  with os.fdopen(fd,"rb",closefd=False) as stream:raw=stream.read(limit+1)
  need(len(raw)==info.st_size and len(raw)<=limit,"FILE_CHANGED")
  return raw
 finally:os.close(fd)
def write(path,raw,mode=0o644):
 with os.fdopen(os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,mode),"wb") as f:
  f.write(raw);f.flush();os.fsync(f.fileno());os.fchmod(f.fileno(),mode)
def run(args,data=None):
 r=subprocess.run(args,input=data,capture_output=True,env=ENV,timeout=90)
 # Do not expose credentials or application logs on failures.
 need(r.returncode==0,"COMMAND_FAILED:"+Path(args[0]).name)
 return r.stdout
def sql(raw):
 return run(["/usr/bin/docker","--host","unix:///var/run/docker.sock","exec","-i",CONTAINER,
 "psql","-X","--no-password","-U","postgres","-d",DB,"-qAt","-v","ON_ERROR_STOP=1"],raw)
def request(path,limit,headers=None):
 context=ssl.create_default_context()
 class Local(http.client.HTTPSConnection):
  def connect(self):self.sock=context.wrap_socket(socket.create_connection(("127.0.0.1",443),timeout=15),server_hostname=HOST)
 c=Local(HOST,timeout=15)
 try:
  c.request("GET",path,headers=headers or {});r=c.getresponse();body=r.read(limit+1)
  need(len(body)<=limit,"HTTP_TOO_LARGE")
  return r.status,dict((k.lower(),v) for k,v in r.getheaders()),body
 finally:c.close()
def journal(record):
 temporary=BACKUP/"receipt.next.json"
 write(temporary,(json.dumps(record,ensure_ascii=False,indent=2)+"\n").encode(),0o600)
 os.replace(temporary,BACKUP/"receipt.json")
def replace_conf(raw):
 temp=CONF.with_name(CONF.name+".product-video.tmp")
 write(temp,raw);os.replace(temp,CONF)
def verify_assets(m,payload):
 for item in m["files"]:
  path=m["deployment"]["base"]+item["name"]
  mime="video/mp4" if item["name"].endswith(".mp4") else "image/jpeg"
  for attempt in range(8):
   status,headers,body=request(path,item["bytes"])
   if status!=404 or attempt==7: break
   time.sleep(0.25)
  need(status==200 and headers.get("content-type","").split(";")[0]==mime and sha(body)==item["sha256"],"ASSET_HTTP_INVALID")
  if mime=="video/mp4":
   status,headers,body=request(path,128,{"Range":"bytes=0-127"})
   need(status==206 and headers.get("content-range")==f'bytes 0-127/{item["bytes"]}' and body==payload[item["name"]][:128],"VIDEO_RANGE_INVALID")
def verify_feed(m):
 status,_,raw=request("/mobile-candidate/app-api/api/content/creations/"+m["ids"]["creation"],100000)
 need(status==200,"PUBLIC_DETAIL_UNAVAILABLE");item=json.loads(raw)
 need(item["kind"]=="video" and item["video_url"]==m["videoUrl"] and item["related_product_ids"]==[m["productId"]],"PUBLIC_VIDEO_INVALID")
 status,_,raw=request("/mobile-candidate/app-api/api/content/feed?limit=20",500000)
 need(status==200 and any(item["id"]==m["ids"]["creation"] for item in json.loads(raw)["items"]),"FEED_VIDEO_MISSING")
def validate_archive(raw,expected_sha256):
 """Pure byte-level validation shared by local packaging and the server installer."""
 need(len(raw)<=10_000_000 and sha(raw)==expected_sha256,"ARCHIVE_DIGEST_MISMATCH")
 import io
 with zipfile.ZipFile(io.BytesIO(raw)) as z:
  names=["manifest.json","import.sql","withdraw.sql","deploy.py","ski-black-intro-v1.mp4","ski-black-intro-v1.jpg"]
  need(sorted(z.namelist())==sorted(names) and all(v.file_size<5_000_000 for v in z.infolist()),"ARCHIVE_MEMBERS_INVALID")
  payload={name:z.read(name) for name in names}
 m=json.loads(payload["manifest.json"])
 need(m["version"]==VERSION and m["deployment"]["base"]=="/mobile-candidate/static/product-videos-v1/","MANIFEST_INVALID")
 need(m["importSha256"]==sha(payload["import.sql"]) and m["withdrawSha256"]==sha(payload["withdraw.sql"]),"SQL_DIGEST_MISMATCH")
 for item in m["files"]:
  need(item["name"] in names and sha(payload[item["name"]])==item["sha256"] and len(payload[item["name"]])==item["bytes"],"MEDIA_DIGEST_MISMATCH")
 need(len(m["files"])==2,"MEDIA_COUNT")
 return m,payload

def main():
 parser=argparse.ArgumentParser();parser.add_argument("--archive-sha256",required=True);args=parser.parse_args()
 need(os.geteuid()==0 and socket.gethostname().split(".")[0]=="ido-staging-app-01","WRONG_HOST")
 raw=read(ARCHIVE,10_000_000)
 m,payload=validate_archive(raw,args.archive_sha256)
 for parent in [ROOT.parent,CONF.parent,BACKUP.parent]:
  info=parent.stat()
  need(parent.is_dir() and parent.resolve()==parent and info.st_uid==0 and not info.st_mode&0o022,"PARENT_INVALID")
 need(sql(b"SELECT current_database();").decode().strip()==DB,"WRONG_DATABASE")
 if BACKUP.exists():
  receipt=json.loads(read(BACKUP/"receipt.json",50000))
  need(receipt.get("status")=="deployed" and receipt["archiveSha256"]==sha(raw),"PREVIOUS_ATTEMPT_REQUIRES_INSPECTION")
  verify_assets(m,payload);verify_feed(m);print(json.dumps(receipt));return
 need(not ROOT.exists() and not ROOT.is_symlink(),"ASSET_DIRECTORY_EXISTS")
 before=read(CONF,500000);info=CONF.stat()
 need(CONF.resolve()==CONF and info.st_uid==0 and not info.st_mode&0o022 and b"product-videos-v1" not in before,"CONFIG_CHANGED")
 run(["/usr/sbin/nginx","-t"])
 sql(b"BEGIN;\n"+payload["import.sql"]+b"\nROLLBACK;")
 BACKUP.mkdir(mode=0o700);write(BACKUP/"before.conf",before,0o600);write(BACKUP/"withdraw.sql",payload["withdraw.sql"],0o600)
 record={"status":"preparing","archiveSha256":sha(raw),"creationId":m["ids"]["creation"],"appBuild":False,"schemaChanges":0}
 journal(record);ROOT.mkdir(mode=0o755);ROOT.chmod(0o755)
 extra=""
 for item in m["files"]:
  name=item["name"];write(ROOT/name,payload[name])
  mime="video/mp4" if name.endswith(".mp4") else "image/jpeg"
  extra+=f"\nlocation = /mobile-candidate/static/product-videos-v1/{name} {{\n    alias {ROOT/name};\n    disable_symlinks on;\n    types {{ }}\n    default_type {mime};\n    max_ranges 1;\n    add_header X-Content-Type-Options nosniff always;\n    add_header Cache-Control \"public, max-age=31536000, immutable\" always;\n    limit_except GET {{ deny all; }}\n}}\n"
 after=before+extra.encode()
 need(read(CONF,500000)==before,"CONCURRENT_CONFIG_CHANGE")
 replace_conf(after)
 try:
  run(["/usr/sbin/nginx","-t"]);run(["/usr/bin/systemctl","reload","nginx.service"])
  verify_assets(m,payload)
 except BaseException:
  need(read(CONF,500000)==after,"ROLLBACK_CONFIG_CHANGED")
  replace_conf(before);run(["/usr/sbin/nginx","-t"]);run(["/usr/bin/systemctl","reload","nginx.service"])
  record["status"]="assets-failed-config-restored";journal(record);raise
 record["status"]="assets-verified";journal(record)
 # COMMIT outcome is never guessed/retried after failure; inspect the receipt and fixed post id.
 record["status"]="database-commit-started";journal(record)
 sql(b"BEGIN;\n"+payload["import.sql"]+b"\nCOMMIT;")
 record["status"]="database-committed";journal(record)
 verify_feed(m)
 record.update(status="deployed",newPosts=1,newAssets=2,newEvents=1,rangeVerified=True,publicFeedVerified=True)
 journal(record);print(json.dumps(record))
if __name__=="__main__":
 try:main()
 except Exception as error:
  print(json.dumps({"status":"not-confirmed","error":str(error) if isinstance(error,RuntimeError) else type(error).__name__,"automaticRetry":False}))
  raise SystemExit(1)
