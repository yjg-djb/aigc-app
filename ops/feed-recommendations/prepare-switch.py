"""Export a service switch from committed tools and a digest-pinned old runtime."""
import argparse
import ast
import base64
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile
import types

ROOT = Path(__file__).resolve().parents[2]
LIBRARIES = ['management/switch-management-login-runtime.py', 'designer-workspace/rollout-switch.py',
    'designer-orders/maintenance-state-transition.py', 'management/backup-rehearsal.py',
    *['mobile-candidate/session-review-'+name+'.py' for name in
      ('unit-switch','runtime-binding','transition-worker','transition-channel','host','health','proof-window','database')]]


def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()
def require(ok):
    if not ok: raise ValueError('FEED_RECOMMENDATIONS_EXPORT_REFUSED')

def blob(commit,name):
    require(re.fullmatch('[a-f0-9]{40}',commit) is not None)
    return subprocess.check_output(['git','show',commit+':'+name],cwd=ROOT)

def load(name,raw):
    m=types.ModuleType(name);m.__file__=str(ROOT/'ops/feed-recommendations'/name)
    exec(compile(raw,m.__file__,'exec'),m.__dict__);return m

def assemble(commit,old):
    files={n:blob(commit,'ops/'+n) for n in LIBRARIES}
    files.update({n:blob(commit,'ops/feed-recommendations/'+n) for n in ('derive-runtime.py','switch.py','build-image.py','rollout-database.py','retention.py','install-schema.sql','catalog.sql','schema-catalog.json')})
    D=load('derive-runtime.py',files['derive-runtime.py'])
    require(sha(old['ai-deployment-manifest.json'])==D.PARENT)
    expected=D.derive(old.__getitem__)
    files['deployment-common.py']=old['operations/deployment-common.py']
    packed=blob(commit,'deliverables/feed-recommendations-20261008-v1/feed-recommendations-server-20261008-v1.tar.gz')
    require(sha(packed)=='cb1961ebf9c3a8398e18591f94ea7e63a5872250a2a3eded7567a417e4d8b7e8')
    with tarfile.open(fileobj=io.BytesIO(packed),mode='r:gz') as archive:
        inputs=json.loads(archive.extractfile('context/inputs.json').read())
    require(inputs['sourceCommit']==D.SOURCE and inputs['parentImage']==D.OLD_IMAGE
        and inputs['sourceSha256']=='9308105ef614d3d0247e64a751cc0e4bf681b84bc523ff53a2c1fd0e0c762b62')
    parent_receipt=json.loads(blob(commit,'ops/studio-personal-photo/observed-image-receipt.json'))['result']
    require(parent_receipt['image']==D.OLD_IMAGE)
    receipt=json.loads(blob(commit,'ops/feed-recommendations/observed-image-receipt.json'))['result']
    proof=dict(status='feed-recommendations-image-source-verified',sourceCommit=D.SOURCE,contract='commerce-checkout-v2',
        bootstrap=dict(moduleGraph=True,httpStartup=True,gracefulShutdown=True,profile='isolated-development',externalNetwork=False,database=False,payment=False),
        serverFiles=548,patchedServerFiles=7,schemaInstalled=False,recommendationsEnabled=False,
        featureCommit='93d1177402dfb98ed30a0793001a97b095d7cb92',resolverSourceVerified=True,databaseWrites=0,paymentCalled=False)
    require(receipt==dict(status='feed-recommendations-image-built-not-deployed',image=D.IMAGE,parentImage=D.OLD_IMAGE,
        runtime=dict(directory=D.BEFORE,manifestSha256=D.PARENT,templateSha256=D.OLD_TEMPLATE,verifiedFiles=89),
        proof=proof,imagesBuilt=1,servicesChanged=False,databaseWrites=0,mobileBuilds=0,paymentTested=False))
    # DDL must be derived from the exact feature source in the already built image.
    schema=blob(inputs['featureCommit'],'server/storage/postgres/content-recommendation-schema.ts').decode()
    ddl=re.search(r'export const contentRecommendationSchema = `([\s\S]*?)`;',schema).group(1)
    require('${' not in ddl and files['install-schema.sql'].decode().count(ddl)==1)
    value=dict(files={n:base64.b64encode(b).decode() for n,b in files.items()},
        pins={n:sha(b) for n,b in files.items()},runtimeManifestSha256=sha(expected['ai-deployment-manifest.json']),
        imageInputs=inputs,imageProof=proof,parentProof=parent_receipt['proof'],imageReceipt=receipt)
    raw=canonical(value)
    text=blob(commit,'ops/feed-recommendations/run-template.py').decode()
    for k,v in dict(BUNDLE=base64.b85encode(gzip.compress(raw,mtime=0)).decode(),BUNDLE_SHA=sha(raw),SOURCE_COMMIT=commit).items():
        marker=k+' = None';require(text.count(marker)==1);text=text.replace(marker,k+' = '+repr(v))
    compile(text,'feed-recommendations-server-switch.py','exec')
    return text.encode(),expected,value


