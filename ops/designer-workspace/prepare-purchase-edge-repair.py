"""Export the reviewed repair plus a separate corrected public runtime.

Only local committed source and the hash-pinned historical timing artifact are
read. No server access, image build, schema installation or mobile package.
"""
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
ARCHIVE_SHA = '457c12b049b8b72848fed71b8472788a4a695f3077159e6d35c5b2972e369db9'
DERIVE_COMMIT = 'af2ffb8fd0e23d23be04834556e12540ee27afd1'
TIMING_COMMIT = '445190aa908d152c25d95e5fdf4ed670ad1ce550'
TARGET = '/srv/ido-mobile-candidate-v1/purchase-edge-repair-20261006-v1'


def require(ok):
    if ok is not True:raise ValueError('PURCHASE_EDGE_EXPORT_REFUSED')


def sha(raw):return hashlib.sha256(raw).hexdigest()


def blob(commit,name):
    require(re.fullmatch('[a-f0-9]{40}',commit) is not None)
    return subprocess.check_output(['git','show',commit+':'+name],cwd=ROOT).decode()


def module(name,text):
    m=types.ModuleType(name);m.__file__=str(ROOT/'ops/designer-workspace'/name)
    exec(compile(text,m.__file__,'exec'),m.__dict__);return m


def assemble(commit,archive,original_read):
    require(sha(archive)==ARCHIVE_SHA)
    with tarfile.open(fileobj=io.BytesIO(archive),mode='r:gz') as t:
        old={m.name.removeprefix('runtime/'):t.extractfile(m).read()
             for m in t if m.isfile() and m.name.startswith('runtime/')}
    require(sha(old['ai-deployment-manifest.json'])=='53f8afbdb84a2102a0a58e40b29608f72afe8310196fc6c88663256a6f25f49c')
    timing=module('prepare-purchase-timing-update.py',blob(TIMING_COMMIT,'ops/designer-workspace/prepare-purchase-timing-update.py'))
    D=module('purchase-runtime-derive.py',blob(DERIVE_COMMIT,'ops/designer-workspace/purchase-runtime-derive.py'))
    D.AFTER=TARGET
    for k in ('SOURCE','INPUTS','IMAGE_MANIFEST'):setattr(D,k,getattr(timing,k))
    D.WEB=sha(old['management-web/management-web-manifest.json'])
    files=D.derive(original_read,lambda n:old['management-web/'+n],timing.receipt(),timing.RECEIPT_SHA)
    require(len(files)==90)
    raw_payload=json.dumps({n:base64.b64encode(b).decode() for n,b in files.items()},sort_keys=True,separators=(',',':')).encode()
    text=blob(commit,'ops/designer-orders/purchase-edge-repair.py')
    fields=dict(SOURCE_COMMIT=commit,PAYLOAD=base64.b85encode(gzip.compress(raw_payload,mtime=0)).decode(),
                PAYLOAD_SHA=sha(raw_payload),MANIFEST_SHA=sha(files['ai-deployment-manifest.json']))
    for k,v in fields.items():
        marker=k+' = None';require(text.count(marker)==1);text=text.replace(marker,k+' = '+repr(v))
    compile(text,'purchase-edge-repair.py','exec')
    runner=module('exported-edge-repair',text)
    require(runner.payload()==files)
    manifest=json.loads(files['ai-deployment-manifest.json'])
    report=dict(sourceCommit=commit,derivationCommit=DERIVE_COMMIT,originalArchiveSha256=ARCHIVE_SHA,
        scriptSha256=sha(text.encode()),runtimeManifestSha256=fields['MANIFEST_SHA'],
        runtimeTemplateSha256=manifest['newTemplateSha256'],target=TARGET,
        files=len(files),serverExecuted=False,installationRerun=False,imagesBuilt=0,mobileBuilds=0,paymentTested=False)
    return text.encode(),files,report


