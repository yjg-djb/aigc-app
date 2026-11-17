import hashlib,json,shutil,subprocess,sys
from pathlib import Path
P=Path(__file__).resolve().parent;D=P/'delivery';R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112'
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
def copy(src,name):
 dest=D/name;dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(src.read_bytes())
value=json.loads((D/'result.json').read_bytes());assert value['status']=='failed' and value['cleanupConfirmed']
report=json.loads((D/'run/linux-report.json').read_bytes());failure=report['cases'][0]['releaseDiagnostics']['pipeline']['formalFailure']
assert failure['code']=='ConnectionResetError' and dict(file='staged-owner.py',line=610) in failure['frames']
(D/'run/failure-detail.json').write_bytes(canonical(failure));value['failedDuring']='edge-service-start-after-migration'
value['ownerError']=failure['code'];value['channelSubphaseTimingsNotYetMeasured']=True
(D/'result.json').write_bytes(canonical(value))
for n in ('diagnostic.stdout','diagnostic.stderr','diagnostic.initial.stdout','diagnostic.initial.stderr','diagnostic-commit.json'):
 copy(P/n,'checks/'+n)
for n in ('prepare_channel_timing.py','run_diagnostic_checks.py','commit_diagnostics.py','finish_reports.py'):
 copy(P/n,'reproduction/'+n)
for f in (P/'diagnostic-sources').glob('*.py'):copy(f,'reproduction/next-measurement/'+f.name)
copy(P/'latest-observation.json','run/final-local-observation.json')
a=json.loads((P/'candidate/artifact.json').read_bytes())
H=P/'rehearsal-profile';H.mkdir()
subprocess.run([sys.executable,'-X','utf8','-B',str(O/'build_formal_activation_rehearsal.py'),'--artifacts',str(H),
 '--bundle',str(P/'candidate/bundle'),'--manifest-sha256',a['manifestSha256']],check=True)
for n in ('activation-harness-sources.json','selected-bundle.json'):copy(H/n,'next-harness/'+n)
(D/'next-harness/status.json').write_bytes(canonical(dict(status='prepared-not-executed',productionFilesUnchanged=80,
 tests=5,fullChainMeasuredWithNewSpans=False,wholePackageRehearsal=False,deploymentReady=False)))
old=json.loads((P.parent/'0149-guardian-poll-20261117-v1/delivery/result.json').read_bytes())
comparison={k:dict(previous=old['timings'][k],current=value['timings'][k]) for k in value['timings']}
(D/'run/timing-comparison.json').write_bytes(canonical(dict(phasesNotIdentical=True,nestedTimingsNotAdditive=True,
 controlledEndToEndSpeedupProven=False,values=comparison)))
rows=[]
for k,v in comparison.items():
 before=v['previous'];after=v['current']
 rows.append(f"| {k} | {before['calls']:,} / {before['meanMs']:.2f} ms | {after['calls']:,} / {after['meanMs']:.2f} ms |")
