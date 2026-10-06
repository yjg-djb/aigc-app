"""Export one committed background purchase update after verified recovery."""
import argparse
import gzip
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import subprocess

ROOT=Path(__file__).resolve().parents[2]
RETURN_COMMIT='76fe8f35fe2ec8629b4fdf989dc6f3ae553ced53'
RETURN_SHA='16e868bf2f9a8cff55a740d76ddcf7ad30c0a6f0d99eff7a06f91ecc195cb434'


def assemble(commit):
    if re.fullmatch('[a-f0-9]{40}',commit) is None:raise ValueError('COMMIT_REQUIRED')
    def blob(revision,name):return subprocess.check_output(['git','show',revision+':'+name],cwd=ROOT).decode()
    returned=blob(RETURN_COMMIT,'ops/designer-orders/purchase-return-unstarted-template.py')
    for name,value in dict(RECOVERY=blob(RETURN_COMMIT,'ops/designer-orders/purchase-return-unstarted.py'),
                           SOURCE_COMMIT=RETURN_COMMIT).items():
        marker=name+' = None';assert returned.count(marker)==1
        returned=returned.replace(marker,name+' = '+repr(value))
    if hashlib.sha256(returned.encode()).hexdigest()!=RETURN_SHA:raise ValueError('ORIGINAL_RETURN_CHANGED')
    path=ROOT/'ops/designer-workspace/prepare-purchase-execution.py'
    exporter=importlib.util.module_from_spec(importlib.util.spec_from_file_location('purchase_export',path))
    exec(compile(blob(commit,path.relative_to(ROOT).as_posix()),str(path),'exec'),exporter.__dict__)
    next_source,_=exporter.assemble(commit)
    source=blob(commit,'ops/designer-orders/purchase-next-template.py')
    values=dict(SOURCE_COMMIT=commit,RETURN_SOURCE=returned,NEXT_SOURCE=next_source.decode(),
        ARCHIVE_SOURCE=blob(commit,'ops/designer-orders/purchase-archive-returned.py'),
        UNSTARTED_ARCHIVE_SOURCE=blob(commit,'ops/designer-orders/purchase-archive-unstarted.py'))
    for name,value in values.items():
        marker='\n'+name+' = None\n';assert source.count(marker)==1
        source=source.replace(marker,'\n'+name+' = '+repr(value)+'\n')
    compile(source,'purchase-next.py','exec');return source.encode()


def export(commit,directory):
    raw=assemble(commit);packed=gzip.compress(raw,compresslevel=9,mtime=0)
    digest=hashlib.sha256(raw).hexdigest();packed_sha=hashlib.sha256(packed).hexdigest()
    prefix=commit[:12]
    command=f'''# 上传 purchase-next.py.gz 到 /home/ecs-user/，保留已有 purchase-retry.py.gz。
# 在 ido-staging-app-01 整段执行。后台更新会短暂关闭 APP 访问。
# 先归档已恢复的旧记录，再备份、安装购买扩展、切换并检查服务。
# 安装未开始且符合恢复条件时会尝试恢复原服务；已派发安装时保留现场，不盲目回退。
# 不改 APP 布局、不构建安装包、不发起支付、不调整商家价格。
sudo -n python3 -I -B - <<'IDO_PURCHASE_NEXT_BACKGROUND'
import gzip, hashlib, json, os, socket, stat, subprocess
from pathlib import Path
if os.geteuid()!=0 or socket.gethostname().split('.')[0]!='ido-staging-app-01':
    raise SystemExit('STOP: wrong host')
path=Path('/home/ecs-user/purchase-next.py.gz')
fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
try:
    info=os.fstat(fd)
    if not stat.S_ISREG(info.st_mode) or info.st_size!={len(packed)}:raise SystemExit('STOP: upload incomplete')
    with os.fdopen(fd,'rb',closefd=False) as stream:packed=stream.read({len(packed)+1})
finally:os.close(fd)
if hashlib.sha256(packed).hexdigest()!='{packed_sha}':raise SystemExit('STOP: upload changed')
raw=gzip.decompress(packed)
if hashlib.sha256(raw).hexdigest()!='{digest}':raise SystemExit('STOP: source changed')
compile(raw,'purchase-next.py','exec')
directory=Path('/var/tmp/ido-purchase-next-{prefix}')
os.umask(0o077)
directory.mkdir(mode=0o700)
def save(name,data,mode):
    fd=os.open(directory/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,mode)
    with os.fdopen(fd,'wb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
save('purchase-next.py',raw,0o400)
save('progress.log',b'',0o600)
unit='ido-purchase-next-{prefix}'
result=subprocess.run(['/usr/bin/systemd-run','--unit='+unit,'--property=Type=exec',
    '--property=Restart=no','--property=StandardInput=null',
    '--property=StandardOutput=append:'+str(directory/'progress.log'),
    '--property=StandardError=append:'+str(directory/'progress.log'),
    '/usr/bin/python3','-I','-B','-u',str(directory/'purchase-next.py'),'update-after-unstarted-return'],
    capture_output=True,text=True,timeout=20)
if result.returncode:raise SystemExit('STOP: launch not confirmed; inspect unit; do not rerun')
print(json.dumps(dict(status='purchase-next-background-launched',unit=unit,
    log=str(directory/'progress.log'),mobileBuilds=0,paymentTested=False)),flush=True)
IDO_PURCHASE_NEXT_BACKGROUND

# 下面两条只查看进度，可以重复运行。不要重复运行上面的整段启动命令。
sudo -n systemctl show ido-purchase-next-{prefix}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus
sudo -n tail -n 60 /var/tmp/ido-purchase-next-{prefix}/progress.log
'''
    compile(command.split("<<'IDO_PURCHASE_NEXT_BACKGROUND'\n",1)[1].split('\nIDO_PURCHASE_NEXT_BACKGROUND',1)[0],'<launcher>','exec')
    view='\n'.join(command.splitlines()[-2:])+'\n'
    report=dict(sourceCommit=commit,sourceSha256=digest,compressedSha256=packed_sha,bytes=len(raw),
                compressedBytes=len(packed),originalReturnSha256=RETURN_SHA,serverExecuted=False,mobileBuilds=0,imagesBuilt=0)
    folder=Path(directory);folder.mkdir(parents=True,exist_ok=True)
    for name,data in {'purchase-next.py.gz':packed,'后台执行购买更新.txt':command.encode(),
        '查看更新进度.txt':view.encode(),'handoff.json':json.dumps(report,indent=2).encode()}.items():
        path=folder/name
        if path.exists() and path.read_bytes()!=data:raise ValueError('EXPORT_ALREADY_EXISTS')
        path.write_bytes(data)
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('commit');parser.add_argument('directory')
    args=parser.parse_args();print(json.dumps(export(args.commit,args.directory)))
