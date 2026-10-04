import collections
import hashlib
import json
import pathlib
import shutil
import subprocess

root = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
docs = root / 'docs/optimizations/2026-10-04'
evidence = docs / 'phase33-evidence'
baseline = '73236d10b6e958b16b37097bc24e7aecd063801d'
def git(*args): return subprocess.check_output(['git', *args], cwd=root, text=True, encoding='utf-8').strip()
def read(path): return json.loads(path.read_text(encoding='utf-8-sig'))
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name, value): (evidence/name).write_text(json.dumps(value, ensure_ascii=False, indent=2)+'\n',encoding='utf-8')
source = git('rev-parse','HEAD')
assert git('rev-parse','HEAD^') == baseline
assert git('rev-parse','checkpoint/uiux-42-phase33-20261005-verified^{commit}') == baseline
files = git('diff-tree','--no-commit-id','--name-only','-r',source).splitlines()
assert 5 <= len(files) <= 8
assert len([p for p in files if p.startswith('apps/mobile/src/')]) == 3
assert all(p.startswith('apps/mobile/') for p in files)
assert not git('diff','--name-only',source,'--',*files)
for item in read(stage/'source-copy.json')['files']:
    assert sha(root/item['file']) == item['sha256']
for name in ['root-types','mobile-types','mobile-lifecycle','content-units','mobile-contracts-final','full-lint','mobile-guardrails','staging-binding','architecture']:
    meta=read(stage/(name+'.json'))
    assert meta['exitCode']==0 and sha(stage/meta['rawLog'])==meta['sha256'],name
assert '159 passed' in (stage/'mobile-lifecycle.txt').read_text(encoding='utf-8')
assert '36 passed' in (stage/'content-units.txt').read_text(encoding='utf-8')
assert 'tests 940' in (stage/'mobile-contracts-final.txt').read_text(encoding='utf-8')
current,previous=read(stage/'lint-results.json'),read(docs/'phase32-evidence/lint-results.json')
key=lambda item:(item['file'],item['ruleId'],item['severity'],item['message'])
assert collections.Counter(map(key,current['diagnostics']))==collections.Counter(map(key,previous['diagnostics']))
assert current['errors']==0 and current['warnings']==101
assert not evidence.exists()
evidence.mkdir()
for path in stage.iterdir():
    if path.is_file() and path.name!='implementation-phase33.md' and path.suffix in {'.json','.txt','.log','.py','.cjs','.mjs','.mts','.ts','.md'}:
        name=path.name+'.evidence' if path.suffix in {'.cjs','.mjs','.mts','.ts'} else path.name
        shutil.copyfile(path,evidence/name)
(evidence/'.gitattributes').write_text('* -text whitespace=blank-at-eol,blank-at-eof,space-before-tab,cr-at-eol\n*.log -diff\n*.txt -diff\n',encoding='utf-8')
write('change-scope.json',{'sourceCommit':source,'baselineCommit':baseline,'checkpoint':'checkpoint/uiux-42-phase33-20261005-verified','files':[{'path':p,'sha256':sha(root/p),'gitBlob':git('rev-parse',source+':'+p)} for p in files],
    'notPerformed':['consumer UI presentation','native SDK/config/dependencies','build','OTA','deployment','live writes','automation']})
write('validation-results.json',{'sourceCommit':source,'uniquePassingChecks':1135,'newChecksIncluded':39,'breakdown':{'nodeContracts':940,'mobileLifecycle8Files':159,'mobileUnit8Files':36},
    'deduplication':'940 + 159 + 36 = 1135; the staged 46 and 39 new cases are already included, no cross-phase addition.',
    'types':'Root/mobile and targeted strict/noUnchecked passed','lint':{'files':current['files'],'errors':0,'warnings':101},
    'limitations':['Hook-local memory, no durable restart recovery','No deployment or real-device acceptance','F09 private-to-public bridge remains incomplete','Same-screen silent credential refresh does not automatically clear sign-in feedback']})
