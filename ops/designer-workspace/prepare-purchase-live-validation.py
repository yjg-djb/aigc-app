"""Export only committed continuation/validation code; no runtime or image build."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import re
import subprocess
import types

ROOT = Path(__file__).resolve().parents[2]


def require(ok):
    if ok is not True:raise ValueError('PURCHASE_VALIDATION_EXPORT_REFUSED')


def sha(raw):return hashlib.sha256(raw).hexdigest()


def blob(commit, name):
    require(re.fullmatch('[a-f0-9]{40}',commit) is not None)
    return subprocess.check_output(['git','show',commit+':'+name],cwd=ROOT).decode()


def assemble(commit):
    patches={n:blob(commit,'ops/designer-orders/'+n) for n in ('purchase-switch.py','purchase-phase-boundary.py')}
    pins={n:sha(v.encode()) for n,v in patches.items()}
    text=blob(commit,'ops/designer-orders/purchase-live-validation.py')
    for key,value in dict(SOURCE_COMMIT=commit,PATCHES=patches,PATCH_SHA=pins).items():
        marker=key+' = None';require(text.count(marker)==1)
        text=text.replace(marker,key+' = '+repr(value))
    compile(text,'purchase-live-validation.py','exec')
    runner=types.ModuleType('validation_package');runner.__file__='purchase-live-validation.py'
    exec(compile(text,runner.__file__,'exec'),runner.__dict__)
    require(runner.PATCHES==patches and runner.PATCH_SHA==pins and all(len(v)==64 for v in runner.PRIOR_SHA.values()))
    return text.encode(),runner


def export(commit,destination):
    raw,r=assemble(commit);packed=gzip.compress(raw,mtime=0)
    unit='ido-purchase-live-validation-'+commit[:12]
    command=f'''# 上传 purchase-live-validation.py.gz 到 /home/ecs-user/；保留原文件。
# 在 ido-staging-app-01 整段执行一次。仅接受 revision 3235 及其完整状态摘要。
# 复用现有镜像/运行目录；保留旧记录/备份/数据卷；独立 30 分钟期限，最多启动一次。
# 校验健康和购买结构后开放访问；不重跑迁移、不改旧期限、不构建 APP、不发起支付。
sudo -n python3 -I -B - <<'IDO_PURCHASE_LIVE_VALIDATION'
import gzip, hashlib, json, os, socket, stat, subprocess
from pathlib import Path
if os.geteuid()!=0 or socket.gethostname().split('.')[0]!='ido-staging-app-01':raise SystemExit('STOP: wrong host')
fd=os.open('/home/ecs-user/purchase-live-validation.py.gz',os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
try:
    meta=os.fstat(fd)
    if not stat.S_ISREG(meta.st_mode) or meta.st_size!={len(packed)}:raise SystemExit('STOP: incomplete upload')
    with os.fdopen(fd,'rb',closefd=False) as stream:packed=stream.read({len(packed)+1})
finally:os.close(fd)
if hashlib.sha256(packed).hexdigest()!='{sha(packed)}':raise SystemExit('STOP: upload changed')
raw=gzip.decompress(packed)
if hashlib.sha256(raw).hexdigest()!='{sha(raw)}':raise SystemExit('STOP: source changed')
compile(raw,'purchase-live-validation.py','exec')
os.umask(0o077)
folder=Path('/var/tmp/{unit}');folder.mkdir(mode=0o700)
for name,data,mode in [('run.py',raw,0o400),('progress.log',b'',0o600)]:
    fd=os.open(folder/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,mode)
    with os.fdopen(fd,'wb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
result=subprocess.run(['/usr/bin/systemd-run','--unit={unit}','--property=Type=exec','--property=Restart=no',
    '--property=StandardInput=null','--property=StandardOutput=append:'+str(folder/'progress.log'),
    '--property=StandardError=append:'+str(folder/'progress.log'),'/usr/bin/python3','-I','-B','-u',
    str(folder/'run.py'),'validate-installed-purchase'],capture_output=True,timeout=20)
if result.returncode:raise SystemExit('STOP: launch not confirmed; inspect unit; do not rerun')
print(json.dumps(dict(status='purchase-validation-background-launched',unit='{unit}',
    log=str(folder/'progress.log'),installationRerun=False,runtimeSelectionRerun=False,mobileBuilds=0,paymentTested=False)),flush=True)
IDO_PURCHASE_LIVE_VALIDATION

# 以下只读查看，可重复执行。不要重复启动命令。
sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus
sudo -n tail -n 40 /var/tmp/{unit}/progress.log
'''
    compile(command.split("<<'IDO_PURCHASE_LIVE_VALIDATION'\n",1)[1].split('\nIDO_PURCHASE_LIVE_VALIDATION',1)[0],'<launcher>','exec')
    report=dict(sourceCommit=commit,scriptSha256=sha(raw),archiveSha256=sha(packed),archiveBytes=len(packed),
        validationSources=r.PATCH_SHA,observedStateRevision=3235,observedStateSha256=r.STATE_SHA,
        priorRepairRecords=r.PRIOR_SHA,priorRepairRunnerSha256=r.EDGE_SHA,runtimeTemplateSha256=r.TEMPLATE_SHA,
        unit=unit,serverExecuted=False,installationRerun=False,runtimeSelectionRerun=False,
        imagesBuilt=0,mobileBuilds=0,paymentTested=False)
    assets={'purchase-live-validation.py.gz':packed,'执行校验修复接续.txt':command.encode(),
        '查看接续进度.txt':('\n'.join(command.splitlines()[-2:])+'\n').encode(),
        'handoff.json':(json.dumps(report,ensure_ascii=False,indent=2)+'\n').encode()}
    out=Path(destination);out.mkdir(parents=True,exist_ok=True)
    for n,b in assets.items():
        p=out/n;require(not p.exists() or p.read_bytes()==b);p.write_bytes(b)
    return report


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('commit');p.add_argument('destination');a=p.parse_args()
    print(json.dumps(export(a.commit,a.destination),indent=2))
