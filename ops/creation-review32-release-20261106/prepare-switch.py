"""Seal the successful compatibility image receipt and exact review31-to-review32 runtime switch."""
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
OWN = ['derive-runtime.py', 'switch.py', 'database.py', 'retention.py', 'viewing-history-install.sql', 'viewing-history-catalog.sql', 'viewing-history-catalog.json', 'crowdfunding-install.sql', 'crowdfunding-catalog.sql', 'crowdfunding-catalog.json', 'identity.py', 'native.py', 'nginx-real-ip.py',
    'mobile-auth-catalog.sql', 'mobile-auth-catalog.json']
HERE = 'ops/creation-review32-release-20261106/'
IMAGE_ARCHIVE = 'deliverables/display-erasure-release-20261106-v2/display-erasure-api-20261106-v2.tar.gz'
IMAGE_ARCHIVE_SHA = 'b43418485d447d3da5e82043541bf3c6cab5f2332e7f3dfb20bcef9c6e2e578b'
UNIT = 'ido-creation-review32-switch-'
FILENAME = 'creation-review32-switch-20261106-v2.py.gz'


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
    files = {n: blob(LIBRARY_COMMIT, 'ops/'+n) for n in LIBRARIES+FEED_FILES}
    files.update({n: blob(commit, HERE+n) for n in OWN})
    D = load('derive-runtime.py', files['derive-runtime.py'])
    require(web == {}, 'MAINLINE_UNEXPECTED_WEB_INPUT')
    packed = (ROOT/IMAGE_ARCHIVE).read_bytes()
    require(sha(packed) == IMAGE_ARCHIVE_SHA, 'MAINLINE_IMAGE_ARCHIVE_CHANGED')
    with tarfile.open(fileobj=io.BytesIO(packed), mode='r:gz') as archive:
        inputs = json.loads(archive.extractfile('context/inputs.json').read())
        files['build-images.py'] = archive.extractfile('build-images.py').read()
    observed = json.loads(blob(commit, HERE+'observed-image-receipt.json'))
    entry_raw = blob(commit, HERE+'run-template.py')
    entry = load('run-template.py', entry_raw)
    entry.validate_receipt_pins(observed)
    require(all(isinstance(identifier, str) and re.fullmatch('sha256:[a-f0-9]{64}', identifier) is not None
                for identifier in (D.IMAGE, D.OLD_IMAGE, D.AGENT_IMAGE, D.OLD_AGENT_IMAGE)), 'MAINLINE_IMAGE_DIGEST_INVALID')
    B = load('build-images.py', files['build-images.py'])
    require(observed['status'] == 'display-erasure-images-built-not-deployed'
        and observed['apiImage'] == D.IMAGE and observed['apiParentImage'] == D.OLD_IMAGE == B.API_PARENT
        and observed['agentImage'] == observed['agentParentImage'] == D.AGENT_IMAGE == B.AGENT_PARENT
        and inputs['sourceCommit'] == observed['sourceCommit'] == D.IMAGE_SOURCE
        and observed['apiProof']['sourceCommit'] == D.IMAGE_SOURCE
        and observed['apiProof']['displayErasureCompatibility'] is True
        and observed['runtime']['manifestSha256'] == D.PARENT
        and observed['runtime']['templateSha256'] == D.OLD_TEMPLATE
        and observed['runtime']['directory'] == D.BEFORE
        and observed['agentProof'] == B.AGENT_PARENT_PROOF
        and inputs['api']['parentImage'] == D.OLD_IMAGE
        and inputs['agent'] == dict(parentImage=D.AGENT_IMAGE, unchanged=True), 'MAINLINE_IMAGE_RECEIPT_CHANGED')
    expected = D.derive(old.__getitem__, web.__getitem__)
    files['deployment-common.py'] = old['operations/deployment-common.py']
    value = dict(files={n: base64.b64encode(b).decode() for n, b in files.items()}, pins={n: sha(b) for n, b in files.items()},
        runtimeManifestSha256=sha(expected['ai-deployment-manifest.json']), imageInputs=inputs, imageReceipt=observed)
    raw = canonical(value)
    text = entry_raw.decode()
    for k, v in dict(BUNDLE=base64.b85encode(gzip.compress(raw, mtime=0)).decode(), BUNDLE_SHA=sha(raw), SOURCE_COMMIT=commit,
                     RECEIPT_FOLDER='ido-display-erasure-images-'+D.IMAGE_SOURCE[:12]).items():
        marker = k+' = None'; require(text.count(marker) == 1); text = text.replace(marker, k+' = '+repr(v))
    compile(text, 'creation-review32-switch.py', 'exec')
    return text.encode(), expected, value


LAUNCH = '''# 上传 {filename} 到 /home/ecs-user/。本段只执行一次。
# {comment}
sudo -n python3 -I -B - <<'IDO_MAINLINE_SWITCH'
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
compile(raw,'creation-review32-switch.py','exec')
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
    common = dict(filename=FILENAME, size=len(packed), size_plus=len(packed)+1, packed_sha=sha(packed), raw_sha=sha(raw))
    stages = {
        '01预检切换条件.txt': ('preflight-creation-review32', UNIT+'preflight-'+commit[:12], 'creation-review32-preflight-launched',
            '可选只读预检：核对注销兼容镜像回执、现有运行目录、上次成功切换记录和登录配置。执行切换本身也会检查这些条件。'),
        '03执行切换.txt': ('switch-creation-review32-service', UNIT+commit[:12], 'creation-review32-switch-background-launched',
            '执行账号注销兼容更新。自动核验构建回执和新旧镜像、加密备份并验证两个数据库可恢复，随后切换服务并检查注销、登录和现有接口。失败恢复旧版本一次；数据库不自动回灌。数据库结构和客户端安装包不变。'),
    }
    assets = {FILENAME: packed}
    report = dict(controllerCommit=commit, libraryCommit=LIBRARY_COMMIT, archiveSha256=sha(packed), archiveBytes=len(packed), scriptSha256=sha(raw),
        runtimeManifestSha256=value['runtimeManifestSha256'], runtimeTemplateSha256=sha(expected['runtime/linux-runtime-template.json']),
        servedWebManifestSha256=sha(expected['management-web/management-web-manifest.json']), image=value['imageReceipt']['apiImage'], agentImage=value['imageReceipt']['agentImage'],
        units={}, servicesChanged=False, remoteExecutionPending=True, mobileBuilds=0, paymentTested=False)
    for name, (action, unit, status, comment) in stages.items():
        command = LAUNCH.format(unit=unit, action=action, status=status, comment=comment, **common)
        compile(command.split("<<'IDO_MAINLINE_SWITCH'\n", 1)[1].split('\nIDO_MAINLINE_SWITCH', 1)[0], '<launcher>', 'exec')
        assets[name] = command.encode()
        progress = (f'sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\n'
                    f'sudo -n tail -n 20 /var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867/{unit}/progress.log\n')
        assets[name.replace('预检切换条件', '查看预检结果').replace('执行切换', '查看切换结果').replace('01', '02').replace('03', '04')] = progress.encode()
        report['units'][action] = unit
    assets['switch-handoff.json'] = json.dumps(report, indent=2, ensure_ascii=False).encode()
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
