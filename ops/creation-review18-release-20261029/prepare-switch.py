"""Export the sealed creation-review-18 switch from committed tools, the digest-pinned live creation-review-17 runtime,
the observed creation-review-18 image build receipt and the login-service plugin built from one commit.

Shared algorithms come byte-for-byte from the 2026-10-08 feed switch controller commit, which ran on this host
(feed 2026-10-08 through creation-review-17 2026-10-29). The new API image is proven by its build receipt and the sealed
image archive inputs; the engine image is unchanged and re-proven by its own creation-review-12 proof; the web is
unchanged. The plugin is pinned by build-plugin.py's record and its source must be unchanged at the controller commit.
The package also carries the nginx step (nginx-real-ip.py) and the server-configuration step (native-auth-config.py).
"""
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
OWN = ['derive-runtime.py', 'switch.py', 'database.py', 'retention.py', 'viewing-history-install.sql', 'viewing-history-catalog.sql', 'viewing-history-catalog.json', 'identity.py', 'native.py', 'nginx-real-ip.py', 'mobile-auth-install.sql',
    'mobile-auth-catalog.sql', 'mobile-auth-catalog.json']
HERE = 'ops/creation-review18-release-20261029/'
IMAGE_TOOLS = HERE  # Image build tool and observed receipt live beside the switch.
IMAGE_ARCHIVE = 'deliverables/creation-review18-release-20261029-images-v1/creation-review18-images-20261029-v1.tar.gz'
IMAGE_ARCHIVE_SHA = 'c05390a5c90f6a7ff3be0cc56a51153c1d45b83ba88e2898bbf9eb934f785322'
UNIT = 'ido-creation-review18-switch-'
FILENAME = 'creation-review18-switch-20261029-v2.py.gz'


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


