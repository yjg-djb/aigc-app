"""Export the review33 forward recovery: recover.py from a commit, sealed with Codex's v2 controller (the one that ran
ido-unified-switch-8147415d3844), the cross-checked hotfix receipt and the review33 v1/v2 runtime pins derived locally
from the verified live review32 copy. Writes the operator's preflight, recovery and status commands. No host connection.

Refuses unless the locally derived review33 v1 template equals the host's recorded state (efc86215...).
"""
import argparse
import base64
import gzip
import hashlib
import json
from pathlib import Path
import re
import subprocess
import types

ROOT = Path(__file__).resolve().parents[2]
HERE = 'ops/hotfix-0148-20261107/'
CODEX_ARCHIVE_SHA = 'd645079b224244f563b380dd7b26845eef77810920fbcfdd6a113f263e6d542e'
CODEX_SCRIPT_SHA = '9132969d856fbd4065afc2862048f9c4c21856216d89dbb47891bc55cbfdadc4'
REVIEW32_MANIFEST = 'b38d5af0c7157bfa56cea897fab162b30ffe7ca3df6fe24684edc12271e66501'
V1_TEMPLATE = 'efc8621592952ac2bd2c8c77f94b4f419b227ed153f71570236c15ad248ae71d'   # host state.json after the failed switch
ORIGINAL = dict(apiParentImage='sha256:66515b6db4640850f968d6686823e6373e028b05b9eb5474516ff8d9398294e7',
                agentParentImage='sha256:78161170d217f959d7918144e1c190fe2654361a3c93f7d309080ecada944d23',
                sourceCommit='e6a90734c394ceb3b66236c9c619289207a2ab6d',
                apiImage='sha256:ccf93ac3a37af9a2293150a6423e8ea1a59ed71b0ae1d3cc12d5caf4c42f40a3',
                agentImage='sha256:d614d73b4d8583c44e2340c1d62c8d854bf06af6f51116be73f0fe21550e79f1')
V2_PINS = dict(manifest='a15e8053562dbfbfb2f460dd7877d9059be0077957b9121e9ffe71e1ff42e668', template='5af2c2844c89e62e28c42f577cbc7c45fb3777a47045725f179c3e28af740a51')  # attempt 1, host-confirmed
V3_PINS = dict(manifest='6044fd071be607ee0b8408e646834f0659a40b206785d6692317a3d1769ea5ea', template='afe186471cd4e90d08c62e43443b02938b9773883b380008831b785ebb233a82')  # attempt 2: manifest from its preflight, template from host state.json
V4_MANIFEST = 'ae7a4126836aa6af6d2344679276e28b93fd9018348c11a461d8782843c149cc'  # attempt 3, from its host preflight
V5_PINS = dict(manifest='b7f11e7e508294e1aabd554c29ede4752d1b15f32516b9b706a60580cfcef961', template='66a63b0588a78c5a6415e7deddd518be96f892a463b2fb26c1e905f7bf79488a')  # attempt 4 (its handoff; manifest confirmed by its host preflight)
FAILED_RUNNER_SHA = '2dad00927e5e8175ec219927542c3394dd80237ec53301c5622f3c8424ae9994'  # attempt 4 run.py (recovery-v4 handoff scriptSha256)
NAME = 'review33-recovery-20261107-v5'


def require(ok, code='RECOVERY_EXPORT_REFUSED'):
    if not ok: raise ValueError(code)


def sha(raw): return hashlib.sha256(raw).hexdigest()


def blob(commit, name): return subprocess.check_output(['git', 'show', commit + ':' + name], cwd=ROOT)


def module(name, raw, path='/export/' + 'x'):
    m = types.ModuleType(name); m.__file__ = path; exec(compile(raw, path, 'exec'), m.__dict__); return m


def codex_script(archive):
    packed = Path(archive).read_bytes(); require(sha(packed) == CODEX_ARCHIVE_SHA, 'RECOVERY_EXPORT_CODEX_ARCHIVE')
    raw = gzip.decompress(packed); require(sha(raw) == CODEX_SCRIPT_SHA, 'RECOVERY_EXPORT_CODEX_SCRIPT')
    return raw


