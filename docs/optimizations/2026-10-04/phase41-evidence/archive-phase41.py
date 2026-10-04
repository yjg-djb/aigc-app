import collections,hashlib,json,pathlib,shutil,subprocess
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt');stage=pathlib.Path(__file__).parent
docs=root/'docs/optimizations/2026-10-04';evidence=docs/'phase41-evidence'
def git(*args):return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def read(path):return json.loads(path.read_text(encoding='utf-8-sig'))
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name,value):(evidence/name).write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
record=read(stage/'source-commit.json');source,baseline=record['sourceCommit'],record['baseline']
assert git('rev-parse','HEAD')==source and git('rev-parse','HEAD^')==baseline==git('rev-parse','checkpoint/uiux-42-phase41-20261005^{commit}')
files=git('diff-tree','--no-commit-id','--name-only','-r',source).splitlines()
assert len(files)==3 and set(files)==set(row['path'] for row in record['files'])
for row in record['files']:assert sha(root/row['path'])==row['stageSha256']
for name in ['root-types','mobile-types','favorite-hooks','mobile-contracts','full-lint','mobile-guardrails','staging-binding','architecture','product-favorite-strict-final','product-favorite-lint-final']:
    meta=read(stage/(name+'.json'));raw=pathlib.Path(meta['rawLog'])
    if not raw.is_absolute():raw=stage/raw
    assert meta['exitCode']==0 and sha(raw)==meta['sha256'],name
assert '30 passed' in (stage/'favorite-hooks.txt').read_text(encoding='utf-8')
assert 'tests 940' in (stage/'mobile-contracts.txt').read_text(encoding='utf-8')
current,previous=read(stage/'lint-results.json'),read(docs/'phase40-evidence/lint-results.json')
key=lambda row:(row['file'],row['ruleId'],row['severity'])
assert collections.Counter(map(key,current['diagnostics']))==collections.Counter(map(key,previous['diagnostics']))
assert current['errors']==0 and current['warnings']==99
assert not evidence.exists();evidence.mkdir()
for path in stage.iterdir():
    if path.is_file() and path.suffix in {'.json','.txt','.log','.py','.cjs','.mjs','.mts','.ts','.md'}:
        shutil.copyfile(path,evidence/(path.name+'.evidence' if path.suffix in {'.cjs','.mjs','.mts','.ts'} else path.name))
(evidence/'.gitattributes').write_text('* -text whitespace=blank-at-eol,blank-at-eof,space-before-tab,cr-at-eol\n*.log -diff\n*.txt -diff\n',encoding='utf-8')
write('change-scope.json',{'sourceCommit':source,'baselineCommit':baseline,'checkpoint':'checkpoint/uiux-42-phase41-20261005','files':[{'path':p,'sha256':sha(root/p),'gitBlob':git('rev-parse',source+':'+p)} for p in files],
    'notPerformed':['consumer UI/JSX/styles','API protocol','native SDK/config/dependencies','build','OTA','deployment','real favorite/account writes','automation']})
write('validation-results.json',{'sourceCommit':source,'uniquePassingChecks':970,'newChecksIncluded':25,'breakdown':{'nodeContracts':940,'newRecoveryHooks':25,'existingFavoriteTests':5},
    'deduplication':'940+25+5=970; stage 30 are the same actual 30, not additional checks.','baseline':{'failed':8,'passed':2},
    'types':'Root/mobile and strict/noUnchecked passed','lint':{'files':current['files'],'errors':0,'warnings':99},
    'limitations':['Mounted account/product controller only; not persistent across process restart/unmount','Current GET has no version; preserves existing current active display semantics, not proof that the original desired value remains final','Synthetic HTTP/credentials only; no live account or device proof','Account ABA/retained callback tests are also defensive boundaries']})
