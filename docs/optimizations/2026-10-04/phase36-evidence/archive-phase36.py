import collections
import hashlib
import json
import pathlib
import shutil
import subprocess

root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
docs=root/'docs/optimizations/2026-10-04'
evidence=docs/'phase36-evidence'
def git(*args): return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def read(path): return json.loads(path.read_text(encoding='utf-8-sig'))
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name,value): (evidence/name).write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
record=read(stage/'source-commit.json')
source,baseline=record['sourceCommit'],record['baseline']
assert git('rev-parse','HEAD')==source and git('rev-parse','HEAD^')==baseline
assert git('rev-parse','checkpoint/uiux-42-phase36-20261005^{commit}')==baseline
files=git('diff-tree','--no-commit-id','--name-only','-r',source).splitlines()
assert set(files)==set(row['path'] for row in record['files']) and len(files)==10
for row in record['files']: assert sha(root/row['path'])==row['stagedSha256']
for name in ['root-types','mobile-types','credential-units','mobile-lifecycle','mobile-contracts','full-lint','mobile-guardrails','staging-binding','architecture','commerce-strict-fixturefinal','commerce-lint-fixturefinal','commerce-presentation-final']:
    meta=read(stage/(name+'.json'))
    assert meta['exitCode']==0
    assert sha(stage/meta['rawLog'])==meta.get('sha256',meta.get('rawSha256')),name
for name,count in [('credential-units',24),('mobile-lifecycle',76)]:
    assert f'{count} passed' in (stage/(name+'.txt')).read_text(encoding='utf-8')
assert 'tests 940' in (stage/'mobile-contracts.txt').read_text(encoding='utf-8')
current,previous=read(stage/'lint-results.json'),read(docs/'phase35-evidence/lint-results.json')
key=lambda item:(item['file'],item['ruleId'],item['severity'],item['message'])
after,before=collections.Counter(map(key,current['diagnostics'])),collections.Counter(map(key,previous['diagnostics']))
assert not after-before
removed=list((before-after).elements())
assert len(removed)==1 and removed[0][0]=='apps/mobile/src/features/commerce/useCommerceReads.ts'
assert current['errors']==0 and current['warnings']==100
assert not evidence.exists()
evidence.mkdir()
for path in stage.iterdir():
    if path.is_file() and path.suffix in {'.json','.txt','.log','.py','.cjs','.mjs','.mts','.ts','.md'}:
        name=path.name+'.evidence' if path.suffix in {'.cjs','.mjs','.mts','.ts'} else path.name
        shutil.copyfile(path,evidence/name)
(evidence/'.gitattributes').write_text('* -text whitespace=blank-at-eol,blank-at-eof,space-before-tab,cr-at-eol\n*.log -diff\n*.txt -diff\n',encoding='utf-8')
write('change-scope.json',{'sourceCommit':source,'baselineCommit':baseline,'checkpoint':'checkpoint/uiux-42-phase36-20261005','files':[{'path':p,'sha256':sha(root/p),'gitBlob':git('rev-parse',source+':'+p)} for p in files],
    'notPerformed':['consumer JSX/styles/controls/presentation changes','native SDK/config/dependencies','schema','build','OTA','deployment','real transactions','automation']})
write('validation-results.json',{'sourceCommit':source,'uniquePassingChecks':1040,'newChecksIncluded':37,'phase35ControlsIncludedInNewCases':4,'breakdown':{'nodeContracts':940,'commerceLifecycle5Files':76,'credentialAuthorityRecoveryUnit3Files':24},
    'deduplication':'940 + 76 + 24 = 1040. Stage reruns and the two adapted static cases already in 940 are not added again. Case count is not defect count.',
    'types':'Root/mobile plus stage strict/noUnchecked passed; actual synchronized bytes identical to reviewed stage','lint':{'files':current['files'],'errors':0,'warnings':100},
    'limitations':['Hook-local memory only; true unmount/process restart not durable','No device or live transaction acceptance','Authority mismatch retains pending intent, not an advanced-state success inference']})
write('lint-comparison.json',{'baseline':'phase35-evidence/lint-results.json','files':current['files'],'errors':0,'warnings':100,'added':[],'removed':[{'file':x[0],'ruleId':x[1],'severity':x[2]} for x in removed],
    'note':'Original useCommerceReads warning no longer emitted after receiver changes; no lint settings or source exclusions changed.'})
