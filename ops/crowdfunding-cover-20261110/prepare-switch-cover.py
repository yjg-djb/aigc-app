"""Seal the verified API-only controller and copyable one-shot launch commands."""
import base64,gzip,hashlib,importlib.util,json,re,subprocess,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2];HERE=ROOT/'ops/crowdfunding-cover-20261110'
def sha(b):return hashlib.sha256(b).hexdigest()
def load(n,p):
 s=importlib.util.spec_from_file_location(n,p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
def export():
 D=load('derive_cover',HERE/'derive-switch.py');X,R,U,files,D1,D7,D8,e7,e8,receipt,planraw=D.derive_local()
 P=load('prepare_plan_b',ROOT/'ops/plan-b-ark-policy-v6-20261108/prepare-switch.py')
 commit=subprocess.run(['git','rev-parse','HEAD'],cwd=ROOT,capture_output=True,check=True,text=True).stdout.strip();assert re.fullmatch('[0-9a-f]{40}',commit)
 raw=subprocess.run(['git','show',commit+':ops/crowdfunding-cover-20261110/switch-cover.py'],cwd=ROOT,capture_output=True,check=True).stdout
 assert raw==(HERE/'switch-cover.py').read_bytes().replace(b'\r\n',b'\n')
 pins=dict(manifest=sha(e8['ai-deployment-manifest.json']),template=sha(e8['runtime/linux-runtime-template.json']))
 for key,value in dict(PLAN_B_ENTRY=base64.b85encode(gzip.compress(planraw,mtime=0)).decode(),HOST_RECEIPT=receipt,PINS=pins,CONTROLLER_SOURCE=commit).items():
  anchor=(key+'=None\n').encode();assert raw.count(anchor)==1;raw=raw.replace(anchor,(key+'='+repr(value)+'\n').encode())
 compile(raw,'run.py','exec');packed=gzip.compress(raw,mtime=0)
 destination=ROOT/'deliverables/crowdfunding-cover-switch-20261110-v2';destination.mkdir()
 filename='crowdfunding-cover-switch-20261110-v2.py.gz';(destination/filename).write_bytes(packed)
 unit='ido-cover-switch-20261110-v2';private='/var/lib/ido-ai-deployment-'+X.ID
 launch=P.LAUNCH.format(title='店铺众筹封面正式切换（内置全部预检，用户已授权）',filename=filename,size=len(packed),size_plus=len(packed)+1,packed_sha=sha(packed),raw_sha=sha(raw),private=private,unit=unit,action='switch-cover')
 launch=launch.replace('IDO_REVIEW33_PLAN_B','IDO_COVER_SWITCH').replace('plan-b-job-launched','cover-switch-job-launched')
 (destination/'01执行店铺切换.txt').write_text(launch,encoding='utf-8',newline='\n')
 log=private+'/'+unit+'/progress.log';operation=private+'/crowdfunding-cover-switch-20261110-v2'
 view=f"sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\nsudo -n tail -n 12 {log}\nsudo -n test ! -f {operation}/complete.json || sudo -n cat {operation}/complete.json\n"
 (destination/'02查看切换结果.txt').write_text(view,encoding='utf-8',newline='\n')
 note=f'''店铺众筹封面独立发布：正式切换包

当前状态：API 镜像已构建；切换 v1 在停服前被标签误判拦下。本包是修正后的切换 v2，尚未执行，修复尚未上线。
本包复用已构建镜像，不重建 API 或 APP。先自动读取并核对 v1 的实际失败日志、脚本、单元状态及未产生运行目录，再执行完整预检。
代码修复：{receipt['sourceCommit']}
发布控制器：{commit}
固定 API：{receipt['apiImage']}
压缩包：{filename}（{len(packed)} 字节）
SHA-256：{sha(packed)}

操作：
1. 将本文件夹里的 {filename} 上传到服务器 /home/ecs-user/，不用解压。
2. 用记事本打开 01执行店铺切换.txt，Ctrl+A、Ctrl+C，粘贴到服务器终端执行一次。
3. 用 02查看切换结果.txt 查看结果，返回末尾输出。只有出现 crowdfunding-cover-live 和 complete.json 才是上线成功。

切换前自动核对当前 v7、镜像原始回执、数据库/Agent/登录/入口；关闭入口后先备份并隔离还原，再启动新版本一次。期间 APP 和后台会短暂不可用。
本次只换店铺修复所需的 API；不迁移数据库、不改 AI 策略、不构建 APP。历史模型调用已兼容，不把已使用的新额度误判为失败。
如果出现 refused、failure 或 recovery-required，保留日志发给 Codex，不重跑命令。切换开始后失败保持关闭并留下证据；未停服的备份阶段失败会重新开放原服务，不重启。

本次新增验证：从真实 Docker 新旧镜像复现 v1 误判，修正后的完整镜像检查通过；继承标签、新增/缺失/错误标签、镜像 ID、层数及回执/自检篡改负例被拒绝。运行目录 110 个文件与 v1 逐字节相同，复用此前演练。
本地已验证：真实 API+Agent+入口启动；13 项 HTTP 检查、29 次请求；60 个网页资源；230 表加密备份还原；Linux 公共文件和回执权限；切换成功/失败分支。
限制：本地 systemd 状态转换为模拟测试，服务器实际状态仍由运行前预检核对。服务器命令由你执行（docs/handoff/经验教训与规则.md R3）。
成功后：刷新店铺后台，重新上传或选用刚上传的封面，保存草稿、重新打开、提交审核；另一个店铺的图片必须继续拒绝。价格 600–1200 超过当前 1.5 倍上限，提交若提示价格范围，请改为最低价 800 或最高价 900，封面修复不改变该业务规则。
'''
 (destination/'00先看这里.txt').write_text(note,encoding='utf-8',newline='\n')
 for n in ('startup-routes-proof.json','backup-rehearsal-proof.json','controller-tests.json','linux-public-proof.json','web-routes-proof.json','switch-image-proof-v2.json'):
  (destination/n).write_bytes((HERE/n).read_bytes())
 handoff=dict(status='switch-package-ready-not-deployed',sourceCommit=commit,filename=filename,bytes=len(packed),sha256=sha(packed),scriptSha256=sha(raw),apiImage=receipt['apiImage'],receiptSha256=D.sha((HERE/'host-receipt-v2.json').read_bytes()),runtime=D8.AFTER,**pins,unit=unit,log=log,operation=operation,mobileBuilds=0)
 (HERE/'switch-handoff-v2.json').write_text(json.dumps(handoff,indent=2)+'\n',encoding='utf-8',newline='\n')
 # Validate the exact user-facing Python body and embedded pins before delivery.
 body=launch.split("<<'IDO_COVER_SWITCH'\n",1)[1].rsplit('\nIDO_COVER_SWITCH',1)[0];compile(body,'launch.py','exec')
 assert gzip.decompress((destination/filename).read_bytes())==raw
 print(json.dumps(dict(destination=str(destination),**handoff)))
if __name__=='__main__':export()
