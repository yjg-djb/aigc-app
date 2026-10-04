import collections,hashlib,json,pathlib,shutil,subprocess
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt');stage=pathlib.Path(__file__).parent
docs=root/'docs/optimizations/2026-10-04';evidence=docs/'phase46-evidence'
def git(*args):return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def read(path):return json.loads(path.read_text(encoding='utf-8-sig'))
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name,value):(evidence/name).write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
record=read(stage/'source-commit.json');source,baseline=record['sourceCommit'],record['baseline']
assert git('rev-parse','HEAD')==source and git('rev-parse','HEAD^')==baseline==git('rev-parse','checkpoint/uiux-42-phase46-20261005^{commit}')
files=git('diff-tree','--no-commit-id','--name-only','-r',source).splitlines()
assert len(files)==4 and set(files)==set(row['path'] for row in record['files'])
for row in record['files']:assert sha(root/row['path'])==row['stageSha256']
for name in ['root-types','mobile-types','account-recovery','mobile-contracts-final','full-lint-final','mobile-guardrails','staging-binding','architecture','account-receipt-recovery-strict-first','account-receipt-recovery-lint-final','account-receipt-recovery-static-lint-final-v2']:
    meta=read(stage/(name+'.json'));raw=pathlib.Path(meta['rawLog'])
    if not raw.is_absolute():raw=stage/raw
    assert meta['exitCode']==0 and sha(raw)==meta['sha256'],name
assert '51 passed' in (stage/'account-recovery.txt').read_text(encoding='utf-8')
assert 'tests 940' in (stage/'mobile-contracts-final.txt').read_text(encoding='utf-8')
current,previous=read(stage/'lint-results.json'),read(docs/'phase45-evidence/lint-results.json')
key=lambda row:(row['file'],row['ruleId'],row['severity'])
assert collections.Counter(map(key,current['diagnostics']))==collections.Counter(map(key,previous['diagnostics']))
assert current['errors']==0 and current['warnings']==99
assert not evidence.exists();evidence.mkdir()
for path in stage.iterdir():
    if path.is_file() and path.suffix in {'.json','.txt','.log','.py','.cjs','.mjs','.mts','.ts','.md'}:
        shutil.copyfile(path,evidence/(path.name+'.evidence' if path.suffix in {'.cjs','.mjs','.mts','.ts'} else path.name))
(evidence/'.gitattributes').write_text('* -text whitespace=blank-at-eol,blank-at-eof,space-before-tab,cr-at-eol\n*.log -diff\n*.txt -diff\n',encoding='utf-8')
write('change-scope.json',{'sourceCommit':source,'baselineCommit':baseline,'checkpoint':'checkpoint/uiux-42-phase46-20261005','files':[{'path':p,'sha256':sha(root/p),'gitBlob':git('rev-parse',source+':'+p)} for p in files],
    'notPerformed':['consumer UI/JSX/styles','API protocol','native SDK/config/dependencies','build','OTA','deployment','real account writes','automation']})
write('validation-results.json',{'sourceCommit':source,'uniquePassingChecks':991,'newChecksIncluded':36,'breakdown':{'nodeContractsIncluding66ExistingAccountCases':940,'newReceiptRecovery':36,'phase45CredentialBinding':15},
    'deduplication':'940+36+15=991. Stage 51 repeat actual 51; all 66 separately run existing account cases and the three adapted old cases already belong to 940.',
    'baseline':{'failed':9,'passed':0},'additionalRealHookRed':{'failed':2,'passed':34},'firstActualFullContracts':{'passed':938,'failed':2,'cause':'Existing source-shape assertion and request fixture did not allow optional AbortSignal; original guarantees retained and same-signal assertions added.'},
    'types':'Root/mobile and strict/noUnchecked passed','lint':{'files':current['files'],'errors':0,'warnings':99},
    'limitations':['Only same surviving repository/write scope; no durable/global store','Provider verify/refresh actively replace the scope; real unmount/restart and outer summary failure are not recovered by this cache','Authority version >= mutation version retains prior semantics, not proof that original desired fields remain final','Synthetic HTTP and native boundaries, not real account or phone validation']})
write('lint-comparison.json',{'baseline':'phase45-evidence/lint-results.json','files':current['files'],'errors':0,'warnings':99,'added':[],'removed':[],'comparison':'Identical file/rule/severity multiplicities.'})
for source_path in (stage/'frozen-v1').rglob('*'):
    if source_path.is_file():
        relative=source_path.relative_to(stage/'frozen-v1')
        target=evidence/'frozen-v1'/relative
        if target.suffix in {'.ts','.tsx','.mjs','.mts','.cjs'}:target=target.with_name(target.name+'.evidence')
        target.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(source_path,target)