write('lint-comparison.json',{'baseline':'phase32-evidence/lint-results.json','files':current['files'],'errors':0,'warnings':101,'added':[],'removed':[]})
report=(stage/'implementation-phase33.md').read_text(encoding='utf-8')
start=report.index('> 暂存交付草稿')
end=report.index('\n\n',start)
report=report[:start]+f'> 源码提交：`{source}`。基线 `{baseline}`，检查点 `checkpoint/uiux-42-phase33-20261005-verified`。'+report[end:]
report=report.replace('本批只改三个非可视 hook 和两个测试文件',f'本批共 {len(files)} 个源码／测试文件，其中只有三个非可视 hook 属于生产代码')
report=report.replace('根任务全量验证结果待填写，不能用这 46 项代替全量门禁。',f'实际路径统一回归共 **1,135 项独立测试通过**：940 项 Node 移动契约、159 项移动生命周期／呈现回归（8 文件）、36 项内容仓储单元（8 文件）。39 项新增包含其中；46 项定向结果不另行累加。根与移动类型、528 模块架构、移动门禁及离线配套绑定检查通过；全量 lint {current["files"]:,} 文件，0 错误／101 既有警告，无新增警告。')
report=report.replace('原始运行输出、退出码、命令、日志摘要和源码哈希见暂存 `verification.json`。','统一 Node 检查首次发现旧源码形态正则与新的局部 store／repository 参数不符；仅将静态契约对齐新实现，并保留对应行为与门禁，最终 940 项全通过。原始失败输出保留。\n\n原始运行输出、退出码、命令、日志摘要和源码哈希见 [验证清单](phase33-evidence/validation-results.json) 及同目录 `verification.json`。')
report=report.replace('## 下一步',f'回退前审查 `git revert {source}`；本批没有数据库或远端状态变更。\n\n## 下一步')
(docs/'implementation-phase33.md').write_text(report,encoding='utf-8')
plan_path,night_path=docs/'full-app-optimization-plan.md',docs/'overnight-2026-10-05.md'
plan,night=plan_path.read_text(encoding='utf-8'),night_path.read_text(encoding='utf-8')
heading='第三十二批后的继续顺序（每批均用大白话解释结果和下一步）：'
assert plan.count(heading)==1 and '| 33 |' not in night
paragraph=f'第三十三批 F08 已补评论／点赞／收藏／关注的原操作保留、有效回执后只读恢复、可见生命周期与评论首读覆盖保护。见[第三十三批实施记录](implementation-phase33.md)，源码 `{source}`。1,135 项独立本地测试通过（新增 39 项包含其中）；类型／门禁通过，lint {current["files"]:,} 文件、0 错误／101 既有警告。只改非可视 hook 与测试，真实卸载／重启不保留未决操作，未部署／构建／真实交互。'
plan=plan.replace(heading,paragraph+'\n\n第三十三批后的继续顺序（每批均用大白话解释结果和下一步）：')
plan=plan.replace('下一批处理公开评论／点赞／关注的弱网重试，再核对草稿加载期间的输入保护。','公开评论／点赞／关注的弱网重试已完成本地修复，下一批核对草稿加载期间的输入保护，再处理购物请求账号绑定与原操作恢复。')
plan=plan.replace('最新全量lint为2,264文件',f'最新全量lint为{current["files"]:,}文件')
plan_path.write_text(plan,encoding='utf-8')
night=night.replace('\n\n后续顺序：',f'\n| 33 | 评论、点赞等弱网重试保留原操作；已有成功回执只查询，旧页面不再发新写入 | 1,135 项（含新增 39）；类型／门禁通过；0 lint 错误、101 既有警告 | `{source}`，[记录](implementation-phase33.md) |\n\n后续顺序：')
night=night.replace('后续顺序：公开评论／点赞／关注的弱网恢复 → 草稿加载期间的输入保护 → 计划中其他有条件的任务。','后续顺序：草稿加载期间的输入保护 → 购物请求账号绑定与原操作恢复 → 计划中其他有条件的任务。')
night_path.write_text(night,encoding='utf-8')
manifest=[sha(p)+'  '+p.relative_to(evidence).as_posix() for p in sorted(evidence.rglob('*')) if p.is_file() and p.name!='SHA256SUMS.txt']
(evidence/'SHA256SUMS.txt').write_text('\n'.join(manifest)+'\n',encoding='utf-8')
print(json.dumps({'source':source,'sourceFiles':len(files),'uniqueChecks':1135,'newChecks':39,'evidenceFiles':len(manifest)+1}))
