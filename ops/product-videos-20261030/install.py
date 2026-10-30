"""Fixed staging media publication. Manual invocation only; no application switch or app build."""
import argparse,fcntl,hashlib,http.client,io,json,os,socket,ssl,stat,subprocess,time,zipfile
from pathlib import Path
HOST='staging.fcztcx.com'
DB='ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'
CONTAINER='ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-app-db'
VERSION='product-videos-20261030-v1'
ROOT=Path('/srv/ido-mobile-candidate-v1/static/'+VERSION)
CONF=Path('/etc/nginx/ido-mobile-candidate/experience-20260916-v1.conf')
BACKUP=Path('/var/backups/ido-'+VERSION)
ARCHIVE=Path('/home/ecs-user/'+VERSION+'.zip')
ENV={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LANG':'C.UTF-8','LC_ALL':'C.UTF-8'}
SKUS=('zdy-jwl-001','zdy-neck-001','zdy-brace-002','zdy-home-001','zdy-elec-001')
sha=lambda b:hashlib.sha256(b).hexdigest()
def need(ok,code):
 if not ok:raise RuntimeError(code)
def read(path,limit):
 fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
 try:
  before=os.fstat(fd);need(stat.S_ISREG(before.st_mode) and before.st_nlink==1 and before.st_size<=limit,'FILE_UNSAFE')
  with os.fdopen(fd,'rb',closefd=False) as stream:raw=stream.read(limit+1)
  after=os.fstat(fd);current=os.stat(path,follow_symlinks=False)
  sig=lambda s:(s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_gid,s.st_nlink,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
  need(len(raw)==before.st_size and sig(before)==sig(after)==sig(current),'FILE_CHANGED')
  return raw
 finally:os.close(fd)
def write(path,raw,mode=0o644):
 with os.fdopen(os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,mode),'wb') as f:
  f.write(raw);f.flush();os.fsync(f.fileno());os.fchmod(f.fileno(),mode)
def run(args,data=None):
 r=subprocess.run(args,input=data,capture_output=True,env=ENV,timeout=90)
 need(r.returncode==0,'COMMAND_FAILED:'+Path(args[0]).name)
 return r.stdout
def sql(raw):
 return run(['/usr/bin/docker','--host','unix:///var/run/docker.sock','exec','-i',CONTAINER,'psql','-X','--no-password','-U','postgres','-d',DB,'-qAt','-v','ON_ERROR_STOP=1'],raw)
def validate_archive(raw,digest):
 need(len(raw)<=25_000_000 and sha(raw)==digest,'ARCHIVE_DIGEST')
 names={'manifest.json','publish.sql','verify.sql','withdraw-new.sql','install.py'}|{sku+ext for sku in SKUS for ext in ('.jpg','.mp4')}
 with zipfile.ZipFile(io.BytesIO(raw)) as z:
  entries=z.infolist();need(len(entries)==len(names) and {e.filename for e in entries}==names and all(not e.is_dir() and e.file_size<=5_000_000 and not e.flag_bits&1 for e in entries),'ARCHIVE_MEMBERS')
  payload={name:z.read(name) for name in names}
 m=json.loads(payload['manifest.json'])
 need(m['version']==VERSION and m['base']=='/mobile-candidate/static/'+VERSION+'/' and m['publisherId']=='7c7490bc-9900-5516-84f1-2d7357fb7e87' and m['storeId']=='2ac59846-e789-51cd-bbae-6a472829aacf' and m['oldCreationId']=='8b0ac706-f89b-5302-bf32-e6cc733a43b4','MANIFEST_SCOPE')
 need(len(m['items'])==5 and {i['sku'].lower() for i in m['items']}==set(SKUS) and all(i['relatedProductIds']==[] for i in m['items']),'MANIFEST_POSTS')
 media={sku+ext for sku in SKUS for ext in ('.jpg','.mp4')}
 need(len(m['files'])==10 and {f['name'] for f in m['files']}==media,'MANIFEST_MEDIA')
 for f in m['files']:need(len(payload[f['name']])==f['bytes'] and sha(payload[f['name']])==f['sha256'],'MEDIA_CHANGED')
 for name in ('publish.sql','verify.sql','withdraw-new.sql','install.py'):need(sha(payload[name])==m['codePins'][name],'CODE_CHANGED')
 return m,payload
def request(path,limit,headers=None):
 context=ssl.create_default_context()
 class Local(http.client.HTTPSConnection):
  def connect(self):self.sock=context.wrap_socket(socket.create_connection(('127.0.0.1',443),timeout=15),server_hostname=HOST)
 c=Local(HOST,timeout=15)
 try:
  c.request('GET',path,headers=headers or {});r=c.getresponse();body=r.read(limit+1)
  need(len(body)<=limit,'HTTP_LIMIT');return r.status,{k.lower():v for k,v in r.getheaders()},body
 finally:c.close()
def verify_assets(m,payload):
 for f in m['files']:
  path=m['base']+f['name'];mime='video/mp4' if f['name'].endswith('.mp4') else 'image/jpeg'
  for attempt in range(8):
   status,headers,body=request(path,f['bytes'])
   if status!=404 or attempt==7:break
   time.sleep(.25)
  need(status==200 and headers.get('content-type','').split(';')[0]==mime and sha(body)==f['sha256'],'MEDIA_HTTP')
  if mime=='video/mp4':
   status,headers,body=request(path,128,{'Range':'bytes=0-127'})
   need(status==206 and headers.get('content-range')==f"bytes 0-127/{f['bytes']}" and body==payload[f['name']][:128],'VIDEO_RANGE')
def verify_public(m,payload):
 result=json.loads(sql(payload['verify.sql']).decode().strip())
 need(result=={'newPosts':5,'oldVideoWithdrawn':True,'productsPreserved':True},'PUBLICATION_DATABASE')
 for i in m['items']:
  status,_,raw=request('/mobile-candidate/app-api/api/content/creations/'+i['creationId'],100000)
  need(status==200,'VIDEO_DETAIL');item=json.loads(raw)
  need(item['kind']=='video' and item['video_url']==i['videoUrl'] and item['cover_url']==i['coverUrl'] and item['related_product_ids']==[] and item['author']['id']==m['publisherId'] and item['author'].get('store_id')==m['storeId'],'VIDEO_AUTHOR_OR_LINKS')
 status,_,_=request('/mobile-candidate/app-api/api/content/creations/'+m['oldCreationId'],100000);need(status==404,'OLD_VIDEO_PUBLIC')
 status,_,raw=request('/mobile-candidate/app-api/api/content/feed?limit=20',1_000_000)
 need(status==200,'FEED_STATUS');ids={i['id'] for i in json.loads(raw)['items']}
 need({i['creationId'] for i in m['items']}<=ids and m['oldCreationId'] not in ids,'FEED_MEMBERSHIP')
def journal(value):
 tmp=BACKUP/'receipt.next.json';write(tmp,(json.dumps(value,ensure_ascii=False,indent=2)+'\n').encode(),0o600);os.replace(tmp,BACKUP/'receipt.json')
def replace_conf(raw):
 tmp=CONF.with_name(CONF.name+'.'+VERSION+'.tmp');write(tmp,raw);os.replace(tmp,CONF)
def main():
 p=argparse.ArgumentParser();p.add_argument('--archive-sha256',required=True);p.add_argument('--mode',choices=['preflight','publish','status'],required=True);args=p.parse_args()
 need(os.geteuid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01','WRONG_HOST')
 raw=read(ARCHIVE,25_000_000);m,payload=validate_archive(raw,args.archive_sha256)
 need(sql(b'SELECT current_database();').decode().strip()==DB,'WRONG_DATABASE')
 if args.mode=='status':
  need(BACKUP.is_dir() and BACKUP.resolve()==BACKUP,'NO_RECEIPT');receipt=json.loads(read(BACKUP/'receipt.json',50000));need(receipt['archiveSha256']==sha(raw),'RECEIPT_INPUT_CHANGED')
  print(json.dumps(receipt));return
 # Publish only after the reviewed API fix supports unlinked store videos.
 check="const f=require('node:fs'),c=require('node:crypto');process.stdout.write(c.createHash('sha256').update(f.readFileSync('/app/server/storage/postgres/public-content-entity-repository.ts')).digest('hex'))"
 proof=run(['/usr/bin/docker','--host','unix:///var/run/docker.sock','exec',CONTAINER.removesuffix('-app-db')+'-api','node','-e',check]).decode().strip()
 need(proof==m['requiredApiSourceSha256'],'API_UPDATE_REQUIRED_BEFORE_MEDIA')
 for parent in (ROOT.parent,CONF.parent,BACKUP.parent):
  info=parent.stat();need(parent.is_dir() and parent.resolve()==parent and info.st_uid==0 and not info.st_mode&0o022,'PARENT_UNSAFE')
 # A short-lived exclusive lock fences simultaneous manual invocations. No lock wait/retry loop.
 lockfd=os.open('/run/ido-'+VERSION+'.lock',os.O_RDWR|os.O_CREAT|os.O_NOFOLLOW|os.O_CLOEXEC,0o600)
 try:
  info=os.fstat(lockfd);need(stat.S_ISREG(info.st_mode) and info.st_uid==0 and info.st_nlink==1 and not info.st_mode&0o077,'LOCK_UNSAFE')
  fcntl.flock(lockfd,fcntl.LOCK_EX|fcntl.LOCK_NB)
  if BACKUP.exists():
   need(BACKUP.resolve()==BACKUP and BACKUP.stat().st_uid==0 and not BACKUP.stat().st_mode&0o077,'RECEIPT_PARENT_UNSAFE')
   receipt=json.loads(read(BACKUP/'receipt.json',50000));need(receipt.get('status')=='deployed' and receipt['archiveSha256']==sha(raw),'PREVIOUS_ATTEMPT_INSPECT_NO_REPLAY')
   verify_assets(m,payload);verify_public(m,payload);print(json.dumps(receipt));return
  need(not ROOT.exists() and not ROOT.is_symlink(),'ASSET_DIRECTORY_EXISTS')
  before=read(CONF,500000);info=CONF.stat();need(CONF.resolve()==CONF and info.st_uid==0 and not info.st_mode&0o022 and VERSION.encode() not in before,'NGINX_CONFIG_CHANGED')
  run(['/usr/sbin/nginx','-t'])
  sql(b'BEGIN;\n'+payload['publish.sql']+b'\nROLLBACK;')
  if args.mode=='preflight':
   print(json.dumps(dict(status='preflight-passed',newPostsPlanned=5,linkedProducts=0,oldVideoToWithdraw=m['oldCreationId'],persistentDatabaseWrites=0,servicesChanged=False)));return
  BACKUP.mkdir(mode=0o700);write(BACKUP/'before.conf',before,0o600);write(BACKUP/'withdraw-new.sql',payload['withdraw-new.sql'],0o600)
  receipt=dict(status='preparing',archiveSha256=sha(raw),version=VERSION,newPosts=0,automaticRetry=False,mobileBuilds=0);journal(receipt)
  ROOT.mkdir(mode=0o755);extra=''
  for f in m['files']:
   write(ROOT/f['name'],payload[f['name']]);mime='video/mp4' if f['name'].endswith('.mp4') else 'image/jpeg'
   extra+=f'\nlocation = {m["base"]}{f["name"]} {{\n alias {ROOT/f["name"]};\n disable_symlinks on;\n types {{ }}\n default_type {mime};\n max_ranges 1;\n add_header X-Content-Type-Options nosniff always;\n add_header Cache-Control "public, max-age=31536000, immutable" always;\n limit_except GET {{ deny all; }}\n}}\n'
  after=before+extra.encode();need(read(CONF,500000)==before,'CONCURRENT_CONFIG_CHANGE');replace_conf(after)
  try:
   run(['/usr/sbin/nginx','-t']);run(['/usr/bin/systemctl','reload','nginx.service']);verify_assets(m,payload)
  except BaseException:
   need(read(CONF,500000)==after,'CONFIG_ROLLBACK_CHANGED');replace_conf(before);run(['/usr/sbin/nginx','-t']);run(['/usr/bin/systemctl','reload','nginx.service'])
   receipt['status']='assets-failed-config-restored';journal(receipt);raise
  receipt['status']='commit-started';journal(receipt)
  # A lost COMMIT reply is uncertain. Never replay this transaction on failure.
  sql(b'BEGIN;\n'+payload['publish.sql']+b'\nCOMMIT;')
  receipt['status']='database-committed';journal(receipt);verify_public(m,payload)
  receipt.update(status='deployed',newPosts=5,newAssets=10,linkedProducts=0,oldVideoWithdrawn=True,publicFeedVerified=True,rangeVerified=True);journal(receipt);print(json.dumps(receipt))
 finally:os.close(lockfd)
if __name__=='__main__':
 try:main()
 except Exception as error:
  print(json.dumps(dict(status='not-confirmed',code=str(error) if isinstance(error,RuntimeError) else type(error).__name__,automaticRetry=False)));raise SystemExit(1)
