"""Fixed additive staging import. The caller pins ARCHIVE_SHA before execution."""
import hashlib, http.client, json, os, re, socket, ssl, stat, subprocess, time, zipfile
from pathlib import Path

VERSION='experience-20260916-v1'
ARCHIVE_SHA='REPLACE_WITH_REVIEWED_ARCHIVE_SHA'
PACKAGE=Path('/var/tmp/ido-experience-20260916-v1.zip')
ASSETS=Path('/srv/ido-mobile-candidate-v1/static/experience-catalog-v1')
BACKUP=Path('/var/backups/ido-experience-20260916-v1')
SITE=Path('/etc/nginx/sites-available/ido-staging')
CONF=Path('/etc/nginx/ido-mobile-candidate/experience-20260916-v1.conf')
HOST='staging.fcztcx.com'
DB='ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'
CONTAINER='ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-app-db'
def sha(raw): return hashlib.sha256(raw).hexdigest()
def require(condition, code):
    if not condition: raise RuntimeError(code)
def run(args, data=None):
    result=subprocess.run(args,input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=90)
    if result.returncode: raise RuntimeError('COMMAND_FAILED: '+result.stderr.decode('utf-8',errors='replace')[:1200])
    return result.stdout
def sql(data): return run(['docker','--host','unix:///var/run/docker.sock','exec','-i',CONTAINER,'psql','-X','--no-password','-U','postgres','-d',DB,'-qAt','-v','ON_ERROR_STOP=1'],data)
def write_new(path,raw,mode=0o644):
    with os.fdopen(os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,mode),'wb') as f:
        f.write(raw);f.flush();os.fsync(f.fileno());os.fchmod(f.fileno(),mode)
def replace_site(raw,info):
    tmp=SITE.with_name(SITE.name+'.experience-20260916-v1.tmp')
    write_new(tmp,raw,stat.S_IMODE(info.st_mode));os.chown(tmp,info.st_uid,info.st_gid);os.replace(tmp,SITE)
def journal(record):
    temp=BACKUP/'receipt.next.json'
    write_new(temp,(json.dumps(record,ensure_ascii=False,indent=2)+'\n').encode(),0o600)
    os.replace(temp,BACKUP/'receipt.json')
def verify_file(name,raw,mime):
    context=ssl.create_default_context()
    class Local(http.client.HTTPSConnection):
        def connect(self): self.sock=context.wrap_socket(socket.create_connection(('127.0.0.1',443),timeout=8),server_hostname=HOST)
    for attempt in range(8):
        connection=Local(HOST,timeout=8)
        try:
            connection.request('GET','/mobile-candidate/static/experience-catalog-v1/'+name,headers={'Host':HOST})
            response=connection.getresponse();body=response.read(len(raw)+1)
            if response.status==404 and attempt<7: time.sleep(.3);continue
            require(response.status==200 and response.getheader('Content-Type','').split(';')[0]==mime and sha(body)==sha(raw),'ASSET_HTTP_MISMATCH:'+name)
            return
        finally: connection.close()

