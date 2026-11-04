"""Export committed account-erasure tools and the exact observed immutable image; deletion admission stays closed."""
import argparse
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
LIBRARY_COMMIT = '3352139575385f649475a9d8ebe494bf39fb04c1'
LIBRARIES = ['management/switch-management-login-runtime.py', 'designer-workspace/rollout-switch.py',
    'designer-orders/maintenance-state-transition.py', 'management/backup-rehearsal.py',
    *['mobile-candidate/session-review-'+name+'.py' for name in
      ('unit-switch','runtime-binding','transition-worker','transition-channel','host','health','proof-window','database')]]
FEED_FILES = ['feed-recommendations/schema-catalog.json', 'feed-recommendations/catalog.sql']
OWN = ['derive-runtime.py', 'switch.py', 'database.py', 'retention.py', 'viewing-history-install.sql', 'viewing-history-catalog.sql', 'viewing-history-catalog.json', 'identity.py', 'native.py', 'nginx-real-ip.py',
    'mobile-auth-catalog.sql', 'mobile-auth-catalog.json', 'database-install.py', 'schema-install.mjs', 'backup-rehearsal.py']
HERE = 'ops/account-erasure-switch-20261102/'
UNIT = 'ido-account-erasure-switch-'
FILENAME = 'account-erasure-switch-20261102-v3.py.gz'
RECEIPT_FOLDER = 'ido-account-erasure-images-07ff59bc4c77'


def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def require(ok, code='MAINLINE_EXPORT_REFUSED'):
    if not ok: raise ValueError(code)


def blob(commit, name):
    require(re.fullmatch('[a-f0-9]{40}', commit) is not None)
    return subprocess.check_output(['git', 'show', commit+':'+name], cwd=ROOT)


def load(name, raw):
    m = types.ModuleType(name); m.__file__ = str(ROOT/HERE/name)
    exec(compile(raw, m.__file__, 'exec'), m.__dict__); return m



def assemble(commit, old, web):
    files = {n: blob(LIBRARY_COMMIT, 'ops/'+n) for n in LIBRARIES}
    files.update({n: blob(LIBRARY_COMMIT, 'ops/'+n) for n in FEED_FILES})
    files.update({n: blob(commit, HERE+n) for n in OWN})
    D = load('derive-runtime.py', files['derive-runtime.py'])
    require(web == {}, 'MAINLINE_UNEXPECTED_WEB_INPUT')
    for path in ('server', 'ido-ai-engine/backend/app'):
        require(subprocess.run(['git', 'diff', '--quiet', D.IMAGE_SOURCE, commit, '--', path], cwd=ROOT).returncode == 0, 'MAINLINE_SERVER_SOURCE_DRIFT')
    observed = json.loads(blob(commit, HERE+'observed-image-receipt.json'))
    require(observed['image'] == D.IMAGE and observed['parentImage'] == D.OLD_IMAGE
        and observed['sourceCommit'] == D.IMAGE_SOURCE and observed['status'] == 'account-erasure-image-built-not-deployed'
        and observed['databaseInstalled'] is False and observed['workerStarted'] is False
        and observed['publicAdmissionEnabled'] is False, 'ERASURE_IMAGE_RECEIPT')
    require(sha(old['ai-deployment-manifest.json']) == D.PARENT)
    expected = D.derive(old.__getitem__, web.__getitem__)
    files['deployment-common.py'] = old['operations/deployment-common.py']
    files['runtime-credentials.py'] = old['runtime/linux-credentials.py']
    value = dict(files={n: base64.b64encode(b).decode() for n,b in files.items()},
        pins={n: sha(b) for n,b in files.items()}, runtimeManifestSha256=sha(expected['ai-deployment-manifest.json']),
        imageReceipt=observed)
    raw = canonical(value)
    text = blob(commit, HERE+'run-template.py').decode()
    receipt_folder = RECEIPT_FOLDER
    for k, v in dict(BUNDLE=base64.b85encode(gzip.compress(raw, mtime=0)).decode(), BUNDLE_SHA=sha(raw), SOURCE_COMMIT=commit, RECEIPT_FOLDER=receipt_folder).items():
        marker = k+' = None'; require(text.count(marker) == 1); text = text.replace(marker, k+' = '+repr(v))
    compile(text, 'account-erasure-switch.py', 'exec')
    return text.encode(), expected, value


