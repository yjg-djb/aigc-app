import collections
import hashlib
import json
import pathlib
import shutil
import subprocess

root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
docs=root/'docs/optimizations/2026-10-04'
evidence=docs/'phase37-evidence'
def git(*args): return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def read(path): return json.loads(path.read_text(encoding='utf-8-sig'))
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name,value): (evidence/name).write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
record=read(stage/'source-commit.json'); source,baseline=record['sourceCommit'],record['baseline']
assert git('rev-parse','HEAD')==source and git('rev-parse','HEAD^')==baseline
assert git('rev-parse','checkpoint/uiux-42-phase37-20261005^{commit}')==baseline
files=git('diff-tree','--no-commit-id','--name-only','-r',source).splitlines()
assert set(files)==set(row['path'] for row in record['files']) and len(files)==2
for row in record['files']: assert sha(root/row['path'])==row['stageSha256']
for name in ['root-types','mobile-types','person-units','full-lint','mobile-guardrails','staging-binding','architecture','journal-ack-staged-types-final','journal-ack-staged-lint-final']:
    meta=read(stage/(name+'.json')); assert meta['exitCode']==0 and sha(stage/meta['rawLog'])==meta['sha256'],name
for name in ['journal-ack-actual','journal-ack-existing-postgres-corrected']:
    meta=read(stage/(name+'-verification.json'))
    assert all(meta[key] for key in ['passed','containerRestoredStopped','noOwnedDatabaseResidual','catalogUnchanged'])
    assert not meta['agentAppDatabaseTouched']
    for step in meta['steps']: assert sha(stage/step['rawLog'])==step['sha256'] and step['exitCode']==0
for name,count in [('person-units.txt',64),('journal-ack-actual-green.log',23),('journal-ack-existing-postgres-corrected-safety.log',9),('journal-ack-existing-postgres-corrected-photo.log',24)]:
    assert f'{count} passed' in (stage/name).read_text(encoding='utf-8')
current,previous=read(stage/'lint-results.json'),read(docs/'phase36-evidence/lint-results.json')
key=lambda item:(item['file'],item['ruleId'],item['severity'],item['message'])
assert collections.Counter(map(key,current['diagnostics']))==collections.Counter(map(key,previous['diagnostics']))
assert current['errors']==0 and current['warnings']==100
assert not evidence.exists(); evidence.mkdir()
for path in stage.iterdir():
    if path.is_file() and path.suffix in {'.json','.txt','.log','.py','.cjs','.mjs','.mts','.ts','.md'}:
        name=path.name+'.evidence' if path.suffix in {'.cjs','.mjs','.mts','.ts'} else path.name
        shutil.copyfile(path,evidence/name)
(evidence/'.gitattributes').write_text('* -text whitespace=blank-at-eol,blank-at-eof,space-before-tab,cr-at-eol\n*.log -diff\n*.txt -diff\n',encoding='utf-8')
write('change-scope.json',{'sourceCommit':source,'baselineCommit':baseline,'checkpoint':'checkpoint/uiux-42-phase37-20261005','files':[{'path':p,'sha256':sha(root/p),'gitBlob':git('rev-parse',source+':'+p)} for p in files],
    'notPerformed':['person service state-machine changes','reopening review_unknown','provider replay','consumer UI','schema','native SDK/config/dependencies','build','OTA','deployment','real provider calls','automation']})
write('validation-results.json',{'sourceCommit':source,'uniquePassingChecks':120,'newChecksIncluded':23,'breakdown':{'newActualPostgresHttp':23,'existingUnit3Files':64,'existingPostgresSafety':9,'existingPostgresPhoto':24},
    'deduplication':'Actual 23 + actual 64 + stage same-source existing 33 = 120. Stage/actual repeated runs are not added again.',
    'types':'Root/mobile and strict/noUnchecked passed','lint':{'files':current['files'],'errors':0,'warnings':100},
    'limitations':['Exact completed evidence must be visible at exceptional read time','No reopening already uncertain/review_unknown work','Publishing before first approved PUT remains unresolved','Synthetic provider/storage; no deployment or real-device acceptance']})
