import collections,hashlib,json,pathlib,shutil,subprocess
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt');stage=pathlib.Path(__file__).parent
docs=root/'docs/optimizations/2026-10-04';evidence=docs/'phase42-evidence'
def git(*args):return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def read(path):return json.loads(path.read_text(encoding='utf-8-sig'))
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name,value):(evidence/name).write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
record=read(stage/'source-commit.json');source,baseline=record['sourceCommit'],record['baseline']
assert git('rev-parse','HEAD')==source and git('rev-parse','HEAD^')==baseline==git('rev-parse','checkpoint/uiux-42-phase42-20261005^{commit}')
files=git('diff-tree','--no-commit-id','--name-only','-r',source).splitlines()
assert len(files)==4 and set(files)==set(row['path'] for row in record['files'])
for row in record['files']:assert sha(root/row['path'])==row['stageSha256']
for name in ['root-types','mobile-types','designer-hooks','mobile-contracts','full-lint','mobile-guardrails','staging-binding','architecture','designer-cart-recovery-types-final','designer-cart-recovery-lint-final','designer-cart-recovery-mobile-types-final']:
    meta=read(stage/(name+'.json'));assert meta['exitCode']==0 and sha(stage/meta['rawLog'])==meta['sha256'],name
assert '50 passed' in (stage/'designer-hooks.txt').read_text(encoding='utf-8')
assert 'tests 940' in (stage/'mobile-contracts.txt').read_text(encoding='utf-8')
current,previous=read(stage/'lint-results.json'),read(docs/'phase41-evidence/lint-results.json')
key=lambda row:(row['file'],row['ruleId'],row['severity'])
assert collections.Counter(map(key,current['diagnostics']))==collections.Counter(map(key,previous['diagnostics']))
assert current['errors']==0 and current['warnings']==99
assert not evidence.exists();evidence.mkdir()
for path in stage.iterdir():
    if path.is_file() and path.suffix in {'.json','.txt','.log','.py','.cjs','.mjs','.mts','.ts','.md'}:
        shutil.copyfile(path,evidence/(path.name+'.evidence' if path.suffix in {'.cjs','.mjs','.mts','.ts'} else path.name))
(evidence/'.gitattributes').write_text('* -text whitespace=blank-at-eol,blank-at-eof,space-before-tab,cr-at-eol\n*.log -diff\n*.txt -diff\n',encoding='utf-8')
write('change-scope.json',{'sourceCommit':source,'baselineCommit':baseline,'checkpoint':'checkpoint/uiux-42-phase42-20261005','files':[{'path':p,'sha256':sha(root/p),'gitBlob':git('rev-parse',source+':'+p)} for p in files],
    'notPerformed':['consumer UI/JSX/styles/controls','cart remove and post-order cleanup','schema','native SDK/config/dependencies','build','OTA','deployment','real cart writes','automation']})
write('validation-results.json',{'sourceCommit':source,'uniquePassingChecks':990,'newChecksIncluded':31,'breakdown':{'nodeContracts':940,'newRecoveryHooks':31,'existingDesignerPurchase':5,'existingDesignerCart':5,'existingDesignerOrder':9},
    'deduplication':'940+31+5+5+9=990; stage 50 are the same actual 50, not additional checks.','baseline':{'failed':7,'passed':1,'expandedCasesClaimedRed':False},
    'types':'Root/mobile and strict/noUnchecked passed','lint':{'files':current['files'],'errors':0,'warnings':99},
    'authorityRead':'POST /api/ai/designer/purchase-cart operation:list, not HTTP GET',
    'limitations':['Local mounted account/confirmation owner only','ConfirmedProductScreen actually unmounts purchase child on focus change; mounted hook focus tests do not establish parent-page recovery','No durable process restart recovery','Quote mutation and retained callbacks include defensive cases','No live cart/order/payment/device evidence']})
