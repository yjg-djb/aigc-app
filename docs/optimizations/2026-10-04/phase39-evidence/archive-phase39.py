import collections
import hashlib
import json
import pathlib
import shutil
import subprocess

root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
docs=root/'docs/optimizations/2026-10-04'; evidence=docs/'phase39-evidence'
def git(*args): return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def read(path): return json.loads(path.read_text(encoding='utf-8-sig'))
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name,value): (evidence/name).write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
record=read(stage/'source-commit.json'); source,baseline=record['sourceCommit'],record['baseline']
assert git('rev-parse','HEAD')==source and git('rev-parse','HEAD^')==baseline
assert git('rev-parse','checkpoint/uiux-42-phase39-20261005^{commit}')==baseline
files=git('diff-tree','--no-commit-id','--name-only','-r',source).splitlines()
assert set(files)==set(row['path'] for row in record['files']) and len(files)==5
for row in record['files']: assert sha(root/row['path'])==row['stageSha256']
for name in ['root-types','mobile-types','notification-hooks','notification-units','mobile-contracts','full-lint','mobile-guardrails','staging-binding','architecture','notification-recovery-strict-fixturetyped','notification-recovery-lint-fixturetyped']:
    meta=read(stage/(name+'.json')); raw=pathlib.Path(meta['rawLog'])
    if not raw.is_absolute(): raw=stage/raw
    assert meta['exitCode']==0 and sha(raw)==meta['sha256'],name
for name,count in [('notification-hooks.txt',57),('notification-units.txt',20)]:
    assert f'{count} passed' in (stage/name).read_text(encoding='utf-8')
assert 'tests 940' in (stage/'mobile-contracts.txt').read_text(encoding='utf-8')
current,previous=read(stage/'lint-results.json'),read(docs/'phase38-evidence/lint-results.json')
key=lambda item:(item['file'],item['ruleId'],item['severity'])
old,new=collections.Counter(map(key,previous['diagnostics'])),collections.Counter(map(key,current['diagnostics']))
assert not (new-old) and current['errors']==0 and current['warnings']==99
assert old-new==collections.Counter({('apps/mobile/src/features/profile/useNotificationCenter.ts','react-hooks/set-state-in-effect',1):1})
assert not evidence.exists(); evidence.mkdir()
for path in stage.iterdir():
    if path.is_file() and path.suffix in {'.json','.txt','.log','.py','.cjs','.mjs','.mts','.ts','.md'}:
        name=path.name+'.evidence' if path.suffix in {'.cjs','.mjs','.mts','.ts'} else path.name
        shutil.copyfile(path,evidence/name)
(evidence/'.gitattributes').write_text('* -text whitespace=blank-at-eol,blank-at-eof,space-before-tab,cr-at-eol\n*.log -diff\n*.txt -diff\n',encoding='utf-8')
write('change-scope.json',{'sourceCommit':source,'baselineCommit':baseline,'checkpoint':'checkpoint/uiux-42-phase39-20261005','files':[{'path':p,'sha256':sha(root/p),'gitBlob':git('rev-parse',source+':'+p)} for p in files],
    'notPerformed':['consumer UI/JSX/styles/controls','schema','native SDK/config/dependencies','build','OTA','deployment','real notification or account writes','automation']})
write('validation-results.json',{'sourceCommit':source,'uniquePassingChecks':1017,'newChecksIncluded':35,'breakdown':{'nodeContracts':940,'notificationAndFocusHooks3Files':57,'notificationUnits5Files':20},
    'deduplication':'940 + 57 + 20 = 1017. Stage 77 are the same 57+20. Three adapted static cases remain within the original 940; their additional targeted runs are not added.',
    'types':'Root/mobile and strict/noUnchecked passed','lint':{'files':current['files'],'errors':0,'warnings':99},
    'limitations':['Local mounted-store recovery only, no durable offline or process-restart recovery','Same-lease authority version guard, no historical cross-lease version store','Synthetic HTTP and credential boundaries; no live notification or device acceptance','Account-keyed app navigation commonly remounts; defensive hook ABA tests do not establish an actual navigation defect']})
write('lint-comparison.json',{'baseline':'phase38-evidence/lint-results.json','files':current['files'],'errors':0,'warnings':99,'added':[],
    'removed':[{'file':'apps/mobile/src/features/profile/useNotificationCenter.ts','ruleId':'react-hooks/set-state-in-effect','severity':1,'count':1}],
    'note':'Hook-local store lifecycle removes the former effect setState warning without changing lint rules; remaining file/rule/severity multiplicities match.'})