def export(commit,archive,original_read,destination):
    raw,files,report=assemble(commit,archive,original_read)
    packed=gzip.compress(raw,mtime=0);unit='ido-purchase-edge-repair-'+commit[:12]
    report.update(archiveSha256=sha(packed),archiveBytes=len(packed),unit=unit)
    command=f'''# 上传 purchase-edge-repair.py.gz 到 /home/ecs-user/，在 ido-staging-app-01 整段执行一次。
# 针对 revision 3196 的已停止购买实例；核验已提交迁移和原备份后，切换至独立的网关修复运行目录。
# 保留原版本、原期限和所有记录；建立本次独立的 30 分钟修复期限，仅启动一次。
# 健康和购买结构核验后开放访问。不重跑迁移、不构建 APP、不发起支付。
sudo -n python3 -I -B - <<'IDO_PURCHASE_EDGE_REPAIR'
import gzip, hashlib, json, os, socket, stat, subprocess
from pathlib import Path
if os.geteuid()!=0 or socket.gethostname().split('.')[0]!='ido-staging-app-01':raise SystemExit('STOP: wrong host')
fd=os.open('/home/ecs-user/purchase-edge-repair.py.gz',os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
try:
    meta=os.fstat(fd)
    if not stat.S_ISREG(meta.st_mode) or meta.st_size!={len(packed)}:raise SystemExit('STOP: incomplete upload')
    with os.fdopen(fd,'rb',closefd=False) as stream:packed=stream.read({len(packed)+1})
finally:os.close(fd)
if hashlib.sha256(packed).hexdigest()!='{sha(packed)}':raise SystemExit('STOP: upload changed')
raw=gzip.decompress(packed)
if hashlib.sha256(raw).hexdigest()!='{sha(raw)}':raise SystemExit('STOP: source changed')
compile(raw,'purchase-edge-repair.py','exec')
os.umask(0o077)
folder=Path('/var/tmp/{unit}');folder.mkdir(mode=0o700)
for name,data,mode in [('run.py',raw,0o400),('progress.log',b'',0o600)]:
    fd=os.open(folder/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,mode)
    with os.fdopen(fd,'wb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
result=subprocess.run(['/usr/bin/systemd-run','--unit={unit}','--property=Type=exec','--property=Restart=no',
    '--property=StandardInput=null','--property=StandardOutput=append:'+str(folder/'progress.log'),
    '--property=StandardError=append:'+str(folder/'progress.log'),'/usr/bin/python3','-I','-B','-u',
    str(folder/'run.py'),'repair-installed-purchase-edge'],capture_output=True,timeout=20)
if result.returncode:raise SystemExit('STOP: launch not confirmed; inspect unit; do not rerun')
print(json.dumps(dict(status='purchase-edge-repair-background-launched',unit='{unit}',
    log=str(folder/'progress.log'),installationRerun=False,mobileBuilds=0,paymentTested=False)),flush=True)
IDO_PURCHASE_EDGE_REPAIR

# 以下两条只查询进度，可以重复执行。不要重复上面的启动命令。
sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus
sudo -n tail -n 30 /var/tmp/{unit}/progress.log
'''
    compile(command.split("<<'IDO_PURCHASE_EDGE_REPAIR'\n",1)[1].split('\nIDO_PURCHASE_EDGE_REPAIR',1)[0],'<launcher>','exec')
    out=Path(destination);out.mkdir(parents=True,exist_ok=True)
    assets={'purchase-edge-repair.py.gz':packed,'执行网关修复接续.txt':command.encode(),
        '查看修复进度.txt':('\n'.join(command.splitlines()[-2:])+'\n').encode(),
        'handoff.json':(json.dumps(report,ensure_ascii=False,indent=2)+'\n').encode()}
    for n,b in assets.items():
        p=out/n;require(not p.exists() or p.read_bytes()==b);p.write_bytes(b)
    return report


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('commit');p.add_argument('archive');p.add_argument('parent_runtime');p.add_argument('destination')
    a=p.parse_args()
    print(json.dumps(export(a.commit,Path(a.archive).read_bytes(),lambda n:(Path(a.parent_runtime)/n).read_bytes(),a.destination)))
