"""Generate a reviewable handoff from terminal evidence, never a live success guess."""
import json
from pathlib import Path
P=Path(__file__).resolve().parent;D=P/'delivery'
result=json.loads((D/'result.json').read_bytes());prior=json.loads((D/'prior-v2/result.json').read_bytes())
assert result['cleanupConfirmed'] and result['sourcePinsStable'] and result['temporaryRecipientRemoved']
assert result['status']=='failed','REVIEW_SUCCESS_REPORT_SEPARATELY'
assert result['rootOutcome']['channelError']=='MAINTENANCE_WINDOW_EXPIRED','REVIEW_NEW_FAILURE_SEPARATELY'
assert result['windowsAccepted'] and result['rootRecoveryAccepted'] and result['migrationVerified']
proof=json.loads((D/'run/proof.json').read_bytes())
failure=proof['cases'][0]['releaseDiagnostics']['pipeline']['formalFailure']
frames=' → '.join(str(x['file'])+':'+str(x['line']) for x in failure['frames'])
head='''# 0149 守护轮询修复与实链复跑结果（2026-11-17）

**结论：修复与123项回归已完成，两场实际复跑仍未完成发布验收，不能上线。** 两场都通过了真实双库备份/隔离恢复、Windows独立解密签名、root回验以及0149迁移回读；最终在后续服务阶段触发原维护期限。全部原始失败保留，测试资源、临时接收者清理和来源稳定均已确认，当前没有后台演练在运行。

## 两场原始结果

| 场次 | 代码提交 | 结果 | 双库/Windows/root恢复 | 0149迁移 | 整包/上线 |
|---|---|---|---|---|---|
| 外层重复认证收敛后 | 49d67f41 | failed：维护期限耗尽 | 通过 | 通过 | 未通过/未执行 |
| 再修正空闲等待后 | 7ee13162 | failed：维护期限耗尽 | 通过 | 通过 | 未通过/未执行 |

第一场原始证据在 `prior-v2/run/`，第二场在 `run/`；`result.json` 和 `prior-v2/result.json` 记录各自终态，不用新结果覆盖旧失败。

第二场 root 记录 `MAINTENANCE_WINDOW_EXPIRED`，外层为 `PRODUCTION_GUARDIAN_MAINTENANCE_FAILED`；owner 记录 `OWNER_CHANNEL_FRAME`。阻塞位置从第一场的 edge 启动（staged-owner.py:610）推进到后续 identity/agent/api 的启动循环（:620）；现有回执没有指出该循环内的具体角色，不猜测是哪一个服务。业务完成、daily30、任务恢复、完整HTTP及原进程长期托管未获同场完成验收。确切 owner 栈：

`'''+frames+'''`

## 计时与下一处阻塞

| 项目 | 第一场 | 第二场 |
|---|---:|---:|
'''
for key,label in [('maintenance.serve_one','维护请求次数'),('guardian.authenticate','完整认证次数'),('context.verify','context验证次数'),('runtime.recheck','运行文件核对次数')]:
 head+=f"| {label} | {prior['timings'][key]['calls']:,} | {result['timings'][key]['calls']:,} |\n"
for key,label in [('guardian.authenticate','完整认证累计秒数'),('context.verify','context验证累计秒数'),('runtime.recheck','运行文件核对累计秒数')]:
 head+=f"| {label} | {prior['timings'][key]['totalSeconds']:.3f} | {result['timings'][key]['totalSeconds']:.3f} |\n"
