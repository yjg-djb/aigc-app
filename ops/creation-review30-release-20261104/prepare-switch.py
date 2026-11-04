"""Export review30 from committed tools, the exact live review29 runtime, the observed review28 image receipt (that image is
live and unchanged) and a management web built from one committed source."""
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
HERE = 'ops/creation-review30-release-20261104/'
IMAGE_TOOLS = 'ops/creation-review28-release-20261104/'  # The live API image's build tool and observed receipt (review28).
IMAGE_ARCHIVE = 'deliverables/creation-review28-release-20261104-images-v2/creation-review28-images-20261104-v2.tar.gz'
API_IMAGE_PARENT = 'sha256:864037ed7368ceba1a818e1d5cc4ae037e740084a659d4f27b0fd48b3a657408'  # The review27 image the live review28 image was built on.
IMAGE_ARCHIVE_SHA = 'a91dcd77b89b170a632403db0f5951c610cf9fa4beb1ce3233d586dd5a53a34a'
UNIT = 'ido-creation-review30-switch-'
FILENAME = 'creation-review30-switch-20261104-v1.py.gz'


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


def image_receipt(inputs, observed, build_raw):
    """The exact receipt build-images.py wrote on the host, from the sealed inputs plus the observed image ids."""
    B = load('build-images.py', build_raw)
    api = inputs['api']
    api_proof = dict(status='review28-api-source-verified', sourceCommit=inputs['sourceCommit'], contract='commerce-checkout-v2', bootstrap=B.BOOTSTRAP,
        serverFiles=api['serverFiles'], changedServerFiles=api['changedServerFiles'], addedServerFiles=api['addedServerFiles'],
        schemaHead='0138_designer_order_intents', manufacturingBoundary=True, designZones=True, storePhotos=True, artworkStyleByProcess=True,
        darkMotifOnWhite=True, aiWorkerNotGating=True, passCausesLogged=True, designerPosition=True, designerSizeLimits=True,
        unlicensedCharactersDeclined=True, modelCards=True, accountDeletion=True, cleanupSettles=True, legacyPhoneBinding=True, internalAccountsUrl=True, deletionAvailability=True, recentSignIn=True, historyAndLinks=True, followingAndStoreOrder=True, crowdfunding=True, designStyles=True, deviationDelivery=True, userColoursKept=True, typesetText=True,
        designDirections=True, viewingHistory=True, multiCategoryProcesses=True, presentationStores=True, orderListBuckets=True, variantNames=True, avatarMaterials=True, merchantOrderVariants=True, storeDashboardTodos=True, merchantProductSearch=True, storeLogoUploads=True, afterSaleReasonFilter=True, platformBackOffice=True, storePasswordSignIn=True, mobileNativeAuth=True, phoneDisplayProtected=True, authRetentionLifecycle=True, smsAlertsEnabled=False, agentImageValidation='disabled', schemaChanges=0, databaseWrites=0, paymentCalled=False)
    agent_proof = dict(B.AGENT_PARENT_PROOF)  # The unchanged engine's own proof, re-run by the build.
    receipt = dict(status='creation-review28-images-built-not-deployed', sourceCommit=inputs['sourceCommit'], apiImage=observed['apiImage'], agentImage=observed['agentImage'],
        apiParentImage=B.API_PARENT, agentParentImage=B.AGENT_PARENT, runtime=observed['runtime'], apiProof=api_proof, agentProof=agent_proof,
        agentUnchanged=True, imagesBuilt=1, servicesChanged=False, databaseWrites=0, mobileBuilds=0, paidCalls=0)
    require(observed['apiParentImage'] == B.API_PARENT and observed['agentParentImage'] == B.AGENT_PARENT and observed['sourceCommit'] == inputs['sourceCommit']
            and observed['status'] == receipt['status'] and {k: observed['apiProof'][k] for k in observed['apiProof']} == {k: api_proof[k] for k in observed['apiProof']}
            and {k: observed['agentProof'][k] for k in observed['agentProof']} == {k: agent_proof[k] for k in observed['agentProof']})
    return receipt


