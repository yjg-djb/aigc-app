"""Pinned image receipt -> matched runtime/controller and one background update.

Historical exporters stay unchanged. Only exported literal pins are rebound.
The image source is fixed independently of the host-controller commit.
"""
import argparse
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
IMAGE_COMMIT = 'a5791c1e435b88f11516550517d3f0961e350d0c'
RETURN_COMMIT = '22c825fac7ab09bfb003373a8df0ac0736bd0595'
IMAGE = 'sha256:99fd3afdf5fe15a91d35dd9fe2a25240a9161d60a1c4aa3cb86e53561d73d6a7'
RECEIPT_SHA = '87b5c683f451fb7386be7853a291d8a6d470448ca6afd101608c4cc4e024a3c9'
RECEIPT_PATH = '/var/tmp/ido-purchase-timing-image-a5791c1e435b/purchase-image-receipt.json'
SOURCE = '53f3a0a0380fa1d1cef431f1408020279a870cc84ac975a59963a305eddc44c3'
INPUTS = 'a94a1191715c936a3b5833be5e1767c731d0c957b20cb8a3466e6c930e4b4f1d'
IMAGE_MANIFEST = '348f97e6301d686511abb7f90cae0ccaf59ade13a88c92c5678712b3da9345b0'
AFTER = '/srv/ido-mobile-candidate-v1/purchase-timing-20261006-v1'


def require(ok, code='TIMING_EXPORT_REFUSED'):
    if ok is not True: raise ValueError(code)


def sha(raw): return hashlib.sha256(raw).hexdigest()


def blob(commit, name):
    require(re.fullmatch('[a-f0-9]{40}', commit) is not None)
    return subprocess.check_output(['git', 'show', commit+':'+name], cwd=ROOT).decode()


def module(name, text):
    value = types.ModuleType(name); value.__file__ = str(ROOT/'ops/designer-workspace'/name)
    exec(compile(text, value.__file__, 'exec'), value.__dict__)
    return value


def replace(text, old, new):
    require(text.count(old) == 1, 'TIMING_PIN_AMBIGUOUS')
    return text.replace(old, new)


def receipt():
    value = dict(status='purchase-image-built-not-deployed', image=IMAGE,
        parentImage='sha256:105463b29ffd9ac87a4f7da77946a353d71eda2b6fb50dbbfcfe9755f351cd43',
        inputSha256=INPUTS, imagesBuilt=1, mobileBuilds=0, deploymentReady=False,
        proof=dict(status='purchase-image-source-verified', roles=['api','purchase-maintenance'],
            serverFiles=536, maintenanceFiles=12, manifestSha256=IMAGE_MANIFEST,
            sourceManifestSha256=SOURCE, databaseWrites=0, servicesStarted=0, imagesBuilt=0, mobileBuilds=0))
    raw = (json.dumps(value, sort_keys=True)+'\n').encode()
    require(sha(raw) == RECEIPT_SHA, 'OBSERVED_RECEIPT_MISMATCH')
    return raw