head+='''
这些是各自整场累计值，不是等量工作量的严格性能基准。减少外层和空闲重复认证仍未解决整体窗口耗尽，不能据此宣称发布性能达标。

下一项只定位并收敛**一次完整认证内部**重复的 `ReleaseContext.verify` / `RuntimeInputs.recheck`。应先验证哪些调用只读、是否同一来源与生命周期，再实施；每次请求前后必须保持新的完整来源/锁/期限核对，来源变化、撤权、失败回复必须拒绝。不能跨请求缓存成功或用布尔标志替换正式认证。这项尚未实现，也没有提前宣称其安全或性能收益。修正后复跑同一链后半程，再接完整宿主入口，不新增采集或产品范围。

'''
(P/'final-report.md').write_text(head+(P/'report-common.md').read_text(encoding='utf8'),encoding='utf8',newline='\n')
progress='''## 当前接续：守护轮询已收敛，两场复跑仍超时，继续第4项（2026-11-17）

本段保留每次请求前后完整认证，收敛外层重复认证，并修复空闲轮询穿插额外认证的问题；保留 PID/撤权/部署锁检查。最终123项定向回归通过。两场实际正式guardian链都完成双库备份/隔离恢复、Windows独立解密签名、root接受和0149迁移回读，但服务阶段仍触发MAINTENANCE_WINDOW_EXPIRED，发布后半程没有完成验收。全部失败、计时及清理证据已分别保存，当前没有后台演练在运行。

最终实现7ee13162778feed56ce885a11301862d03134a80；80文件候选manifest为92c495a7c328c91de739650c3acec7520345be0237b1c7fc62e2b6f530490861。空闲等待由0.2秒改为0.5秒，双通道就绪立即唤醒；正式1800秒、测试1750秒及通道20秒期限未延长。原业务输入保持不变。

下一项仅针对单次完整认证内部重复的context.verify/runtime.recheck，先验证只读边界，再收敛重复读取，保留每次请求前后新认证和全部失败拒绝路径；之后同链验证发布后半程及完整宿主入口，不以降低认证次数当作整包通过。详见[本轮原始结果及接续](36-守护轮询认证收敛与复跑/36-结果与接续.md)。

固定仍剩4～8共5项：正常整包、故障整包、现场预检、正式上线、业务验收。wholePackageRehearsal=false、deploymentReady=false；服务器0149/daily30未上线。无需新服务器操作或APP构建。
'''
(P/'progress-section.md').write_text(progress,encoding='utf8',newline='\n')
lessons='''### 2026-11-17：维护轮询认证收敛不能仅看调用次数

- 从外层完整guard委托到请求前后认证时，必须另行保留root控制器自身的PID、撤权状态和部署锁核对；首次候选经源码复核发现遗漏后修正，未将该候选用于实际演练。
- 去掉外层重复认证后，短空闲等待可能插入额外完整认证。先通过真实Unix帧与显式延迟实验复现，再以有上限、双通道可唤醒的等待修正；不得跨请求缓存成功。空闲等待0.2→0.5秒与维护总期限不变必须分别写清。
- 最终123项回归通过，但两场实链均在完成恢复和0149迁移后耗尽维护窗口。减少认证次数不能等同整体性能达标或发布通过，嵌套/并发累计耗时不能相加。
- 完整宿主入口仍未覆盖，旧宿主前段使用明确本地夹具。保留wholePackageRehearsal=false/deploymentReady=false，分场保存原始失败与清理；后续只针对单次只读认证内部重复核对，必须继续保留敏感操作前后新认证与拒绝路径。
'''
(P/'lessons-section.md').write_text(lessons,encoding='utf8',newline='\n')
(P/'archive-message.txt').write_text('docs(release): preserve both guardian poll rehearsals and fixed next blocker\n\n123 targeted tests pass. Both real local attempts completed backup/recovery\nand migration but expired during service continuation; neither is whole-host\nacceptance. Preserve exact candidates, original failures, aggregate timings\nand cleanup/source integrity evidence. Keep remaining items 4-8 unchanged.\n',encoding='utf8',newline='\n')
for n in ('finish_reports.py','final-report.md','report-common.md','progress-section.md','lessons-section.md','archive-message.txt'):
 (D/'reproduction'/n).write_bytes((P/n).read_bytes())
print(json.dumps(dict(status='terminal-report-prepared',sourceCommit=result['sourceCommit'],tests=result['tests'],wholePackageRehearsal=False)))