report=f'''# 第三十六批：购物操作保留原编号，当前列表收到结果才确认

地址保存或购物车修改已经收到服务端回执，但随后查询失败时，现在重试只查结果。第一次提交结果不明，则保留原编号和原内容；后面再遇到拒绝，也不会擅自换一个编号重做。

临时验证登录、刷新账号资料或后台切回前台时，同一个账号的未确认操作继续保留；验证期间停止请求，恢复后由用户主动重试。真正退出或换号会隔离旧操作。旧页面的回包不能改当前列表，只有当前读取范围真正接收了权威结果才显示成功。

## 本地验证

源码 `{source}`，基线 `{baseline}`，检查点 `checkpoint/uiux-42-phase36-20261005`。10 个文件：6 个生产逻辑文件、4 个测试文件；独立复核无阻断。

- **1,040 项独立本地测试通过**：940 项移动 Node 契约、76 项购物生命周期测试（5 文件）、24 项凭据／权威／恢复单测（3 文件）。新增 37 个 case 已包含，其中 4 个是第三十五批的凭据前置对照，不等于新增 37 个缺陷。
- 初始 19 项为 13 失败／6 通过，扩展 26 项为 18 失败／8 通过。暂存阶段还暴露明确拒绝后可选刷新被打断会卡在提交中，已先落定拒绝状态再读取；同账号验证的补充红例 3 项失败已修复。
- 旧控制器用例保留原生命周期断言，改用新 typed receiver；两个既有静态契约按新结构适配，实际 940 项全量通过。Suspense 夹具和测试观察方式修正、早期 runner 和 lint 失败都保留原日志，没有关规则或吞错误。
- 根／移动类型、strict／noUnchecked、528 模块架构、移动门禁和离线配套绑定检查通过。全量 lint {current['files']:,} 文件，0 错误／100 警告；没有新增警告，原读取 hook 的一条警告不再报告。
- 地址页与购物车页只调整业务参数和类型；两份文件 JSX 子树与 StyleSheet 内容逐项哈希相同，布局、控件和样式未改。

原账号标识只用于保留内存操作，不能授权请求。发请求还必须同时满足当前已授权的读取范围、前台可见门禁和第三十五批实际凭据检查。已经确认写入后遇到结果不匹配，也不会直接清除原操作或宣称成功。

这是仍挂载的 hook 内存恢复，不是杀进程后恢复。没有修改 SDK、数据库或原生配置，没有构建安装包、部署或真实交易。证据见 [验证记录](phase36-evidence/validation-results.json)、[呈现内容核对](phase36-evidence/commerce-presentation-final.log) 和完整原始执行索引。

回退前审查 `git revert {source}`；没有远端业务状态可由此回退。

## 下一步

处理照片审核已经存入数据库、只是保存回执丢失的窗口：核对原审核记录，确认完全一致才继续，避免让照片一直卡在审核中。之后接入通知请求的账号绑定，再检查通知操作的弱网恢复。
'''
(docs/'implementation-phase36.md').write_text(report,encoding='utf-8')
plan_path,night_path=docs/'full-app-optimization-plan.md',docs/'overnight-2026-10-05.md'
plan,night=plan_path.read_text(encoding='utf-8'),night_path.read_text(encoding='utf-8')
heading='第三十五批后的继续顺序（每批均用大白话解释结果和下一步）：'
assert plan.count(heading)==1 and '| 36 |' not in night
paragraph=f'第三十六批 F18/F17 已补购物原操作、有效回执后只读恢复、当前列表接收和临时账号验证保留。见[第三十六批实施记录](implementation-phase36.md)，源码 `{source}`。1,040 项独立本地测试通过（新增 37 项含 4 个第三十五批对照）；类型／门禁通过，lint {current["files"]:,} 文件、0 错误／100 警告。两份页面 JSX／样式哈希不变，仍为内存恢复；未构建／部署／真实交易。'
plan=plan.replace(heading,paragraph+'\n\n第三十六批后的继续顺序（每批均用大白话解释结果和下一步）：')
plan=plan.replace('购物请求账号绑定已完成，下一批补购物原操作与当前列表接收恢复，再处理照片审核回执的窄恢复窗口。','购物请求账号绑定、原操作与当前列表接收恢复已完成；下一批处理照片审核回执的窄恢复窗口，再接通知请求账号绑定与操作恢复。')
plan=plan.replace('最新全量lint为2,267文件、0错误／101警告',f'最新全量lint为{current["files"]:,}文件、0错误／100警告')
plan_path.write_text(plan,encoding='utf-8')
night=night.replace('\n\n后续顺序：',f'\n| 36 | 购物保存已有回执就只查询；临时验证保留原操作，当前列表收到结果才确认 | 1,040 项（含新增 37，其中 4 个为前批对照）；类型／门禁通过；0 lint 错误、100 警告 | `{source}`，[记录](implementation-phase36.md) |\n\n后续顺序：')
night=night.replace('后续顺序：购物原操作与当前列表接收恢复 → 照片审核数据库回执丢失的精确核对 → 计划中其他有条件的任务。','后续顺序：照片审核数据库回执丢失的精确核对 → 通知请求账号绑定 → 通知操作恢复 → 计划中其他有条件的任务。')
night_path.write_text(night,encoding='utf-8')
manifest=[sha(p)+'  '+p.relative_to(evidence).as_posix() for p in sorted(evidence.rglob('*')) if p.is_file() and p.name!='SHA256SUMS.txt']
(evidence/'SHA256SUMS.txt').write_text('\n'.join(manifest)+'\n',encoding='utf-8')
print(json.dumps({'source':source,'uniqueChecks':1040,'newChecks':37,'evidenceFiles':len(manifest)+1}))
