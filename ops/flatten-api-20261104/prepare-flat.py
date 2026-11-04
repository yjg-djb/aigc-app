"""Export the API image flatten job: build-flat.py from a commit with its pins (the live review30 runtime, the review28
image's build receipt and inputs), gzip-sealed, plus the operator's launch and status commands. No host connection."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile

ROOT = Path(__file__).resolve().parents[2]
HERE = 'ops/flatten-api-20261104/'
R28 = 'ops/creation-review28-release-20261104/'
LIVE = 'ops/creation-review30-release-20261104/observed-switch-live.json'
IMAGE_ARCHIVE = 'deliverables/creation-review28-release-20261104-images-v2/creation-review28-images-20261104-v2.tar.gz'
IMAGE_ARCHIVE_SHA = 'a91dcd77b89b170a632403db0f5951c610cf9fa4beb1ce3233d586dd5a53a34a'
FILENAME = 'flatten-api-20261104-v1.py.gz'


def require(ok, code='FLATTEN_EXPORT_REFUSED'):
    if not ok: raise ValueError(code)


def sha(raw): return hashlib.sha256(raw).hexdigest()


def blob(commit, name):
    require(re.fullmatch('[a-f0-9]{40}', commit) is not None)
    return subprocess.check_output(['git', 'show', commit + ':' + name], cwd=ROOT)


def assemble(commit):
    live = json.loads(blob(commit, LIVE)); receipt = json.loads(blob(commit, R28 + 'observed-image-receipt.json'))
    require(live['switch']['status'] == 'creation-review30-service-live' and live['switch']['image'] == receipt['apiImage'], 'FLATTEN_LIVE_RECORD')
    packed = (ROOT/IMAGE_ARCHIVE).read_bytes(); require(sha(packed) == IMAGE_ARCHIVE_SHA, 'FLATTEN_IMAGE_ARCHIVE')
    with tarfile.open(fileobj=io.BytesIO(packed), mode='r:gz') as archive:
        inputs = json.loads(archive.extractfile('context/inputs.json').read())
    require(inputs['sourceCommit'] == receipt['sourceCommit'] == receipt['apiProof']['sourceCommit'], 'FLATTEN_IMAGE_INPUTS')
    pins = dict(SOURCE=receipt['apiImage'], AGENT=live['switch']['agentImage'], DEPLOYMENT='34bcd68236c945dcaa6c181b1d505867',
        RUNTIME=live['runtime']['directory'], RUNTIME_MANIFEST=live['runtime']['manifestSha256'], RUNTIME_TEMPLATE=live['runtime']['templateSha256'],
        SOURCE_SHA=inputs['api']['sourceSha256'], API_PROOF=receipt['apiProof'], ALIAS='ido-flatten-source:' + receipt['apiImage'][7:19])
    text = blob(commit, HERE + 'build-flat.py').decode()
    for key, value in pins.items():
        marker = '\n' + key + ' = None'
        require(text.count(marker) == 1, 'FLATTEN_PIN_' + key); text = text.replace(marker, '\n' + key + ' = ' + repr(value), 1)
    compile(text, 'flatten-api.py', 'exec')
    return text.encode(), pins


LAUNCH = '''# 上传 {filename} 到 /home/ecs-user/。本段只执行一次。
# 把线上 API 镜像压成一层：文件、权限、属主和镜像配置逐项核对必须完全一致才写回执。只新建一个镜像，不切换服务、不改数据库、不联网。
sudo -n python3 -I -B - <<'IDO_FLATTEN_API'
import gzip,hashlib,json,os,socket,stat,subprocess
from pathlib import Path
if os.geteuid()!=0 or socket.gethostname().split('.')[0]!='ido-staging-app-01':raise SystemExit('STOP: wrong host')
fd=os.open('/home/ecs-user/{filename}',os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
try:
    meta=os.fstat(fd)
    if not stat.S_ISREG(meta.st_mode) or meta.st_nlink!=1 or meta.st_size!={size}:raise SystemExit('STOP: incomplete upload')
    with os.fdopen(fd,'rb',closefd=False) as stream:packed=stream.read({size_plus})
finally:os.close(fd)
if hashlib.sha256(packed).hexdigest()!='{packed_sha}':raise SystemExit('STOP: upload changed')
raw=gzip.decompress(packed)
if hashlib.sha256(raw).hexdigest()!='{raw_sha}':raise SystemExit('STOP: source changed')
compile(raw,'flatten-api.py','exec')
os.umask(0o077)
folder=Path('/var/tmp/{unit}');folder.mkdir(mode=0o700)
for name,data,mode in [('run.py',raw,0o400),('progress.log',b'',0o600)]:
    fd=os.open(folder/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,mode)
    with os.fdopen(fd,'wb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
result=subprocess.run(['/usr/bin/systemd-run','--unit={unit}','--property=Type=exec','--property=Restart=no','--property=UMask=0077',
    '--property=StandardInput=null','--property=StandardOutput=append:'+str(folder/'progress.log'),
    '--property=StandardError=append:'+str(folder/'progress.log'),'/usr/bin/python3','-I','-B','-u',
    str(folder/'run.py'),str(folder/'receipt.json')],capture_output=True,timeout=20)
if result.returncode:raise SystemExit('STOP: launch unconfirmed; inspect unit; do not rerun')
print(json.dumps(dict(status='api-image-flatten-launched',unit='{unit}',log=str(folder/'progress.log'))))
IDO_FLATTEN_API
'''


def export(commit, destination):
    raw, pins = assemble(commit)
    packed = gzip.compress(raw, mtime=0); unit = 'ido-flatten-api-' + commit[:12]
    command = LAUNCH.format(filename=FILENAME, size=len(packed), size_plus=len(packed) + 1, packed_sha=sha(packed), raw_sha=sha(raw), unit=unit)
    compile(command.split("<<'IDO_FLATTEN_API'\n", 1)[1].split('\nIDO_FLATTEN_API', 1)[0], '<launcher>', 'exec')
    status = (f'sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\n'
              f'sudo -n tail -n 8 /var/tmp/{unit}/progress.log\n')
    report = dict(sourceCommit=commit, archive=FILENAME, archiveSha256=sha(packed), archiveBytes=len(packed), scriptSha256=sha(raw), unit=unit,
        receipt=f'/var/tmp/{unit}/receipt.json', sourceImage=pins['SOURCE'], runtimeManifestSha256=pins['RUNTIME_MANIFEST'],
        servicesChanged=False, remoteExecutionPending=True, mobileBuilds=0)
    assets = {FILENAME: packed, '01压平镜像.txt': command.encode(), '02查看压平结果.txt': status.encode(),
              'flatten-handoff.json': json.dumps(report, indent=2, ensure_ascii=False).encode()}
    destination = Path(destination); destination.mkdir(parents=True, exist_ok=True)
    for name, data in assets.items():
        path = destination/name; require(not path.exists() or path.read_bytes() == data, 'FLATTEN_EXPORT_EXISTS'); path.write_bytes(data)
    return report


if __name__ == '__main__':
    p = argparse.ArgumentParser(); p.add_argument('commit'); p.add_argument('destination'); a = p.parse_args()
    print(json.dumps(export(a.commit, a.destination)))
