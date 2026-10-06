"""Export committed recovery as a pasteable one-time detached systemd job."""
import argparse
import base64
import gzip
import hashlib
import json
from pathlib import Path
import re
import subprocess
import textwrap

ROOT = Path(__file__).resolve().parents[2]


def export(commit, directory):
    if not re.fullmatch('[a-f0-9]{40}', commit): raise ValueError('COMMIT_REQUIRED')
    def blob(name): return subprocess.check_output(['git', 'show', commit+':'+name], cwd=ROOT).decode()
    source = blob('ops/designer-orders/purchase-return-unstarted-template.py')
    recovery = blob('ops/designer-orders/purchase-return-unstarted.py')
    for key, value in dict(RECOVERY=recovery, SOURCE_COMMIT=commit).items():
        marker=key+' = None'; assert source.count(marker)==1
        source=source.replace(marker,key+' = '+repr(value))
    compile(source,'return-unstarted.py','exec')
    raw=source.encode(); digest=hashlib.sha256(raw).hexdigest()
    payload='\n'.join(textwrap.wrap(base64.b64encode(gzip.compress(raw,mtime=0)).decode(),100))
    command='''# 在 ido-staging-app-01 整段执行。无需上传文件。
# 仅恢复原服务，保留备份和数据卷，不安装购买扩展、不构建 APP。
# 后台运行；显示 launched 后用最后两条命令查看进度，不要重复启动。
sudo -n python3 -I -B - <<'IDO_RETURN_UNSTARTED_BACKGROUND'
import base64, gzip, hashlib, json, os, socket, subprocess
from pathlib import Path
if os.geteuid()!=0 or socket.gethostname().split('.')[0]!='ido-staging-app-01':
    raise SystemExit('STOP: wrong host')
raw=gzip.decompress(base64.b64decode("""PAYLOAD"""))
if hashlib.sha256(raw).hexdigest()!='DIGEST': raise SystemExit('STOP: recovery source changed')
compile(raw,'return-unstarted.py','exec')
directory=Path('/var/tmp/ido-purchase-return-unstarted-PREFIX')
os.umask(0o077)
directory.mkdir(mode=0o700)
def save(name,data,mode):
    fd=os.open(directory/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,mode)
    with os.fdopen(fd,'wb') as stream: stream.write(data); stream.flush(); os.fsync(stream.fileno())
save('return.py',raw,0o400)
save('progress.log',b'',0o600)
unit='ido-purchase-return-unstarted-PREFIX'
result=subprocess.run(['/usr/bin/systemd-run','--unit='+unit,'--property=Type=exec',
    '--property=Restart=no','--property=StandardInput=null',
    '--property=StandardOutput=append:'+str(directory/'progress.log'),
    '--property=StandardError=append:'+str(directory/'progress.log'),
    '/usr/bin/python3','-I','-B','-u',str(directory/'return.py'),'return-unstarted'],
    capture_output=True,text=True,timeout=20)
if result.returncode: raise SystemExit('STOP: background launch not confirmed; inspect unit; do not rerun')
print(json.dumps(dict(status='purchase-unstarted-return-background-launched',unit=unit,
    log=str(directory/'progress.log'),mobileBuilds=0)),flush=True)
IDO_RETURN_UNSTARTED_BACKGROUND

# 以下两条只查看进度，可以重复执行。
sudo -n systemctl show ido-purchase-return-unstarted-PREFIX.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus
sudo -n tail -n 50 /var/tmp/ido-purchase-return-unstarted-PREFIX/progress.log
'''.replace('PAYLOAD',payload).replace('DIGEST',digest).replace('PREFIX',commit[:12])
    compile(command.split("<<'IDO_RETURN_UNSTARTED_BACKGROUND'\n",1)[1].split('\nIDO_RETURN_UNSTARTED_BACKGROUND',1)[0],'<launcher>','exec')
    folder=Path(directory);folder.mkdir(parents=True,exist_ok=True)
    report=dict(sourceCommit=commit,sourceSha256=digest,sourceBytes=len(raw),
        controllerCommit='535df3f52cdfba03a2059602ae56c69a250566aa',serverExecuted=False,mobileBuilds=0)
    for name,data in {'return-unstarted.py':raw,'恢复APP原服务-后台执行.txt':command.encode(),
                      'handoff.json':json.dumps(report,indent=2).encode()}.items():
        path=folder/name
        if path.exists() and path.read_bytes()!=data: raise ValueError('EXPORT_CHANGED')
        path.write_bytes(data)
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('commit');parser.add_argument('directory')
    args=parser.parse_args();print(json.dumps(export(args.commit,args.directory)))