def assemble(commit, old, web):
    files = {n: blob(LIBRARY_COMMIT, 'ops/'+n) for n in LIBRARIES}
    files.update({n: blob(LIBRARY_COMMIT, 'ops/'+n) for n in FEED_FILES})
    files.update({n: blob(commit, HERE+n) for n in OWN})
    files['build-images.py'] = blob(commit, IMAGE_TOOLS+'build-images.py')
    D = load('derive-runtime.py', files['derive-runtime.py'])
    built = json.loads(web['management-web-manifest.json'])
    D.WEB, D.WEB_SOURCE, D.WEB_FILES = sha(web['management-web-manifest.json']), built['sourceManifestSha256'], len(built['files'])
    D.SOURCE = built['sourceCommits']['baseline']
    require(re.fullmatch('[a-f0-9]{40}', D.SOURCE) is not None and built['sourceCommits'] == dict(baseline=D.SOURCE, pricing=D.SOURCE), 'MAINLINE_WEB_SOURCE_COMMIT')
    # The web is built from a later commit than the image; the server and engine code it talks to must be identical.
    for path in ('server', 'ido-ai-engine/backend/app'):
        require(subprocess.run(['git', 'diff', '--quiet', D.IMAGE_SOURCE, D.SOURCE, '--', path], cwd=ROOT).returncode == 0, 'MAINLINE_WEB_SOURCE_DRIFT')
    for path in ('server', 'ido-ai-engine/backend/app'):
        require(subprocess.run(['git', 'diff', '--quiet', D.IMAGE_SOURCE, commit, '--', path], cwd=ROOT).returncode == 0, 'MAINLINE_SERVER_SOURCE_DRIFT')
    packed = (ROOT/IMAGE_ARCHIVE).read_bytes(); require(sha(packed) == IMAGE_ARCHIVE_SHA)
    with tarfile.open(fileobj=io.BytesIO(packed), mode='r:gz') as archive:
        inputs = json.loads(archive.extractfile('context/inputs.json').read())
    observed = json.loads(blob(commit, IMAGE_TOOLS+'observed-image-receipt.json'))
    require(observed['apiImage'] == D.IMAGE and observed['agentImage'] == D.AGENT_IMAGE and inputs['sourceCommit'] == D.IMAGE_SOURCE, 'MAINLINE_AI_IMAGE_CHANGED')
    require(sha(old['ai-deployment-manifest.json']) == D.PARENT)
    expected = D.derive(old.__getitem__, web.__getitem__)
    files['deployment-common.py'] = old['operations/deployment-common.py']
    files.update({'web/'+n: b for n, b in web.items()})
    require(inputs['api']['parentImage'] == API_IMAGE_PARENT and D.IMAGE == D.OLD_IMAGE and inputs['agent'] == dict(parentImage=D.OLD_AGENT_IMAGE, unchanged=True)
            and observed['agentUnchanged'] is True and observed['status'] == 'creation-review28-images-built-not-deployed')
    value = dict(files={n: base64.b64encode(b).decode() for n, b in files.items()}, pins={n: sha(b) for n, b in files.items()},
        runtimeManifestSha256=sha(expected['ai-deployment-manifest.json']), imageInputs=inputs, imageReceipt=image_receipt(inputs, observed, files['build-images.py']),
        web=dict(manifestSha256=D.WEB, sourceManifestSha256=D.WEB_SOURCE, sourceCommit=D.SOURCE, files=D.WEB_FILES))
    raw = canonical(value)
    text = blob(commit, HERE+'run-template.py').decode()
    receipt_folder = observed['unit']
    for k, v in dict(BUNDLE=base64.b85encode(gzip.compress(raw, mtime=0)).decode(), BUNDLE_SHA=sha(raw), SOURCE_COMMIT=commit, RECEIPT_FOLDER=receipt_folder).items():
        marker = k+' = None'; require(text.count(marker) == 1); text = text.replace(marker, k+' = '+repr(v))
    compile(text, 'creation-review30-switch.py', 'exec')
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
compile(raw,'creation-review30-switch.py','exec')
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
        '01预检切换条件.txt': ('preflight-creation-review30', UNIT+'preflight-'+commit[:12], 'creation-review30-preflight-launched',
            '核对镜像回执（API 镜像沿用 review28，不变）、旧版运行目录、上次成功切换记录、现有短信配置和众筹表结构。后台任务会保存检查日志；不切换服务、不修改数据库、不发送短信。'),
        '03执行切换.txt': ('switch-creation-review30-service', UNIT+commit[:12], 'creation-review30-switch-background-launched',
            '先关闭入口，加密备份并验证应用和登录数据库可恢复，再换上新的管理后台网页（页面和功能不变，首屏样式文件从约 180 KiB 减到约 60 KiB）。API 镜像、众筹开关、数据库结构、短信密钥、协议版本和登录插件都不变。现有运行单元会重启；通过健康检查后开放入口。失败时恢复旧运行版本一次；不自动恢复数据库，已清理的过期验证码记录不会因回退恢复。不构建 APP、不测试支付、不发送短信。'),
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
    p = argparse.ArgumentParser(); p.add_argument('commit'); p.add_argument('live_runtime'); p.add_argument('built_web'); p.add_argument('destination')
    a = p.parse_args()
    manifest = json.loads((Path(a.live_runtime)/'ai-deployment-manifest.json').read_bytes())
    old = read_tree(a.live_runtime, ['ai-deployment-manifest.json', *manifest['files']])
    built = json.loads((Path(a.built_web)/'management-web-manifest.json').read_bytes())
    web = read_tree(a.built_web, ['management-web-manifest.json', *[row['path'] for row in built['files']]])
    print(json.dumps(export(a.commit, old, web, a.destination)))
