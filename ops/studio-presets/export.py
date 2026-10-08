"""Export the reviewed catalog import as a single immutable, digest-checked host job."""
import argparse
import ast
import base64
import gzip
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT=Path(__file__).resolve().parents[2]
def sha(raw): return hashlib.sha256(raw).hexdigest()
def require(ok):
    if ok is not True: raise ValueError('STUDIO_EXPORT_REFUSED')
def source(commit,name):
    require(re.fullmatch('[a-f0-9]{40}',commit) is not None)
    return subprocess.check_output(['git','show',commit+':'+name],cwd=ROOT)
def assemble(commit):
    read=lambda name:source(commit,'ops/studio-presets/'+name)
    manifest=json.loads(read('manifest.json'))
    files={name:read(name) for name in ['import.mjs','manifest.json',*[m['file'] for m in manifest['models']]]}
    previous=source(commit,'deliverables/publication-materials-20261008-v1/publication-materials-switch-20261008-v1.py.gz')
    require(sha(previous)=='8fed8c831fd536fda530ae07852335a5c971091d307dae96fc0fa841a5d56463')
    literals={node.targets[0].id:ast.literal_eval(node.value) for node in ast.parse(gzip.decompress(previous)).body
        if isinstance(node,ast.Assign) and isinstance(node.targets[0],ast.Name) and node.targets[0].id in ('BUNDLE','BUNDLE_SHA')}
    raw=gzip.decompress(base64.b85decode(literals['BUNDLE']));require(sha(raw)==literals['BUNDLE_SHA'])
    old=json.loads(raw)
    common=base64.b64decode(old['files']['deployment-common.py'],validate=True)
    require(sha(common)==old['pins']['deployment-common.py']);files['deployment-common.py']=common
    bundle=json.dumps(dict(files={n:base64.b64encode(b).decode() for n,b in files.items()},pins={n:sha(b) for n,b in files.items()}),sort_keys=True,separators=(',',':')).encode()
    text=read('host-template.py').decode('utf-8-sig')
    for name,value in dict(BUNDLE=base64.b85encode(gzip.compress(bundle,mtime=0)).decode(),BUNDLE_SHA=sha(bundle)).items():
        marker=name+' = None';require(text.count(marker)==1);text=text.replace(marker,name+' = '+repr(value))
    compile(text,'studio-models.py','exec')
    return text.encode(),files

def export(commit,destination):
    raw,files=assemble(commit); packed=gzip.compress(raw,mtime=0)
    unit='ido-studio-models-'+commit[:12]; archive='studio-models-20261008-v1.py.gz'
    command=f'''# 将 {archive} 上传到 /home/ecs-user/，整段复制执行一次。
# 向系统素材库导入 4 个预生成模特；最多 4 次图片审核，不调用图像生成、不扣用户积分、不切换服务、不构建 APP。
sudo -n python3 -I -B - <<'IDO_STUDIO_MODELS'
import gzip,hashlib,json,os,socket,stat,subprocess
from pathlib import Path
if os.geteuid()!=0 or socket.gethostname().split('.')[0]!='ido-staging-app-01':raise SystemExit('STOP: wrong host')
fd=os.open('/home/ecs-user/{archive}',os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
try:
    info=os.fstat(fd)
    if not stat.S_ISREG(info.st_mode) or info.st_size!={len(packed)}:raise SystemExit('STOP: incomplete upload')
    with os.fdopen(fd,'rb',closefd=False) as stream:packed=stream.read({len(packed)+1})
finally:os.close(fd)
if hashlib.sha256(packed).hexdigest()!='{sha(packed)}':raise SystemExit('STOP: archive changed')
raw=gzip.decompress(packed)
if hashlib.sha256(raw).hexdigest()!='{sha(raw)}':raise SystemExit('STOP: source changed')
compile(raw,'studio-models.py','exec')
os.umask(0o077)
folder=Path('/var/tmp/{unit}');folder.mkdir(mode=0o700)
for name,data,mode in [('run.py',raw,0o400),('progress.log',b'',0o600)]:
    fd=os.open(folder/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,mode)
    with os.fdopen(fd,'wb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
result=subprocess.run(['/usr/bin/systemd-run','--unit={unit}','--property=Type=exec','--property=Restart=no','--property=StandardInput=null',
    '--property=StandardOutput=append:'+str(folder/'progress.log'),'--property=StandardError=append:'+str(folder/'progress.log'),
    '/usr/bin/python3','-I','-B','-u',str(folder/'run.py'),'import-studio-models'],capture_output=True,timeout=20)
if result.returncode:raise SystemExit('STOP: launch unconfirmed; inspect unit; do not rerun')
print(json.dumps(dict(status='studio-model-import-launched',unit='{unit}')))
IDO_STUDIO_MODELS
'''
    compile(command.split("<<'IDO_STUDIO_MODELS'\n",1)[1].split('\nIDO_STUDIO_MODELS',1)[0],'<launcher>','exec')
    report=dict(sourceCommit=commit,archiveSha256=sha(packed),archiveBytes=len(packed),scriptSha256=sha(raw),modelCount=4,maximumReviews=4,
        imageGenerationCalls=0,userCreditCharges=0,mobileBuilds=0,serviceActions=0,remoteExecutionPending=True,
        files={name:dict(sha256=sha(content),bytes=len(content)) for name,content in files.items()})
    outputs={archive:packed,'01导入系统模特.txt':command.encode(),
        '02查看导入结果.txt':f'sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\nsudo -n tail -n 10 /var/tmp/{unit}/progress.log\n'.encode(),
        'handoff.json':json.dumps(report,ensure_ascii=False,indent=2).encode(),
        '操作说明.md':source(commit,'ops/studio-presets/README.md')}
    destination=Path(destination);destination.mkdir(parents=True,exist_ok=True)
    for name,data in outputs.items():
        path=destination/name;require(not path.exists() or path.read_bytes()==data);path.write_bytes(data)
    return dict(sourceCommit=commit,archiveSha256=sha(packed),archiveBytes=len(packed),remoteExecutionPending=True)
if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('commit');parser.add_argument('destination');args=parser.parse_args()
    print(json.dumps(export(args.commit,args.destination)))
