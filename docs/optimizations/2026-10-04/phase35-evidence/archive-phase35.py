import collections
import hashlib
import json
import pathlib
import shutil
import subprocess

root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
docs=root/'docs/optimizations/2026-10-04'
evidence=docs/'phase35-evidence'
def git(*args): return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def read(path): return json.loads(path.read_text(encoding='utf-8-sig'))
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name,value): (evidence/name).write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
record=read(stage/'source-commit.json')
source,baseline=record['sourceCommit'],record['baseline']
assert git('rev-parse','HEAD')==source and git('rev-parse','HEAD^')==baseline
assert git('rev-parse','checkpoint/uiux-42-phase35-20261005^{commit}')==baseline
files=git('diff-tree','--no-commit-id','--name-only','-r',source).splitlines()
assert set(files)==set(row['path'] for row in record['files']) and len(files)==5
for row in record['files']: assert sha(root/row['path'])==row['sha256']
for name in ['root-types-final','mobile-types','credential-units-final','mobile-lifecycle','mobile-contracts','full-lint','mobile-guardrails','staging-binding','architecture']:
    meta=read(stage/(name+'.json'))
    assert meta['exitCode']==0 and sha(stage/meta['rawLog'])==meta['sha256'],name
for name in ['credential-strict-final','credential-lint-final']:
    meta=read(stage/(name+'.json'))
    assert meta['exitCode']==0 and sha(stage/meta['rawLog'])==meta['sha256'],name
for name,count in [('credential-units-final',18),('mobile-lifecycle',39)]:
    assert f'{count} passed' in (stage/(name+'.txt')).read_text(encoding='utf-8')
assert 'tests 940' in (stage/'mobile-contracts.txt').read_text(encoding='utf-8')
current,previous=read(stage/'lint-results.json'),read(docs/'phase34-evidence/lint-results.json')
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
write('change-scope.json',{'sourceCommit':source,'baselineCommit':baseline,'checkpoint':'checkpoint/uiux-42-phase35-20261005','files':[{'path':p,'sha256':sha(root/p),'gitBlob':git('rev-parse',source+':'+p)} for p in files],
    'notPerformed':['consumer UI presentation','global API/auth SDK changes','native SDK/config/dependencies','schema','build','OTA','deployment','real transactions','automation']})
write('validation-results.json',{'sourceCommit':source,'uniquePassingChecks':997,'newChecksIncluded':18,'breakdown':{'nodeContracts':940,'commerceLifecycle3Files':39,'credentialBindingUnit':18},
    'deduplication':'940 + 39 + 18 = 997. The 71 existing script cases are included in the 940, not added again.',
    'excluded':'The broad 12-case controller baseline is preserved only as phase36 research; its recovery defects are not closed here.',
    'types':'Root/mobile plus new unit strict/noUnchecked passed','lint':{'files':current['files'],'errors':0,'warnings':101},
    'limitations':['Synthetic credentials/transport; no real device or live checkout','Same-binding token cases accept a renewed credential; they are not 401 refresh-handshake proof','Controller original-operation and current-receiver recovery belongs to phase36']})
