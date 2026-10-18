"""Export the sealed photos-fix switch from committed tools, the digest-pinned live composition runtime, the two
observed image build receipts (store-photos API, creation-fix engine) and a management web built from one committed
source.

Shared algorithms come byte-for-byte from the 2026-10-08 feed switch controller commit, which ran on this host
(feed 2026-10-08; management-link, management-ux and mainline v2 2026-10-14; mainline web 2026-10-15; mainline-ai
2026-10-17; composition 2026-10-18). Each new image is proven by its own 2026-10-18 build receipt and sealed archive.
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
OWN = ['derive-runtime.py', 'switch.py', 'database.py', 'retention.py']
HERE = 'ops/creation-fix-release-20261018/'
API_TOOLS = 'ops/store-photos-release-20261018/'
API_ARCHIVE = 'deliverables/store-photos-release-20261018-images-v1/store-photos-images-20261018-v1.tar.gz'
API_ARCHIVE_SHA = '3dcefbd8599d62c390d18a1d3068c55861a4bceba8bcb2feaedf8b149dd02817'
AGENT_ARCHIVE = 'deliverables/creation-fix-release-20261018-images-v1/creation-fix-images-20261018-v1.tar.gz'
AGENT_ARCHIVE_SHA = '0dd77da82c2335422bf83e8dc99522ca3296541df7cde6008b8c8fb56eaa4a16'
UNIT = 'ido-photos-fix-switch-'
FILENAME = 'photos-fix-switch-20261018-v1.py.gz'


def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def require(ok, code='PHOTOS_FIX_EXPORT_REFUSED'):
    if not ok: raise ValueError(code)


def blob(commit, name):
    require(re.fullmatch('[a-f0-9]{40}', commit) is not None)
    return subprocess.check_output(['git', 'show', commit+':'+name], cwd=ROOT)


def load(name, raw):
    m = types.ModuleType(name); m.__file__ = str(ROOT/HERE/name)
    exec(compile(raw, m.__file__, 'exec'), m.__dict__); return m


def archive_inputs(path, expected):
    packed = (ROOT/path).read_bytes(); require(sha(packed) == expected, 'PHOTOS_FIX_IMAGE_ARCHIVE_CHANGED')
    with tarfile.open(fileobj=io.BytesIO(packed), mode='r:gz') as archive:
        return json.loads(archive.extractfile('context/inputs.json').read())


def same(observed, derived):
    """Every field the operator saw equals the reconstruction (the screenshot shows a subset of nested proofs)."""
    return all(k in derived and (same(v, derived[k]) if isinstance(v, dict) and isinstance(derived[k], dict) else v == derived[k]) for k, v in observed.items())


def api_receipt(A, inputs, observed):
    """The exact receipt store-photos build-images.py wrote on the host."""
    api = inputs['api']
    proof = dict(status='photos-api-source-verified', sourceCommit=inputs['sourceCommit'], contract='commerce-checkout-v2', bootstrap=A.BOOTSTRAP,
        serverFiles=api['serverFiles'], changedServerFiles=api['changedServerFiles'], addedServerFiles=api['addedServerFiles'],
        schemaHead='0138_designer_order_intents', manufacturingBoundary=True, designZones=True, storePhotos=True, smsAlertsEnabled=False,
        agentImageValidation='disabled', schemaChanges=0, databaseWrites=0, paymentCalled=False)
    receipt = dict(status='store-photos-images-built-not-deployed', sourceCommit=inputs['sourceCommit'], apiImage=observed['apiImage'], agentImage=A.AGENT_PARENT,
        apiParentImage=A.API_PARENT, agentParentImage=A.AGENT_PARENT, runtime=observed['runtime'], apiProof=proof, agentUnchanged=True,
        imagesBuilt=1, servicesChanged=False, databaseWrites=0, mobileBuilds=0, paidCalls=0)
    require(same({k: v for k, v in observed.items() if k not in ('evidence', 'unit', 'systemd')}, receipt), 'PHOTOS_FIX_API_RECEIPT')
    return receipt


def agent_receipt(E, inputs, observed):
    """The exact receipt creation-fix build-images.py wrote on the host."""
    proof = dict(sourceCommit=inputs['sourceCommit'], **E.AGENT_PROOF_KEYS)
    receipt = dict(status='creation-fix-images-built-not-deployed', sourceCommit=inputs['sourceCommit'], agentImage=observed['agentImage'],
        agentParentImage=E.AGENT_PARENT, apiLiveImage=E.API_LIVE, runtime=observed['runtime'], agentProof=proof,
        imagesBuilt=1, servicesChanged=False, databaseWrites=0, mobileBuilds=0, paidCalls=0)
    require(same({k: v for k, v in observed.items() if k not in ('evidence', 'unit', 'systemd')}, receipt), 'PHOTOS_FIX_AGENT_RECEIPT')
    return receipt


def assemble(commit, old, web):
    files = {n: blob(LIBRARY_COMMIT, 'ops/'+n) for n in LIBRARIES}
    files.update({n: blob(LIBRARY_COMMIT, 'ops/'+n) for n in FEED_FILES})
    files.update({n: blob(commit, HERE+n) for n in OWN})
    files['api-build-images.py'] = blob(commit, API_TOOLS+'build-images.py')
    files['agent-build-images.py'] = blob(commit, HERE+'build-images.py')
    A, E = load('api-build-images.py', files['api-build-images.py']), load('agent-build-images.py', files['agent-build-images.py'])
    D = load('derive-runtime.py', files['derive-runtime.py'])
    built = web['management-web-manifest.json']
    D.WEB, D.WEB_SOURCE = sha(built), json.loads(built)['sourceManifestSha256']
    D.WEB_FILES = len(json.loads(built)['files'])
    inputs = dict(api=archive_inputs(API_ARCHIVE, API_ARCHIVE_SHA), agent=archive_inputs(AGENT_ARCHIVE, AGENT_ARCHIVE_SHA))
    observed = dict(api=json.loads(blob(commit, API_TOOLS+'observed-image-receipt.json')), agent=json.loads(blob(commit, HERE+'observed-image-receipt.json')))
    D.SOURCE = json.loads(built)['sourceCommits']['baseline']
    require(re.fullmatch('[a-f0-9]{40}', D.SOURCE) is not None and json.loads(built)['sourceCommits'] == dict(baseline=D.SOURCE, pricing=D.SOURCE), 'PHOTOS_FIX_WEB_SOURCE_COMMIT')
    # The web may be built from a later commit than the images; the server and engine code it talks to must be identical.
    for source, path in ((D.API_SOURCE, 'server'), (D.AGENT_SOURCE, 'ido-ai-engine/backend/app')):
        require(subprocess.run(['git', 'diff', '--quiet', source, D.SOURCE, '--', path], cwd=ROOT).returncode == 0, 'PHOTOS_FIX_WEB_SOURCE_DRIFT')
    require(observed['api']['apiImage'] == D.IMAGE and inputs['api']['sourceCommit'] == D.API_SOURCE
            and observed['agent']['agentImage'] == D.AGENT_IMAGE and inputs['agent']['sourceCommit'] == D.AGENT_SOURCE, 'PHOTOS_FIX_IMAGE_CHANGED')
    require(inputs['api']['api']['parentImage'] == D.OLD_IMAGE == A.API_PARENT and inputs['agent']['agent']['parentImage'] == D.OLD_AGENT_IMAGE == E.AGENT_PARENT
            and A.AGENT_PARENT == D.OLD_AGENT_IMAGE and E.API_LIVE == D.OLD_IMAGE, 'PHOTOS_FIX_IMAGE_PARENTS')
    require(sha(old['ai-deployment-manifest.json']) == D.PARENT)
    expected = D.derive(old.__getitem__, web.__getitem__)
    files['deployment-common.py'] = old['operations/deployment-common.py']
    files.update({'web/'+n: b for n, b in web.items()})
    receipts = dict(api=api_receipt(A, inputs['api'], observed['api']), agent=agent_receipt(E, inputs['agent'], observed['agent']))
    value = dict(files={n: base64.b64encode(b).decode() for n, b in files.items()}, pins={n: sha(b) for n, b in files.items()},
        runtimeManifestSha256=sha(expected['ai-deployment-manifest.json']), imageInputs=inputs, imageReceipts=receipts,
        web=dict(manifestSha256=D.WEB, sourceManifestSha256=D.WEB_SOURCE, sourceCommit=D.SOURCE, files=D.WEB_FILES))
    raw = canonical(value)
    text = blob(commit, HERE+'run-template.py').decode()
    folders = dict(api=observed['api']['unit'], agent=observed['agent']['unit'])
    for k, v in dict(BUNDLE=base64.b85encode(gzip.compress(raw, mtime=0)).decode(), BUNDLE_SHA=sha(raw), SOURCE_COMMIT=commit, RECEIPT_FOLDERS=folders).items():
        marker = k+' = None'; require(text.count(marker) == 1); text = text.replace(marker, k+' = '+repr(v))
    compile(text, 'photos-fix-switch.py', 'exec')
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
compile(raw,'photos-fix-switch.py','exec')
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
        '01预检切换条件.txt': ('preflight-photos-fix', UNIT+'preflight-'+commit[:12], 'photos-fix-preflight-launched',
            '只读预检：核对两个新镜像、两份构建回执、运行目录、进度锁和上一次（10-18 composition）切换记录；不写文件、不停服务、不改数据库。'),
        '03执行切换.txt': ('switch-photos-fix-service', UNIT+commit[:12], 'photos-fix-switch-background-launched',
            '会关闭入口、加密备份并在隔离容器验证恢复，再切换到新的 API（店铺商品照片）、AI 引擎（修复创作失败）和管理网页（照片上传），'
            '并让入口按图片规格转发店铺照片；失败自动恢复旧服务；不改数据库结构，不调用付费模型，不构建 APP。'),
    }
    assets = {FILENAME: packed}
    report = dict(controllerCommit=commit, libraryCommit=LIBRARY_COMMIT, archiveSha256=sha(packed), archiveBytes=len(packed), scriptSha256=sha(raw),
        runtimeManifestSha256=value['runtimeManifestSha256'], runtimeTemplateSha256=sha(expected['runtime/linux-runtime-template.json']),
        servedWebManifestSha256=sha(expected['management-web/management-web-manifest.json']), image=value['imageReceipts']['api']['apiImage'],
        agentImage=value['imageReceipts']['agent']['agentImage'], webSourceCommit=value['web']['sourceCommit'],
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
        path = destination/n; require(not path.exists() or path.read_bytes() == b, 'PHOTOS_FIX_EXPORT_EXISTS'); path.write_bytes(b)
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
