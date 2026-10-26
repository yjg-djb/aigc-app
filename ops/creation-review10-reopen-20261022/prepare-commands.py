"""Write the copy-paste server commands for reopen-review10.py (no upload: the script travels base64 with its sha256)."""
import base64
import hashlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[1] / 'deliverables' / 'creation-review10-reopen-20261022-v1'
raw = (HERE / 'reopen-review10.py').read_bytes().replace(b'\r\n', b'\n')
compile(raw, 'reopen-review10.py', 'exec')
digest = hashlib.sha256(raw).hexdigest()
payload = base64.b64encode(raw).decode()
private = '/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867'

def launcher(action, comment):
    return f'''# {comment}
sudo -n /usr/bin/python3 -I -B - <<'IDO_REOPEN_REVIEW10'
import base64,hashlib,json,os,socket,subprocess,time
from pathlib import Path
if os.geteuid()!=0 or socket.gethostname().split('.')[0]!='ido-staging-app-01':raise SystemExit('STOP: wrong host')
raw=base64.b64decode('{payload}')
if hashlib.sha256(raw).hexdigest()!='{digest}':raise SystemExit('STOP: script changed')
compile(raw,'reopen-review10.py','exec')
os.umask(0o077)
stamp=time.strftime('%Y%m%dT%H%M%SZ',time.gmtime())
folder=Path('{private}')/('creation-review10-reopen-'+stamp);folder.mkdir(mode=0o700)
unit='ido-creation-review10-reopen-'+stamp.lower()
for name,data,mode in [('run.py',raw,0o400),('progress.log',b'',0o600),('unit',unit.encode(),0o400)]:
    fd=os.open(folder/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,mode)
    with os.fdopen(fd,'wb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
result=subprocess.run(['/usr/bin/systemd-run','--unit='+unit,'--property=Type=exec','--property=Restart=no','--property=UMask=0077',
    '--property=StandardInput=null','--property=StandardOutput=append:'+str(folder/'progress.log'),
    '--property=StandardError=append:'+str(folder/'progress.log'),'/usr/bin/python3','-I','-B','-u',str(folder/'run.py'),'{action}'],capture_output=True,timeout=20)
if result.returncode:raise SystemExit('STOP: launch unconfirmed; run the status command, do not rerun')
print(json.dumps(dict(status='review10-reopen-launched',unit=unit,log=str(folder/'progress.log'))))
IDO_REOPEN_REVIEW10
'''

status = f'''# 查看恢复结果（可以重复执行）
sudo -n /usr/bin/python3 -I -B - <<'IDO_REOPEN_STATUS'
import subprocess
from pathlib import Path
folders=sorted(Path('{private}').glob('creation-review10-reopen-*'))
if not folders:raise SystemExit('没有找到恢复记录：恢复命令还没有执行')
print('全部恢复记录（最后一条是最新）:',', '.join(f.name.removeprefix('creation-review10-reopen-') for f in folders))
folder=folders[-1];unit=(folder/'unit').read_text()
start=subprocess.run(['/usr/bin/systemctl','show',unit+'.service','--property=ExecStart','--value'],capture_output=True,text=True).stdout
print('最新一条:',folder.name,' 动作:','收回临时数据库并恢复(04)' if 'release-reopen' in start else ('只开放入口(05)' if 'open-running' in start else ('恢复(01)' if 'reopen' in start else '未知')))
print(subprocess.run(['/usr/bin/systemctl','show',unit+'.service','--no-pager','--property=ActiveState,SubState,Result,ExecMainStatus'],capture_output=True,text=True).stdout)
print(''.join((folder/'progress.log').read_text(errors='replace').splitlines(True)[-12:]))
IDO_REOPEN_STATUS
'''

readme = '''# 恢复第 10 轮服务

第 11 轮切换失败后，入口被关闭、第 10 轮服务被停止、每日清理被停用；数据库没有被改动，版本选择仍是第 10 轮。

1. 把 `01-恢复第10轮服务.txt` 整段复制到 `ecs-user@ido-staging-app-01` 的终端运行一次（不需要上传文件）。
2. 等 2～5 分钟，运行 `02-查看恢复结果.txt`（可重复运行），把结果截图发回。

看到 `review10-reopened` 表示：第 10 轮服务已启动并通过健康检查、入口已开放、每日清理已恢复。

工具先只读核对：没有其他维护操作占用锁、没有第 11 轮任务在运行、两个数据库卷上没有任何容器、第 10 轮仍被选择且服务已停、入口仍关闭。任何一项不符合就停下并给出原因代码（`review10-reopen-refused`），不做任何改动。启动后健康检查不通过时不开放入口。不改数据库、不切换版本、不调用付费模型、不构建 APP。
'''

OUT.mkdir(parents=True, exist_ok=True)
launch = launcher('reopen', '恢复第 10 轮服务：先只读核对，全部符合才启动旧服务、开放入口、恢复每日清理。整段复制，只执行一次。')
release = launcher('release-reopen', '先安全关闭并移除第 11 轮留在数据库卷上的两个临时维护数据库（正常落盘关闭，数据卷保留），再恢复第 10 轮服务。整段复制，只执行一次。')
for name, text in {'00-先看这里.md': readme, '01-恢复第10轮服务.txt': launch, '02-查看恢复结果.txt': status,
                   '04-收回临时数据库并恢复第10轮.txt': release,
                   '05-服务已运行只开放入口.txt': launcher('open-running', '第 10 轮服务已在运行、入口仍关闭时使用：核对后开放入口，再检查公开接口（不通过会立即重新关闭入口），最后恢复每日清理。不重启服务。整段复制，只执行一次。')}.items():
    (OUT / name).write_text(text, encoding='utf-8', newline='\n')
print('script sha256', digest, 'bytes', len(raw))
