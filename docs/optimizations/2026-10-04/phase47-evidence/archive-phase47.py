import collections,hashlib,json,pathlib,shutil,subprocess
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt');stage=pathlib.Path(__file__).parent
close=stage.parent/'nightly-close';docs=root/'docs/optimizations/2026-10-04';evidence=docs/'phase47-evidence'
def git(*args):return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def read(path):return json.loads(path.read_text(encoding='utf-8-sig'))
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name,value):(evidence/name).write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
record=read(stage/'source-commit.json');source,baseline=record['sourceCommit'],record['baseline']
assert git('rev-parse','HEAD')==source and git('rev-parse','HEAD^')==baseline==git('rev-parse','checkpoint/uiux-42-phase47-20261005^{commit}')
files=git('diff-tree','--no-commit-id','--name-only','-r',source).splitlines()
assert len(files)==2 and set(files)==set(row['path'] for row in record['files']) and all(p.startswith('apps/mobile/tests/') for p in files)
for row in record['files']:assert sha(root/row['path'])==row['stageSha256']
for name in ['root-types','mobile-types','recovery-fixtures','full-lint']:
    meta=read(stage/(name+'.json'));assert meta['exitCode']==0 and sha(stage/meta['rawLog'])==meta['sha256']
final=read(close/'mobile-suite-final.json');first=read(close/'mobile-suite-first.json')
assert final['sourceCommit']==source and final['exitCode']==0 and sha(close/final['rawLog'])==final['sha256']
assert first['exitCode']==1 and sha(close/first['rawLog'])==first['sha256']
assert '1190 passed' in (close/final['rawLog']).read_text(encoding='utf-8')
current,previous=read(stage/'lint-results.json'),read(docs/'phase46-evidence/lint-results.json')
key=lambda row:(row['file'],row['ruleId'],row['severity'])
assert collections.Counter(map(key,current['diagnostics']))==collections.Counter(map(key,previous['diagnostics']))
assert current['errors']==0 and current['warnings']==99
assert not evidence.exists();evidence.mkdir();normalizations=[]
def copy_file(path,target):
    target.parent.mkdir(parents=True,exist_ok=True)
    before=path.read_bytes()
    if path.suffix in {'.py','.cjs','.mjs','.mts','.ts'}:
        after=before.rstrip(b'\r\n')+b'\n'
        if after!=before:
            raw=target.with_name(target.name+'.original-raw.txt');raw.write_bytes(before)
            normalizations.append({'file':target.relative_to(evidence).as_posix(),'exactExecutedOriginal':raw.relative_to(evidence).as_posix(),'originalSha256':hashlib.sha256(before).hexdigest(),'normalizedSha256':hashlib.sha256(after).hexdigest(),'change':'Trailing empty lines only in archived helper; exact executed original preserved.'})
        target.write_bytes(after)
    else:target.write_bytes(before)
for folder,prefix in [(stage,''),(stage/'reaction','reaction'),(stage/'comments','comments')]:
    for path in folder.iterdir():
        if path.is_file() and path.suffix in {'.json','.txt','.log','.py','.cjs','.mjs','.mts','.ts','.md'}:
            copy_file(path,evidence/prefix/(path.name+'.evidence' if path.suffix in {'.cjs','.mjs','.mts','.ts'} else path.name))
for name in ['mobile-suite-first.json','mobile-suite-first.txt','mobile-suite-final.json','mobile-suite-final.txt','run-mobile-suite.py']:
    copy_file(close/name,evidence/name)