def export(commit,old,destination):
    raw,expected,value=assemble(commit,old)
    packed=gzip.compress(raw,mtime=0)
    unit='ido-feed-recommendations-switch-'+commit[:12]
    command=f'''# 上传 feed-recommendations-switch-20261008-v1.py.gz 到 /home/ecs-user/。本段只执行一次。
# 会先关闭入口、加密备份并验证恢复，再安装推荐表及每日清理任务并切换服务。失败尝试恢复旧服务；不自动回退数据库，不构建 APP。
sudo -n python3 -I -B - <<'IDO_FEED_RECOMMENDATIONS_SWITCH'
import gzip,hashlib,json,os,socket,stat,subprocess
from pathlib import Path
if os.geteuid()!=0 or socket.gethostname().split('.')[0]!='ido-staging-app-01':raise SystemExit('STOP: wrong host')
fd=os.open('/home/ecs-user/feed-recommendations-switch-20261008-v1.py.gz',os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
try:
    meta=os.fstat(fd)
    if not stat.S_ISREG(meta.st_mode) or meta.st_nlink!=1 or meta.st_size!={len(packed)}:raise SystemExit('STOP: incomplete upload')
    with os.fdopen(fd,'rb',closefd=False) as stream:packed=stream.read({len(packed)+1})
finally:os.close(fd)
if hashlib.sha256(packed).hexdigest()!='{sha(packed)}':raise SystemExit('STOP: upload changed')
raw=gzip.decompress(packed)
if hashlib.sha256(raw).hexdigest()!='{sha(raw)}':raise SystemExit('STOP: source changed')
compile(raw,'feed-recommendations-server-switch.py','exec')
os.umask(0o077)
private=Path('/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867')
for parent in [Path('/'),Path('/var'),Path('/var/lib'),private]:
    meta=parent.lstat()
    if not stat.S_ISDIR(meta.st_mode) or meta.st_uid!=0 or meta.st_mode&0o022:raise SystemExit('STOP: private directory changed')
folder=private/'{unit}';folder.mkdir(mode=0o700)
for name,data,mode in [('run.py',raw,0o400),('progress.log',b'',0o600)]:
    fd=os.open(folder/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,mode)
    with os.fdopen(fd,'wb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
result=subprocess.run(['/usr/bin/systemd-run','--unit={unit}','--property=Type=exec','--property=Restart=no','--property=UMask=0077',
    '--property=StandardInput=null','--property=StandardOutput=append:'+str(folder/'progress.log'),
    '--property=StandardError=append:'+str(folder/'progress.log'),'/usr/bin/python3','-I','-B','-u',
    str(folder/'run.py'),'switch-feed-recommendations-service'],capture_output=True,timeout=20)
if result.returncode:raise SystemExit('STOP: launch unconfirmed; inspect unit; do not rerun')
print(json.dumps(dict(status='feed-recommendations-switch-background-launched',unit='{unit}',log=str(folder/'progress.log'))))
IDO_FEED_RECOMMENDATIONS_SWITCH
'''
    compile(command.split("<<'IDO_FEED_RECOMMENDATIONS_SWITCH'\n",1)[1].split('\nIDO_FEED_RECOMMENDATIONS_SWITCH',1)[0],'<launcher>','exec')
    progress=f'''sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus
sudo -n tail -n 20 /var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867/{unit}/progress.log
'''
    report=dict(controllerCommit=commit,imageSourceCommit=value['imageInputs']['sourceCommit'],
        archiveSha256=sha(packed),archiveBytes=len(packed),scriptSha256=sha(raw),bundleSha256=sha(canonical(value)),
        runtimeManifestSha256=sha(expected['ai-deployment-manifest.json']),
        runtimeTemplateSha256=sha(expected['runtime/linux-runtime-template.json']),unit=unit,
        servicesChanged=False,remoteExecutionPending=True,mobileBuilds=0,paymentTested=False)
    assets={'feed-recommendations-switch-20261008-v1.py.gz':packed,'03启用推荐服务.txt':command.encode(),
        '04查看推荐启用结果.txt':progress.encode(),'switch-handoff.json':json.dumps(report,indent=2).encode()}
    destination=Path(destination);destination.mkdir(parents=True,exist_ok=True)
    for n,b in assets.items():
        path=destination/n;require(not path.exists() or path.read_bytes()==b);path.write_bytes(b)
    return report


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('commit');p.add_argument('parent_directory');p.add_argument('destination')
    a=p.parse_args();root=Path(a.parent_directory)
    manifest=json.loads((root/'ai-deployment-manifest.json').read_bytes())
    old={n:(root/n).read_bytes() for n in ['ai-deployment-manifest.json',*manifest['files']]}
    print(json.dumps(export(a.commit,old,a.destination)))
