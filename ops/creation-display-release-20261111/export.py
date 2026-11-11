"""Export a committed one-upload, one-launch release. Host originals bind the image."""
import ast,base64,gzip,hashlib,importlib.util,json,re,subprocess,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
HERE=ROOT/'ops/creation-display-release-20261111'
WORK=ROOT/'.tmp/creation-display-release-20261111-v1'
NAME='creation-display-release-20261111-v1';OUT=ROOT/'deliverables'/NAME

def sha(raw):return hashlib.sha256(raw).hexdigest()

def host_path(path):
 value=path.as_posix()
 assert value.startswith(('/var/','/srv/')) and all(ord(c)>=32 for c in value) and chr(92) not in value
 return value

def check_host_paths(raw):
 # Compile alone accepts Windows separators and control-character escapes.
 paths=[]
 for node in ast.walk(ast.parse(raw)):
  if isinstance(node,ast.Call) and isinstance(node.func,ast.Name) and node.func.id=='Path' and node.args and isinstance(node.args[0],ast.Constant):
   value=node.args[0].value
   assert isinstance(value,str) and value.startswith('/') and chr(92) not in value and all(ord(c)>=32 for c in value),repr(value)
   paths.append(value)
 return paths

def load(name,path):
 s=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m

def repo_source(commit,relative):
 path=ROOT/relative;actual=path.read_bytes().replace(b'\r\n',b'\n')
 if commit is None:return actual
 raw=subprocess.check_output(['git','show',commit+':'+path.relative_to(ROOT).as_posix()],cwd=ROOT)
 assert raw==actual,relative
 return raw

def source(commit,name):return repo_source(commit,(HERE/name).relative_to(ROOT))

def assets(commit=None):
 E=load('creation_entry',HERE/'release-entry.py')
 # The publisher bytes are known from our original delivery, never a screenshot.
 handoff=json.loads((ROOT/'ops/ai-quota-release-20261110/handoff.json').read_bytes())
 assert handoff['entrySha256']==E.PRIOR_ENTRY_SHA
 packed=(ROOT/'deliverables/ai-quota-release-20261110-v1'/handoff['filename']).read_bytes()
 assert len(packed)==handoff['bytes'] and sha(packed)==handoff['sha256']
 prior_raw=gzip.decompress(packed);assert sha(prior_raw)==E.PRIOR_ENTRY_SHA
 prior=E.module('prior_publisher',prior_raw,E.PRIVATE/E.PRIOR_JOB/'run.py')
 old_assets=E.unpack(prior.BUNDLE,prior.BUNDLE_SHA)
 old_switch=E.module('prior_switch',old_assets['switch-quota.py'],WORK/'prior-switch.py')
 scope=json.loads(source(commit,'scope.json'));builder_raw=(WORK/'build-template.py').read_bytes()
 assert sha(builder_raw)==scope['builderTemplateSha256']
 builder=E.module('creation_builder_template',builder_raw,WORK/'build-template.py')
 assert builder.PARENT is None and builder.FAILED is None and builder.FAILED_UNIFIED_LABELS is None
 switch=E.inject(source(commit,'switch-creation.py'),dict(PLAN_B_ENTRY=old_switch.PLAN_B_ENTRY,CONTROLLER_SOURCE=commit or scope['fixCommit']))
 preflight=repo_source(commit,'ops/crowdfunding-cover-20261110/host-preflight.py')
 preflight=preflight.replace(b'/srv/ido-mobile-candidate-v1/creation-review33-20261108-v7',host_path(E.BEFORE).encode())
 preflight=preflight.replace(b"PRIVATE / 'creation-review33-plan-b-20261109-v2'",("PRIVATE / '"+E.PRIOR_OPERATION+"'").encode())
 preflight=preflight.replace(b'crowdfunding-baseline-',b'creation-baseline-').replace(b'crowdfunding-preflight-',b'creation-preflight-')
 assert b'EXPECTED = None' in preflight
 assert host_path(E.BEFORE) in check_host_paths(preflight)
 result={'switch-creation.py':switch,'preflight.py':preflight,'build-template.py':builder_raw,'scope.json':source(commit,'scope.json')}
 result.update({'context/'+p.relative_to(WORK/'context').as_posix():p.read_bytes() for p in (WORK/'context').rglob('*') if p.is_file()})
 context={n.removeprefix('context/'):dict(bytes=len(raw),sha256=sha(raw)) for n,raw in result.items() if n.startswith('context/')}
 assert context==builder.CONTEXT
 assert sha(result['context/payload/unified-release-source.json'])==scope['sourceManifestSha256']==builder.HOTFIX_SOURCE_MANIFEST
 assert scope['fixCommit']==builder.HOTFIX_COMMIT
 assert len(scope['files'])==26 and scope['schemaChanges']==0
 return result