(docs/'implementation-phase46.md').write_text(f'''# 第四十六批：账号保存已有回执时只查询结果

修改昵称、资料或偏好时，如果服务器已经确认收下修改，但后面的查询失败，原来重试还会再发一次保存。本批在同一个仍存活的账号写入范围内保留完整合法回执，重试只查询当前账号状态。

只保留一个未完成操作，绑定资料／偏好类型、规范化后的原输入及原编号。完整核验 HTTP 状态、原编号、重放标记、Request ID、返回字段和递增版本后才保存回执；换输入、换编号或换操作不能覆盖它。查询版本不低于保存版本才完成核对并清除回执。范围释放时清掉回执并取消请求，旧回包不能重新放入。

还修正了与编辑器的连接：已经收到保存回执后，第一次查询若返回 403／409，不能当作“保存被拒绝”而丢掉原命令。现在只有这类回执后的读取拒绝被标为仍待确认，保留原错误来源和追踪信息，现有重试按钮继续使用原编号。首次保存本身被拒绝、401 及会话失效仍按原规则处理。

## 本地验证

源码 `{source}`，基线 `{baseline}`，检查点 `checkpoint/uiux-42-phase46-20261005`。两个非可视生产文件、一个新增行为测试文件、一个既有移动契约文件；独立复核无阻断。

- **991 项独立本地测试通过**：940 移动 Node 契约＋36 新回执恢复＋15 前批凭据对照。单独运行的 66 项账号旧测试及适配的三个原 case 已在 940 内，暂存与实际工作树重复运行也不重复计数。
- 初始真实范围／repository／typed API 基线 9 项行为失败；扩大检查后，真实资料／偏好编辑 hook 暴露首次读取拒绝仍丢命令的 2 项行为失败（另 34 项通过）。修复后 36 项全绿，含凭据对照的实际组合 51 项全绿。
- 第一次实际完整契约是 938 通过／2 失败：旧 deepEqual 夹具与旧正则未包含新的可选取消信号。保留全部原保证，并显式断言同一 AbortSignal 用于 PATCH／GET 后，完整 940 项通过；未为测试改生产。原始失败与冻结 v1 均归档。
- 根／移动类型、strict／noUnchecked、528 模块架构、移动门禁和离线绑定通过；最终全量 lint {current['files']:,} 文件、0 错误／99 既有警告。

恢复只在同一个 repository／写入范围存活期间有效。Provider 主动验证／刷新会重建范围，真正卸载、重启及最外层最后一次摘要复核失败后的重建不由这份内存回执覆盖。权威版本高于保存版本时仍采用原有“展示当前账号”的语义，不声称原字段一直未被其他设备更新。

没有新全局状态、UI 呈现、SDK、依赖、API 协议或 schema 变更，未构建、部署或真实保存账号。证据见 [验证汇总](phase46-evidence/validation-results.json)。回退前审查 `git revert {source}`；第四十五批凭据绑定是独立前置，不随本批回退自动撤销。

## 下一步

集中验证本轮改动的移动端实际 hooks／页面逻辑，核对源码边界、检查点和原始证据。把真实服务、手机版本、语音、视频、支付及私有作品公开桥的剩余条件单独列出，不用本地测试数量代替现场验收。
''',encoding='utf-8')
plan_path,night_path=docs/'full-app-optimization-plan.md',docs/'overnight-2026-10-05.md'
plan,night=plan_path.read_text(encoding='utf-8'),night_path.read_text(encoding='utf-8')
heading='第四十五批后的继续顺序（每批均用大白话解释结果和下一步）：'
assert plan.count(heading)==1 and '| 46 |' not in night
paragraph=f'第四十六批 F20 已补账号保存回执后的同范围只读恢复，首次回读 403／409 也保留编辑器原命令。见[第四十六批实施记录](implementation-phase46.md)，源码 `{source}`。991 项独立本地测试通过（含新增 36 项和前批 15 对照）；类型／门禁通过，lint {current["files"]:,} 文件、0 错误／99 既有警告。范围重建／卸载／重启的持久恢复未实现；UI／SDK 未改，未构建／部署／真实账号写入。'
plan=plan.replace(heading,paragraph+'\n\n第四十六批后的继续顺序（每批均用大白话解释结果和下一步）：')
plan=plan.replace('下一批处理账号回执恢复。','账号同范围回执恢复已完成，下一步集中检查与剩余条件归档。')
plan=plan.replace('最新全量lint为2,282文件',f'最新全量lint为{current["files"]:,}文件')
plan_path.write_text(plan,encoding='utf-8')
night=night.replace('\n\n后续顺序：',f'\n| 46 | 账号保存已有回执只查询，读取被拒绝也保留原保存编号 | 991 项（含新增 36）；类型／门禁通过；0 lint 错误、99 既有警告 | `{source}`，[记录](implementation-phase46.md) |\n\n后续顺序：')
night=night.replace('后续顺序：账号回执后只读恢复 → 关键链路剩余条件与整体验证。','后续顺序：关键链路剩余条件与整体验证。')
night_path.write_text(night,encoding='utf-8')
manifest=[sha(p)+'  '+p.relative_to(evidence).as_posix() for p in sorted(evidence.rglob('*')) if p.is_file() and p.name!='SHA256SUMS.txt']
(evidence/'SHA256SUMS.txt').write_text('\n'.join(manifest)+'\n',encoding='utf-8')
print(json.dumps({'source':source,'uniqueChecks':991,'newChecks':36,'evidenceFiles':len(manifest)+1}))