report=f'''# 第三十九批：通知保存中断后沿原操作核对

通知已读或偏好保存已收到合法回执，后续查询失败时，以前重试仍会再提交一次写入。现在保留原内容、原编号和严格校验后的回执；已有回执就只查询服务器结果。第一次结果未知后，即使后来收到拒绝，也不会据此认定原操作没发生或换编号。

临时验证登录、离开可见页面会关闭请求，但同一账号、仍挂载的 hook 保留未决操作。重新可用只自动读取，不自动重发保存；真正换号的新 owner 不继承旧操作，旧回调和迟到请求也不能改当前状态。

偏好第一次明确被版本冲突拒绝时，会进入只读刷新阶段，拿到最新值后让用户重新选择；如果这个刷新失败，现有重试入口仍可用且只查询。通知列表首读、分页和写入后回读互相隔离，偏好回读不能覆盖当前已接纳的更高版本。服务器偏好后来被改过时展示最新值并明确报告变化，不把它当作本次期望设置成功。

## 本地验证与边界

源码 `{source}`，基线 `{baseline}`，检查点 `checkpoint/uiux-42-phase39-20261005`。仅一个非可视 hook、三个 React 测试文件及一个既有静态契约文件变更；没有改变通知页面、JSX、样式、控件或全局状态架构。独立复核无阻断。

- **1,017 项独立本地测试通过**：940 Node 契约＋57 React 测试＋20 通知单测。新增恢复测试 35 项已包含；暂存的 77 项与实际树这 57＋20 相同，不重复累加。
- 原版首次 9 项行为失败／1 项对照通过；补充测试又发现同一可见周期内较旧偏好回读覆盖新版，修正后通过。最后实际树 77 项全部通过，使用真实 hook、typed repository、统一客户端和页面门禁，仅合成 HTTP、凭据和原生边界。
- 三条静态契约因旧 hook 结构发生真实 3 红，适配后 3 绿，137 个顶层 case 总数保持；三条之外字节未变，既有 UI／权威／分页断言保留。运行时业务验证不是仅靠匹配源码。
- 原 screen-focus fixture 缺少合法账号 profile/accountRead 导致两次断言失败，补全测试账号后通过；既有异构 hook 的 TypeScript 推断错误用同义箭头调用修正，未减断言，原失败日志均保留。
- 根／移动类型、strict／noUnchecked、528 服务端模块架构、移动门禁和离线版本绑定通过。全量 lint {current['files']:,} 文件，0 错误／99 警告；该 hook 原有一条 effect setState 警告消除，规则未变。
- Git 提交前格式检查发现 hook 文件尾多一个空行，已只移除尾部空行并记录前后 SHA；代码 token 不变，未为这项纯格式修正重复业务测试。

恢复只在本地已挂载 store 内保留；页面真正卸载、手机进程重启不保留。更高偏好版本比较针对当前可见周期，不声称有跨周期的历史版本仓库。部分账号 A→B→A 用例是 hook 防御边界，实际导航通常按账号卸载重建。

未构建、部署、调用真实通知或修改真实账号。回退前审查 `git revert {source}`；没有远端状态或 schema 需要回滚。完整原始记录见 [验证汇总](phase39-evidence/validation-results.json)。

## 下一步

检查视频发布的真实素材角色：封面或图片不能只靠填了视频地址就被当成视频发布。随后继续商品收藏、定制商品加购的已复现恢复问题；视频上传、转码和手机播放仍分别待接通。
'''
(docs/'implementation-phase39.md').write_text(report,encoding='utf-8')
plan_path,night_path=docs/'full-app-optimization-plan.md',docs/'overnight-2026-10-05.md'
plan,night=plan_path.read_text(encoding='utf-8'),night_path.read_text(encoding='utf-8')
heading='第三十八批后的继续顺序（每批均用大白话解释结果和下一步）：'
assert plan.count(heading)==1 and '| 39 |' not in night
paragraph=f'第三十九批 F17 已补通知原操作与回执恢复、临时账号验证保留、当前列表和偏好版本接收保护。见[第三十九批实施记录](implementation-phase39.md)，源码 `{source}`。1,017 项独立本地测试通过（新增 35 项包含其中）；类型／门禁通过，lint {current["files"]:,} 文件、0 错误／99 警告。只改非可视 hook 与测试，仍为内存恢复；未改 UI／SDK、未构建／部署／真实账号写入。'
plan=plan.replace(heading,paragraph+'\n\n第三十九批后的继续顺序（每批均用大白话解释结果和下一步）：')
plan=plan.replace('通知请求账号绑定已完成，下一批补通知操作恢复，再补新视频发布的素材角色核验。','通知请求账号绑定与操作恢复已完成，下一批补新视频发布的素材角色核验，再处理商品收藏与定制加购恢复。')
plan=plan.replace('最新全量lint为2,272文件、0错误／100警告',f'最新全量lint为{current["files"]:,}文件、0错误／99警告')
plan_path.write_text(plan,encoding='utf-8')
night=night.replace('\n\n后续顺序：',f'\n| 39 | 通知保存已有回执就只查询，临时验证保留原操作，旧列表不盖掉新结果 | 1,017 项（含新增 35）；类型／门禁通过；0 lint 错误、99 警告 | `{source}`，[记录](implementation-phase39.md) |\n\n后续顺序：')
night=night.replace('后续顺序：通知操作恢复 → 新视频发布素材角色核验 → 计划中其他有条件的任务。','后续顺序：新视频发布素材角色核验 → 商品收藏恢复 → 定制加购恢复 → 计划中其他有条件的任务。')
night_path.write_text(night,encoding='utf-8')
manifest=[sha(p)+'  '+p.relative_to(evidence).as_posix() for p in sorted(evidence.rglob('*')) if p.is_file() and p.name!='SHA256SUMS.txt']
(evidence/'SHA256SUMS.txt').write_text('\n'.join(manifest)+'\n',encoding='utf-8')
print(json.dumps({'source':source,'uniqueChecks':1017,'newChecks':35,'evidenceFiles':len(manifest)+1}))