def local_derivation(recover_source, codex_raw, receipt, before_image, v3_image, v4_image, live32):
    """Run the sealed module's own derivation code against the local verified review32 copy."""
    M = module('recover_export', recover_source)
    M.CODEX_ENTRY, M.CODEX_ENTRY_SHA, M.HOTFIX_RECEIPT = base64.b85encode(gzip.compress(codex_raw, mtime=0)).decode(), sha(codex_raw), receipt
    U = M.sealed_codex(Path('/export/run.py'))
    value, files = U.payload()
    D1 = U.load('export_derive', files['derive-unified.py'], '/export/derive-unified.py')
    D1.CORE = U.load('export_core', files['core-derive.py'], '/export/core-derive.py'); D1.bind(ORIGINAL)
    live32 = Path(live32); require(sha((live32/'ai-deployment-manifest.json').read_bytes()) == REVIEW32_MANIFEST, 'RECOVERY_EXPORT_LIVE32')
    read32 = lambda n: (live32/n).read_bytes()
    web = {n.removeprefix('web/'): b for n, b in files.items() if n.startswith('web/')}
    Db = M.derive_variant(U, files, D1, 'v2', M.V2_ROOT, before_image['sourceCommit'], before_image['apiImage'], False)
    D3 = M.derive_variant(U, files, D1, 'v3', M.V3_ROOT, v3_image['sourceCommit'], v3_image['apiImage'], True)
    D4 = M.derive_variant(U, files, D1, 'v4', M.V4_ROOT, v3_image['sourceCommit'], v3_image['apiImage'], True, True)
    D5 = M.derive_variant(U, files, D1, 'v5', M.V5_ROOT, v4_image['sourceCommit'], v4_image['apiImage'], True, True)
    D6 = M.derive_variant(U, files, D1, 'v6', M.V6_ROOT, receipt['sourceCommit'], receipt['apiImage'], True, True)
    e1, e2, e3, e4, e5, e6 = (D.derive(read32, web.__getitem__) for D in (D1, Db, D3, D4, D5, D6))
    pins = lambda e: dict(manifest=sha(e['ai-deployment-manifest.json']), template=sha(e['runtime/linux-runtime-template.json']))
    require(pins(e1)['template'] == V1_TEMPLATE, 'RECOVERY_EXPORT_V1_TEMPLATE')
    require(pins(e2) == V2_PINS, 'RECOVERY_EXPORT_V2_PINS')
    require(pins(e3) == V3_PINS, 'RECOVERY_EXPORT_V3_PINS')
    require(pins(e4)['manifest'] == V4_MANIFEST and json.loads(e4['ai-deployment-manifest.json'])['newTemplateSha256'] == pins(e4)['template'], 'RECOVERY_EXPORT_V4_PINS')
    require(pins(e5) == V5_PINS, 'RECOVERY_EXPORT_V5_PINS')
    M.V2, M.V3, M.V4, M.V5, M.V6 = pins(e2), pins(e3), pins(e4), pins(e5), pins(e6)
    M.BEFORE_IMAGE = v4_image
    M.derived(D5, D6, read32, web)   # contract, edge and launcher, as the host will check
    return M, U, files, D1, D5, D6, e1, e2, e3, e4, e5, e6, pins(e1), pins(e2), pins(e3), pins(e4), pins(e5), pins(e6)


def seal(commit, codex_raw, receipt_record, before_record, v3_record, v4_record, live32):
    source = blob(commit, HERE + 'recover.py')
    receipt = receipt_record['receipt']
    require(sha((json.dumps(receipt, sort_keys=True) + '\n').encode()) == receipt_record['receiptSha256'], 'RECOVERY_EXPORT_RECEIPT')
    before_image = dict(apiImage=before_record['receipt']['apiImage'], sourceCommit=before_record['receipt']['sourceCommit'])
    require(sha((json.dumps(before_record['receipt'], sort_keys=True) + '\n').encode()) == before_record['receiptSha256'], 'RECOVERY_EXPORT_BEFORE_RECEIPT')
    require(sha((json.dumps(v3_record['receipt'], sort_keys=True) + '\n').encode()) == v3_record['receiptSha256'], 'RECOVERY_EXPORT_V3_RECEIPT')
    v3_image = dict(apiImage=v3_record['receipt']['apiImage'], sourceCommit=v3_record['receipt']['sourceCommit'])
    require(sha((json.dumps(v4_record['receipt'], sort_keys=True) + '\n').encode()) == v4_record['receiptSha256'], 'RECOVERY_EXPORT_V4_RECEIPT')
    v4_image = dict(apiImage=v4_record['receipt']['apiImage'], sourceCommit=v4_record['receipt']['sourceCommit'])
    *_, v1, v2, v3, v4, v5, v6 = local_derivation(source, codex_raw, receipt, before_image, v3_image, v4_image, live32)
    values = dict(CODEX_ENTRY=base64.b85encode(gzip.compress(codex_raw, mtime=0)).decode(), CODEX_ENTRY_SHA=sha(codex_raw),
        HOTFIX_RECEIPT=receipt, HOTFIX_RECEIPT_SHA=receipt_record['receiptSha256'], HOTFIX_FOLDER=receipt_record['unit'],
        BEFORE_IMAGE=v4_image, V1=v1, V2=v2, V3=v3, V4=v4, V5=v5, V6=v6, FAILED_RUNNER_SHA=FAILED_RUNNER_SHA, SOURCE_COMMIT=commit)
    text = source.decode()
    for key, value in values.items():
        marker = '\n' + key + ' = None'
        require(text.count(marker) == 1, 'RECOVERY_PIN_' + key); text = text.replace(marker, '\n' + key + ' = ' + repr(value), 1)
    raw = text.encode(); compile(raw, 'recover.py', 'exec')
    return raw, v1, v2, v3, v4, v5, v6