def export():
 commit=subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip();assert re.fullmatch('[a-f0-9]{40}',commit)
 E=load('export_entry',HERE/'release-entry.py');a=assets(commit)
 required=['image-check-proof.json','entry-proof.json','startup-routes-proof.json','backup-proof.json','release-consistency-proof.json','linux-public-proof.json','default-prepare-proof.json','postgres-gate-proof.json']
 proof_raw={n:(WORK/n).read_bytes() for n in required}
 proofs={n:json.loads(raw) for n,raw in proof_raw.items()}
 assert proofs['entry-proof.json']['status']=='creation-entry-binding-passed'
 assert proofs['startup-routes-proof.json']['status']=='real-local-startup-and-edge-checks-passed'
 scope=json.loads(a['scope.json']);image=proofs['image-check-proof.json']
 assert image['status']=='creation-display-local-image-verified' and image['sourceCommit']==scope['fixCommit']
 assert image['sourceManifestSha256']==scope['sourceManifestSha256'] and image['changedPaths']==scope['changedPaths']
 assert proofs['entry-proof.json']['localSuccessorImage']==image['apiImage']
 startup=proofs['startup-routes-proof.json']
 assert startup['apiImage']==image['apiImage'] and startup['runtimePins']==proofs['entry-proof.json']['localRuntimePins']
 assert startup['controllerSha256']==sha(source(commit,'switch-creation.py'))
 assert startup['startupWrapperSha256']==sha(source(commit,'rehearse-startup.py'))
 assert startup['routesWrapperSha256']==sha(source(commit,'rehearse-routes.py'))
 assert startup['baseStartupWrapperSha256']==sha(repo_source(commit,'ops/crowdfunding-cover-20261110/rehearse-startup.py'))
 for name in ('backup-proof.json','release-consistency-proof.json','linux-public-proof.json'):
  for key in ('apiImage','runtimePins','controllerSha256','startupWrapperSha256','routesWrapperSha256','rehearsalId'):
   assert proofs[name][key]==startup[key],(name,key)
 assert proofs['backup-proof.json']['status']=='local-encrypted-0148-restore-passed'
 assert all(proofs['backup-proof.json'][key] is True for key in ('allTablesEqual','sourceUnchanged','encrypted','tamperedEnvelopeRejected'))
 assert proofs['release-consistency-proof.json']['status']=='release-consistency-passed' and proofs['release-consistency-proof.json']['exitCode']==0
 assert proofs['linux-public-proof.json']['status']=='linux-public-inputs-and-receipt-reader-passed'
 assert proofs['default-prepare-proof.json']['status']=='default-sealed-prepare-readonly-passed'
 assert proofs['default-prepare-proof.json']['mutatingAuditEvents']==proofs['default-prepare-proof.json']['servicesInvoked']==0
 assert proofs['postgres-gate-proof.json']['status']=='postgres-release-gates-passed'
 assert proofs['postgres-gate-proof.json']['sourceCommit']==scope['fixCommit']
 bundle=json.dumps({n:base64.b85encode(raw).decode() for n,raw in sorted(a.items())},sort_keys=True,separators=(',',':')).encode()
 entry=E.inject(source(commit,'release-entry.py'),dict(BUNDLE=base64.b85encode(gzip.compress(bundle,mtime=0)).decode(),BUNDLE_SHA=sha(bundle),CONTROLLER_SOURCE=commit))
 packed=gzip.compress(entry,mtime=0);filename=NAME+'.py.gz'
 launcher='ops/plan-b-ark-policy-v6-20261108/prepare-switch.py'
 P=E.module('creation_launch',repo_source(commit,launcher),ROOT/launcher)
 private=host_path(E.PRIVATE);unit=E.JOB
 launch=P.LAUNCH.format(title='发布创作与展示链路修复：原始回执预检、镜像校验、备份切换',filename=filename,
  size=len(packed),size_plus=len(packed)+1,packed_sha=sha(packed),raw_sha=sha(entry),private=private,unit=unit,action='release-creation')
 launch=launch.replace('IDO_REVIEW33_PLAN_B','IDO_CREATION_RELEASE').replace('plan-b-job-launched','creation-release-job-launched')
 launch_py=launch.split("<<'IDO_CREATION_RELEASE'\n",1)[1].rsplit('\nIDO_CREATION_RELEASE',1)[0]
 compile(launch_py,'launch.py','exec');assert private in check_host_paths(launch_py)
 log=private+'/'+unit+'/progress.log';operation=private+'/creation-display-switch-20261111-v1'
 status=f"""sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus
sudo -n python3 -I -B - <<'IDO_CREATION_STATUS'
import json
from pathlib import Path
log=Path('{log}')
if log.exists():
 for line in log.read_text().splitlines()[-12:]:
  try: value=json.loads(line)
  except ValueError: continue
  print(json.dumps({{k:value[k] for k in ('status','phase','code','changedCount') if k in value}}))
complete=Path('{operation}/complete.json')
if complete.exists():
 value=json.loads(complete.read_bytes())
 print(json.dumps({{k:value.get(k) for k in ('creationDisplayFixLive','privateImageGatewayLive','servicesHealthy','admissionOpen','apiImage','schemaChanges','mobileBuilds')}}))
else: print('complete.json: pending')
IDO_CREATION_STATUS
"""
 status_py=status.split("<<'IDO_CREATION_STATUS'\n",1)[1].rsplit('\nIDO_CREATION_STATUS',1)[0]
 compile(status_py,'status.py','exec');assert check_host_paths(status_py)==[log,operation+'/complete.json']
 scope=json.loads(a['scope.json'])
 note=f'''创作与展示链路发布包

用户已授权发布及构建两端新安装包。本包只负责服务器；两端构建在服务器上线及在线检查通过后启动。
上传 {filename} 到 /home/ecs-user/，不要解压，然后执行 01执行发布.txt 一次。
成功标志：creation-display-live；complete.json 中 creationDisplayFixLive、privateImageGatewayLive、servicesHealthy、admissionOpen 均为 true。

本包直接核对服务器原始额度修复回执及原发布程序，重现上一版运行包，然后构建同父同层数 API 镜像。
范围：26 个服务端文件（含必要类型契约），图片网关增加 112 字节路径规则。数据库结构、AI 策略及 Agent 镜像不变。
切换前关闭入口、检查空闲、加密备份并隔离还原；只正向启动一次，完整接口检查通过才开放。
构建镜像期间现有服务正常；正式切换时 APP 和后台短暂不可用，请暂停创作、支付和其他发布。
若 incomplete/refused/recovery-required，保留结果，不重复执行，不自行重启或恢复数据库。

业务源码：{scope['fixCommit']}
发布控制器：{commit}
压缩包 SHA-256：{sha(packed)}
本地模拟外部服务验证不代表真实付费模型质量或真机验收，仍需新包测试。
'''
 OUT.mkdir(parents=True,exist_ok=False)
 for name,data in {filename:packed,'01执行发布.txt':launch.encode(),'02查看结果.txt':status.encode(),'00说明.txt':note.encode()}.items():(OUT/name).write_bytes(data)
 handoff=dict(status='creation-display-package-ready-not-deployed',controllerSource=commit,fixCommit=scope['fixCommit'],filename=filename,
  bytes=len(packed),sha256=sha(packed),entrySha256=sha(entry),unit=unit,log=log,operation=operation,
  sourceManifestSha256=scope['sourceManifestSha256'],priorEntrySha256=E.PRIOR_ENTRY_SHA,
  baselineReceiptSource='original host bytes authenticated by prior published controller',oneUpload=True,oneLaunch=True,
  edgeInsertedBytes=112,agentChanged=False,schemaChanges=0,mobileBuilds=0,proofs={n:sha(raw) for n,raw in proof_raw.items()})
 raw=json.dumps(handoff,indent=2).encode()+b'\n';(HERE/'handoff.json').write_bytes(raw);(OUT/'handoff.json').write_bytes(raw)
 print(json.dumps(dict(destination=str(OUT),**handoff)))

if __name__=='__main__':export()
