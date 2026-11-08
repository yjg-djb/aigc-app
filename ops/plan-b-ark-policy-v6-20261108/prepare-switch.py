"""Export plan B: switch.py and transition.py from a commit, sealed with the exact recovery-v5 controller (which embeds
Codex's v2 controller), the review33 v7 pins derived locally from the verified live review32 copy, and the plan digest.
Writes the operator's preflight, switch and status commands. No host connection.

Refuses unless the locally derived review33 v6 equals the live pins (c6e71c59 / 89c7bfa1) and v7 differs from it only in
the two Agent variables.

  python -I prepare-switch.py COMMIT RECOVERY_V5_ARCHIVE LIVE_REVIEW32_COPY DESTINATION
"""
import argparse
import base64
import gzip
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import subprocess
import types

ROOT = Path(__file__).resolve().parents[2]
HERE = 'ops/plan-b-ark-policy-v6-20261108/'
RECOVERY_ARCHIVE_SHA = '3b9bf6ae282cf07e101f02113e5813c08eac42e466c76d28d8d6b307974d971a'
NAME = 'review33-plan-b-20261109-v4'   # v1 (5069b67b7) preflight E21; v2 (a5d4dbd68) preflight E22; v3 (eeac70bcf) switch E23
PRIVATE = '/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867'


def require(ok, code='PLAN_B_EXPORT_REFUSED'):
    if not ok: raise ValueError(code)


def sha(raw): return hashlib.sha256(raw).hexdigest()


def blob(commit, name): return subprocess.check_output(['git', 'show', commit + ':' + name], cwd=ROOT)


def module(name, raw, path):
    m = types.ModuleType(name); m.__file__ = path; exec(compile(raw, path, 'exec'), m.__dict__); return m


def original_bindings():
    spec = importlib.util.spec_from_file_location('prepare_recovery', ROOT / 'ops/hotfix-0148-20261107/prepare-recovery.py')
    P = importlib.util.module_from_spec(spec); spec.loader.exec_module(P)
    return P.ORIGINAL


def recovery_script(archive):
    packed = Path(archive).read_bytes(); require(sha(packed) == RECOVERY_ARCHIVE_SHA, 'PLAN_B_EXPORT_RECOVERY_ARCHIVE')
    return gzip.decompress(packed)


def encode(raw): return base64.b85encode(gzip.compress(raw, mtime=0)).decode()


def local_derivation(switch_source, recovery_raw, live32):
    """Run the controller's own derivation (the sealed recovery's derive_variant + the Agent step) on the local copy."""
    X = module('plan_b_export', switch_source, '/export/switch.py')
    require(sha(recovery_raw) == X.RECOVERY_SCRIPT_SHA, 'PLAN_B_EXPORT_RECOVERY_SCRIPT')
    R = module('plan_b_export_recovery', recovery_raw, '/export/recover.py')
    U = R.sealed_codex(Path('/export/run.py'))
    value, files = U.payload()
    D1 = U.load('export_derive', files['derive-unified.py'], '/export/derive-unified.py')
    D1.CORE = U.load('export_core', files['core-derive.py'], '/export/core-derive.py'); D1.bind(original_bindings())
    live32 = Path(live32)
    read32 = lambda n: (live32 / n).read_bytes()
    web = {n.removeprefix('web/'): b for n, b in files.items() if n.startswith('web/')}
    e1 = D1.derive(read32, web.__getitem__)
    require(sha(e1['ai-deployment-manifest.json']) == R.V1['manifest'] and sha(e1['runtime/linux-runtime-template.json']) == R.V1['template'],
            'PLAN_B_EXPORT_V1')
    Dv6, Dv7, e6, e7, v7 = X.derive_both(R, U, files, D1, read32, web)
    environment = json.loads(e6['runtime/linux-runtime-template.json'])['compose']['services']['agent']['environment']
    new = X.allowance_manifest(6, X.NEW_ALLOWANCE, X.ark_configuration(environment))
    plan = sha(X.canonical(dict(manifest=new, policy_sha256=X.NEW_POLICY)).encode())   # app.models.allowance_plan plan_sha256
    return X, R, U, files, D1, Dv6, Dv7, e6, e7, v7, plan, new


def seal(commit, recovery_raw, live32):
    source = blob(commit, HERE + 'switch.py')
    transition = blob(commit, HERE + 'transition.py')
    X, *_, v7, plan, manifest = local_derivation(source, recovery_raw, live32)
    values = dict(RECOVERY_ENTRY=encode(recovery_raw), TRANSITION_ENTRY=encode(transition), TRANSITION_SHA=sha(transition),
                  V7=v7, PLAN_SHA=plan, SOURCE_COMMIT=commit)
    text = source.decode()
    for key, value in values.items():
        marker = '\n' + key + ' = None'
        require(text.count(marker) == 1, 'PLAN_B_PIN_' + key); text = text.replace(marker, '\n' + key + ' = ' + repr(value), 1)
    raw = text.encode(); compile(raw, 'switch.py', 'exec')
    return raw, v7, plan, manifest, sha(transition)