def execute():
    require(socket.gethostname().split('.')[0]=='ido-staging-app-01' and os.geteuid()==0,'WRONG_TARGET')
    require(PACKAGE.resolve()==PACKAGE and PACKAGE.is_file() and not PACKAGE.is_symlink(),'PACKAGE_PATH')
    raw=PACKAGE.read_bytes();require(len(raw)<70_000_000 and sha(raw)==ARCHIVE_SHA,'PACKAGE_HASH')
    with zipfile.ZipFile(PACKAGE) as z:
        manifest=json.loads(z.read('catalog-manifest.json'));require(manifest['version']==VERSION,'VERSION')
        expected={'catalog-manifest.json','catalog.sql','index.html'}|{a['name'] for a in manifest['files']}
        require(set(z.namelist())==expected and len(z.namelist())==len(expected),'PACKAGE_MEMBERS')
        payload={n:z.read(n) for n in expected}
    require(len(manifest['files'])==30 and manifest['counts']=={'stores':3,'products':30,'variants':93,'newCategories':4},'COUNTS')
    require(sha(payload['catalog.sql'])==manifest['sqlSha256'],'SQL_HASH')
    for item in manifest['files']:
        require(re.fullmatch(r'(tshirt|pants|ski|ring|necklace|bracelet)-0[1-5]\.png',item['name']) and sha(payload[item['name']])==item['sha256'] and len(payload[item['name']])==item['bytes'],'ASSET_HASH')
    require(not BACKUP.exists() and not ASSETS.exists() and not CONF.exists(),'IMPORT_ALREADY_STARTED_REVIEW_RECEIPT')
    for directory in [SITE.parent,CONF.parent,ASSETS.parent,BACKUP.parent]:
        require(directory.is_dir() and directory.resolve()==directory and directory.stat().st_uid==0 and not directory.stat().st_mode&0o022,'DIRECTORY_OWNERSHIP')
    require(SITE.is_file() and not SITE.is_symlink(),'SITE_PATH')
    before=SITE.read_bytes();info=SITE.stat()
    anchor=b'    include /etc/nginx/ido-mobile-candidate/wardrobe-v1.conf;'
    require(before.count(anchor)==1 and b'experience-20260916-v1' not in before,'SITE_ANCHOR')
    after=before.replace(anchor,anchor+b'\n    include '+str(CONF).encode()+b';')
    run(['/usr/sbin/nginx','-t'])
    # Fresh rehearsal: constraints/schema/conflicts must pass before any public change.
    rehearsal=sql(b'BEGIN;\n'+payload['catalog.sql']+b'\nROLLBACK;').decode().strip()
    BACKUP.mkdir(mode=0o700);write_new(BACKUP/'site-before.conf',before,0o600)
    record={'version':VERSION,'status':'preparing','archiveSha256':ARCHIVE_SHA,'siteBeforeSha256':sha(before),'siteAfterSha256':sha(after),'schema':'0123_management_account_domains','counts':manifest['counts'],'rehearsal':rehearsal,'databaseCommitConfirmed':False,'accountsCreated':0,'existingBusinessRowsUpdated':0,'paidCalls':0}
    journal(record)
    ASSETS.mkdir(mode=0o755);ASSETS.chmod(0o755)
    config=''
    for name in sorted(expected-{'catalog-manifest.json','catalog.sql'}):
        write_new(ASSETS/name,payload[name])
        mime='text/html' if name=='index.html' else 'image/png'
        config+='location = /mobile-candidate/static/experience-catalog-v1/'+name+' {\n    access_log /var/lib/ido-mobile-candidate-nginx-logs-34bcd68236c945dcaa6c181b1d505867/access.log ido_candidate_safe;\n    alias '+str(ASSETS/name)+';\n    disable_symlinks on;\n    types { }\n    default_type '+mime+';\n    add_header X-Content-Type-Options nosniff always;\n    add_header Cache-Control "public, max-age=3600" always;\n    limit_except GET { deny all; }\n}\n'
    write_new(CONF,config.encode())
    require(SITE.read_bytes()==before,'CONCURRENT_SITE_CHANGE')
    replace_site(after,info)
    try: run(['/usr/sbin/nginx','-t'])
    except BaseException:
        require(SITE.read_bytes()==after,'ROLLBACK_SITE_DRIFT');replace_site(before,info);raise
    run(['/usr/bin/systemctl','reload','nginx.service'])
    record['status']='assets-installed';journal(record)
    for name in sorted(expected-{'catalog-manifest.json','catalog.sql'}): verify_file(name,payload[name],'text/html' if name=='index.html' else 'image/png')
    record['status']='committing-catalog';journal(record)
    result=sql(b'BEGIN;\n'+payload['catalog.sql']+b'\nCOMMIT;').decode().strip()
    require(json.loads(result)['products']==30 and json.loads(result)['variants']==93,'COMMIT_RESULT')
    record.update(status='imported',databaseCommitConfirmed=True,assetsVerified=31,importedAt=time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()))
    journal(record);print(json.dumps(record,ensure_ascii=False))
if __name__=='__main__': execute()
