import collections
import hashlib
import json
import pathlib
import shutil
import subprocess

root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
docs=root/'docs/optimizations/2026-10-04'
evidence=docs/'phase34-evidence'
def git(*args): return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def read(path): return json.loads(path.read_text(encoding='utf-8-sig'))
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name,value): (evidence/name).write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
record=read(stage/'source-commit.json')
source,baseline=record['sourceCommit'],record['baseline']
assert git('rev-parse','HEAD')==source and git('rev-parse','HEAD^')==baseline
assert git('rev-parse','checkpoint/uiux-42-phase34-20261005^{commit}')==baseline
files=git('diff-tree','--no-commit-id','--name-only','-r',source).splitlines()
assert set(files)==set(row['path'] for row in record['files']) and len(files)==2
for row in record['files']: assert sha(root/row['path'])==row['stagedSha256']
for name in ['root-types','mobile-types','mobile-lifecycle','mobile-contracts','full-lint','mobile-guardrails','staging-binding','architecture']:
    meta=read(stage/(name+'.json'))
    assert meta['exitCode']==0 and sha(stage/meta['rawLog'])==meta['sha256'],name
assert '85 passed' in (stage/'mobile-lifecycle.txt').read_text(encoding='utf-8')
assert 'tests 940' in (stage/'mobile-contracts.txt').read_text(encoding='utf-8')
current,previous=read(stage/'lint-results.json'),read(docs/'phase33-evidence/lint-results.json')
key=lambda item:(item['file'],item['ruleId'],item['severity'],item['message'])
assert collections.Counter(map(key,current['diagnostics']))==collections.Counter(map(key,previous['diagnostics']))
assert current['errors']==0 and current['warnings']==101
assert not evidence.exists()
evidence.mkdir()
for path in stage.iterdir():
    if path.is_file() and path.suffix in {'.json','.txt','.log','.py','.cjs','.mjs','.mts','.ts','.md'}:
        name=path.name+'.evidence' if path.suffix in {'.cjs','.mjs','.mts','.ts'} else path.name
        shutil.copyfile(path,evidence/name)
(evidence/'.gitattributes').write_text('* -text whitespace=blank-at-eol,blank-at-eof,space-before-tab,cr-at-eol\n*.log -diff\n*.txt -diff\n',encoding='utf-8')
write('change-scope.json',{'sourceCommit':source,'baselineCommit':baseline,'checkpoint':'checkpoint/uiux-42-phase34-20261005','files':[{'path':p,'sha256':sha(root/p),'gitBlob':git('rev-parse',source+':'+p)} for p in files],
    'notPerformed':['consumer UI presentation','native SDK/config/dependencies','schema','build','OTA','deployment','live generation','automation']})
write('validation-results.json',{'sourceCommit':source,'uniquePassingChecks':1025,'newChecksIncluded':18,'breakdown':{'nodeContracts':940,'designerLifecycle5Files':85},
    'deduplication':'940 + 85 = 1025; 18 new tests are included, staged and repeated runs are not added.',
    'types':'Root/mobile and staged final-file strict/noUnchecked passed','lint':{'files':current['files'],'errors':0,'warnings':101},
    'actualEntry':'ProductAttributePanel remains selectable while the selected draft restores; the main composer already has its existing loading lock.',
    'limitations':['No deployment/device acceptance','Main composer text-edit tests are lower-layer controls only','No new process-durable local storage or paid task recovery']})
