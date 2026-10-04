import collections,hashlib,json,pathlib,shutil,subprocess
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt');stage=pathlib.Path(__file__).parent
docs=root/'docs/optimizations/2026-10-04';evidence=docs/'phase44-evidence'
def git(*args):return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def read(path):return json.loads(path.read_text(encoding='utf-8-sig'))
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name,value):(evidence/name).write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
record=read(stage/'source-commit.json');source,baseline=record['sourceCommit'],record['baseline']
assert git('rev-parse','HEAD')==source and git('rev-parse','HEAD^')==baseline==git('rev-parse','checkpoint/uiux-42-phase44-20261005^{commit}')
files=git('diff-tree','--no-commit-id','--name-only','-r',source).splitlines()
assert len(files)==3 and set(files)==set(row['path'] for row in record['files'])
for row in record['files']:assert sha(root/row['path'])==row['stageSha256']
for name in ['root-types','mobile-types','designer-hooks','mobile-contracts','full-lint','mobile-guardrails','staging-binding','architecture','designer-order-cleanup-types','designer-order-cleanup-lint','designer-order-cleanup-mobile-types']:
    meta=read(stage/(name+'.json'));assert meta['exitCode']==0 and sha(stage/meta['rawLog'])==meta['sha256'],name
assert '153 passed' in (stage/'designer-hooks.txt').read_text(encoding='utf-8')
assert 'tests 940' in (stage/'mobile-contracts.txt').read_text(encoding='utf-8')
current,previous=read(stage/'lint-results.json'),read(docs/'phase43-evidence/lint-results.json')
key=lambda row:(row['file'],row['ruleId'],row['severity'])
assert collections.Counter(map(key,current['diagnostics']))==collections.Counter(map(key,previous['diagnostics']))
assert current['errors']==0 and current['warnings']==99
panel='apps/mobile/src/features/commerce/DesignerOrderPanel.tsx'
before=subprocess.check_output(['git','show',baseline+':'+panel],cwd=root).replace(b'\r\n',b'\n')
after=(root/panel).read_bytes().replace(b'\r\n',b'\n')
assert before.split(b'  return <View style={styles.card}>',1)[1]==after.split(b'  return <View style={styles.card}>',1)[1]
boundaries=read(stage.parent/'nightly-close/phase44-source-boundaries.json')
assert boundaries['head']==source and boundaries['passed']
shutil.copyfile(stage.parent/'nightly-close/phase44-source-boundaries.json',stage/'nightly-source-boundaries.json')
shutil.copyfile(stage.parent/'nightly-close/check-source-boundaries.cjs',stage/'check-source-boundaries.cjs')
assert not evidence.exists();evidence.mkdir()
for path in stage.iterdir():
    if path.is_file() and path.suffix in {'.json','.txt','.log','.py','.cjs','.mjs','.mts','.ts','.md'}:
        shutil.copyfile(path,evidence/(path.name+'.evidence' if path.suffix in {'.cjs','.mjs','.mts','.ts'} else path.name))
(evidence/'.gitattributes').write_text('* -text whitespace=blank-at-eol,blank-at-eof,space-before-tab,cr-at-eol\n*.log -diff\n*.txt -diff\n',encoding='utf-8')
write('change-scope.json',{'sourceCommit':source,'baselineCommit':baseline,'checkpoint':'checkpoint/uiux-42-phase44-20261005','files':[{'path':p,'sha256':sha(root/p),'gitBlob':git('rev-parse',source+':'+p)} for p in files],
    'presentation':'Entire Panel return/Action/styles suffix equal after normalizing line endings; nightly JSX/StyleSheet AST text hashes match baseline.',
    'notPerformed':['UI/layout/styles/text/controls','main order prepare/commit protocol','schema','SDK/config/dependencies','build','OTA','deployment','real orders or cart writes','automation']})
write('validation-results.json',{'sourceCommit':source,'uniquePassingChecks':1093,'newChecksIncluded':24,'breakdown':{'nodeContracts':940,'newOrderCleanupRecovery':24,'phase42AddRecovery':31,'phase43RemoveRecovery':29,'existingOrderRecovery':23,'existingOrderInvalidation':27,'existingDesignerPurchaseCartOrder':19},
    'deduplication':'940+24+31+29+23+27+19=1093. Stage93=24+23+27+19 already included; actual also checks add/remove regressions.',
    'baseline':{'failed':6,'passed':4,'fixtureFailures':0},'types':'Root/mobile and strict/noUnchecked passed','lint':{'files':current['files'],'errors':0,'warnings':99},
    'dependency':'Phase43 typed removeReceipt/confirmRemove reused, not counted as new Phase44 source.',
    'limitations':['Same mounted account/order owner only','Real parent ConfirmedProductScreen unmounts child on focus/revision changes; mounted panel tests do not prove parent restoration','No durable process/unmount persistence','Synthetic HTTP and native boundary only; no live order/payment/device acceptance']})
