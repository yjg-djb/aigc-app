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
HISTORICAL_SHA = '456b4b526b25da552190a33b81365118ce2add040b706280061146ee63989ee9'
LIBRARIES = ['management/switch-management-login-runtime.py', 'designer-workspace/rollout-switch.py',
    'designer-orders/maintenance-state-transition.py',
    *['mobile-candidate/session-review-'+name+'.py' for name in
      ('unit-switch','runtime-binding','transition-worker','transition-channel','host','health','proof-window','database')]]


def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()
def require(ok):
    if not ok: raise ValueError('CHECKOUT_EXPORT_REFUSED')

def blob(commit,name):
    require(re.fullmatch('[a-f0-9]{40}',commit) is not None)
    return subprocess.check_output(['git','show',commit+':'+name],cwd=ROOT)

def load(name,raw):
    m=types.ModuleType(name);m.__file__=str(ROOT/'ops/checkout-direct'/name)
    exec(compile(raw,m.__file__,'exec'),m.__dict__);return m

def historical(packed):
    require(sha(packed)==HISTORICAL_SHA)
    text=gzip.decompress(packed).decode()
    literals={n.targets[0].id:ast.literal_eval(n.value) for n in ast.parse(text).body
        if isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name)
        and n.targets[0].id in ('PAYLOAD','PAYLOAD_SHA')}
    raw=gzip.decompress(base64.b85decode(literals['PAYLOAD']))
    require(sha(raw)==literals['PAYLOAD_SHA'])
    return {n:base64.b64decode(b,validate=True) for n,b in json.loads(raw).items()}


def assemble(commit,old):
    files={n:blob(commit,'ops/'+n) for n in LIBRARIES}
    files.update({n:blob(commit,'ops/checkout-direct/'+n) for n in ('derive-runtime.py','switch.py','build-image.py')})
    D=load('derive-runtime.py',files['derive-runtime.py'])
    require(sha(old['ai-deployment-manifest.json'])==D.PARENT)
    expected=D.derive(old.__getitem__)
    files['deployment-common.py']=old['operations/deployment-common.py']
    packed=blob(commit,'deliverables/checkout-direct-20261007-v2/checkout-server-fix-v2.tar.gz')
    require(sha(packed)=='e192a12c7147639c8ad2a0cc5f3be0be62175020285a66883e555d464e1ce957')
    with tarfile.open(fileobj=io.BytesIO(packed),mode='r:gz') as archive:
        inputs=json.loads(archive.extractfile('context/inputs.json').read())
    require(inputs['sourceCommit'] == D.SOURCE and inputs['parentImage'] == D.OLD_IMAGE)
    value=dict(files={n:base64.b64encode(b).decode() for n,b in files.items()},
        pins={n:sha(b) for n,b in files.items()},runtimeManifestSha256=sha(expected['ai-deployment-manifest.json']),
        imageInputs=inputs,
        imageProof=dict(status='checkout-image-source-verified',sourceCommit=D.SOURCE,contract='commerce-checkout-v2',
            bootstrap=dict(moduleGraph=True,httpStartup=True,gracefulShutdown=True,profile='isolated-development',externalNetwork=False,database=False,payment=False),
            purchaseManifestSha256=inputs['purchaseManifestSha256'],serverFiles=536,patchedServerFiles=3,databaseWrites=0,paymentCalled=False),
        parentProof=dict(status='purchase-image-source-verified',roles=['api','purchase-maintenance'],
            serverFiles=536,maintenanceFiles=12,manifestSha256='348f97e6301d686511abb7f90cae0ccaf59ade13a88c92c5678712b3da9345b0',
            sourceManifestSha256=None,databaseWrites=0,servicesStarted=0,imagesBuilt=0,mobileBuilds=0))
    timing = load('timing', blob(commit, 'ops/designer-workspace/prepare-purchase-timing-update.py'))
    prior = json.loads(timing.receipt())
    require(prior['image'] == D.OLD_IMAGE)
    value['parentProof'] = prior['proof']
    raw=canonical(value)
    text=blob(commit,'ops/checkout-direct/run-template.py').decode()
    for k,v in dict(BUNDLE=base64.b85encode(gzip.compress(raw,mtime=0)).decode(),BUNDLE_SHA=sha(raw),SOURCE_COMMIT=commit).items():
        marker=k+' = None';require(text.count(marker)==1);text=text.replace(marker,k+' = '+repr(v))
    compile(text,'checkout-server-switch.py','exec')
    return text.encode(),expected,value


