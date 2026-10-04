import collections,hashlib,json,pathlib,shutil,subprocess
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt'); stage=pathlib.Path(__file__).parent
docs=root/'docs/optimizations/2026-10-04'; evidence=docs/'phase40-evidence'
def git(*args):return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def read(path):return json.loads(path.read_text(encoding='utf-8-sig'))
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name,value):(evidence/name).write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
record=read(stage/'source-commit.json'); source,baseline=record['sourceCommit'],record['baseline']
assert git('rev-parse','HEAD')==source and git('rev-parse','HEAD^')==baseline==git('rev-parse','checkpoint/uiux-42-phase40-20261005^{commit}')
files=git('diff-tree','--no-commit-id','--name-only','-r',source).splitlines()
assert len(files)==2 and set(files)==set(row['path'] for row in record['files'])
for row in record['files']:assert sha(root/row['path'])==row['stageSha256']
for name in ['root-types','mobile-types','content-units','full-lint','mobile-guardrails','staging-binding','architecture','video-role-staged-types','video-role-staged-lint','video-role-staged-unit']:
    meta=read(stage/(name+'.json'));assert meta['exitCode']==0 and sha(stage/meta['rawLog'])==meta['sha256'],name
for name in ['video-role-postgres-first-verification','video-role-existing-postgres-verification','video-role-actual-verification']:
    meta=read(stage/(name+'.json'))
    assert all(meta[key] for key in ['passed','containerRestoredStopped','noOwnedDatabaseResidual','catalogUnchanged'])
    assert not meta['agentAppDatabaseTouched']
    for step in meta['steps']:assert sha(stage/step['rawLog'])==step['sha256']
for name,count in [('video-role-actual-green.log',29),('content-units.txt',36),('video-role-existing-postgres-community.log',13),('video-role-existing-postgres-receipts.log',48)]:
    assert f'{count} passed' in (stage/name).read_text(encoding='utf-8')
current,previous=read(stage/'lint-results.json'),read(docs/'phase39-evidence/lint-results.json')
key=lambda row:(row['file'],row['ruleId'],row['severity'])
assert collections.Counter(map(key,current['diagnostics']))==collections.Counter(map(key,previous['diagnostics']))
assert current['errors']==0 and current['warnings']==99
assert not evidence.exists();evidence.mkdir()
for path in stage.iterdir():
    if path.is_file() and path.suffix in {'.json','.txt','.log','.py','.cjs','.mjs','.mts','.ts','.md'}:
        shutil.copyfile(path,evidence/(path.name+'.evidence' if path.suffix in {'.cjs','.mjs','.mts','.ts'} else path.name))
(evidence/'.gitattributes').write_text('* -text whitespace=blank-at-eol,blank-at-eof,space-before-tab,cr-at-eol\n*.log -diff\n*.txt -diff\n',encoding='utf-8')
write('change-scope.json',{'sourceCommit':source,'baselineCommit':baseline,'checkpoint':'checkpoint/uiux-42-phase40-20261005','files':[{'path':p,'sha256':sha(root/p),'gitBlob':git('rev-parse',source+':'+p)} for p in files],
    'notPerformed':['schema','UI','SDK/dependencies/config','video production/upload/transcode/playback','legacy data mutation','build','OTA','deployment','real publication']})
write('validation-results.json',{'sourceCommit':source,'uniquePassingChecks':126,'newChecksIncluded':29,'breakdown':{'newActualPostgresHTTP':29,'existingCommunityPostgresStage':13,'existingReceiptPostgresStage':48,'actualUnits5Files':36},
    'deduplication':'29+13+48+36=126. Actual 29 and 36 repeat the stage cases and are not added again; existing PG stage uses byte-identical production source.',
    'baseline':{'failed':12,'passed':17,'fixtureFailures':0},'types':'Root/mobile and strict/noUnchecked passed','lint':{'files':current['files'],'errors':0,'warnings':99},
    'database':'Unique local phase40 databases cleaned; catalog unchanged; initially exited container restored exited. Existing agent_app untouched.',
    'limitations':['Registered role only, no video byte validation or producer','No upload/transcode/native playback/live publication evidence','Existing visible invalid records not automatically repaired','Asset locks only persist for current transaction']})
