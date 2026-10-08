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
    'designer-orders/maintenance-state-transition.py',
    *['mobile-candidate/session-review-'+name+'.py' for name in
      ('unit-switch','runtime-binding','transition-worker','transition-channel','host','health','proof-window','database')]]


def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()
def require(ok):
    if not ok: raise ValueError('PHOTO_COMPAT_EXPORT_REFUSED')

def blob(commit,name):
    require(re.fullmatch('[a-f0-9]{40}',commit) is not None)
    return subprocess.check_output(['git','show',commit+':'+name],cwd=ROOT)

def load(name,raw):
    m=types.ModuleType(name);m.__file__=str(ROOT/'ops/studio-personal-photo'/name)
    exec(compile(raw,m.__file__,'exec'),m.__dict__);return m

def assemble(commit,old):
    files={n:blob(commit,'ops/'+n) for n in LIBRARIES}
    files.update({n:blob(commit,'ops/studio-personal-photo/'+n) for n in ('derive-runtime.py','switch.py','build-image.py')})
    D=load('derive-runtime.py',files['derive-runtime.py'])
    require(sha(old['ai-deployment-manifest.json'])==D.PARENT)
    expected=D.derive(old.__getitem__)
    files['deployment-common.py']=old['operations/deployment-common.py']
    packed=blob(commit,'deliverables/studio-personal-photo-20261008-v1/studio-personal-photo-server-20261008-v1.tar.gz')
    require(sha(packed)=='99a7af982df24895669a4b7cda0b617ef988312d90eb2e873c08e0506ea13a38')
    with tarfile.open(fileobj=io.BytesIO(packed),mode='r:gz') as archive:
        inputs=json.loads(archive.extractfile('context/inputs.json').read())
    require(inputs['sourceCommit']==D.SOURCE and inputs['parentImage']==D.OLD_IMAGE
        and inputs['sourceSha256']=='4cabf2f06047fad51c6d9e0a9044cb2a96126ac22600a493cd29ec1d5b0709ba')
    prior_packed=blob(commit,'deliverables/publication-materials-20261008-v1/publication-materials-switch-20261008-v1.py.gz')
    require(sha(prior_packed)=='8fed8c831fd536fda530ae07852335a5c971091d307dae96fc0fa841a5d56463')
    literals={n.targets[0].id:ast.literal_eval(n.value) for n in ast.parse(gzip.decompress(prior_packed)).body
        if isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name) and n.targets[0].id in ('BUNDLE','BUNDLE_SHA')}
    prior_raw=gzip.decompress(base64.b85decode(literals['BUNDLE']));require(sha(prior_raw)==literals['BUNDLE_SHA'])
    prior=json.loads(prior_raw)
    require(prior['imageInputs']['sourceCommit']=='7f751dc3d6814ea4025114981e0b8dea9e6a800c')
    proof=dict(status='photo-compat-image-source-verified',sourceCommit=D.SOURCE,contract='commerce-checkout-v2',
        bootstrap=dict(moduleGraph=True,httpStartup=True,gracefulShutdown=True,profile='isolated-development',externalNetwork=False,database=False,payment=False),
        serverFiles=545,patchedServerFiles=1,schemaChanges=0,resolverSourceVerified=True,databaseWrites=0,paymentCalled=False)
    receipt=json.loads(blob(commit,'ops/studio-personal-photo/observed-image-receipt.json'))['result']
    require(receipt==dict(status='photo-compat-image-built-not-deployed',image=D.IMAGE,parentImage=D.OLD_IMAGE,
        runtime=dict(directory=D.BEFORE,manifestSha256=D.PARENT,templateSha256=D.OLD_TEMPLATE,verifiedFiles=89),
        proof=proof,imagesBuilt=1,servicesChanged=False,databaseWrites=0,mobileBuilds=0,paymentTested=False))
    value=dict(files={n:base64.b64encode(b).decode() for n,b in files.items()},
        pins={n:sha(b) for n,b in files.items()},runtimeManifestSha256=sha(expected['ai-deployment-manifest.json']),
        imageInputs=inputs,imageProof=proof,parentProof=prior['imageProof'],imageReceipt=receipt)
    raw=canonical(value)
    text=blob(commit,'ops/studio-personal-photo/run-template.py').decode()
    for k,v in dict(BUNDLE=base64.b85encode(gzip.compress(raw,mtime=0)).decode(),BUNDLE_SHA=sha(raw),SOURCE_COMMIT=commit).items():
        marker=k+' = None';require(text.count(marker)==1);text=text.replace(marker,k+' = '+repr(v))
    compile(text,'photo-compat-server-switch.py','exec')
    return text.encode(),expected,value


