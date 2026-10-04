import collections,hashlib,json,pathlib,shutil,subprocess
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt');stage=pathlib.Path(__file__).parent
docs=root/'docs/optimizations/2026-10-04';evidence=docs/'phase45-evidence'
def git(*args):return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def read(path):return json.loads(path.read_text(encoding='utf-8-sig'))
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name,value):(evidence/name).write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
record=read(stage/'source-commit.json');source,baseline=record['sourceCommit'],record['baseline']
assert git('rev-parse','HEAD')==source and git('rev-parse','HEAD^')==baseline==git('rev-parse','checkpoint/uiux-42-phase45-20261005^{commit}')
files=git('diff-tree','--no-commit-id','--name-only','-r',source).splitlines()
assert len(files)==3 and set(files)==set(row['path'] for row in record['files'])
for row in record['files']:assert sha(root/row['path'])==row['stageSha256']
for name in ['root-types','mobile-types','account-binding','mobile-contracts','full-lint','mobile-guardrails','staging-binding','architecture','account-write-binding-strict-final','account-write-binding-lint-final']:
    meta=read(stage/(name+'.json'));raw=pathlib.Path(meta['rawLog'])
    if not raw.is_absolute():raw=stage/raw
    assert meta['exitCode']==0 and sha(raw)==meta['sha256'],name
assert '15 passed' in (stage/'account-binding.txt').read_text(encoding='utf-8')
assert 'tests 940' in (stage/'mobile-contracts.txt').read_text(encoding='utf-8')
current,previous=read(stage/'lint-results.json'),read(docs/'phase44-evidence/lint-results.json')
key=lambda row:(row['file'],row['ruleId'],row['severity'])
assert collections.Counter(map(key,current['diagnostics']))==collections.Counter(map(key,previous['diagnostics']))
assert current['errors']==0 and current['warnings']==99
assert not evidence.exists();evidence.mkdir()
for path in stage.iterdir():
    if path.is_file() and path.suffix in {'.json','.txt','.log','.py','.cjs','.mjs','.mts','.ts','.md'}:
        shutil.copyfile(path,evidence/(path.name+'.evidence' if path.suffix in {'.cjs','.mjs','.mts','.ts'} else path.name))
(evidence/'.gitattributes').write_text('* -text whitespace=blank-at-eol,blank-at-eof,space-before-tab,cr-at-eol\n*.log -diff\n*.txt -diff\n',encoding='utf-8')
write('change-scope.json',{'sourceCommit':source,'baselineCommit':baseline,'checkpoint':'checkpoint/uiux-42-phase45-20261005','files':[{'path':p,'sha256':sha(root/p),'gitBlob':git('rev-parse',source+':'+p)} for p in files],
    'notPerformed':['consumer UI/JSX/styles','API protocol','native SDK/config/dependencies','build','OTA','deployment','real account writes','automation']})
write('validation-results.json',{'sourceCommit':source,'uniquePassingChecks':955,'newChecksIncluded':15,'breakdown':{'nodeContractsIncluding33ExistingAccountCases':940,'newCredentialBinding':15},
    'deduplication':'940+15=955; all 33 separately run existing account cases already belong to 940. Stage runs repeat the same cases, not additional checks.',
    'baseline':{'failed':8,'passed':7},'types':'Root/mobile and strict/noUnchecked passed','lint':{'files':current['files'],'errors':0,'warnings':99},
    'limitations':['Synthetic HTTP and credentials; not a real account/device verification','Same-binding token renewal control is not the complete real 401/refresh handshake','Receipt recovery is a separate following batch','Only the summary-to-real-credential capture gap is changed']})
