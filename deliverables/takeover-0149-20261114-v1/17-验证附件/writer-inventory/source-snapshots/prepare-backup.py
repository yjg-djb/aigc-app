"""Export the daily database backup: backup.py from a commit, sealed with Codex's backup module taken from the sealed
review33 controller (recovery-v5 archive -> Codex v2 -> payload management/backup-rehearsal.py). Writes the operator's
install and status commands. No host connection.

  python -I prepare-backup.py COMMIT RECOVERY_V5_ARCHIVE DESTINATION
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
HERE = 'ops/database-backup-20261109/'
RECOVERY_ARCHIVE_SHA = '3b9bf6ae282cf07e101f02113e5813c08eac42e466c76d28d8d6b307974d971a'
NAME = 'ido-db-backup-20261109-v1'
PRIVATE = '/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867'
BACKUPS = '/var/lib/ido-db-backups-34bcd68236c945dcaa6c181b1d505867'


def require(ok, code='DB_BACKUP_EXPORT_REFUSED'):
    if not ok: raise ValueError(code)


def sha(raw): return hashlib.sha256(raw).hexdigest()


def module(name, raw, path):
    m = types.ModuleType(name); m.__file__ = path; exec(compile(raw, path, 'exec'), m.__dict__); return m


def codex_backup_module(archive):
    """management/backup-rehearsal.py exactly as sealed in Codex's v2 controller (its payload pins it)."""
    packed = Path(archive).read_bytes(); require(sha(packed) == RECOVERY_ARCHIVE_SHA, 'DB_BACKUP_EXPORT_RECOVERY_ARCHIVE')
    R = module('export_recovery', gzip.decompress(packed), '/export/recover.py')
    U = R.sealed_codex(Path('/export/run.py'))
    value, files = U.payload()   # verifies every file against the payload's pins
    raw = files['management/backup-rehearsal.py']
    require(sha(raw) == value['pins']['management/backup-rehearsal.py'], 'DB_BACKUP_EXPORT_MODULE')
    return raw


def seal(source, backup_raw, commit):
    values = dict(BACKUP_MODULE=base64.b85encode(gzip.compress(backup_raw, mtime=0)).decode(), BACKUP_MODULE_SHA=sha(backup_raw), SOURCE_COMMIT=commit)
    text = source.decode()
    for key, value in values.items():
        marker = '\n' + key + ' = None'
        require(text.count(marker) == 1, 'DB_BACKUP_PIN_' + key); text = text.replace(marker, '\n' + key + ' = ' + repr(value), 1)
    raw = text.encode(); compile(raw, 'backup.py', 'exec')
    return raw


LAUNCH = '''# 安装每日数据库备份（含自动还原演练）。上传 {filename} 到 /home/ecs-user/（{size} 字节）。本段只执行一次。
# 它会：安装每天 03:40 的定时任务，然后立即做第一次备份并在隔离的临时容器里还原核对。不写线上数据库、不停服。
sudo -n python3 -I -B - <<'IDO_DB_BACKUP'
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
compile(raw,'backup.py','exec')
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
    str(folder/'run.py'),'install'],capture_output=True,timeout=20)
if result.returncode:raise SystemExit('STOP: launch unconfirmed; inspect unit; do not rerun')
print(json.dumps(dict(status='db-backup-install-launched',unit='{unit}',log=str(folder/'progress.log'))))
IDO_DB_BACKUP
'''

README = '''每日数据库备份（灾难恢复第一层）
控制器提交 {commit}；压缩包 {filename}（{size} 字节，sha256 {packed_sha}）。

做什么：每天 03:40（北京时间）给业务库和登录库各做一份加密备份，并立刻在一个断网的临时数据库里还原、逐表核对，
核对通过才算一份有效备份。保留最近 7 天，外加最近 4 周每周 1 份。不写线上数据库，不停服，升级/维护进行时自动跳过当晚。
备份位置：{backups}/（只有 root 可读；密钥用本机主机密钥封存）。

顺序：
1. 上传 {filename} 到 /home/ecs-user/。
2. 执行「01安装每日备份.txt」，再执行「02查看安装结果.txt」，把最后一行发给我（应为 db-backup-verified）。
3. 以后随时可以执行「03查看备份状态.txt」看有几份有效备份、下次什么时候运行。

不要重复执行 01。
'''


def export(commit, recovery_archive, destination):
    require(re.fullmatch('[a-f0-9]{40}', commit) is not None)
    backup_raw = codex_backup_module(recovery_archive)
    raw = seal(subprocess.check_output(['git', 'show', commit + ':' + HERE + 'backup.py'], cwd=ROOT), backup_raw, commit)
    packed = gzip.compress(raw, mtime=0); filename = NAME + '.py.gz'
    unit = 'ido-db-backup-install-' + commit[:12]
    command = LAUNCH.format(filename=filename, size=len(packed), size_plus=len(packed) + 1, packed_sha=sha(packed), raw_sha=sha(raw), unit=unit, private=PRIVATE)
    compile(command.split("<<'IDO_DB_BACKUP'\n", 1)[1].split('\nIDO_DB_BACKUP', 1)[0], '<launcher>', 'exec')
    assets = {filename: packed, '01安装每日备份.txt': command.encode(),
              '02查看安装结果.txt': (f'sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\n'
                                  f'sudo -n tail -n 5 {PRIVATE}/{unit}/progress.log\n').encode(),
              '03查看备份状态.txt': f'sudo -n python3 -I -B {BACKUPS}/backup.py status\n'.encode(),
              '00先看这里.txt': README.format(commit=commit, filename=filename, size=len(packed), packed_sha=sha(packed), backups=BACKUPS).encode()}
    report = dict(controllerCommit=commit, archive=filename, archiveSha256=sha(packed), archiveBytes=len(packed), scriptSha256=sha(raw),
                  codexBackupModuleSha256=sha(backup_raw), installUnit=unit, remoteExecutionPending=True)
    assets['db-backup-handoff.json'] = (json.dumps(report, indent=2) + '\n').encode()
    destination = Path(destination); destination.mkdir(parents=True, exist_ok=True)
    for name, data in assets.items():
        path = destination / name; require(not path.exists() or path.read_bytes() == data, 'DB_BACKUP_EXPORT_EXISTS'); path.write_bytes(data)
    return report


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    for a in ('commit', 'recovery_archive', 'destination'): p.add_argument(a)
    a = p.parse_args()
    print(json.dumps(export(a.commit, a.recovery_archive, a.destination), indent=1))