LAUNCH = '''# {title}
# 上传 {filename} 到 /home/ecs-user/（{size} 字节）。本段只执行一次。
sudo -n python3 -I -B - <<'IDO_REVIEW33_RECOVERY'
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
compile(raw,'recover.py','exec')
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
print(json.dumps(dict(status='review33-recovery-job-launched',unit='{unit}',action='{action}',log=str(folder/'progress.log'))))
IDO_REVIEW33_RECOVERY
'''


def export(commit, codex_archive, receipt_path, before_path, v3_path, v4_path, live32, destination):
    require(re.fullmatch('[a-f0-9]{40}', commit) is not None)
    record = json.loads((ROOT/receipt_path).read_bytes()) if not Path(receipt_path).is_absolute() else json.loads(Path(receipt_path).read_bytes())
    before = json.loads((ROOT/before_path).read_bytes())
    raw, v1, v2, v3, v4, v5, v6 = seal(commit, codex_script(codex_archive), record, before, json.loads((ROOT/v3_path).read_bytes()),
                                       json.loads((ROOT/v4_path).read_bytes()), live32)
    packed = gzip.compress(raw, mtime=0); filename = NAME + '.py.gz'
    jobs = {'preflight': ('ido-review33-recovery5-preflight-' + commit[:12], 'preflight-review33-recovery',
                          '第 1 步：恢复预检（只读核对；唯一写入是新建一个未被任何服务引用的 review33 v6 运行目录）'),
            'recover': ('ido-review33-recovery5-' + commit[:12], 'recover-review33-service',
                        '第 2 步：向前恢复（预检通过后才执行）。换用修复镜像启动一次，逐项核验后开放入口；失败则停服并记录，不回退数据库、不重试。')}
    assets = {filename: packed}
    for key, (unit, action, title) in jobs.items():
        command = LAUNCH.format(title=title, filename=filename, size=len(packed), size_plus=len(packed) + 1, packed_sha=sha(packed), raw_sha=sha(raw), unit=unit, action=action)
        compile(command.split("<<'IDO_REVIEW33_RECOVERY'\n", 1)[1].split('\nIDO_REVIEW33_RECOVERY', 1)[0], '<launcher>', 'exec')
        status = (f'sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\n'
                  f'sudo -n tail -n 15 /var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867/{unit}/progress.log\n')
        number = '01' if key == 'preflight' else '03'
        assets[f'{number}{"恢复预检" if key == "preflight" else "向前恢复"}.txt'] = command.encode()
        assets[f'{int(number) + 1:02d}查看{"预检" if key == "preflight" else "恢复"}结果.txt'] = status.encode()
    report = dict(controllerCommit=commit, archive=filename, archiveSha256=sha(packed), archiveBytes=len(packed), scriptSha256=sha(raw),
        codexControllerSha256=CODEX_SCRIPT_SHA, hotfixReceiptSha256=record['receiptSha256'], hotfixImage=record['receipt']['apiImage'],
        review33v1=v1, review33v2=v2, review33v3=v3, review33v4=v4, review33v5=v5, review33v6=v6, failedAttempt='creation-review33-recovery-20261107-v4', units={k: v[0] for k, v in jobs.items()}, migrationsExecuted=0, automaticDatabaseRestore=False,
        remoteExecutionPending=True, mobileBuilds=0)
    assets['recovery-handoff.json'] = (json.dumps(report, indent=2) + '\n').encode()
    destination = Path(destination); destination.mkdir(parents=True, exist_ok=True)
    for name, data in assets.items():
        path = destination/name; require(not path.exists() or path.read_bytes() == data, 'RECOVERY_EXPORT_EXISTS'); path.write_bytes(data)
    return report


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    for a in ('commit', 'codex_archive', 'receipt', 'before_receipt', 'v3_receipt', 'v4_receipt', 'live32', 'destination'): p.add_argument(a)
    a = p.parse_args()
    print(json.dumps(export(a.commit, a.codex_archive, a.receipt, a.before_receipt, a.v3_receipt, a.v4_receipt, a.live32, a.destination), indent=1))