write('lint-comparison.json',{'baseline':'phase41-evidence/lint-results.json','files':current['files'],'errors':0,'warnings':99,'added':[],'removed':[],'comparison':'Identical file/rule/severity multiplicities.'})
(docs/'implementation-phase42.md').write_text(f'''# 第四十二批：定制商品加购回执后只查购物车

确认创作后的商品使用独立的定制购物车链路。以前加购回执与后续购物车查询绑在一个调用里，查询失败会让页面丢失已收到的回执，重试又提交加购。现在客户端分别提供接收加购回执和核对购物车的方法；原 `add` 组合接口保持兼容，实际购买 hook 保留严格校验后的回执，之后只查询原结果。

本接口读取购物车也是 `POST operation:list`，不把它写成 GET。`operation:add` 的原设计版本、规格、数量、报价版本和编号在开始时固定；第一次结果未知后，后来即使报价过期或服务明确拒绝，也不会丢掉原操作。只有首次、没有先前未知或回执且当前页面仍有效的准确拒绝，才能释放操作并让用户重新确认报价。

同一仍挂载的购买身份保留未决操作，已生效的页面使用期拥有当前回调。换账号、确认作品或原购物车选择会分开；旧回调、迟到结果和未提交的 Suspense 渲染不能操作另一身份。没有在恢复可见时自动加购。

## 本地验证

源码 `{source}`，基线 `{baseline}`，检查点 `checkpoint/uiux-42-phase42-20261005`。三个非可视 TypeScript 文件（含一个专管加购恢复的小控制器）和一个新测试文件，独立复核无阻断。页面 JSX、样式、控件和文案未改。

- **990 项独立本地测试通过**：940 移动 Node 契约＋31 新恢复用例＋19 原报价／购物车／订单用例。暂存 50 与实际树 50 相同，不重复累加，原 19 项未改。
- 首批真实基线 8 项中 7 失败／1 对照通过；没有把后来扩展的 23 项说成已经在旧版跑红。真实 hook、typed 客户端和页面门禁，只有 HTTP、凭据和原生边界为合成测试。
- 覆盖合法回执后断网、错购物车版本／规格／数量、未知后报价或服务拒绝、首次准确拒绝、同帧重复点击、旧回调、账号和确认身份、StrictMode／Suspense、迟到失败与原报价值保护。
- 最初 runner 有 React 18 Provider 写法和重复 React 实例夹具错误，均在有效基线前修复并保留日志，不算业务红例。测试曾使用超过 ES2022 的 `findLast`，改用同义 `filter().at(-1)` 后严格类型通过，没有放宽配置。
- 根／移动类型、strict／noUnchecked、528 模块架构、移动门禁和离线绑定通过；全量 lint {current['files']:,} 文件、0 错误／99 既有警告。

**实际父页边界：** `ConfirmedProductScreen` 失焦时会清除来源并真正卸载购买子页。因此仍挂载 hook 的焦点或 Suspense 恢复，不等于父页面返回、手机重启或进程终止后的恢复。本批未新增持久化，原报价被外部修改等用例也包含防御测试。

购物车删除和下单后的清理留给后续独立批次。未改 schema／SDK／依赖，未构建、部署、真实加购或下单。完整证据见 [验证记录](phase42-evidence/validation-results.json)。回退前审查 `git revert {source}`；后续调用新客户端方法的批次须先检查依赖再回退。

## 下一步

修复定制购物车删除失败后的重试。原商品在刷新后不见时，现有重试仍应能恢复原删除操作，并在核对后继续删除其他商品；已有回执时只查列表。再补订单已经创建、购物车清理中断的恢复。
''',encoding='utf-8')
plan_path,night_path=docs/'full-app-optimization-plan.md',docs/'overnight-2026-10-05.md'
plan,night=plan_path.read_text(encoding='utf-8'),night_path.read_text(encoding='utf-8')
heading='第四十一批后的继续顺序（每批均用大白话解释结果和下一步）：'
assert plan.count(heading)==1 and '| 42 |' not in night
paragraph=f'第四十二批 F07 已补确认创作后的定制加购回执／原报价恢复，合法回执后只执行 `POST operation:list`。见[第四十二批实施记录](implementation-phase42.md)，源码 `{source}`。990 项独立本地测试通过（新增 31 项包含其中）；类型／门禁通过，lint {current["files"]:,} 文件、0 错误／99 既有警告。实际父页失焦会卸载购买页，未声称跨卸载／进程恢复；未改 UI／SDK，未构建／部署／真实加购。'
plan=plan.replace(heading,paragraph+'\n\n第四十二批后的继续顺序（每批均用大白话解释结果和下一步）：')
plan=plan.replace('下一批处理定制加购及购物车删除恢复。','定制加购恢复已完成，下一批处理定制购物车删除和下单后清理恢复。')
plan=plan.replace('最新全量lint为2,275文件',f'最新全量lint为{current["files"]:,}文件')
plan_path.write_text(plan,encoding='utf-8')
night=night.replace('\n\n后续顺序：',f'\n| 42 | 定制加购保留原报价和编号，已有回执只查购物车 | 990 项（含新增 31）；类型／门禁通过；0 lint 错误、99 既有警告 | `{source}`，[记录](implementation-phase42.md) |\n\n后续顺序：')
night=night.replace('后续顺序：定制加购恢复 → 定制购物车删除恢复 → 已下单购物车清理恢复 → 计划中其他有条件的任务。','后续顺序：定制购物车删除恢复 → 已下单购物车清理恢复 → 账号资料保存的凭据绑定 → 计划中其他有条件的任务。')
night_path.write_text(night,encoding='utf-8')
manifest=[sha(p)+'  '+p.relative_to(evidence).as_posix() for p in sorted(evidence.rglob('*')) if p.is_file() and p.name!='SHA256SUMS.txt']
(evidence/'SHA256SUMS.txt').write_text('\n'.join(manifest)+'\n',encoding='utf-8')
print(json.dumps({'source':source,'uniqueChecks':990,'newChecks':31,'evidenceFiles':len(manifest)+1}))