LAUNCH = '''# 上传 {filename} 到 /home/ecs-user/。本段只执行一次。
# {comment}
sudo -n /usr/bin/python3 -I -B - <<'IDO_MAINLINE_SWITCH'
import gzip,hashlib,io,json,os,socket,stat,subprocess
from pathlib import Path
if os.geteuid()!=0 or socket.gethostname().split('.')[0]!='ido-staging-app-01':raise SystemExit('STOP: wrong host')
fd=os.open('/home/ecs-user/{filename}',os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
try:
    meta=os.fstat(fd)
    if not stat.S_ISREG(meta.st_mode) or meta.st_nlink!=1 or meta.st_size!={size}:raise SystemExit('STOP: incomplete upload')
    with os.fdopen(fd,'rb',closefd=False) as stream:packed=stream.read({size_plus})
finally:os.close(fd)
if hashlib.sha256(packed).hexdigest()!='{packed_sha}':raise SystemExit('STOP: upload changed')
with gzip.GzipFile(fileobj=io.BytesIO(packed)) as stream:raw=stream.read({raw_limit})
if len(raw)!={raw_size}:raise SystemExit('STOP: source size changed')
if hashlib.sha256(raw).hexdigest()!='{raw_sha}':raise SystemExit('STOP: source changed')
compile(raw,'account-erasure-switch.py','exec')
os.umask(0o077)
private=Path('/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867')
for parent in [Path('/'),Path('/var'),Path('/var/lib'),private]:
    meta=parent.lstat()
    if not stat.S_ISDIR(meta.st_mode) or meta.st_uid!=0 or meta.st_mode&0o022:raise SystemExit('STOP: private directory changed')
folder=private/'{unit}';folder.mkdir(mode=0o700)
for name,data,mode in [('run.py',raw,0o400),('progress.log',b'',0o600)]:
    fd=os.open(folder/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,mode)
    with os.fdopen(fd,'wb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
result=subprocess.run(['/usr/bin/systemd-run','--unit={unit}','--property=Type=exec','--property=Restart=no','--property=UMask=0077',
    '--property=StandardInput=null','--property=StandardOutput=append:'+str(folder/'progress.log'),
    '--property=StandardError=append:'+str(folder/'progress.log'),'/usr/bin/python3','-I','-B','-u',
    str(folder/'run.py'),'{action}'],capture_output=True,timeout=20)
if result.returncode:raise SystemExit('STOP: launch unconfirmed; inspect unit; do not rerun')
print(json.dumps(dict(status='{status}',unit='{unit}',log=str(folder/'progress.log'))))
IDO_MAINLINE_SWITCH
'''


def export(commit, old, web, destination):
    raw, expected, value = assemble(commit, old, web)
    packed = gzip.compress(raw, mtime=0)
    common = dict(filename=FILENAME, size=len(packed), size_plus=len(packed)+1, packed_sha=sha(packed), raw_sha=sha(raw), raw_size=len(raw), raw_limit=len(raw)+1)
    stages = {
        '02-预检v3注销部署.txt': ('preflight-account-erasure', UNIT+'preflight-'+commit[:12], 'account-erasure-preflight-launched',
            '只检查已构建镜像、当前服务、数据库及 v1/v2 失败记录是否符合安装条件。不会安装数据库或切换服务。'),
        '04-安装v3并切换后台.txt': ('switch-account-erasure-service', UNIT+commit[:12], 'account-erasure-switch-launched',
            '短暂关闭业务入口；加密备份，在隔离副本上逐表核对恢复并试装；线上业务数据与试装一致才在一次事务内安装新表，再切换后台。失败时恢复旧后台一次，不自动恢复数据库。注销入口保持关闭，不启动删除任务。'),
    }
    assets = {FILENAME: packed}
    report = dict(controllerCommit=commit, libraryCommit=LIBRARY_COMMIT, archiveSha256=sha(packed), archiveBytes=len(packed), scriptSha256=sha(raw),
        runtimeManifestSha256=value['runtimeManifestSha256'], runtimeTemplateSha256=sha(expected['runtime/linux-runtime-template.json']),
        servedWebManifestSha256=sha(expected['management-web/management-web-manifest.json']), image=value['imageReceipt']['image'], parentImage=value['imageReceipt']['parentImage'],
        units={}, servicesChanged=False, remoteExecutionPending=True, mobileBuilds=0, paymentTested=False)
    for name, (action, unit, status, comment) in stages.items():
        command = LAUNCH.format(unit=unit, action=action, status=status, comment=comment, **common)
        compile(command.split("<<'IDO_MAINLINE_SWITCH'\n", 1)[1].split('\nIDO_MAINLINE_SWITCH', 1)[0], '<launcher>', 'exec')
        assets[name] = command.encode()
        progress = (f'sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\n'
                    f'sudo -n tail -n 20 /var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867/{unit}/progress.log\n')
        assets['03-查看v3预检结果.txt' if name.startswith('02') else '05-查看v3切换结果.txt'] = progress.encode()
        report['units'][action] = unit
    assets['switch-v3-delivery.json'] = json.dumps(report, indent=2, ensure_ascii=False).encode()
    destination = Path(destination); destination.mkdir(parents=True, exist_ok=True)
    for n, b in assets.items():
        path = destination/n; require(not path.exists() or path.read_bytes() == b, 'MAINLINE_AI_EXPORT_EXISTS'); path.write_bytes(b)
    return report


def read_tree(root, names):
    return {n: (Path(root)/n).read_bytes() for n in names}


if __name__ == '__main__':
    p = argparse.ArgumentParser(); p.add_argument('commit'); p.add_argument('live_runtime'); p.add_argument('destination')
    a = p.parse_args()
    manifest = json.loads((Path(a.live_runtime)/'ai-deployment-manifest.json').read_bytes())
    old = read_tree(a.live_runtime, ['ai-deployment-manifest.json', *manifest['files']])
    print(json.dumps(export(a.commit, old, {}, a.destination)))
