import collections
import hashlib
import json
import pathlib
import shutil
import subprocess

root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
docs=root/'docs/optimizations/2026-10-04'; evidence=docs/'phase38-evidence'
def git(*args): return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def read(path): return json.loads(path.read_text(encoding='utf-8-sig'))
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name,value): (evidence/name).write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
record=read(stage/'source-commit.json'); source,baseline=record['sourceCommit'],record['baseline']
assert git('rev-parse','HEAD')==source and git('rev-parse','HEAD^')==baseline
assert git('rev-parse','checkpoint/uiux-42-phase38-20261005^{commit}')==baseline
files=git('diff-tree','--no-commit-id','--name-only','-r',source).splitlines()
assert set(files)==set(row['path'] for row in record['files']) and len(files)==2
for row in record['files']: assert sha(root/row['path'])==row['stageSha256']
for name in ['root-types','mobile-types','notification-hooks','notification-units','mobile-contracts','full-lint','mobile-guardrails','staging-binding','architecture','notification-binding-staged-types-first','notification-binding-staged-lint-first']:
    meta=read(stage/(name+'.json')); assert meta['exitCode']==0 and sha(stage/meta['rawLog'])==meta['sha256'],name
for name,count in [('notification-hooks.txt',22),('notification-units.txt',12)]:
    assert f'{count} passed' in (stage/name).read_text(encoding='utf-8')
assert 'tests 940' in (stage/'mobile-contracts.txt').read_text(encoding='utf-8')
current,previous=read(stage/'lint-results.json'),read(docs/'phase37-evidence/lint-results.json')
key=lambda item:(item['file'],item['ruleId'],item['severity'])
assert collections.Counter(map(key,current['diagnostics']))==collections.Counter(map(key,previous['diagnostics']))
assert current['errors']==0 and current['warnings']==100
assert not evidence.exists(); evidence.mkdir()
for path in stage.iterdir():
    if path.is_file() and path.suffix in {'.json','.txt','.log','.py','.cjs','.mjs','.mts','.ts','.md'}:
        name=path.name+'.evidence' if path.suffix in {'.cjs','.mjs','.mts','.ts'} else path.name
        shutil.copyfile(path,evidence/name)
(evidence/'.gitattributes').write_text('* -text whitespace=blank-at-eol,blank-at-eof,space-before-tab,cr-at-eol\n*.log -diff\n*.txt -diff\n',encoding='utf-8')
write('change-scope.json',{'sourceCommit':source,'baselineCommit':baseline,'checkpoint':'checkpoint/uiux-42-phase38-20261005','files':[{'path':p,'sha256':sha(root/p),'gitBlob':git('rev-parse',source+':'+p)} for p in files],
    'notPerformed':['notification intent recovery changes','global auth/client changes','consumer UI','schema','native SDK/config/dependencies','build','OTA','deployment','real account changes','automation']})
write('validation-results.json',{'sourceCommit':source,'uniquePassingChecks':974,'newChecksIncluded':10,'breakdown':{'nodeContracts':940,'notificationAndFocusHooks2Files':22,'notificationUnits3Files':12},
    'deduplication':'940 + 22 + 12 = 974. The 34 stage tests are these same 22 and 12, not additional checks.',
    'types':'Root/mobile and strict/noUnchecked passed','lint':{'files':current['files'],'errors':0,'warnings':100},
    'limitations':['Synthetic credentials and HTTP boundary, no live notification or device acceptance','Same-binding token renewal is not a real refresh-handshake test','Pending intent/receipt lifecycle recovery belongs to phase39']})