write('lint-comparison.json',{'baseline':'phase33-evidence/lint-results.json','files':current['files'],'errors':0,'warnings':101,'added':[],'removed':[]})
report=f'''# 第三十四批：恢复旧草稿时保留刚选的商品属性

打开一份旧草稿时，如果服务器还没返回，用户已选了新的材质、颜色或尺寸，迟到的旧数据以前会把这些新选择盖掉。现在只保留用户这次真正改过的字段，其他字段继续使用服务器保存的内容，并沿用服务器版本保存。

准确入口是现有商品属性面板：它能在草稿加载期间打开并选择。主文字输入框原本已有加载锁，本批没有把它描述成可直接触发的输入漏洞，也没有修改任何页面、组件、JSX、样式或控件。

## 改动与边界

只有 `designerDraftWorkspace.ts` 一个生产逻辑文件和一个新增测试文件。初始化前按字段记录实际编辑，包括清空／移除；恢复草稿时合并这些字段，未编辑字段、保存版本和未确认任务编号都来自原权威读取。内部恢复本身不被误当作用户编辑。

恢复完成后，待同步内容沿用原来的 450 毫秒自动保存；还没有完成初始化时不提前写入。草稿带有未确认发送任务时仍阻止激活和保存，不能据此再发一笔生成。空草稿恢复也保留实际编辑，并保持后续正常会话属性读取。

本批不是离线数据库或进程重启恢复实现。现有账号归属、冲突保护与离页保存行为保持，真实服务、手机和跨进程验收仍待进行。

## 验证与回退

基线 `{baseline}`，检查点 `checkpoint/uiux-42-phase34-20261005`；源码提交 `{source}`。独立复核无阻断。

- **1,025 项独立本地测试通过**：940 项移动契约，85 项草稿／控制器／生命周期／商品属性回归（5 文件），其中新增 18 项已包含。重复运行及前批数量不另累加。
- 原源码扩展基线 13 失败／5 通过。实际属性入口测试经过未修改的 ProductAttributePanel、useDesignerSession 和 workspace；仅原生渲染及传输边界为合成测试环境。低层文字编辑用例不是主输入框未锁的证据。
- 暂存首次 15／16 通过，唯一失败是合成会话绑定过短被原门禁正确拒绝；只修正夹具为合法绑定并重跑。另加两项空草稿控制。所有原始失败日志保留。
- 根与移动类型、相关新测试 strict／noUnchecked、528 模块架构、移动门禁与离线配套绑定检查通过。全量 lint {current['files']:,} 文件，0 错误／101 既有警告；两个目标文件零警告。
- 未确认发送测试直接调用尚未激活的 controller，只证明初始化拒绝和无写入；完整准入还依赖原 hook 仅在初始化成功后激活及已有生命周期回归，不能把单条测试夸为真机网络验证。

原始命令、退出码、SHA-256 与复制核对见 [验证记录](phase34-evidence/validation-results.json)。如需回退，先审查 `git revert {source}`；本批无数据库、SDK、安装包或远端状态变更。

## 下一步

补购物请求与真实登录凭据之间的账号核对：页面还停在旧账号、凭据已经换号时，应阻止旧页面把请求发到新账号。随后继续购物车与地址的原操作恢复，避免保存已成功却重复提交，或提示成功但当前列表没收到结果。
'''
(docs/'implementation-phase34.md').write_text(report,encoding='utf-8')
plan_path,night_path=docs/'full-app-optimization-plan.md',docs/'overnight-2026-10-05.md'
plan,night=plan_path.read_text(encoding='utf-8'),night_path.read_text(encoding='utf-8')
heading='第三十三批后的继续顺序（每批均用大白话解释结果和下一步）：'
assert plan.count(heading)==1 and '| 34 |' not in night
paragraph=f'第三十四批 F10 已修复旧草稿恢复时覆盖刚选商品属性的问题，按实际编辑字段合并并保留服务器版本与未确认任务门禁。见[第三十四批实施记录](implementation-phase34.md)，源码 `{source}`。1,025 项独立本地测试通过（新增 18 项包含其中）；类型／门禁通过，lint {current["files"]:,} 文件、0 错误／101 既有警告。主文字输入框原加载锁未改，只动一个非可视 workspace 与测试，未构建／部署／真实生成。'
plan=plan.replace(heading,paragraph+'\n\n第三十四批后的继续顺序（每批均用大白话解释结果和下一步）：')
plan=plan.replace('下一批核对草稿加载期间的输入保护，再处理购物请求账号绑定与原操作恢复。','草稿加载期间的属性输入保护已完成本地修复，下一批处理购物请求账号绑定，再补购物原操作与当前列表接收恢复。')
plan=plan.replace('最新全量lint为2,265文件',f'最新全量lint为{current["files"]:,}文件')
plan_path.write_text(plan,encoding='utf-8')
night=night.replace('\n\n后续顺序：',f'\n| 34 | 打开旧草稿时，刚选的材质等属性不会被迟到旧数据盖掉，仍按服务器版本保存 | 1,025 项（含新增 18）；类型／门禁通过；0 lint 错误、101 既有警告 | `{source}`，[记录](implementation-phase34.md) |\n\n后续顺序：')
night=night.replace('后续顺序：草稿加载期间的输入保护 → 购物请求账号绑定与原操作恢复 → 计划中其他有条件的任务。','后续顺序：购物请求账号绑定 → 购物原操作与当前列表接收恢复 → 计划中其他有条件的任务。')
night_path.write_text(night,encoding='utf-8')
manifest=[sha(p)+'  '+p.relative_to(evidence).as_posix() for p in sorted(evidence.rglob('*')) if p.is_file() and p.name!='SHA256SUMS.txt']
(evidence/'SHA256SUMS.txt').write_text('\n'.join(manifest)+'\n',encoding='utf-8')
print(json.dumps({'source':source,'uniqueChecks':1025,'newChecks':18,'evidenceFiles':len(manifest)+1}))