write('lint-comparison.json',{'baseline':'phase34-evidence/lint-results.json','files':current['files'],'errors':0,'warnings':101,'added':[],'removed':[]})
report=f'''# 第三十五批：购物请求不能借用切换后的账号凭据

如果登录凭据刚从账号 A 换成 B，而页面还没来得及更新，旧页面的购物请求以前可能带上 B 的凭据。现在地址、购物车和结算共用的请求层，会同时核对页面所属账号与实际读取到的凭据；对不上就停止请求，迟到的旧结果也不接纳。

生产代码只有 `commerceSessionRepository.ts` 的一处参数补充：把 `expectedSessionBinding` 固定为原绑定，放在调用方参数之后，不能被覆盖。现有发送前／会话读取后／回包后的回调检查保持。没有改登录 SDK、全局网络客户端、支付协议或任何页面呈现。

## 本地验证

源码 `{source}`，基线 `{baseline}`，检查点 `checkpoint/uiux-42-phase35-20261005`。独立复核无阻断。

- **997 项独立测试通过**：940 项移动 Node 契约、39 项地址／购物车生命周期回归（3 文件）、18 项新增真实 typed client／repository 凭据测试。
- 新增测试按读取、写入、结算三类能力，分别核对正常账号、凭据已换号、凭据读取途中换号、回包时换号、同绑定令牌更新、页面已关闭。原源码为 6 失败／12 控制项通过；最终 18 项全通过。
- 两份既有脚本的合成凭据默认绑定与页面原绑定不一致，现显式对齐，保留原生命周期错误与请求次数断言；三份脚本原有参数检查另补新绑定断言，没有新增 case。这 71 项全通过，已经包含在 940 项中，不重复计数。
- 第一次脚本 runner 的 Windows `--import` 路径错误发生在测试加载前，不计作业务红例。随后原脚本配新参数出现 4 项合成绑定不匹配失败，修正夹具后通过；原始日志均保留。
- 实际根类型检查还发现新增测试的 `Mock<typeof fetch>` 被多套环境合并的重载缩窄，出现 1 项类型错误。改用原合成响应函数的明确类型，没有类型断言、`any` 或运行逻辑变更；根类型、严格检查、18 项单测与 5 文件 lint 再次通过，初次错误记录保留。
- 根与移动类型、新测试 strict／noUnchecked、528 模块架构、移动门禁和离线配套绑定检查通过。全量 lint {current['files']:,} 文件，0 错误／101 既有警告，5 个目标文件零警告。

测试使用实际统一客户端与购物 repository，只在凭据与 HTTP 传输边界使用合成数据。同绑定令牌更新用例证明已更新令牌仍可用，不声称新增了真实 401 刷新握手或手机登录验收。

早期 12 项购物控制器探查日志也保留，但其中重复写入、隐藏后恢复及旧列表接收问题属于第三十六批，不计为本批已修复。这里只关闭账号凭据绑定的代码缺口；实际支付、退款及安装包仍未验收或执行。

证据见 [验证记录](phase35-evidence/validation-results.json) 和 `credential-independent-verification.json`。回退前审查 `git revert {source}`；没有数据库、远端配置或真实交易状态变更。

## 下一步

继续修购物车和地址的原操作恢复：已有保存回执就只查询；第一次结果不明，后续拒绝也不能丢掉原编号；页面重新出现后，只有当前列表真正接收了权威结果才能提示成功。
'''
(docs/'implementation-phase35.md').write_text(report,encoding='utf-8')
plan_path,night_path=docs/'full-app-optimization-plan.md',docs/'overnight-2026-10-05.md'
plan,night=plan_path.read_text(encoding='utf-8'),night_path.read_text(encoding='utf-8')
heading='第三十四批后的继续顺序（每批均用大白话解释结果和下一步）：'
assert plan.count(heading)==1 and '| 35 |' not in night
paragraph=f'第三十五批 F18/F17 已补地址、购物车和结算请求与真实凭据的原账号绑定，阻止旧页面借用已切换账号的凭据。见[第三十五批实施记录](implementation-phase35.md)，源码 `{source}`。997 项独立本地测试通过（新增 18 项包含其中）；类型／门禁通过，lint {current["files"]:,} 文件、0 错误／101 既有警告。生产只增一个绑定参数，控制器恢复留下一批；未改 UI／SDK、未构建／部署／真实交易。'
plan=plan.replace(heading,paragraph+'\n\n第三十五批后的继续顺序（每批均用大白话解释结果和下一步）：')
plan=plan.replace('下一批处理购物请求账号绑定，再补购物原操作与当前列表接收恢复。','购物请求账号绑定已完成，下一批补购物原操作与当前列表接收恢复，再处理照片审核回执的窄恢复窗口。')
plan=plan.replace('最新全量lint为2,266文件',f'最新全量lint为{current["files"]:,}文件')
plan_path.write_text(plan,encoding='utf-8')
night=night.replace('\n\n后续顺序：',f'\n| 35 | 账号凭据已切换而页面尚未更新时，地址／购物车／结算请求不会借用新账号 | 997 项（含新增 18）；类型／门禁通过；0 lint 错误、101 既有警告 | `{source}`，[记录](implementation-phase35.md) |\n\n后续顺序：')
night=night.replace('后续顺序：购物请求账号绑定 → 购物原操作与当前列表接收恢复 → 计划中其他有条件的任务。','后续顺序：购物原操作与当前列表接收恢复 → 照片审核数据库回执丢失的精确核对 → 计划中其他有条件的任务。')
night_path.write_text(night,encoding='utf-8')
manifest=[sha(p)+'  '+p.relative_to(evidence).as_posix() for p in sorted(evidence.rglob('*')) if p.is_file() and p.name!='SHA256SUMS.txt']
(evidence/'SHA256SUMS.txt').write_text('\n'.join(manifest)+'\n',encoding='utf-8')
print(json.dumps({'source':source,'uniqueChecks':997,'newChecks':18,'evidenceFiles':len(manifest)+1}))
