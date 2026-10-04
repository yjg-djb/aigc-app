import collections,hashlib,json,pathlib,shutil,subprocess
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt');stage=pathlib.Path(__file__).parent
docs=root/'docs/optimizations/2026-10-04';evidence=docs/'phase43-evidence'
def git(*args):return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def read(path):return json.loads(path.read_text(encoding='utf-8-sig'))
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name,value):(evidence/name).write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
record=read(stage/'source-commit.json');source,baseline=record['sourceCommit'],record['baseline']
assert git('rev-parse','HEAD')==source and git('rev-parse','HEAD^')==baseline==git('rev-parse','checkpoint/uiux-42-phase43-20261005^{commit}')
files=git('diff-tree','--no-commit-id','--name-only','-r',source).splitlines()
assert len(files)==4 and set(files)==set(row['path'] for row in record['files'])
for row in record['files']:assert sha(root/row['path'])==row['stageSha256']
for name in ['root-types','mobile-types','designer-hooks','mobile-contracts','full-lint','mobile-guardrails','staging-binding','architecture','designer-cart-removal-types-final','designer-cart-removal-lint-final','designer-cart-removal-mobile-types-final']:
    meta=read(stage/(name+'.json'));assert meta['exitCode']==0 and sha(stage/meta['rawLog'])==meta['sha256'],name
assert '79 passed' in (stage/'designer-hooks.txt').read_text(encoding='utf-8')
assert 'tests 940' in (stage/'mobile-contracts.txt').read_text(encoding='utf-8')
current,previous=read(stage/'lint-results.json'),read(docs/'phase42-evidence/lint-results.json')
key=lambda row:(row['file'],row['ruleId'],row['severity'])
assert collections.Counter(map(key,current['diagnostics']))==collections.Counter(map(key,previous['diagnostics']))
assert current['errors']==0 and current['warnings']==99
panel='apps/mobile/src/features/commerce/DesignerCartPanel.tsx'
assert (root/panel).read_bytes().split(b'  return <ScrollView',1)[1]==(stage/'original'/panel).read_bytes().split(b'  return <ScrollView',1)[1]
boundaries=read(stage.parent/'nightly-close/phase43-source-boundaries.json')
assert boundaries['head']==source and boundaries['passed']
shutil.copyfile(stage.parent/'nightly-close/phase43-source-boundaries.json',stage/'nightly-source-boundaries.json')
shutil.copyfile(stage.parent/'nightly-close/check-source-boundaries.cjs',stage/'check-source-boundaries.cjs')
assert not evidence.exists();evidence.mkdir()
for path in stage.iterdir():
    if path.is_file() and path.suffix in {'.json','.txt','.log','.py','.cjs','.mjs','.mts','.ts','.md'}:
        shutil.copyfile(path,evidence/(path.name+'.evidence' if path.suffix in {'.cjs','.mjs','.mts','.ts'} else path.name))
(evidence/'.gitattributes').write_text('* -text whitespace=blank-at-eol,blank-at-eof,space-before-tab,cr-at-eol\n*.log -diff\n*.txt -diff\n',encoding='utf-8')
write('change-scope.json',{'sourceCommit':source,'baselineCommit':baseline,'checkpoint':'checkpoint/uiux-42-phase43-20261005','files':[{'path':p,'sha256':sha(root/p),'gitBlob':git('rev-parse',source+':'+p)} for p in files],
    'presentation':'Entire Panel return/Action/styles suffix byte identical to baseline',
    'notPerformed':['UI/JSX/styles/controls','order cleanup','schema','SDK/config/dependencies','build','OTA','deployment','real cart writes','automation']})
write('validation-results.json',{'sourceCommit':source,'uniquePassingChecks':1019,'newChecksIncluded':29,'breakdown':{'nodeContracts':940,'newRemovalRecovery':29,'phase42AddRecoveryRegression':31,'existingDesignerPurchaseCartOrder':19},
    'deduplication':'940+29+31+19=1019. Stage48=29+19 already included; actual adds Phase42 regression because the same typed client changed.',
    'baseline':{'failed':5,'passed':1},'types':'Root/mobile and strict/noUnchecked passed','lint':{'files':current['files'],'errors':0,'warnings':99},
    'receipt':'Server removed:true is validated; typed client attaches the captured original id/revision/key, not a server-echoed tuple.',
    'limitations':['Local mounted owner only; no process/unmount persistence','Read-only authority uses POST operation:list','Order following cleanup is separate phase44','Synthetic HTTP/credentials/native boundary; no live cart or device proof']})
