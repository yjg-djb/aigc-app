"""Seal one upload + one launch from committed controller source and selective API bytes."""
import base64,gzip,hashlib,importlib.util,json,re,subprocess,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2];HERE=ROOT/'ops/ai-quota-release-20261110';WORK=ROOT/'.tmp/ai-quota-release-20261110-v1'
NAME='ai-quota-release-20261110-v1';OUT=ROOT/'deliverables'/NAME
def sha(b):return hashlib.sha256(b).hexdigest()
def load(n,p):
 s=importlib.util.spec_from_file_location(n,p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
def source(commit,n):
 p=HERE/n
 if commit is None:return p.read_bytes().replace(b'\r\n',b'\n')
 raw=subprocess.check_output(['git','show',commit+':'+p.relative_to(ROOT).as_posix()],cwd=ROOT)
 assert raw==p.read_bytes().replace(b'\r\n',b'\n'),n
 return raw
def assets(commit=None):
 D=load('derive_cover',ROOT/'ops/crowdfunding-cover-20261110/derive-switch.py');derived=D.derive_local();plan=derived[-1];live_agent=derived[6].AGENT_IMAGE
 scope=json.loads((HERE/'scope.json').read_bytes());base=json.loads((WORK/'context/payload/unified-release-source.json').read_bytes())
 old=json.loads((ROOT/'.tmp/crowdfunding-release-20261110-v2/selective-context/payload/unified-release-source.json').read_bytes())
 observed=json.loads((ROOT/'ops/crowdfunding-cover-20261110/switch-handoff-v2.json').read_bytes())
 receipt=json.loads((ROOT/'ops/crowdfunding-cover-20261110/host-receipt-v2.json').read_bytes())
 switch=source(commit,'switch-quota.py')
 for k,v in dict(PLAN_B_ENTRY=base64.b85encode(gzip.compress(plan,mtime=0)).decode(),CONTROLLER_SOURCE=commit or scope['fixCommit']).items():
  anchor=(k+'=None\n').encode();assert switch.count(anchor)==1;switch=switch.replace(anchor,(k+'='+repr(v)+'\n').encode())
 preflight=(ROOT/'ops/crowdfunding-cover-20261110/host-preflight.py').read_bytes().replace(b'\r\n',b'\n').decode()
 expected=dict(manifestSha256=observed['manifest'],templateSha256=observed['template'],apiImage=receipt['apiImage'],agentImage=live_agent,schema='0148_display_payload_erasure_candidate',sourceFiles={n:old['files'][n]['sha256'] for n in scope['files'] if n in old['files']})
 assert 'EXPECTED = None' in preflight;preflight=preflight.replace('EXPECTED = None','EXPECTED = '+repr(expected),1)
 preflight=preflight.replace('/srv/ido-mobile-candidate-v1/creation-review33-20261108-v7',observed['runtime']).replace("PRIVATE / 'creation-review33-plan-b-20261109-v2'","PRIVATE / 'crowdfunding-cover-switch-20261110-v2'").replace('crowdfunding-baseline-','quota-baseline-').replace('crowdfunding-preflight-','quota-preflight-')
 a={'switch-quota.py':switch,'preflight.py':preflight.encode(),'build.py':(WORK/'build.py').read_bytes()}
 a.update({'context/'+p.relative_to(WORK/'context').as_posix():p.read_bytes() for p in (WORK/'context').rglob('*') if p.is_file()})
 assert sha(a['context/payload/unified-release-source.json'])==scope['sourceManifestSha256']
 builder=load('export_builder',WORK/'build.py')
 context={n.removeprefix('context/'):dict(bytes=len(b),sha256=sha(b)) for n,b in a.items() if n.startswith('context/')}
 assert context==builder.CONTEXT,'export context differs from verified builder inputs'
 assert builder.HOTFIX_COMMIT==scope['fixCommit'] and builder.HOTFIX_SOURCE_MANIFEST==scope['sourceManifestSha256']
 assert builder.FAILED==receipt['apiImage'] and builder.PARENT==receipt['parentImage']
 assert base['sourceCommit']==scope['fixCommit'];return a
def draft_test():
 a=assets();entry=load('entry',HERE/'release-entry.py');raw=(WORK/'local-image-receipt.json').read_bytes();receipt=json.loads(raw)
 D=load('sealed_local_derivation',ROOT/'ops/crowdfunding-cover-20261110/derive-switch.py');D1=D.derive_local()[4]
 switch,pins=entry.seal_switch(a['switch-quota.py'],receipt,raw,lambda n:(ROOT/'.tmp/live-runtime/live-review32'/n).read_bytes(),prepare=lambda value,files:(D1,None,value))
 expected=json.loads((WORK/'runtime-local.json').read_bytes())['pins'];assert pins==expected
 q=entry.module('sealed_quota',switch,WORK/'sealed-switch-local.py');assert q.HOST_RECEIPT==receipt and q.HOST_RECEIPT_SHA==sha(raw) and q.PINS==pins
 (WORK/'sealed-switch-local.py').write_bytes(switch)
 # Bind the actual receipt to the selected source commit and manifest.
 builder=load('builder',WORK/'build.py');assert builder.HOTFIX_COMMIT==receipt['sourceCommit'] and builder.HOTFIX_SOURCE_MANIFEST==receipt['sourceManifestSha256']
 p=dict(status='quota-entry-sealing-verified',actualBuildReceipt=True,derivedPinsMatch=True,maintenanceControllerSealedBeforeSwitch=True,files=len(a),sourceSha256=sha(switch),serverChanged=False)
 (WORK/'entry-proof.json').write_text(json.dumps(p,indent=2)+'\n');print(json.dumps(p))
def export():
 commit=subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip();assert re.fullmatch('[a-f0-9]{40}',commit)
 a=assets(commit);bundle=json.dumps({n:base64.b85encode(b).decode() for n,b in sorted(a.items())},sort_keys=True,separators=(',',':')).encode()
 entry=source(commit,'release-entry.py')
 for k,v in dict(BUNDLE=base64.b85encode(gzip.compress(bundle,mtime=0)).decode(),BUNDLE_SHA=sha(bundle),CONTROLLER_SOURCE=commit).items():
  anchor=(k+'=None\n').encode();assert entry.count(anchor)==1;entry=entry.replace(anchor,(k+'='+repr(v)+'\n').encode())
 compile(entry,'run.py','exec');packed=gzip.compress(entry,mtime=0)
 P=load('launch',ROOT/'ops/plan-b-ark-policy-v6-20261108/prepare-switch.py')
 filename=NAME+'.py.gz';unit='ido-ai-quota-release-20261110-v1';private='/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867'
 launch=P.LAUNCH.format(title='发布 AI 额度账户链路修复（先预检，后构建并校验，再备份切换）',filename=filename,size=len(packed),size_plus=len(packed)+1,packed_sha=sha(packed),raw_sha=sha(entry),private=private,unit=unit,action='release-quota').replace('IDO_REVIEW33_PLAN_B','IDO_QUOTA_RELEASE').replace('plan-b-job-launched','quota-release-job-launched')
 compile(launch.split("<<'IDO_QUOTA_RELEASE'\n",1)[1].rsplit('\nIDO_QUOTA_RELEASE',1)[0],'launch.py','exec')
 log=private+'/'+unit+'/progress.log';operation=private+'/ai-quota-switch-20261110-v1'
 status=f"sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\nsudo -n tail -n 12 {log}\nsudo -n test ! -f {operation}/complete.json || sudo -n cat {operation}/complete.json\n"
 note=f'''AI 额度账户链路修复发布包

本包已准备并通过本地验证，尚未执行服务器发布。用户已授权继续发布；不构建 APP。
1. 上传 {filename} 到服务器 /home/ecs-user/，不要解压。
2. 记事本打开 01执行发布.txt，Ctrl+A、Ctrl+C，粘贴到服务器执行一次。
3. 用 02查看结果.txt 查看进度并把结果发给 Codex。
成功标志：quota-accounts-live；complete.json 中 aiQuotaAccountsLive、servicesHealthy、admissionOpen 均为 true。

先自动读取当前众筹修复版本，核对源码和运行状态；构建同级 API 镜像并比较完整文件树；确认空闲后关闭入口、备份并隔离还原、切换一次、完整检查后重新开放。
构建期间服务照常；切换阶段 APP 和后台会短暂不可用。不要同时进行 AI 创作、支付或其他发布操作。
本次仅发布 16 个服务端修复文件和来源清单。后台现有额度表单直接复用；网页、数据库结构、AI 策略及 APP 安装包不变。已有余额与有效期不覆盖，不批量赠分。
若显示 incomplete、refused 或 recovery-required，保留输出，不重复执行发布命令。退出码 0 与 complete.json 才代表完成；镜像构建成功本身不等于上线。
成功后刷新后台该用户，确认额度表单出现，再按需要填写额度/有效期；APP 退出重进创作页读取服务端额度。

业务修复：4592d90035abd9f7f0361ad7dbf8b53b0c76caa0
发布控制器：{commit}
压缩包 SHA-256：{sha(packed)}
服务器命令由用户执行，遵守 docs/handoff/经验教训与规则.md R3、R6、R8、R9。
'''
 contents={filename:packed,'01执行发布.txt':launch.encode(),'02查看结果.txt':status.encode(),'00说明.txt':note.encode()}
 OUT.mkdir(parents=True,exist_ok=False)
 for n,b in contents.items():(OUT/n).write_bytes(b)
 handoff=dict(status='quota-release-package-ready-not-deployed',controllerSource=commit,fixCommit='4592d90035abd9f7f0361ad7dbf8b53b0c76caa0',filename=filename,bytes=len(packed),sha256=sha(packed),entrySha256=sha(entry),unit=unit,log=log,operation=operation,baselineApi=json.loads((HERE/'scope.json').read_bytes())['baselineImage'],sourceManifestSha256=json.loads((HERE/'scope.json').read_bytes())['sourceManifestSha256'],oneUpload=True,oneLaunch=True,webChanged=False,schemaChanges=0,mobileBuilds=0)
 (HERE/'handoff.json').write_text(json.dumps(handoff,indent=2)+'\n');(OUT/'handoff.json').write_bytes((HERE/'handoff.json').read_bytes())
 print(json.dumps(dict(destination=str(OUT),**handoff)))
if __name__=='__main__':draft_test() if sys.argv[1:]==['test'] else export()