def export(commit,old,destination):
    raw,expected,value=assemble(commit,old)
    packed=gzip.compress(raw,mtime=0)
    unit='ido-photo-compat-switch-'+commit[:12]
    command=f'''# 上传 studio-personal-photo-switch-20261008-v2.py.gz 到 /home/ecs-user/。本段只执行一次。
# 会短暂停止并启动应用服务；校验失败时尝试恢复原版本。保留数据，不发起支付、不构建 APP。
sudo -n python3 -I -B - <<'IDO_PHOTO_COMPAT_SWITCH'
import gzip,hashlib,json,os,socket,stat,subprocess
from pathlib import Path
if os.geteuid()!=0 or socket.gethostname().split('.')[0]!='ido-staging-app-01':raise SystemExit('STOP: wrong host')
fd=os.open('/home/ecs-user/studio-personal-photo-switch-20261008-v2.py.gz',os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
try:
    meta=os.fstat(fd)
    if not stat.S_ISREG(meta.st_mode) or meta.st_size!={len(packed)}:raise SystemExit('STOP: incomplete upload')
    with os.fdopen(fd,'rb',closefd=False) as stream:packed=stream.read({len(packed)+1})
finally:os.close(fd)
if hashlib.sha256(packed).hexdigest()!='{sha(packed)}':raise SystemExit('STOP: upload changed')
raw=gzip.decompress(packed)
if hashlib.sha256(raw).hexdigest()!='{sha(raw)}':raise SystemExit('STOP: source changed')
compile(raw,'photo-compat-server-switch.py','exec')
os.umask(0o077)
folder=Path('/var/tmp/{unit}');folder.mkdir(mode=0o700)
for name,data,mode in [('run.py',raw,0o400),('progress.log',b'',0o600)]:
    fd=os.open(folder/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,mode)
    with os.fdopen(fd,'wb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
result=subprocess.run(['/usr/bin/systemd-run','--unit={unit}','--property=Type=exec','--property=Restart=no',
    '--property=StandardInput=null','--property=StandardOutput=append:'+str(folder/'progress.log'),
    '--property=StandardError=append:'+str(folder/'progress.log'),'/usr/bin/python3','-I','-B','-u',
    str(folder/'run.py'),'switch-photo-compat-service'],capture_output=True,timeout=20)
if result.returncode:raise SystemExit('STOP: launch unconfirmed; inspect unit; do not rerun')
print(json.dumps(dict(status='photo-compat-switch-background-launched',unit='{unit}',log=str(folder/'progress.log'))))
IDO_PHOTO_COMPAT_SWITCH
'''
    compile(command.split("<<'IDO_PHOTO_COMPAT_SWITCH'\n",1)[1].split('\nIDO_PHOTO_COMPAT_SWITCH',1)[0],'<launcher>','exec')
    progress=f'''sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus
sudo -n tail -n 15 /var/tmp/{unit}/progress.log
'''
    report=dict(controllerCommit=commit,imageSourceCommit=value['imageInputs']['sourceCommit'],
        archiveSha256=sha(packed),archiveBytes=len(packed),scriptSha256=sha(raw),bundleSha256=sha(canonical(value)),
        runtimeManifestSha256=sha(expected['ai-deployment-manifest.json']),
        runtimeTemplateSha256=sha(expected['runtime/linux-runtime-template.json']),unit=unit,
        servicesChanged=False,remoteExecutionPending=True,mobileBuilds=0,paymentTested=False)
    assets={'studio-personal-photo-switch-20261008-v2.py.gz':packed,'05修复后切换本人照片兼容服务.txt':command.encode(),
        '06查看修复后切换结果.txt':progress.encode(),'switch-handoff-v2.json':json.dumps(report,indent=2).encode()}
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