text='''# 37：只读校验收敛与真实整链复跑

## 结果

第4项仍未通过。本轮已提交只读校验修复、封装新的80文件候选，并完成一次真实本机守护链复跑。双库备份及隔离恢复、Windows独立解密/双签名、root接受、0149迁移与137条账本回读通过；迁移后入口服务启动期间触发 `MAINTENANCE_WINDOW_EXPIRED`，最终退出码1。没有六服务完成验收、daily30发布或开放后的HTTP验收。不能据此上线。

本轮自有Docker资源、systemd单元及围栏、Linux测试目录、Windows临时接收者均已清理，来源字节稳定，当前没有后台演练。root停止记录自身的 `applicationResourcesVerified=false` 原样保留；资源缺席由外层测试清理器独立核对，不能把两者混写。服务器和手机安装包均未修改。

## 为什么第四项仍未结束

此前持续修单项重复读取，每次又用约30分钟长链才发现总体仍超时。这个推进方法过于零碎，未及时拆清整条关键路径的耗时，是Codex本轮应纠正的问题。局部均值下降不能推导整包会通过。

第四项仍有两块实际缺口：当前守护链的后半程，以及正式 `host_execution_entry.main` / `host_release_prepare` 从准备、旧服务停止到发布接管的同场完整入口。当前演练旧宿主前置仍是明确的测试夹具。因此不能承诺“再跑一轮、半小时就完成第四项”。一轮测试约30分钟，不是第四项的完工估算。

## 已提交的正式修复

`ReleaseContext.readonly_validation` 仅覆盖同一次只读guard或认证：进入和退出各完整核对来源树，内部每次verify仍检查原部署租约、PID/线程及对象绑定。嵌套失败会使整个范围失效；退出后不保留结果，下一请求必须重新完整核对。请求正文、密钥处理、记录写入和调度不在此范围中。单次guard内部来源变化在退出前拒绝，不能取得成功授权。

每个请求前后完整guard、journal、维护期限、入口、peer及unit状态核对保留。正式1800秒、测试1750秒、通道20秒及0.5秒空闲等待未变。执行包只变更 `production_release_context.py`、`production_runtime_guardian.py` 和 `host_release_prepare.py` 的相应源码摘要；其余77文件及四份业务输入不变。

## 验证与测量

143项定向回归通过，0失败/跳过，包含真实不可变文件树、真实Unix请求/peer凭据、篡改、跨线程、租约失效、异常传播、正文不共用验证范围、正式接线及退出核对失败拒绝。早先141项通过记录保留，不重复累计。

独立30请求小样本中，每棵树的完整扫描由600次降到120次，6次交替测量中旧0.270～0.291秒、新0.069～0.079秒。此样本的管理器/权限是明确测试输入，不能代表整包速度。

实际本场与上一场最终计时如下（调用数 / 单次均值）：

| 测量项 | 上一场 | 本场 |
|---|---:|---:|
'''+ '\n'.join(rows)+'''

两场执行阶段、次数和运行条件不相同；这些是观测比较，不是受控整包性能证明。嵌套计时不可相加。本场988次 `serve_one` 共994.01秒，其中未被现有子计时拆分的self时间539.61秒，不能直接说这些全是CPU、哈希或数据库耗时。`transition.verify` 共313.32秒，含16,648次systemd配置读取的嵌套开销。来源校验虽下降，整条流程仍未达到要求。

## 下一步限定在同一阻塞点

已增加测试侧分段计时：manager/进程身份/接收等待、owner状态读取、数据库就绪验证、完成验证、custody处理分别计时，保留原调用结果和异常，不记录参数、密钥、结果正文或异常文本，结束后还原钩子。5项测试通过，含真实Unix回复与异常原对象传播。首次测试夹具缺少verify_ready属性导致1项错误，已补齐测试夹具，原失败日志保留；不是产品故障。

新的辅助演练目录已生成、80个正式文件逐字节不变，但增加分段计时后的整链尚未执行。下一项先用这些分段定位剩余耗时，优先做可提前结束的同路径测量；针对实测瓶颈修复并证实关键路径有余量后，再执行完整长链。不要仅凭单项均值下降就重复30分钟演练；不得把540秒未细分时间直接归咎于某个模块。

之后仍按既定4～8推进：4正常整包、5故障整包、6现场预检、7用户执行上线、8业务验收。不扩展UI、品类或新服务器采集。无需重跑旧服务器命令。

## 版本、证据与恢复边界

'''+f'''- 检查点：`codex/0149-readonly-validation-20261117-v1`，基线 `6f491c69cdebc8cd0ec1a9132043954dd18d6ea8`。
- 正式修复提交：`{value['sourceCommit']}`；测试侧分段计时提交：`3f8af419540a6885fb4f10ddb4d708981f7758ab`。
- 候选manifest：`{a['manifestSha256']}`。
- 执行ZIP：`ido-0149-execution-readonly-20261117-v1.zip`，SHA256 `{a['archiveSha256']}`。
- 本场操作：`917c5c47-2a61-48c3-ae5c-fb84528edb3f`。
'''+'''
结果见 [result.json](result.json)、[失败具体位置](run/failure-detail.json)、[原始Linux报告](run/linux-report.json)、[最终计时](run/formal-timings.json) 和 [清理证明](run/proof.json)。原测试辅助源码逐字节保存在 `harness-helpers.zip` 并附摘要清单；新分段辅助源码单列，不能代替本场执行源码。原始日志、测试输出和失败均保留。加密恢复包、数据库dump、凭据/私钥不进入交付附件。

该包仅供复核与演练，`hostEntryExecuted=false`、`wholePackageRehearsal=false`、`deploymentReady=false`。源码恢复用审阅后的revert，不用reset/clean；Git不能逆转数据库或服务器状态。原有18项未提交改动保持原样。继续遵守[经验教训与规则](../../../docs/handoff/经验教训与规则.md)，尤其R3服务器命令由用户执行、R4密钥不输出、R5保留原改动。当前不请求服务器操作。
'''
(P/'final-report.md').write_text(text,encoding='utf8',newline='\n')
progress='''## 当前接续：只读校验修复已复跑，仍在第4项；先拆清剩余耗时（2026-11-17）

本段提交单次只读guard内的来源扫描收敛，保留每个请求前后新核对、原部署租约及维护期限。143项定向测试通过；新的80文件候选实际完整守护链复跑仍失败。双库备份/隔离恢复、Windows独立解密双签名、root接受和0149/137账本回读通过，入口服务启动期间触发MAINTENANCE_WINDOW_EXPIRED。资源/临时接收者清理和来源稳定均确认，当前无后台演练。

认证均值由上一场约242ms降到178ms，但请求处理988次仍用994秒，其中约540秒尚未拆分；不同场次数/阶段不完全相同，不能宣称整链加速。此前连续局部优化后长时间复跑的方式过于零碎，应先定位整个关键路径。已补测试侧请求内部分段计时，5项检查通过，新辅助目录已生成但尚未运行。下一项仅拆清剩余耗时并验证有余量，再复跑同链；不能凭单项均值下降直接又跑半小时。

正式修复7220ddbac3a380f90400609e3b52513b57c2755e；候选manifest a0266cf59ee3b7e1c76a783c3e1cb5fa6c763562971f8e066854d2c96c0d03c3。后续测试侧提交3f8af419540a6885fb4f10ddb4d708981f7758ab不改80文件包。维护1800/1750秒和通道20秒均未延长。详见[本轮结果、耗时与固定接续](37-只读校验收敛与整链复跑/37-结果与接续.md)。

第4项尚缺本链后半程及正式宿主入口/准备流程的同场完整验收，无法承诺再一轮即可完成。固定仍剩4～8共5项：正常整包、故障整包、现场预检、用户上线、业务验收。wholePackageRehearsal=false、deploymentReady=false；服务器0149/daily30未上线，无新服务器采集或APP构建。
'''
(P/'progress-section.md').write_text(progress,encoding='utf8',newline='\n')
lessons='''### 2026-11-17：单项认证变快不等于整条发布流程有足够时间

本轮143项测试通过、实际认证均值从约242ms降至178ms，但同链仍在0149迁移后入口服务启动期间触发维护期限。988次请求处理共994秒，其中约540秒尚未拆分。Codex此前持续针对局部开销优化，再启动约30分钟长链，未及时定位整条关键路径，导致用户反复等待。这是推进方法的问题，不能用“测试多、文件多”代替主线完成。

以后对连续同类超时，先拆分请求状态读取、DB就绪、custody、接收等待与manager调用，并保留原异常和失败。嵌套计时不可相加，self耗时不能直接当CPU耗时；不同运行阶段/调用次数的对比不等于受控性能证明。优先可提前结束的同路径测量，关键路径余量未经证明，不凭局部均值下降连续重跑长链。测试侧计时不得记录凭据或改变回调语义。

单次只读范围可以在入口/出口核对来源，并保留每次租约、PID/线程、绑定和动态状态检查；不能覆盖写记录、密钥处理或派发正文，不能跨请求保留成功。嵌套失败必须撤销整次成功。整链前置仍使用夹具就必须保留hostEntryExecuted=false，不将独立测试和有限链拼为正式入口通过。详细证据见第37段交付。新增计时首次测试夹具漏verify_ready回调已修正，首次失败保留，不写成生产故障。
'''
(P/'lessons-section.md').write_text(lessons,encoding='utf8',newline='\n')
print(json.dumps(dict(status='terminal-report-prepared',fullChain='failed',cleanupConfirmed=True,newChannelSpans='prepared-not-executed',remainingItems=[4,5,6,7,8])))