LAUNCH = '''# {title}
# 上传 {filename} 到 /home/ecs-user/（{size} 字节）。本段只执行一次。
sudo -n python3 -I -B - <<'IDO_REVIEW33_PLAN_B'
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
compile(raw,'switch.py','exec')
os.umask(0o077)
private=Path('{private}')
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
print(json.dumps(dict(status='plan-b-job-launched',unit='{unit}',action='{action}',log=str(folder/'progress.log'))))
IDO_REVIEW33_PLAN_B
'''

README = '''方案 B：展示 Agent 的 Ark 策略 v3 → v6（穿戴展示、车膜展示变为可用）
控制器提交 {commit}；压缩包 {filename}（{size} 字节，sha256 {packed_sha}）。

做什么：review33 v6（当前在线）→ review33 v7。v7 与 v6 只差 Agent 的两个变量
（DIRECT_ARK_POLICY_VERSION=6、DIRECT_ARK_ALLOWANCE_ID={allowance}）；API 镜像、Agent 镜像、数据库结构都不变，不迁移，不构建 APP。
数据库只改一笔事务：新增 v6 额度记录，把 image / vision 两个绑定指向它；旧额度保留不吊销。

顺序（每一步看到结果再做下一步）：
1. 上传 {filename} 到 /home/ecs-user/。
2. 执行「01方案B预检.txt」，再执行「02查看预检结果.txt」，把最后的结果行发给我。预检只读，唯一写入是新建一个未被任何服务引用的 v7 运行目录。
3. 我确认预检结果后，再执行「03方案B切换.txt」，然后用「04查看切换结果.txt」查看。
   切换期间会关闭入口、备份并在隔离副本上演练事务和回退，停服约几分钟，启动 v7 后核验再开放。
   失败时自动处理：事务前失败 → 原样回到 v6；事务后失败且新额度从未被调用 → 先执行回退事务再回到 v6；
   其它情况 → 保持停服并记录 recovery-required，不重试、不恢复数据库，等我分析。
4. 成功后到平台「AI 运营设置」设置月度上限：生图 500、视觉审核 2000、提醒线 80%。

不要重复执行任何一段命令；每段只执行一次。
'''


def export(commit, recovery_archive, live32, destination):
    require(re.fullmatch('[a-f0-9]{40}', commit) is not None)
    recovery_raw = recovery_script(recovery_archive)
    raw, v7, plan, manifest, transition_sha = seal(commit, recovery_raw, live32)
    packed = gzip.compress(raw, mtime=0); filename = NAME + '.py.gz'
    jobs = {'preflight': ('ido-review33-planb-preflight-' + commit[:12], 'preflight-plan-b',
                          '第 1 步：方案 B 预检（只读核对；唯一写入是新建一个未被任何服务引用的 review33 v7 运行目录）'),
            'switch': ('ido-review33-planb-' + commit[:12], 'switch-plan-b',
                       '第 2 步：方案 B 切换（预检结果确认后才执行）。关闭入口、备份演练、停服、一笔事务、启动 v7、核验后开放；失败按说明自动处理。')}
    assets = {filename: packed}
    for key, (unit, action, title) in jobs.items():
        command = LAUNCH.format(title=title, filename=filename, size=len(packed), size_plus=len(packed) + 1, packed_sha=sha(packed),
                                raw_sha=sha(raw), unit=unit, action=action, private=PRIVATE)
        compile(command.split("<<'IDO_REVIEW33_PLAN_B'\n", 1)[1].split('\nIDO_REVIEW33_PLAN_B', 1)[0], '<launcher>', 'exec')
        status = (f'sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\n'
                  f'sudo -n tail -n 15 {PRIVATE}/{unit}/progress.log\n')
        number = '01' if key == 'preflight' else '03'
        assets[f'{number}{"方案B预检" if key == "preflight" else "方案B切换"}.txt'] = command.encode()
        assets[f'{int(number) + 1:02d}查看{"预检" if key == "preflight" else "切换"}结果.txt'] = status.encode()
    assets['00先看这里.txt'] = README.format(commit=commit, filename=filename, size=len(packed), packed_sha=sha(packed),
                                             allowance=manifest['allowance_id']).encode()
    report = dict(controllerCommit=commit, archive=filename, archiveSha256=sha(packed), archiveBytes=len(packed), scriptSha256=sha(raw),
        recoveryArchiveSha256=RECOVERY_ARCHIVE_SHA, transitionSha256=transition_sha, review33v7=v7, planSha256=plan,
        allowance=manifest['allowance_id'], units={k: v[0] for k, v in jobs.items()}, migrationsExecuted=0, automaticDatabaseRestore=False,
        remoteExecutionPending=True, mobileBuilds=0)
    assets['plan-b-handoff.json'] = (json.dumps(report, indent=2) + '\n').encode()
    destination = Path(destination); destination.mkdir(parents=True, exist_ok=True)
    for name, data in assets.items():
        path = destination / name; require(not path.exists() or path.read_bytes() == data, 'PLAN_B_EXPORT_EXISTS'); path.write_bytes(data)
    return report


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    for a in ('commit', 'recovery_archive', 'live32', 'destination'): p.add_argument(a)
    a = p.parse_args()
    print(json.dumps(export(a.commit, a.recovery_archive, a.live32, a.destination), indent=1))