write('lint-comparison.json',{'baseline':'phase42-evidence/lint-results.json','files':current['files'],'errors':0,'warnings':99,'added':[],'removed':[],'comparison':'Identical file/rule/severity multiplicities.'})
(docs/'implementation-phase43.md').write_text(f'''# 第四十三批：定制购物车删除失败后还能继续恢复

删除请求已被接纳、后续查列表断网时，旧逻辑保留未决删除；点刷新后原商品可能已经不在列表，无法再点它恢复，却一直挡住其他商品的删除。现在现有“重试”按钮会先恢复原删除操作，原商品不必继续出现在页面。核对结束后可继续操作其他商品。

原商品 ID、版本和编号固定。严格确认 `200 + removed:true` 后保存回执，再只查一次购物车并用这份列表更新页面；失败重试只查，不再删除。没有回执时保留原编号，后来的 403／409／503 不清掉未知结果。普通可见恢复只查列表，列表缺少原商品不能独自证明未知删除已经成功。

首次准确的版本冲突在服务器删除／回执写入前发生，此时只刷新列表后释放那次被拒绝的操作；刷新失败仍保持只读恢复。所有回调和回包归属当前已生效的页面使用期，旧账号或旧页面不能操作新列表。

## 本地验证与边界

源码 `{source}`，基线 `{baseline}`，检查点 `checkpoint/uiux-42-phase43-20261005`。三个生产文件（Panel 非可视接线、局部控制器、typed 客户端）和一个新测试。**Panel 从 return JSX 到 Action 和 StyleSheet 的后缀逐字节不变**，没有增加或移动按钮，独立复核无阻断。

- **1,019 项独立本地测试通过**：940 移动契约＋29 新删除恢复＋31 前批加购恢复＋19 原报价／购物车／订单。因为共用客户端变更，实际树额外重跑前批 31 项；暂存 48 项是这里的 29＋19，不重复计数。
- 首批真实 component＋typed API 基线 5 失败／1 对照通过。覆盖已接纳后失联、未知原编号、原卡片消失、接着删除另一商品、首次版本冲突、错回执身份／列表、重复点击、临时离屏、账号切换、Suspense 与迟到收尾。
- 扩展曾有三项把错误 code 当成本地化 message 检查、一个 Vitest 泛型夹具诊断和初版未使用 import；按真实协议断言和真实 typed API 修正，保留原日志，没有放宽生产规则。
- 根／移动类型、strict／noUnchecked、528 模块架构、移动门禁和离线绑定通过；全量 lint {current['files']:,} 文件、0 错误／99 既有警告。

服务器删除响应只有 `removed:true`；客户端核验后附带的是本次发送时捕获的原 ID／版本／编号，不伪称服务器回显了这些字段。列表读取同样使用 `POST operation:list`，这里“只读”不代表 HTTP GET。

恢复仍限同一已挂载账号 owner，真正卸载或进程重启不保留；订单创建后的购物车清理由下一批单独处理。未改 schema、SDK、依赖或原生配置，未构建、部署、真实删购物车或交易。

完整证据见 [验证汇总](phase43-evidence/validation-results.json)。回退前审查 `git revert {source}`；先检查后续是否调用新增 typed 删除接口，不直接回退依赖前置。

## 下一步

订单已创建，但清购物车断网时，点现有“查询提交结果”应能核对并继续原清理，不再长期挂着失败提示，也不重新下单。随后补账号资料／偏好保存的真实凭据绑定。
''',encoding='utf-8')
plan_path,night_path=docs/'full-app-optimization-plan.md',docs/'overnight-2026-10-05.md'
plan,night=plan_path.read_text(encoding='utf-8'),night_path.read_text(encoding='utf-8')
heading='第四十二批后的继续顺序（每批均用大白话解释结果和下一步）：'
assert plan.count(heading)==1 and '| 43 |' not in night
paragraph=f'第四十三批 F07 已补定制购物车删除恢复，原卡片消失后仍能通过现有重试核对，已有回执只查列表。见[第四十三批实施记录](implementation-phase43.md)，源码 `{source}`。1,019 项独立本地测试通过（新增 29 项包含其中）；类型／门禁通过，lint {current["files"]:,} 文件、0 错误／99 既有警告。Panel JSX／Action／样式字节不变；仍为内存恢复，未构建／部署／真实删除。'
plan=plan.replace(heading,paragraph+'\n\n第四十三批后的继续顺序（每批均用大白话解释结果和下一步）：')
plan=plan.replace('下一批处理定制购物车删除和下单后清理恢复。','定制购物车删除恢复已完成，下一批处理下单后清理恢复和账号保存凭据绑定。')
plan=plan.replace('最新全量lint为2,277文件',f'最新全量lint为{current["files"]:,}文件')
plan_path.write_text(plan,encoding='utf-8')
night=night.replace('\n\n后续顺序：',f'\n| 43 | 原购物车卡片消失后仍能重试原删除，核对后不再挡住其他商品 | 1,019 项（含新增 29）；类型／门禁通过；0 lint 错误、99 既有警告 | `{source}`，[记录](implementation-phase43.md) |\n\n后续顺序：')
night=night.replace('后续顺序：定制购物车删除恢复 → 已下单购物车清理恢复 → 账号资料保存的凭据绑定 → 计划中其他有条件的任务。','后续顺序：已下单购物车清理恢复 → 账号资料保存的凭据绑定 → 账号回执后只读恢复 → 计划中其他有条件的任务。')
night_path.write_text(night,encoding='utf-8')
manifest=[sha(p)+'  '+p.relative_to(evidence).as_posix() for p in sorted(evidence.rglob('*')) if p.is_file() and p.name!='SHA256SUMS.txt']
(evidence/'SHA256SUMS.txt').write_text('\n'.join(manifest)+'\n',encoding='utf-8')
print(json.dumps({'source':source,'uniqueChecks':1019,'newChecks':29,'evidenceFiles':len(manifest)+1}))