def assemble(commit, original_read, web_read):
    read = lambda name: blob(commit, name)
    runtime_text = read('ops/designer-workspace/purchase-runtime-derive.py')
    baseline = module('purchase-runtime-derive.py', runtime_text)
    web_raw = web_read('management-web-manifest.json')
    require(sha(web_raw) == baseline.WEB, 'ORIGINAL_WEB_CHANGED')
    web = json.loads(web_raw); require(web['sourceManifestSha256'] == baseline.SOURCE)
    web['sourceManifestSha256'] = SOURCE
    new_web = baseline.canonical(web)
    for key, value in dict(AFTER=AFTER, SOURCE=SOURCE, INPUTS=INPUTS,
                           IMAGE_MANIFEST=IMAGE_MANIFEST, WEB=sha(new_web)).items():
        runtime_text = replace(runtime_text, key+' = '+repr(getattr(baseline,key)), key+' = '+repr(value))
    derive = module('purchase-runtime-derive.py', runtime_text)
    runtime = derive.derive(original_read,
        lambda n: new_web if n == 'management-web-manifest.json' else web_read(n), receipt(), RECEIPT_SHA)
    require(len(runtime) == 90)
    manifest_sha = sha(runtime['ai-deployment-manifest.json'])

    image_export = module('prepare-purchase-timing-image.py', blob(IMAGE_COMMIT,'ops/designer-workspace/prepare-purchase-timing-image.py'))
    image_files, builder, source_manifest, _ = image_export.assemble(IMAGE_COMMIT)
    require(sha(source_manifest) == SOURCE and sha(image_files['image-inputs.json']) == INPUTS)
    source_pins = json.loads(source_manifest)['files']
    frozen = {n.removeprefix('ops/designer-orders/'):image_files['payload/'+n].decode()
              for n in source_pins if n.startswith('ops/designer-orders/')}
    require(len(frozen) == 12)
    export = module('prepare-purchase-execution.py', read('ops/designer-workspace/prepare-purchase-execution.py'))
    sources = {n:read(n) for n in export.PATHS}
    # The same worker timing fix must execute on the host and match the image.
    require(sources['ops/designer-orders/purchase-worker.py'] == frozen['purchase-worker.py'])
    sources['ops/designer-workspace/purchase-runtime-derive.py'] = runtime_text
    sources['ops/designer-workspace/build-purchase-image.py'] = builder.decode()
    host = sources['ops/designer-orders/purchase-host-inputs.py']
    for old, new in (
        ("RECEIPT_PATH = Path('/var/tmp/ido-purchase-image-5oVjgCyx/purchase-image-receipt.json')", 'RECEIPT_PATH = Path('+repr(RECEIPT_PATH)+')'),
        ("RECEIPT_SHA = 'a26a6d71f4250e6769e9b924db37b6dfee4a3245631663bd17d924b6f3169b07'", 'RECEIPT_SHA = '+repr(RECEIPT_SHA)),
        ("MANIFEST = 'dc2c1518599332d4fc7fa2145244bb6a9f77e7842ac58acd6f90d26376648f48'", 'MANIFEST = '+repr(manifest_sha)),
        ("IMAGE = 'sha256:f9a4b4ed8842d9d26006b62e96c9ea105159ff3b4372275184d5fd8281ea00f0'", 'IMAGE = '+repr(IMAGE))):
        host = replace(host, old, new)
    sources['ops/designer-orders/purchase-host-inputs.py'] = host
    for name, raw in sources.items(): compile(raw, name, 'exec')
    execution = replace(read(export.TEMPLATE), "SOURCE_SHA = '"+baseline.SOURCE+"'", 'SOURCE_SHA = '+repr(SOURCE))
    for name, value in dict(SOURCE_COMMIT=commit, SOURCES={n:dict(source=t,sha256=sha(t.encode())) for n,t in sources.items()},
                           FROZEN=frozen, SOURCE_MANIFEST=source_manifest.decode()).items():
        execution = replace(execution, name+' = None', name+' = '+repr(value))
    compile(execution, 'purchase-execution.py', 'exec')
    next_export = module('prepare-purchase-next.py', read('ops/designer-workspace/prepare-purchase-next.py'))
    unstarted = blob(next_export.RETURN_COMMIT, 'ops/designer-orders/purchase-return-unstarted-template.py')
    for name,value in dict(RECOVERY=blob(next_export.RETURN_COMMIT,'ops/designer-orders/purchase-return-unstarted.py'),
                           SOURCE_COMMIT=next_export.RETURN_COMMIT).items():
        unstarted = replace(unstarted, name+' = None', name+' = '+repr(value))
    require(sha(unstarted.encode()) == next_export.RETURN_SHA)
    helper = read('ops/designer-orders/purchase-next-template.py')
    for name,value in dict(SOURCE_COMMIT=commit, RETURN_SOURCE=unstarted, NEXT_SOURCE=execution,
        ARCHIVE_SOURCE=read('ops/designer-orders/purchase-archive-returned.py'),
        UNSTARTED_ARCHIVE_SOURCE=read('ops/designer-orders/purchase-archive-unstarted.py')).items():
        helper = replace(helper, '\n'+name+' = None\n', '\n'+name+' = '+repr(value)+'\n')
    returned = blob(RETURN_COMMIT,'ops/designer-orders/purchase-return-source-template.py')
    for name,value in dict(RECOVERY=blob(RETURN_COMMIT,'ops/designer-orders/purchase-return-source.py'), SOURCE_COMMIT=RETURN_COMMIT).items():
        returned = replace(returned, '\n'+name+' = None\n', '\n'+name+' = '+repr(value)+'\n')
    require(sha(returned.encode()) == '06bba45cf47b9e9a91d21fa69cff5745f6c9ceeb3d9c857171b768ff8ce83653')
    runner = read('ops/designer-orders/purchase-timing-update-template.py')
    for name,value in dict(SOURCE_COMMIT=commit, HELPER_SOURCE=helper, RETURN_SOURCE=returned,
        ARCHIVE_SOURCE=read('ops/designer-orders/purchase-archive-returned.py'),
        SOURCE_ARCHIVE=read('ops/designer-orders/purchase-archive-source-return.py'), RUNTIME_MANIFEST=manifest_sha).items():
        runner = replace(runner, '\n'+name+' = None\n', '\n'+name+' = '+repr(value)+'\n')
    compile(runner, 'run.py', 'exec')
    return runner.encode(), runtime