write('lint-comparison.json',{'baseline':'phase40-evidence/lint-results.json','files':current['files'],'errors':0,'warnings':99,'added':[],'removed':[],'comparison':'Identical file/rule/severity multiplicities.'})
(docs/'implementation-phase41.md').write_text(f'''# 第四十一批：商品收藏重试保留原操作

商品收藏或取消收藏收到合法回执后，后续查询如果失败，以前重试还会重新提交。现在保留已核验的回执，重试只读取当前收藏状态。第一次结果未知后，后续 403／409 等拒绝不会让页面丢掉原编号；只有没有先前未知结果、且首次写入得到明确拒绝，才释放那次操作。

同一账号临时验证登录或离开可见页面，会停止请求并保留仍挂载的收藏控制器。恢复时只自动读取，不自动提交收藏；真正换账号或换商品创建独立控制器。当前按钮绑定已经生效的页面使用期，旧回调、迟到回包及旧请求收尾不能操作新页面。

保留按钮原意：点“收藏”不会因为另一设备刚收藏过而变成取消收藏。查询接口没有版本号，本批继续按既有规则展示服务器当前收藏状态；不编造版本，也不声称它证明原期望状态一直没变。

## 本地验证

源码 `{source}`，基线 `{baseline}`，检查点 `checkpoint/uiux-42-phase41-20261005`。仅两个非可视 TypeScript 文件和一个新增测试文件；商品详情页面、布局、样式、控件和文案未改。独立复核无阻断。

- **970 项独立本地测试通过**：940 移动 Node 契约＋25 新恢复测试＋5 原收藏测试。暂存 30 项与实际 30 项相同，不重复相加，原五项断言未改。
- 首批真实基线 8 失败／2 对照通过；覆盖回执后查询失败、原编号重试、同账号临时验证、真实凭据切换、重复点击、迟到回包、后台、StrictMode、Suspense 和卸载。使用真实 hook、controller、typed 收藏客户端和统一 API 客户端，仅合成 HTTP、凭据及原生边界。
- 扩展中的一个 Suspense 用例曾错误读取外部可变商品参数，改用真实 React prop 后通过；没有为此修改生产行为，原 1 红／27 绿日志保留。
- 根／移动类型、strict／noUnchecked、528 模块架构、移动门禁和离线绑定通过；全量 lint {current['files']:,} 文件、0 错误／99 既有警告。

未决操作只保存在仍挂载的账号／商品控制器内，真正卸载或进程重启后的持久恢复未实现。账号 A→B→A 和保留旧回调用例也包含 hook 防御边界，不能扩大为真实导航入口全部存在同一风险。

没有 API、schema、SDK 或依赖变化，未构建、部署或执行真实收藏。完整记录见 [验证汇总](phase41-evidence/validation-results.json)。回退前审查 `git revert {source}`；没有远端状态变更。

## 下一步

继续确认创作后的定制商品加购：原报价和编号固定，合法加购回执后只查询购物车；再补删除失败后的原操作恢复，避免卡住后续删除。
''',encoding='utf-8')
plan_path,night_path=docs/'full-app-optimization-plan.md',docs/'overnight-2026-10-05.md'
plan,night=plan_path.read_text(encoding='utf-8'),night_path.read_text(encoding='utf-8')
heading='第四十批后的继续顺序（每批均用大白话解释结果和下一步）：'
assert plan.count(heading)==1 and '| 41 |' not in night
paragraph=f'第四十一批 F18 已补商品收藏原操作保留、合法回执后只读恢复和临时账号验证隔离。见[第四十一批实施记录](implementation-phase41.md)，源码 `{source}`。970 项独立本地测试通过（新增 25 项包含其中）；类型／门禁通过，lint {current["files"]:,} 文件、0 错误／99 既有警告。当前收藏 GET 无版本，沿原语义展示当前值；未改 UI／SDK，未构建／部署／真实收藏。'
plan=plan.replace(heading,paragraph+'\n\n第四十一批后的继续顺序（每批均用大白话解释结果和下一步）：')
plan=plan.replace('下一批处理商品收藏、定制加购及购物车删除恢复。','商品收藏恢复已完成，下一批处理定制加购及购物车删除恢复。')
plan=plan.replace('最新全量lint为2,274文件',f'最新全量lint为{current["files"]:,}文件')
plan_path.write_text(plan,encoding='utf-8')
night=night.replace('\n\n后续顺序：',f'\n| 41 | 商品收藏已有回执只查询，未知结果保留原编号，临时验证不丢操作 | 970 项（含新增 25）；类型／门禁通过；0 lint 错误、99 既有警告 | `{source}`，[记录](implementation-phase41.md) |\n\n后续顺序：')
night=night.replace('后续顺序：商品收藏恢复 → 定制加购恢复 → 定制购物车删除恢复 → 计划中其他有条件的任务。','后续顺序：定制加购恢复 → 定制购物车删除恢复 → 已下单购物车清理恢复 → 计划中其他有条件的任务。')
night_path.write_text(night,encoding='utf-8')
manifest=[sha(p)+'  '+p.relative_to(evidence).as_posix() for p in sorted(evidence.rglob('*')) if p.is_file() and p.name!='SHA256SUMS.txt']
(evidence/'SHA256SUMS.txt').write_text('\n'.join(manifest)+'\n',encoding='utf-8')
print(json.dumps({'source':source,'uniqueChecks':970,'newChecks':25,'evidenceFiles':len(manifest)+1}))
