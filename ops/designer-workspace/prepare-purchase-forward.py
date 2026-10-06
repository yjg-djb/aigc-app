"""Export completion-only host changes over the exact deployed timing controller.

No image/runtime rebuild, migration replay, original window/session rewrite or
backup creation. Historical package bytes must match the recorded delivery hash.
"""
import argparse
import ast
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile

ROOT=Path(__file__).resolve().parents[2]
ARCHIVE_SHA='457c12b049b8b72848fed71b8472788a4a695f3077159e6d35c5b2972e369db9'
RUNNER_SHA='5389d2863ac7ea0f29da52dbcbdf2c9504e0c9b1bd2c1eca72d13ecf6e03a7f8'
OVERRIDES=('purchase-completion','purchase-execution','purchase-session','purchase-stop',
           'purchase-stopped-writers','purchase-switch','purchase-completion-window','purchase-forward-retirement')


def require(ok):
    if ok is not True:raise ValueError('PURCHASE_FORWARD_EXPORT_REFUSED')


def sha(raw):return hashlib.sha256(raw).hexdigest()


def values(text):
    return {n.targets[0].id:ast.literal_eval(n.value) for n in ast.parse(text).body
        if isinstance(n,ast.Assign) and len(n.targets)==1 and isinstance(n.targets[0],ast.Name)
        and n.targets[0].id in ('HELPER_SOURCE','NEXT_SOURCE','SOURCES','SOURCE_COMMIT')}


def assemble(commit,archive):
    require(re.fullmatch('[a-f0-9]{40}',commit) is not None and sha(archive)==ARCHIVE_SHA)
    with tarfile.open(fileobj=io.BytesIO(archive),mode='r:gz') as bundle:runner=bundle.extractfile('run.py').read()
    require(sha(runner)==RUNNER_SHA)
    previous=values(values(runner.decode())['HELPER_SOURCE'])['NEXT_SOURCE']
    original=values(previous);require(original['SOURCE_COMMIT']=='445190aa908d152c25d95e5fdf4ed670ad1ce550')
    sources=original['SOURCES'].copy()
    def blob(name):return subprocess.check_output(['git','show',commit+':'+name],cwd=ROOT).decode()
    for name in OVERRIDES:
        path='ops/designer-orders/'+name+'.py';text=blob(path);compile(text,path,'exec')
        sources[path]=dict(source=text,sha256=sha(text.encode()))
    current=previous
    for name,value in (('SOURCE_COMMIT',commit),('SOURCES',sources)):
        old=name+' = '+repr(original[name])
        require(current.count(old)==1);current=current.replace(old,name+' = '+repr(value))
    compile(current,'current-controller','exec')
    controller_sha=sha(json.dumps(sources,sort_keys=True,separators=(',',':')).encode())
    text=blob('ops/designer-orders/purchase-forward-template.py')
    for name,value in dict(SOURCE_COMMIT=commit,PREVIOUS_SOURCE=previous,CURRENT_SOURCE=current,CONTROLLER_SHA=controller_sha).items():
        old=name+' = None';require(text.count(old)==1);text=text.replace(old,name+' = '+repr(value))
    compile(text,'purchase-complete.py','exec')
    return text.encode(),controller_sha


def export(commit,archive,destination):
    raw,controller=assemble(commit,archive)
    packed=gzip.compress(raw,mtime=0);unit='ido-purchase-complete-'+commit[:12]
    command=f'''# 上传 purchase-complete.py.gz 到 /home/ecs-user/，在 ido-staging-app-01 整段执行一次。
# 仅接续已完成的购买安装：保留原记录/备份/数据卷，不重跑迁移，不启动旧版服务。
# 校验已提交安装并建立一次性 30 分钟接续期限；后台释放维护数据库、启动新版、健康/结构检查后开放访问。
# 不构建 APP、不发起支付。断线后只查询进度，不重复本启动命令。
sudo -n python3 -I -B - <<'IDO_PURCHASE_COMPLETE'
import gzip, hashlib, json, os, socket, stat, subprocess
from pathlib import Path
if os.geteuid()!=0 or socket.gethostname().split('.')[0]!='ido-staging-app-01':raise SystemExit('STOP: wrong host')
fd=os.open('/home/ecs-user/purchase-complete.py.gz',os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
try:
    meta=os.fstat(fd)
    if not stat.S_ISREG(meta.st_mode) or meta.st_size!={len(packed)}:raise SystemExit('STOP: incomplete upload')
    with os.fdopen(fd,'rb',closefd=False) as stream:packed=stream.read({len(packed)+1})
finally:os.close(fd)
if hashlib.sha256(packed).hexdigest()!='{sha(packed)}':raise SystemExit('STOP: upload changed')
raw=gzip.decompress(packed)
if hashlib.sha256(raw).hexdigest()!='{sha(raw)}':raise SystemExit('STOP: source changed')
compile(raw,'purchase-complete.py','exec')
os.umask(0o077)
folder=Path('/var/tmp/{unit}');folder.mkdir(mode=0o700)
for name,data,mode in [('run.py',raw,0o400),('progress.log',b'',0o600)]:
    fd=os.open(folder/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,mode)
    with os.fdopen(fd,'wb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
result=subprocess.run(['/usr/bin/systemd-run','--unit={unit}','--property=Type=exec','--property=Restart=no',
    '--property=StandardInput=null','--property=StandardOutput=append:'+str(folder/'progress.log'),
    '--property=StandardError=append:'+str(folder/'progress.log'),'/usr/bin/python3','-I','-B','-u',
    str(folder/'run.py'),'complete-installed-purchase'],capture_output=True,timeout=20)
if result.returncode:raise SystemExit('STOP: launch not confirmed; inspect unit; do not rerun')
print(json.dumps(dict(status='purchase-completion-background-launched',unit='{unit}',
    log=str(folder/'progress.log'),installationRerun=False,mobileBuilds=0,paymentTested=False)),flush=True)
IDO_PURCHASE_COMPLETE

# 以下只查询进度，可以重复执行。
sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus
sudo -n tail -n 30 /var/tmp/{unit}/progress.log
'''
    compile(command.split("<<'IDO_PURCHASE_COMPLETE'\n",1)[1].split('\nIDO_PURCHASE_COMPLETE',1)[0],'<launcher>','exec')
    report=dict(sourceCommit=commit,originalControllerCommit='445190aa908d152c25d95e5fdf4ed670ad1ce550',
        archiveSha256=sha(packed),archiveBytes=len(packed),scriptSha256=sha(raw),controllerSha256=controller,
        unit=unit,serverExecuted=False,installationRerun=False,mobileBuilds=0,imagesBuilt=0,paymentTested=False)
    folder=Path(destination);folder.mkdir(parents=True,exist_ok=True)
    for name,data in {'purchase-complete.py.gz':packed,'后台接续购买服务.txt':command.encode(),
        '查看接续进度.txt':('\n'.join(command.splitlines()[-2:])+'\n').encode(),
        'handoff.json':(json.dumps(report,indent=2)+'\n').encode()}.items():
        path=folder/name;require(not path.exists() or path.read_bytes()==data);path.write_bytes(data)
    return report


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('commit');p.add_argument('archive');p.add_argument('destination')
    a=p.parse_args();print(json.dumps(export(a.commit,Path(a.archive).read_bytes(),a.destination)))