(evidence/'.gitattributes').write_text('* -text whitespace=blank-at-eol,blank-at-eof,space-before-tab,cr-at-eol\n*.log -diff\n*.txt -diff\n',encoding='utf-8')
write('archive-eof-normalization.json',normalizations)
write('change-scope.json',{'sourceCommit':source,'baselineCommit':baseline,'checkpoint':'checkpoint/uiux-42-phase47-20261005','files':[{'path':p,'sha256':sha(root/p),'gitBlob':git('rev-parse',source+':'+p)} for p in files],'productionChanges':[],'notPerformed':['consumer UI/layout/component presentation','production behavior','native SDK/config/dependencies','build','OTA','deployment','real account/content writes','automation']})
write('validation-results.json',{'sourceCommit':source,'fullMobileDomSuite':{'files':85,'passed':1190,'failed':0},'firstFullMobileDomSuite':{'files':85,'passed':1173,'failed':15,'total':1188},'targetedSubset':{'passed':17,'originalCases':15,'newUnknownCommentControls':2},'deduplication':'17 are included in 1190. Baseline/stage/actual runs repeat the same cases. No sum across phases. 15 fixture failures are not 15 new production bugs.','productionChanges':[],'lint':{'files':current['files'],'errors':0,'warnings':99},'types':'Root/mobile and staged strict/noUnchecked passed','unchangedProductionValidation':'Phase46 mobile Node contracts 940, mobile guardrails, binding and architecture remain applicable because this commit changes only two tests.','limits':['Synthetic DOM/HTTP/native boundaries, not phone or current service acceptance','Physical commerce PostgreSQL suite is separately registered and excluded from this DOM config','Original red logs and one invalid synthetic save_count:null fixture correction are preserved']})
write('lint-comparison.json',{'baseline':'phase46-evidence/lint-results.json','files':current['files'],'errors':0,'warnings':99,'added':[],'removed':[],'comparison':'Identical file/rule/severity multiplicities.'})
(docs/'implementation-phase47.md').write_text(f'''# 第四十七批：完整移动回归与旧评论互动夹具修正

收尾完整移动端检查首次运行了 85 个文件、1,188 项：1,173 项通过，15 项失败，集中在两份旧评论／点赞测试。核对后确认是第三十三批接口使用方式变化后，旧测试仍使用非 UUID 编号、过期的全局 mock，以及“已有回执仍重复写”的期望；没有发现需要改变生产行为的回归。

本批只修改这两份测试。改用真实 typed API、已生效页面使用期绑定的 repository 和严格回执解码，HTTP／原生仍使用本地合成边界。原 15 项检查保留：页面锁定和现有重试入口、原操作、旧作品／旧账号结果隔离、草稿处理、服务端统计显示都继续验证。

已有合法回执时检查一次写入、随后只查询；确实没收到写回执时检查原编号、原内容再次提交。评论增加两个按钮各自的未知回包对照，避免把“同编号重试”的原保证丢掉。切账号或作品的测试先等真实请求发出，再释放旧回包，修正旧的同步 mock 假设。

## 本地验证

源码 `{source}`，基线 `{baseline}`，检查点 `checkpoint/uiux-42-phase47-20261005`。仅两个测试文件，无生产／UI 修改；两部分均经独立复核。

- **最终完整移动 DOM 回归：85 文件、1,190 项全部通过。** 本批定向 17 项已包含其中，不重复相加。原来的 15 项失败是夹具／过期期望问题，不是新增修复了 15 个生产缺陷。
- Reaction 原 11 项基线全红，修正后 11 项通过；comments 原 4 项基线全红，保留并增加两项未知回包对照后 6 项通过。评论初次适配把可缺省的收藏数写成 `null`，校验正确拒绝；夹具改为省略该字段，保留原“未知统计”含义，失败日志完整保存。
- 根／移动类型、各暂存 strict／noUnchecked 通过；全量 lint {current['files']:,} 文件、0 错误／99 既有警告。生产未变，沿用第46批 940 项移动 Node 契约、移动／绑定门禁和 528 模块架构结果，未为凑数再次相加。

完整 DOM 配置明确排除另行注册的实体购物 PostgreSQL 套件。它验证真实 hooks／页面逻辑与合成边界，不能替代手机原生效果、已部署服务、语音／视频或真实支付验收。证据见 [验证汇总](phase47-evidence/validation-results.json)，原完整失败和最终通过输出均归档。

回退前审查 `git revert {source}`；回退本批只退测试适配，不恢复旧生产行为。没有 SDK、依赖、schema、构建、部署、真实交易或定时提醒。

## 下一步

完成夜间汇总与剩余条件清单，核对真实服务和手机来源后再安排现场验收。已确认的私有作品并不自动公开；分享执行、语音、完整视频、主包真实付款仍有待完成的能力与证据。
''',encoding='utf-8')
plan_path,night_path=docs/'full-app-optimization-plan.md',docs/'overnight-2026-10-05.md'
plan,night=plan_path.read_text(encoding='utf-8'),night_path.read_text(encoding='utf-8')
heading='第四十六批后的继续顺序（每批均用大白话解释结果和下一步）：'
assert plan.count(heading)==1 and '| 47 |' not in night
paragraph=f'第四十七批完成完整移动 DOM 收尾回归：85 文件／1,190 项全绿。首次 15 项失败来自两份旧评论互动夹具和过期期望，已保留原保证、补两项未知回包对照；仅改测试，无生产或 UI 变更。见[第四十七批实施记录](implementation-phase47.md)，源码 `{source}`。类型通过，lint {current["files"]:,} 文件、0 错误／99 既有警告；本地 DOM 不能关闭实际语音／视频／支付验收。'
plan=plan.replace(heading,paragraph+'\n\n第四十七批后的继续顺序（每批均用大白话解释结果和下一步）：')
plan=plan.replace('下一步集中检查与剩余条件归档。','完整移动回归已通过，下一步整理剩余条件及现场验收顺序。')
plan_path.write_text(plan,encoding='utf-8')
night=night.replace('\n\n后续顺序：',f'\n| 47 | 旧评论互动测试按现行真实客户端修正，完整移动回归通过 | 85 文件／1,190 项；类型通过；0 lint 错误、99 既有警告 | `{source}`，[记录](implementation-phase47.md) |\n\n后续顺序：')
night=night.replace('后续顺序：关键链路剩余条件与整体验证。','后续顺序：关键链路剩余条件归档与真实环境验收准备。')
night_path.write_text(night,encoding='utf-8')
manifest=[sha(p)+'  '+p.relative_to(evidence).as_posix() for p in sorted(evidence.rglob('*')) if p.is_file() and p.name!='SHA256SUMS.txt']
(evidence/'SHA256SUMS.txt').write_text('\n'.join(manifest)+'\n',encoding='utf-8')
print(json.dumps({'source':source,'mobileDomCases':1190,'newCases':2,'productionChanges':[],'evidenceFiles':len(manifest)+1}))