def image_receipt(inputs, observed):
    """The exact receipt build-images.py wrote on the host, from the sealed inputs plus the observed image ids."""
    B = load('build-images.py', (ROOT/IMAGE_TOOLS/'build-images.py').read_bytes())
    api = inputs['api']
    api_proof = dict(status='review18-api-source-verified', sourceCommit=inputs['sourceCommit'], contract='commerce-checkout-v2', bootstrap=B.BOOTSTRAP,
        serverFiles=api['serverFiles'], changedServerFiles=api['changedServerFiles'], addedServerFiles=api['addedServerFiles'],
        schemaHead='0138_designer_order_intents', manufacturingBoundary=True, designZones=True, storePhotos=True, artworkStyleByProcess=True,
        darkMotifOnWhite=True, aiWorkerNotGating=True, passCausesLogged=True, designerPosition=True, designerSizeLimits=True,
        unlicensedCharactersDeclined=True, modelCards=True, designStyles=True, deviationDelivery=True, userColoursKept=True, typesetText=True,
        designDirections=True, viewingHistory=True, multiCategoryProcesses=True, presentationStores=True, orderListBuckets=True, variantNames=True, avatarMaterials=True, merchantOrderVariants=True, storeDashboardTodos=True, merchantProductSearch=True, storeLogoUploads=True, afterSaleReasonFilter=True, platformBackOffice=True, storePasswordSignIn=True, mobileNativeAuth=True, smsAlertsEnabled=False, agentImageValidation='disabled', schemaChanges=0, databaseWrites=0, paymentCalled=False)
    agent_proof = dict(B.AGENT_PARENT_PROOF)  # The unchanged engine's own proof, re-run by the build.
    receipt = dict(status='creation-review18-images-built-not-deployed', sourceCommit=inputs['sourceCommit'], apiImage=observed['apiImage'], agentImage=observed['agentImage'],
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
    # The login-service plugin: built from one commit by build-plugin.py; that source must be unchanged here, and the
    # API image's server code must be this commit's (the plugin source is the only server change after the image).
    record, jar = json.loads(web['plugin.json']), web['ido-native-auth.jar']
    require(set(record) == {'commit', 'sha256', 'bytes', 'unitTests', 'image'} and re.fullmatch('[a-f0-9]{40}', record['commit']) is not None
            and sha(jar) == record['sha256'] and len(jar) == record['bytes'] and record['unitTests'] >= 8 and jar[:4] == b'PK\x03\x04', 'MAINLINE_PLUGIN_RECORD')
    require(subprocess.run(['git', 'diff', '--quiet', record['commit'], commit, '--', 'server/identity/keycloak-native'], cwd=ROOT).returncode == 0, 'MAINLINE_PLUGIN_SOURCE_DRIFT')
    for path in (['server', ':(exclude)server/identity/keycloak-native'], ['ido-ai-engine/backend/app']):
        require(subprocess.run(['git', 'diff', '--quiet', D.IMAGE_SOURCE, commit, '--', *path], cwd=ROOT).returncode == 0, 'MAINLINE_SERVER_SOURCE_DRIFT')
    D.PLUGIN, D.PLUGIN_SOURCE = record['sha256'], record['commit']
    web = {'ido-native-auth.jar': jar}
    packed = (ROOT/IMAGE_ARCHIVE).read_bytes(); require(sha(packed) == IMAGE_ARCHIVE_SHA)
    with tarfile.open(fileobj=io.BytesIO(packed), mode='r:gz') as archive:
        inputs = json.loads(archive.extractfile('context/inputs.json').read())
    observed = json.loads(blob(commit, IMAGE_TOOLS+'observed-image-receipt.json'))
    require(observed['apiImage'] == D.IMAGE and observed['agentImage'] == D.AGENT_IMAGE and inputs['sourceCommit'] == D.IMAGE_SOURCE, 'MAINLINE_AI_IMAGE_CHANGED')
    require(sha(old['ai-deployment-manifest.json']) == D.PARENT)
    expected = D.derive(old.__getitem__, web.__getitem__)
    files['deployment-common.py'] = old['operations/deployment-common.py']
    files['plugin/ido-native-auth.jar'] = jar
    require(inputs['api']['parentImage'] == D.OLD_IMAGE and inputs['agent'] == dict(parentImage=D.OLD_AGENT_IMAGE, unchanged=True)
            and observed['agentUnchanged'] is True and observed['status'] == 'creation-review18-images-built-not-deployed')
    value = dict(files={n: base64.b64encode(b).decode() for n, b in files.items()}, pins={n: sha(b) for n, b in files.items()},
        runtimeManifestSha256=sha(expected['ai-deployment-manifest.json']), imageInputs=inputs, imageReceipt=image_receipt(inputs, observed),
        plugin=dict(sha256=D.PLUGIN, sourceCommit=D.PLUGIN_SOURCE))
    raw = canonical(value)
    text = blob(commit, HERE+'run-template.py').decode()
    receipt_folder = observed['unit']
    for k, v in dict(BUNDLE=base64.b85encode(gzip.compress(raw, mtime=0)).decode(), BUNDLE_SHA=sha(raw), SOURCE_COMMIT=commit, RECEIPT_FOLDER=receipt_folder).items():
        marker = k+' = None'; require(text.count(marker) == 1); text = text.replace(marker, k+' = '+repr(v))
    compile(text, 'creation-review18-switch.py', 'exec')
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
compile(raw,'creation-review18-switch.py','exec')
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


STEPS = {
    'nginx-real-ip.py': """# 上传 {script} 到 /home/ecs-user/ 后整段执行一次（root 权限）。
# 作用：在 nginx 的 /mobile-candidate/ 里加一行 proxy_set_header X-Real-IP $remote_addr; 让后端拿到用户真实 IP。
# 先备份原文件，再做 nginx -t 语法检查，通过后才 reload；任何一步失败都会自动恢复原文件。重复执行不会重复添加。
echo "{sha}  /home/ecs-user/{script}" | sha256sum -c - && sudo -n python3 -I -B /home/ecs-user/{script}
""",
    'native-auth-config.py': """# 上传 {script} 到 /home/ecs-user/ 后执行一次（root 权限，需要在终端里输入）。
# 作用：在服务器上生成应用内登录用的内部密钥，并提示你输入阿里云发短信专用的 AccessKey ID 和 Secret（输入时不显示）。
# 写入 /etc/ido-mobile-native-auth/20261029-v1/（只有服务进程能读）。不会打印任何密钥；已存在时拒绝覆盖。
echo "{sha}  /home/ecs-user/{script}" | sha256sum -c - && sudo python3 -I -B /home/ecs-user/{script}
""",
}


def export(commit, old, web, destination):
    raw, expected, value = assemble(commit, old, web)
    packed = gzip.compress(raw, mtime=0)
    common = dict(filename=FILENAME, size=len(packed), size_plus=len(packed)+1, packed_sha=sha(packed), raw_sha=sha(raw))
    stages = {
        '01预检切换条件.txt': ('preflight-creation-review18', UNIT+'preflight-'+commit[:12], 'creation-review18-preflight-launched',
            '只读预检：核对新的 API 镜像、登录服务插件、构建回执、运行目录、进度锁、上一次（10-29 creation-review-17）切换记录、nginx 是否已写入真实 IP、服务器上的应用内登录配置文件；不写文件、不停服务、不改数据库，也不显示任何密钥。'),
        '03执行切换.txt': ('switch-creation-review18-service', UNIT+commit[:12], 'creation-review18-switch-background-launched',
            '会关闭入口、加密备份应用数据库和登录服务数据库并在隔离容器验证恢复，安装短信登录的数据表，再切换到新的 API（APP 内登录：短信验证码登录、首次验证自动注册、密码登录、短信找回密码）和登录服务插件（启动时自动完成账号设置），入口代理把真实 IP 交给 API；启动后核对登录服务设置和登录接口再开放；管理后台网页、AI 引擎和入口路由不变；失败自动恢复旧服务（数据表和登录服务设置保留，旧版照常可用）；不调用付费模型，不构建 APP。'),
    }
    assets = {FILENAME: packed}
    # The two steps before the switch (root, run once each): nginx's client address, and the server-only configuration.
    for script, text in (('nginx-real-ip.py', '00a设置真实IP.txt'), ('native-auth-config.py', '00b准备应用内登录配置.txt')):
        raw_step = blob(commit, HERE + script); assets[script] = raw_step
        assets[text] = STEPS[script].format(script=script, sha=sha(raw_step)).encode()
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
    p = argparse.ArgumentParser(); p.add_argument('commit'); p.add_argument('live_runtime'); p.add_argument('plugin_record'); p.add_argument('destination')
    a = p.parse_args()
    manifest = json.loads((Path(a.live_runtime)/'ai-deployment-manifest.json').read_bytes())
    old = read_tree(a.live_runtime, ['ai-deployment-manifest.json', *manifest['files']])
    record = Path(a.plugin_record)
    web = {'plugin.json': record.read_bytes(), 'ido-native-auth.jar': record.with_suffix('.jar').read_bytes()}
    print(json.dumps(export(a.commit, old, web, a.destination)))