write('lint-comparison.json',{'baseline':'phase39-evidence/lint-results.json','files':current['files'],'errors':0,'warnings':99,'added':[],'removed':[],'comparison':'Identical file/rule/severity multiplicities.'})
(docs/'implementation-phase40.md').write_text(f'''# 第四十批：封面和图片不能冒充视频发布

以前发布检查只确认素材地址属于当前用户和作品，未核对登记的素材类型，图片可能被作为视频放行。现在每个非空视频引用必须匹配同一作品、当前拥有者且类型为 `video` 的准确素材；视频作品仍必须有视频引用。封面的既有规则保持。

同一检查接入直接发布、平台审核通过、发布申诉通过，以及已发布作品恢复／解除隐藏。拒绝、隐藏、撤回等操作不受这项新发布条件阻碍。原发布回执与平台审计事件重放先返回原结果，不能因为后来素材变化而改写原回执。

数据库在发布事务内按固定顺序锁定作品和素材，避免核验与提交之间素材被并发删除或改类型。锁只覆盖当前事务，不声称能约束事务结束后的任意直接 SQL 修改。

## 本地验证

源码 `{source}`，基线 `{baseline}`，检查点 `checkpoint/uiux-42-phase40-20261005`。一个服务端 repository 和一个新增集成测试文件，独立只读复核无阻断。

- **126 项独立相关测试通过**：29 项新增实际 PG／HTTP、13 项既有社区 PG、48 项既有不可变回执 PG、36 项实际树单测。暂存与实际重复运行没有再次计数；既有 PG 使用与最终源码字节完全相同的暂存实现。
- 原版 29 项中 12 项失败、17 项通过：10 项为角色或引用校验漏过，2 项为事务内缺失素材行锁；没有把夹具或加载失败当成业务红例。修复后实际源码与实际测试文件 29 项全通过。
- 覆盖图片／封面冒充、缺失引用、跨作品／跨用户引用、合法视频登记、四类发布入口、原回执重放、撤回与拒绝对照，以及并发更改／删除素材。合法视频登记为合成测试资料，不是实际上传视频。
- 根／移动类型、strict／noUnchecked、528 模块架构、移动门禁和离线绑定通过；全量 lint {current['files']:,} 文件、0 错误／99 既有警告。
- 只用明确命名的隔离测试数据库，全部清理；测试前后数据库目录一致，容器恢复原停止状态，既有 `agent_app` 未使用。旧回执测试仅调整合成管理连接库及临时库名称，业务断言不变。

本批不提供视频生产、上传、转码、内容字节检查或手机播放能力，不自动修改历史已展示数据。没有 schema、APP UI、依赖或原生 SDK 变更，未构建、部署或真实发布。

完整证据见 [验证记录](phase40-evidence/validation-results.json)。回退前审查 `git revert {source}`；没有远端状态变更。

## 下一步

继续商品收藏和定制加购：已经收到服务器回执后，只查结果；结果不明时保留原操作，避免弱网重试换成另一笔请求。随后修复定制购物车删除失败后无法继续操作的问题。
''',encoding='utf-8')
plan_path,night_path=docs/'full-app-optimization-plan.md',docs/'overnight-2026-10-05.md'
plan,night=plan_path.read_text(encoding='utf-8'),night_path.read_text(encoding='utf-8')
heading='第三十九批后的继续顺序（每批均用大白话解释结果和下一步）：'
assert plan.count(heading)==1 and '| 40 |' not in night
paragraph=f'第四十批 F16 已补四类发布入口的视频素材角色与事务锁核验，不能把图片／封面登记当视频使用。见[第四十批实施记录](implementation-phase40.md)，源码 `{source}`。126 项独立本地测试通过（新增 29 项包含其中）；类型／门禁通过，lint {current["files"]:,} 文件、0 错误／99 既有警告。不是视频上传／转码／播放完成；未改 UI／schema／SDK，未构建／部署／真实发布。'
plan=plan.replace(heading,paragraph+'\n\n第四十批后的继续顺序（每批均用大白话解释结果和下一步）：')
plan=plan.replace('下一批补新视频发布的素材角色核验，再处理商品收藏与定制加购恢复。','新视频发布的素材角色核验已完成，下一批处理商品收藏、定制加购及购物车删除恢复。')
plan=plan.replace('最新全量lint为2,273文件',f'最新全量lint为{current["files"]:,}文件')
plan_path.write_text(plan,encoding='utf-8')
night=night.replace('\n\n后续顺序：',f'\n| 40 | 四类发布入口核对视频素材角色，图片或封面不能冒充视频 | 126 项（含新增 29）；类型／门禁通过；0 lint 错误、99 既有警告 | `{source}`，[记录](implementation-phase40.md) |\n\n后续顺序：')
night=night.replace('后续顺序：新视频发布素材角色核验 → 商品收藏恢复 → 定制加购恢复 → 计划中其他有条件的任务。','后续顺序：商品收藏恢复 → 定制加购恢复 → 定制购物车删除恢复 → 计划中其他有条件的任务。')
night_path.write_text(night,encoding='utf-8')
manifest=[sha(p)+'  '+p.relative_to(evidence).as_posix() for p in sorted(evidence.rglob('*')) if p.is_file() and p.name!='SHA256SUMS.txt']
(evidence/'SHA256SUMS.txt').write_text('\n'.join(manifest)+'\n',encoding='utf-8')
print(json.dumps({'source':source,'uniqueChecks':126,'newChecks':29,'evidenceFiles':len(manifest)+1}))