def export(commit, original_read, web_read, destination):
    runner, runtime = assemble(commit, original_read, web_read)
    contents = {'run.py':runner, **{'runtime/'+n:b for n,b in runtime.items()}}
    buffer = io.BytesIO()
    with gzip.GzipFile(fileobj=buffer,mode='wb',filename='',mtime=0) as packed:
        with tarfile.open(fileobj=packed,mode='w',format=tarfile.PAX_FORMAT) as bundle:
            for name,raw in sorted(contents.items()):
                info=tarfile.TarInfo(name);info.mode=0o444;info.size=len(raw)
                bundle.addfile(info,io.BytesIO(raw))
    archive=buffer.getvalue();unit='ido-purchase-timing-update-'+commit[:12]
    command=f'''# 上传 purchase-timing-update.tar.gz 到 /home/ecs-user/；保留已有 purchase-next.py.gz 和 purchase-retry.py.gz。
# 仅执行一次：核对新镜像/运行文件和已完成恢复，归档旧记录，再后台安装购买扩展并检查服务。
# 更新期间会暂时关闭 APP 访问；不构建 APP，不发起支付，不调整商家价格。
sudo -n python3 -I -B - <<'IDO_PURCHASE_TIMING_UPDATE'
import hashlib, io, json, os, socket, stat, subprocess, tarfile
from pathlib import Path, PurePosixPath
assert os.geteuid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01', 'wrong host'
os.umask(0o077)
fd=os.open('/home/ecs-user/purchase-timing-update.tar.gz',os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
try:
    info=os.fstat(fd)
    assert stat.S_ISREG(info.st_mode) and info.st_size=={len(archive)}, 'upload incomplete'
    with os.fdopen(fd,'rb',closefd=False) as stream:raw=stream.read({len(archive)+1})
finally:os.close(fd)
assert hashlib.sha256(raw).hexdigest()=='{sha(archive)}', 'upload changed'
files={{}}
with tarfile.open(fileobj=io.BytesIO(raw),mode='r:gz') as bundle:
    for member in bundle:
        name=member.name;p=PurePosixPath(name)
        assert member.isfile() and not p.is_absolute() and '..' not in p.parts and p.as_posix()==name and name not in files
        files[name]=bundle.extractfile(member).read()
assert len(files)==91 and hashlib.sha256(files['run.py']).hexdigest()=='{sha(runner)}', 'payload changed'
compile(files['run.py'],'run.py','exec')
directory=Path('/var/tmp/{unit}');directory.mkdir(mode=0o700)
for name,data in files.items():
    target=directory/name;target.parent.mkdir(parents=True,exist_ok=True)
    fd=os.open(target,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o400)
    with os.fdopen(fd,'wb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
(directory/'progress.log').touch(mode=0o600,exist_ok=False)
result=subprocess.run(['/usr/bin/systemd-run','--unit={unit}','--property=Type=exec',
    '--property=Restart=no','--property=StandardInput=null',
    '--property=StandardOutput=append:'+str(directory/'progress.log'),
    '--property=StandardError=append:'+str(directory/'progress.log'),
    '/usr/bin/python3','-I','-B','-u',str(directory/'run.py'),'update-timing-after-source-return'],capture_output=True,timeout=20)
assert result.returncode==0, 'launch not confirmed; inspect unit; do not rerun'
print(json.dumps(dict(status='purchase-timing-update-background-launched',unit='{unit}',
    log=str(directory/'progress.log'),mobileBuilds=0,paymentTested=False)),flush=True)
IDO_PURCHASE_TIMING_UPDATE

# 下面两条只读，可重复执行；不要重复启动命令。
sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus
sudo -n tail -n 25 /var/tmp/{unit}/progress.log
'''
    compile(command.split("<<'IDO_PURCHASE_TIMING_UPDATE'\n",1)[1].split('\nIDO_PURCHASE_TIMING_UPDATE',1)[0],'<launcher>','exec')
    report=dict(sourceCommit=commit,imageSourceCommit=IMAGE_COMMIT,image=IMAGE,buildReceiptSha256=RECEIPT_SHA,
        sourceManifestSha256=SOURCE,runtimeManifestSha256=sha(runtime['ai-deployment-manifest.json']),
        templateSha256=sha(runtime['runtime/linux-runtime-template.json']),destination=AFTER,
        archiveSha256=sha(archive),archiveBytes=len(archive),runnerSha256=sha(runner),unit=unit,
        serverExecuted=False,mobileBuilds=0,imagesBuilt=0,paymentTested=False)
    folder=Path(destination);folder.mkdir(parents=True,exist_ok=True)
    for name,data in {'purchase-timing-update.tar.gz':archive,'后台执行修复版购买更新.txt':command.encode(),
        '查看更新进度.txt':('\n'.join(command.splitlines()[-2:])+'\n').encode(),
        'handoff.json':json.dumps(report,indent=2).encode(),'purchase-image-receipt.json':receipt()}.items():
        path=folder/name
        require(not path.exists() or path.read_bytes()==data,'EXPORT_EXISTS')
        path.write_bytes(data)
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('commit');parser.add_argument('original');parser.add_argument('web');parser.add_argument('destination')
    args=parser.parse_args()
    print(json.dumps(export(args.commit,lambda n:(Path(args.original)/n).read_bytes(),
        lambda n:(Path(args.web)/n).read_bytes(),args.destination)))