write('lint-comparison.json',{'baseline':'phase43-evidence/lint-results.json','files':current['files'],'errors':0,'warnings':99,'added':[],'removed':[],'comparison':'Identical file/rule/severity multiplicities.'})
(docs/'implementation-phase44.md').write_text(f'''# 第四十四批：订单已建好，清购物车中断可以继续核对

以前订单已创建、删除购物车已收到回执，但后续查列表失败时，会留下清理失败提示。再点现有“查询提交结果”只查订单，不会恢复清理。现在查询必须返回同一原编号和同一已创建订单，然后显式恢复它原来的购物车清理；有删除回执只查列表，没有回执沿原删除编号重试，核对通过后清除原提示，不重新下单。

清理对象在本次准备订单时固定：只有原报价设计版本、规格和数量与当时购物车项一致，才登记准确 ID／版本。只有合法 resolved 订单结果允许首次清理；之后 props 重建、同编号回了另一订单、后台恢复或旧回调，都不能偷偷换删除对象或再次自动删除。

## 本地验证

源码 `{source}`，基线 `{baseline}`，检查点 `checkpoint/uiux-42-phase44-20261005`。两个生产文件（Panel 非可视接线和局部清理控制器）及一个新增测试；第三十三／四十二／四十三批相关边界没有放宽。复用前批 typed 删除接口，不重复计作本批源码。独立复核无阻断。

- **1,093 项独立本地测试通过**：940 移动契约＋24 新清理测试＋31 加购恢复＋29 删除恢复＋23 原订单恢复＋27 原失效恢复＋19 原报价／购物车／订单。暂存 93 项包含在实际这 153 项内，不重复计数。
- 首批真实 Panel／typed API 基线 6 项行为失败／4 对照通过，无夹具失败。覆盖合法回执后查询丢失、未知后拒绝、原编号与订单 ID、原清理选择、重复查询／props、错列表、后台和迟到结果。订单提交次数保持原约束，清理失败不引起新订单。
- 根／移动类型、strict／noUnchecked、528 模块架构、移动门禁和离线绑定通过；全量 lint {current['files']:,} 文件、0 错误／99 既有警告。
- Panel 的 JSX、Action、样式内容在统一换行后完全相同；额外比较整夜以来全部已改移动 TSX 的 JSX／StyleSheet 文本哈希，均与夜间基线一致。这个比较证明源码呈现结构未改，不冒充手机视觉验收。

查询购物车仍是 `POST operation:list`；删除响应中的 `removed:true` 经校验后由客户端附带原请求身份，不伪称服务端回显了完整元组。只有当前页面内保留了原购物车清理命令才可恢复。

`ConfirmedProductScreen` 在失焦／版本变化会真正卸载购买子页，所以同 Panel 焦点或 Suspense 测试不能覆盖父页返回或进程重启。恢复历史订单没有原本地购物车命令时，不凭猜测删除购物车。没有改变主订单准备、提交或支付协议，未改 UI、schema、SDK，未构建、部署或真实下单。

完整证据见 [验证汇总](phase44-evidence/validation-results.json)。回退前审查 `git revert {source}`，前批 typed 客户端是否仍被其他调用方使用需分别检查。

## 下一步

账号资料和偏好保存也要把请求绑定原账号凭据，防止页面是旧账号却用新凭据发送。随后补已经收到账号保存回执、只差重新查询的恢复。
''',encoding='utf-8')
plan_path,night_path=docs/'full-app-optimization-plan.md',docs/'overnight-2026-10-05.md'
plan,night=plan_path.read_text(encoding='utf-8'),night_path.read_text(encoding='utf-8')
heading='第四十三批后的继续顺序（每批均用大白话解释结果和下一步）：'
assert plan.count(heading)==1 and '| 44 |' not in night
paragraph=f'第四十四批 F07 已补订单创建后购物车清理的同页恢复，现有查询入口核对同一订单后继续原清理，合法删除回执后只查列表。见[第四十四批实施记录](implementation-phase44.md)，源码 `{source}`。1,093 项独立本地测试通过（新增 24 项包含其中）；类型／门禁通过，lint {current["files"]:,} 文件、0 错误／99 既有警告。Panel JSX／样式不变，未声称父页卸载或进程恢复；未构建／部署／真实下单。'
plan=plan.replace(heading,paragraph+'\n\n第四十四批后的继续顺序（每批均用大白话解释结果和下一步）：')
plan=plan.replace('下一批处理下单后清理恢复和账号保存凭据绑定。','下单后清理的同页恢复已完成，下一批处理账号保存凭据绑定和回执恢复。')
plan=plan.replace('最新全量lint为2,279文件',f'最新全量lint为{current["files"]:,}文件')
plan_path.write_text(plan,encoding='utf-8')
night=night.replace('\n\n后续顺序：',f'\n| 44 | 已建订单的购物车清理中断，可用原查询入口恢复，不再新建订单 | 1,093 项（含新增 24）；类型／门禁通过；0 lint 错误、99 既有警告 | `{source}`，[记录](implementation-phase44.md) |\n\n后续顺序：')
night=night.replace('后续顺序：已下单购物车清理恢复 → 账号资料保存的凭据绑定 → 账号回执后只读恢复 → 计划中其他有条件的任务。','后续顺序：账号资料保存的凭据绑定 → 账号回执后只读恢复 → 关键链路剩余条件与整体验证。')
night_path.write_text(night,encoding='utf-8')
manifest=[sha(p)+'  '+p.relative_to(evidence).as_posix() for p in sorted(evidence.rglob('*')) if p.is_file() and p.name!='SHA256SUMS.txt']
(evidence/'SHA256SUMS.txt').write_text('\n'.join(manifest)+'\n',encoding='utf-8')
print(json.dumps({'source':source,'uniqueChecks':1093,'newChecks':24,'evidenceFiles':len(manifest)+1}))