write('lint-comparison.json',{'baseline':'phase37-evidence/lint-results.json','comparison':'File/rule/severity multiplicities are identical; original useNotificationCenter warning line shifts with four added lines.','files':current['files'],'errors':0,'warnings':100,'added':[],'removed':[]})
report=f'''# 第三十八批：旧账号页面不能借用新账号的通知凭据

手机安全凭据刚切成账号 B，而通知页面还属于 A 时，旧页面以前可能用 B 的身份读取通知或修改偏好。现在通知 repository 捕获页面原来的账号绑定，交给现有统一客户端核对；不一致就停止，回包后凭据变化也继续沿用原检查。

只改 `useNotificationCenter.ts` 一处 repository 装配，两个请求方法都在调用参数之后固定 `expectedSessionBinding`，不能被覆盖。账号变化后创建对应的新 repository；同账号令牌更新仍允许。没有改通知页面、全局登录客户端或任何 SDK。

## 本地验证

源码 `{source}`，基线 `{baseline}`，检查点 `checkpoint/uiux-42-phase38-20261005`。一个生产 hook、一个新测试文件；独立只读复核无阻断。

- **974 项独立本地测试通过**：940 项移动 Node 契约、22 项通知／可见性 hook 测试、12 项通知 repository／权威／分页单测。新增 10 项已包含其中；暂存的 34 项是这里相同的 22＋12，不重复相加。
- 新增测试使用真实 hook、页面请求门禁、通知 repository 和统一客户端，只合成凭据、HTTP 与已有原生测试边界。原版 5 项行为失败／5 项对照通过，修复后 10 项全通过。
- 覆盖初始读取、读取凭据途中换号、手动刷新、偏好 PATCH、标记已读 PATCH、发出后的换号、正确账号和同账号新令牌。没有读取真实用户消息、发送通知或改变真实偏好。
- 根／移动类型、strict／noUnchecked、528 模块架构、移动门禁及离线配套绑定通过；全量 lint {current['files']:,} 文件，0 错误／100 既有警告。两个目标文件的 1 条警告与原 hook 相同，新测试无警告。
- 初始未提升权限的 runner 读取依赖遇到 EPERM，在加载业务前失败；另有一次工具参数顺序错误在断言处停止。修正执行方式后测试通过，原失败记录保留，均不算业务红例。

本批只补实际凭据归属，不声称通知原操作、回执恢复或所有生命周期已经修好；下一批处理这些已复现的独立问题。未改 APP UI、schema、依赖或原生配置，未构建、部署或执行真实账号操作。

证据见 [验证记录](phase38-evidence/validation-results.json) 和完整暂存／实际日志。回退前审查 `git revert {source}`；没有远端业务状态变更。

## 下一步

通知偏好或已读保存已收到回执，后续查询失败时只查询原结果；临时验证登录也要保留原编号，同时停止请求。再补视频发布的素材类型核验，图片不能冒充视频。
'''
(docs/'implementation-phase38.md').write_text(report,encoding='utf-8')
plan_path,night_path=docs/'full-app-optimization-plan.md',docs/'overnight-2026-10-05.md'
plan,night=plan_path.read_text(encoding='utf-8'),night_path.read_text(encoding='utf-8')
heading='第三十七批后的继续顺序（每批均用大白话解释结果和下一步）：'
assert plan.count(heading)==1 and '| 38 |' not in night
paragraph=f'第三十八批 F17 已补通知初读、刷新、偏好与已读写入的原账号凭据绑定。见[第三十八批实施记录](implementation-phase38.md)，源码 `{source}`。974 项独立本地测试通过（新增 10 项包含其中）；类型／门禁通过，lint {current["files"]:,} 文件、0 错误／100 既有警告。一个非可视 hook 装配与测试变更，通知原操作恢复另批；未改 UI／SDK，未构建／部署／真实账号写入。'
plan=plan.replace(heading,paragraph+'\n\n第三十八批后的继续顺序（每批均用大白话解释结果和下一步）：')
plan=plan.replace('下一批接通知请求账号绑定与操作恢复，再补新视频发布的素材角色核验。','通知请求账号绑定已完成，下一批补通知操作恢复，再补新视频发布的素材角色核验。')
plan=plan.replace('最新全量lint为2,271文件',f'最新全量lint为{current["files"]:,}文件')
plan_path.write_text(plan,encoding='utf-8')
night=night.replace('\n\n后续顺序：',f'\n| 38 | 旧账号通知页面不会借用新账号凭据读取消息或改偏好 | 974 项（含新增 10）；类型／门禁通过；0 lint 错误、100 既有警告 | `{source}`，[记录](implementation-phase38.md) |\n\n后续顺序：')
night=night.replace('后续顺序：通知请求账号绑定 → 通知操作恢复 → 新视频发布素材角色核验 → 计划中其他有条件的任务。','后续顺序：通知操作恢复 → 新视频发布素材角色核验 → 计划中其他有条件的任务。')
night_path.write_text(night,encoding='utf-8')
manifest=[sha(p)+'  '+p.relative_to(evidence).as_posix() for p in sorted(evidence.rglob('*')) if p.is_file() and p.name!='SHA256SUMS.txt']
(evidence/'SHA256SUMS.txt').write_text('\n'.join(manifest)+'\n',encoding='utf-8')
print(json.dumps({'source':source,'uniqueChecks':974,'newChecks':10,'evidenceFiles':len(manifest)+1}))