write('lint-comparison.json',{'baseline':'phase36-evidence/lint-results.json','files':current['files'],'errors':0,'warnings':100,'added':[],'removed':[]})
report=f'''# 第三十七批：审核已经存好，丢失回执时精确核对

照片审核的结果已经写进数据库，但数据库返回确认时断开，以前会让照片停在“审核结果不明”。现在只在这一次保存抛出异常时，再读原记录核对；照片摘要、请求、用途、策略、派发编号、审核决定和完成时间全部一致，才沿原结果继续。

这次只有一个生产文件改动：审核 journal 的 PostgreSQL repository。没有重发审核请求，没有重新领取任务，没有放开已处于未知状态的记录。证据不存在、字段不符或查询也失败，仍抛回原来的保存错误与原因；正常返回零条更新仍算冲突。

## 本地验证

源码 `{source}`，基线 `{baseline}`，检查点 `checkpoint/uiux-42-phase37-20261005`。另新增一个集成测试文件，独立复核无阻断。

- **120 项独立本地测试通过**：23 项新增实际 PostgreSQL／HTTP 检查、64 项既有单测、33 项既有 PostgreSQL 回归。相同源码的暂存和接入后重跑不重复计数。
- 原版定向执行的 1 项真实行为红例失败，另 22 项跳过；最终新增 23 项全绿。故障注入发生在真实自动提交的 UPDATE 之后，能证明不是模拟一个成功结果。
- 覆盖允许／拒绝／转人工审核、9 类绑定不匹配、零行更新、原异常保留、输入对象在等待期间变化、未来时间、撤销／取消与并发；合成审核服务和对象存储只在本机测试边界使用。允许结果只有原审核调用和一次批准对象写入。
- 既有 PG 回归早期 runner 把 URL 用户名误替换，两次在加载前被隔离地址门禁拦住，未执行业务 case。改为仅替换末尾数据库路径后 9＋24 项通过；原始失败日志保留。stage-only 路径适配不改业务断言。
- 根／移动类型、strict／noUnchecked、528 模块架构、移动门禁和离线配套绑定通过；全量 lint {current['files']:,} 文件，0 错误／100 既有警告。早期一项 lint 诊断已修正，未关闭规则。
- 每次只创建本批随机名称的隔离测试库，清理后数据库目录与运行前一致，已有 `agent_app` 库未连接；容器恢复原停止状态。

这只能恢复“原审核已完成且精确证据在本次补读时可见”的情况。已进入 `review_unknown` 的记录仍不能自动重审；`publishing` 已落库但首次批准对象 PUT 尚未发送的窗口仍待独立处理。没有数据库结构变更，没有 APP UI、SDK 或安装包变更，未部署或真实调用审核供应商。

证据见 [验证记录](phase37-evidence/validation-results.json) 和 [实际隔离数据库执行](phase37-evidence/journal-ack-actual-verification.json)。回退前审查 `git revert {source}`；本批没有远端状态需要回退。

## 下一步

补通知中心的账号绑定：页面还是旧账号、手机凭据已经换号时，旧页面不能读取新账号消息或修改其通知偏好。随后修通知操作的弱网恢复，已有回执时只查询结果。
'''
(docs/'implementation-phase37.md').write_text(report,encoding='utf-8')
plan_path,night_path=docs/'full-app-optimization-plan.md',docs/'overnight-2026-10-05.md'
plan,night=plan_path.read_text(encoding='utf-8'),night_path.read_text(encoding='utf-8')
heading='第三十六批后的继续顺序（每批均用大白话解释结果和下一步）：'
assert plan.count(heading)==1 and '| 37 |' not in night
paragraph=f'第三十七批 F12 已补审核 journal 完成写入回执丢失时的精确只读核对，失败保留原异常，不重开未知审核或重发供应商。见[第三十七批实施记录](implementation-phase37.md)，源码 `{source}`。120 项独立本地测试通过（新增 23 项含实际 PG／HTTP）；类型／门禁通过，lint {current["files"]:,} 文件、0 错误／100 既有警告。未改 UI／schema／SDK，未构建／部署／真实审核；首次批准 PUT 前窗口仍保留。'
plan=plan.replace(heading,paragraph+'\n\n第三十七批后的继续顺序（每批均用大白话解释结果和下一步）：')
plan=plan.replace('下一批处理照片审核回执的窄恢复窗口，再接通知请求账号绑定与操作恢复。','照片审核回执的窄恢复窗口已完成，下一批接通知请求账号绑定与操作恢复，再补新视频发布的素材角色核验。')
plan=plan.replace('最新全量lint为2,270文件',f'最新全量lint为{current["files"]:,}文件')
plan_path.write_text(plan,encoding='utf-8')
night=night.replace('\n\n后续顺序：',f'\n| 37 | 审核已存好但回执丢失时核对原记录后继续，不重复审核 | 120 项（含新增 23）；类型／门禁通过；0 lint 错误、100 既有警告 | `{source}`，[记录](implementation-phase37.md) |\n\n后续顺序：')
night=night.replace('后续顺序：照片审核数据库回执丢失的精确核对 → 通知请求账号绑定 → 通知操作恢复 → 计划中其他有条件的任务。','后续顺序：通知请求账号绑定 → 通知操作恢复 → 新视频发布素材角色核验 → 计划中其他有条件的任务。')
night_path.write_text(night,encoding='utf-8')
manifest=[sha(p)+'  '+p.relative_to(evidence).as_posix() for p in sorted(evidence.rglob('*')) if p.is_file() and p.name!='SHA256SUMS.txt']
(evidence/'SHA256SUMS.txt').write_text('\n'.join(manifest)+'\n',encoding='utf-8')
print(json.dumps({'source':source,'uniqueChecks':120,'newChecks':23,'evidenceFiles':len(manifest)+1}))