def export(commit,old,destination):
    raw,expected,value=assemble(commit,old)
    packed=gzip.compress(raw,mtime=0)
    unit='ido-checkout-switch-'+commit[:12]
    command=f'''# 上传 checkout-server-switch-v2.py.gz 到 /home/ecs-user/。本段只执行一次。
# 会短暂停止并启动应用服务；校验失败时尝试恢复原版本。保留数据，不发起支付。
sudo -n python3 -I -B - <<'IDO_CHECKOUT_SWITCH'
import gzip,hashlib,json,os,socket,stat,subprocess
from pathlib import Path
if os.geteuid()!=0 or socket.gethostname().split('.')[0]!='ido-staging-app-01':raise SystemExit('STOP: wrong host')
fd=os.open('/home/ecs-user/checkout-server-switch-v2.py.gz',os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
try:
    meta=os.fstat(fd)
    if not stat.S_ISREG(meta.st_mode) or meta.st_size!={len(packed)}:raise SystemExit('STOP: incomplete upload')
    with os.fdopen(fd,'rb',closefd=False) as stream:packed=stream.read({len(packed)+1})
finally:os.close(fd)
if hashlib.sha256(packed).hexdigest()!='{sha(packed)}':raise SystemExit('STOP: upload changed')
raw=gzip.decompress(packed)
if hashlib.sha256(raw).hexdigest()!='{sha(raw)}':raise SystemExit('STOP: source changed')
compile(raw,'checkout-server-switch.py','exec')
os.umask(0o077)
folder=Path('/var/tmp/{unit}');folder.mkdir(mode=0o700)
for name,data,mode in [('run.py',raw,0o400),('progress.log',b'',0o600)]:
    fd=os.open(folder/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,mode)
    with os.fdopen(fd,'wb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
result=subprocess.run(['/usr/bin/systemd-run','--unit={unit}','--property=Type=exec','--property=Restart=no',
    '--property=StandardInput=null','--property=StandardOutput=append:'+str(folder/'progress.log'),
    '--property=StandardError=append:'+str(folder/'progress.log'),'/usr/bin/python3','-I','-B','-u',
    str(folder/'run.py'),'switch-checkout-service'],capture_output=True,timeout=20)
if result.returncode:raise SystemExit('STOP: launch unconfirmed; inspect unit; do not rerun')
print(json.dumps(dict(status='checkout-switch-background-launched',unit='{unit}',log=str(folder/'progress.log'))))
IDO_CHECKOUT_SWITCH
'''
    compile(command.split("<<'IDO_CHECKOUT_SWITCH'\n",1)[1].split('\nIDO_CHECKOUT_SWITCH',1)[0],'<launcher>','exec')
    progress=f'''sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus
sudo -n tail -n 15 /var/tmp/{unit}/progress.log
'''
    report=dict(controllerCommit=commit,imageSourceCommit=value['imageInputs']['sourceCommit'],
        archiveSha256=sha(packed),archiveBytes=len(packed),scriptSha256=sha(raw),bundleSha256=sha(canonical(value)),
        runtimeManifestSha256=sha(expected['ai-deployment-manifest.json']),
        runtimeTemplateSha256=sha(expected['runtime/linux-runtime-template.json']),unit=unit,
        servicesChanged=False,remoteExecutionPending=True,mobileBuilds=0,paymentTested=False)
    assets={'checkout-server-switch-v2.py.gz':packed,'10-切换服务器修正版.txt':command.encode(),
        '11-查看修正版切换结果.txt':progress.encode(),'switch-handoff.json':json.dumps(report,indent=2).encode()}
    destination=Path(destination);destination.mkdir(parents=True,exist_ok=True)
    for n,b in assets.items():
        path=destination/n;require(not path.exists() or path.read_bytes()==b);path.write_bytes(b)
    return report


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('commit');p.add_argument('historical_archive');p.add_argument('destination')
    a=p.parse_args();print(json.dumps(export(a.commit,historical(Path(a.historical_archive).read_bytes()),a.destination)))
