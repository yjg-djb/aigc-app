"""Export a committed, fixed-incident original-service recovery handoff."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[2]


def assemble(commit):
    if re.fullmatch('[a-f0-9]{40}', commit) is None: raise ValueError('COMMIT_REQUIRED')
    def blob(name): return subprocess.check_output(['git','show',commit+':'+name],cwd=ROOT).decode()
    source = blob('ops/designer-orders/purchase-return-source-template.py')
    for name, value in dict(RECOVERY=blob('ops/designer-orders/purchase-return-source.py'), SOURCE_COMMIT=commit).items():
        marker='\n'+name+' = None\n'
        if source.count(marker)!=1:raise ValueError('TEMPLATE_CHANGED')
        source=source.replace(marker,'\n'+name+' = '+repr(value)+'\n')
    compile(source,'purchase-source-return.py','exec')
    return source.encode()


def export(commit, destination):
    raw=assemble(commit); packed=gzip.compress(raw,compresslevel=9,mtime=0)
    sha=hashlib.sha256(raw).hexdigest(); packed_sha=hashlib.sha256(packed).hexdigest()
    unit='ido-purchase-source-return-'+commit[:12]
    command=f'''# 上传 purchase-source-return.py.gz 到 /home/ecs-user/，保留已有 purchase-next.py.gz 和 purchase-retry.py.gz。
# 在 ido-staging-app-01 执行。只处理本次已退出的失败安装，不重新安装。
# 如原后台任务仍在运行，核对进程后请求温和退出；不会强制杀进程。
# 持原维护锁，只读确认数据库仍为原状后恢复原服务。保留备份、记录和数据卷。
# 不改 APP UI、不构建安装包、不发起支付。
sudo -n python3 -I -B - <<'IDO_PURCHASE_SOURCE_RETURN'
import gzip, hashlib, json, os, socket, stat, subprocess
from pathlib import Path
if os.geteuid()!=0 or socket.gethostname().split('.')[0]!='ido-staging-app-01':raise SystemExit('STOP: wrong host')
fd=os.open('/home/ecs-user/purchase-source-return.py.gz',os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
try:
    info=os.fstat(fd)
    if not stat.S_ISREG(info.st_mode) or info.st_size!={len(packed)}:raise SystemExit('STOP: upload incomplete')
    with os.fdopen(fd,'rb',closefd=False) as stream:packed=stream.read({len(packed)+1})
finally:os.close(fd)
if hashlib.sha256(packed).hexdigest()!='{packed_sha}':raise SystemExit('STOP: upload changed')
raw=gzip.decompress(packed)
if hashlib.sha256(raw).hexdigest()!='{sha}':raise SystemExit('STOP: source changed')
compile(raw,'purchase-source-return.py','exec')
os.umask(0o077)
directory=Path('/var/tmp/{unit}')
directory.mkdir(mode=0o700)
for name,data,mode in [('run.py',raw,0o400),('progress.log',b'',0o600)]:
    fd=os.open(directory/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,mode)
    with os.fdopen(fd,'wb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
result=subprocess.run(['/usr/bin/systemd-run','--unit={unit}','--property=Type=exec',
    '--property=Restart=no','--property=StandardInput=null',
    '--property=StandardOutput=append:'+str(directory/'progress.log'),
    '--property=StandardError=append:'+str(directory/'progress.log'),
    '/usr/bin/python3','-I','-B','-u',str(directory/'run.py'),'return-verified-source'],capture_output=True,timeout=20)
if result.returncode:raise SystemExit('STOP: launch not confirmed; inspect unit; do not rerun')
print(json.dumps(dict(status='purchase-source-return-background-launched',unit='{unit}',
    log=str(directory/'progress.log'),mobileBuilds=0,paymentTested=False)),flush=True)
IDO_PURCHASE_SOURCE_RETURN

# 下面两条只看进度，可以重复执行。不要重复运行上面的启动命令。
sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus
sudo -n tail -n 40 /var/tmp/{unit}/progress.log
'''
    compile(command.split("<<'IDO_PURCHASE_SOURCE_RETURN'\n",1)[1].split('\nIDO_PURCHASE_SOURCE_RETURN',1)[0],'<launcher>','exec')
    report=dict(sourceCommit=commit,sourceSha256=sha,compressedSha256=packed_sha,
        bytes=len(raw),compressedBytes=len(packed),unit=unit,serverExecuted=False,mobileBuilds=0,imagesBuilt=0)
    folder=Path(destination);folder.mkdir(parents=True,exist_ok=True)
    for name,data in {'purchase-source-return.py.gz':packed,'恢复原服务-后台执行.txt':command.encode(),
        '查看恢复进度.txt':('\n'.join(command.splitlines()[-2:])+'\n').encode(),
        'handoff.json':json.dumps(report,indent=2).encode()}.items():
        path=folder/name
        if path.exists() and path.read_bytes()!=data:raise ValueError('EXPORT_ALREADY_EXISTS')
        path.write_bytes(data)
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('commit');parser.add_argument('destination')
    args=parser.parse_args();print(json.dumps(export(args.commit,args.destination)))