write('lint-comparison.json',{'baseline':'phase44-evidence/lint-results.json','files':current['files'],'errors':0,'warnings':99,'added':[],'removed':[],'comparison':'Identical file/rule/severity multiplicities.'})
(docs/'implementation-phase45.md').write_text(f'''# 第四十五批：账号资料保存绑定原账号凭据

页面检查到的账号摘要和实际发请求时取到的登录凭据之间，仍可能发生切换。本批让账号资料、偏好保存及随后查询都绑定创建操作时的账号：如果实际凭据已经属于另一账号，请求会在发送前被拦下。

生产代码只增加一行 `expectedSessionBinding: options.sessionBinding`，放在请求参数展开之后，调用方无法覆盖。普通请求和带回执的请求都经过这一处；原有取消、摘要检查和迟到回包防护保持原规则。

## 本地验证

源码 `{source}`，基线 `{baseline}`，检查点 `checkpoint/uiux-42-phase45-20261005`。仅一个非可视生产文件、一个新增测试和一个既有测试夹具调整。独立复核无阻断。

- **955 项独立本地测试通过**：940 移动 Node 契约＋15 新账号凭据测试。另行运行的 33 项账号旧测试已经全部包含在 940 内，不重复相加。
- 新测试在原实现上 8 项失败／7 项对照通过；最终 15 项通过。覆盖资料／偏好 PATCH 和 GET、账号摘要未变但安全凭据已变、延迟读取凭据、保存回执后再换账号、迟到响应及同一账号令牌更新。
- 同账号更新令牌的测试不代表真实 401 刷新握手或真机验收。既有发送时释放测试仅补上与账号范围相同的模拟凭据绑定，原断言全部保留。
- 根／移动类型、strict／noUnchecked、528 模块架构、移动门禁和离线绑定通过；全量 lint {current['files']:,} 文件、0 错误／99 既有警告。

临时脚本首次使用了不被 Node 接受的 Windows `--import` 路径，未执行任何业务用例；改为 file URI 后 33 项通过。失败记录保留，没有修改生产来掩盖执行器问题。

本批没有新建全局状态或改变保存回执重试规则，没有 UI、SDK、依赖及 API 协议修改，未构建、部署或真实保存账号信息。证据见 [验证汇总](phase45-evidence/validation-results.json)。回退前审查 `git revert {source}`。

## 下一步

处理服务器已经确认保存、重新查询却失败的情况：在同一个账号操作范围内保存合法回执，重试只查询，并让编辑器保留原保存编号。
''',encoding='utf-8')
plan_path,night_path=docs/'full-app-optimization-plan.md',docs/'overnight-2026-10-05.md'
plan,night=plan_path.read_text(encoding='utf-8'),night_path.read_text(encoding='utf-8')
heading='第四十四批后的继续顺序（每批均用大白话解释结果和下一步）：'
assert plan.count(heading)==1 and '| 45 |' not in night
paragraph=f'第四十五批 F20 已将账号资料／偏好保存和查询绑定原安全凭据，防止摘要检查后切换账号仍发出旧操作。见[第四十五批实施记录](implementation-phase45.md)，源码 `{source}`。955 项独立本地测试通过（含新增 15 项，原账号 33 项已包含在 940 契约内）；类型／门禁通过，lint {current["files"]:,} 文件、0 错误／99 既有警告。UI／SDK 未改，未构建／部署／真实账号写入。'
plan=plan.replace(heading,paragraph+'\n\n第四十五批后的继续顺序（每批均用大白话解释结果和下一步）：')
plan=plan.replace('下一批处理账号保存凭据绑定和回执恢复。','账号保存凭据绑定已完成，下一批处理账号回执恢复。')
plan=plan.replace('最新全量lint为2,281文件',f'最新全量lint为{current["files"]:,}文件')
plan_path.write_text(plan,encoding='utf-8')
night=night.replace('\n\n后续顺序：',f'\n| 45 | 账号保存和查询绑定原账号，实际凭据切换时在发送前拦下 | 955 项（含新增 15）；类型／门禁通过；0 lint 错误、99 既有警告 | `{source}`，[记录](implementation-phase45.md) |\n\n后续顺序：')
night=night.replace('后续顺序：账号资料保存的凭据绑定 → 账号回执后只读恢复 → 关键链路剩余条件与整体验证。','后续顺序：账号回执后只读恢复 → 关键链路剩余条件与整体验证。')
night_path.write_text(night,encoding='utf-8')
manifest=[sha(p)+'  '+p.relative_to(evidence).as_posix() for p in sorted(evidence.rglob('*')) if p.is_file() and p.name!='SHA256SUMS.txt']
(evidence/'SHA256SUMS.txt').write_text('\n'.join(manifest)+'\n',encoding='utf-8')
print(json.dumps({'source':source,'uniqueChecks':955,'newChecks':15,'evidenceFiles':len(manifest)+1}))
