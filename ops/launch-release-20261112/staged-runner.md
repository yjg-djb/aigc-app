# 0149 staged runtime 派生与接入接口

这些组件用于派生、审查和本地验证 0149 的 DB-only 正式 owner 接口，不安装 unit、不操作服务器。应用候选固定 `5b8f22741c25ff07b4ed0a75aa5667d47695ba01`。原 112 文件派生器及已发布运行树保持不变，原 phase 协议保持相同字节；owner 的可选 callback、操作门禁与启动预算接口默认兼容原调用。

## 封存与入口

`staged-runtime-derive.py` 接收已认证的 112 文件运行树及其 pins、明确固定的三个模块字节和 pins，输出独立版本根下精确 116 文件。新增 owner、protocol、runner 和公开 plan；全部成员逐字节纳入 manifest。plan 绑定 operation、authority、源码、历史来源、新模板、固定凭据路径与时间预算。当前 manifest 摘要放在外部 unit 参数中，不引入 manifest 与 plan 的循环摘要。

调用方必须独立认证真实服务器来源、镜像与发布选择。格式正确的 hash、截图或用户 JSON 不是发布权限。纯测试中的 API/Agent 镜像 ID 为明确合成值，只启动原有数据库镜像，不构成候选 API/Agent 的启动验证。

`staged-runner.py` 的所有独立命令行调用均固定拒绝 `STAGED_EXTERNAL_CONTROL_GATE_NOT_IMPLEMENTED`。没有 force/skip 或 JSON 成功位。当前只有供后续受信装配器接入的库接口；调用方必须提供真实外部门禁，不能把测试 adapter 用作宿主权限依据。

`run_owned` 要求 state 已由独立受控流程交接为新模板的 stopped 状态，保留原双卷，无容器、网络或 pending。不会 `prepare()`、替换原 owner.lock、自动模板交接或恢复后重启。运行门禁负责有效维护锁、窗口及关联写入方；停止门禁独立负责身份和受控清理，必须允许在维护窗口失效后安全停止。两种门禁每次操作分别调用，失败不会继续读取凭据或派发启动。

`recover_owned` 供未来 ExecStopPost/OnFailure 使用，始终 stop-only。phase 不存在或仅有 claimed 时，只接受已认证的原 stopped 状态及空容器/网络；不能从“没有 phase”推断没有资源。已领取但未派发的 claim 保留，不删除以制造重试机会。故障保持公开固定分类，DB 停止事实与 Attachment 关闭事实分别保留。

## systemd 覆盖及就绪语义

renderer 生成两份 `zz-0149-staged.conf` 评审内容，排序晚于已知的 80/90 drop-in，清除并重新定义启动/停止后处理命令、Type、Restart、watchdog、OnFailure 和凭据绑定。只替换 base unit 不能覆盖已存在的 80/90 配置。本增量不安装文件，不假设 `zz` 晚于所有可能的未知文件；实际完整 drop-in 列表、字节、覆盖顺序、继承的安全配置及 daemon readback 仍必须认证。

main 保持同名正式 owner，采用 `Type=exec`、`Restart=no`、`WatchdogSec=300`；Active=active 仅表示入口进程已经执行。DB ready 仍需要 phase、原 state、双库 ID 及完整健康检查。不会发送 `READY=1`，不会把 DB-only 的原 state 从 starting 改为全栈 ready。

`RuntimeMaxSec=1800` 只适用于目前 DB 维护阶段。未来 promotion 必须在真实门禁下解决并演练这一 manager 全进程截止的解除或替换，不能开放全栈后遗留 30 分钟自动终止。本 renderer 尚未满足未来无重启提升的完整条件。

通知仅由同一线程在完整 `check()` 成功后发送 `WATCHDOG=1`。没有后台盲喂线程。callback 失败与真实健康失败均进入停止/未知分支；即使同时收到停止事件，也不能覆盖成成功。`STOPPING=1` 不是数据库停止回执。

报告的 `runnerFailed` 表示整个入口是否失败；`ownerOperationFailed` 只反映 owner 的 start/check 结果，未执行或未获得该结果时为 null。通知收尾失败可以使 runner 失败，同时仍保留 owner 原操作成功、数据库已停止及 Attachment 已关闭的事实。停止恢复入口不把这些独立结果混成一个成功位。

新入口逻辑启动预算为 180 秒，覆盖双库创建、启动等待及首次完整 check。Docker 和原 Attachment.send 使用剩余预算；到期不发送成功健康心跳，进入清理。此预算不是严格的整个进程墙钟上限：文件系统调用、调度及命令关闭耗时没有在本增量中证明有限上界；报告明确 `hardWallClockDeadlineVerified=false`。systemd 300 秒 watchdog 是独立故障机制，不是“肯定能在 300 秒内启动”的容量结论。清理使用原有独立期限；结果不明保持停止未确认。

main 继续绑定原 runtime/tls/ai 三项 `LoadCredentialEncrypted` 路径；systemd 会物化三者，DB-only 代码仅读取 runtime。提前只加载 runtime 会导致未来同 owner 提升时为了增加 AI/TLS 凭据而重启 main，损害保持双库 ID 的目标。工具不复制凭据值。恢复 unit 不加载凭据，ReadWritePaths 不扩大到原 state 目录之外。

官方 [systemd.service 文档](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html) 的 Type、WatchdogSec、ExecStopPost 小节支持以下语义：Type=exec 在执行成功后即完成启动；watchdog 在启动完成后生效；ExecStopPost 也可能在启动半途失败后执行。官方当前文档不替代宿主版本的实际 manager 验证。

## 验证范围

- `test_staged_runtime_derive.py`：真实本地封存基线经过原 112 派生器后再派生 116 树；完整集合、逐字节、模块/计划篡改、凭据及末级 override 合同。镜像使用合成 ID，未调用 systemd。
- `test_staged_runner.py`：明确的合成 adapters 验证外部门禁分支、停止/异常事实、通知时序、首次完整 check 超时、启动前取消及恢复重入。不是实际 manager 或 Docker 证据。
- `test_staged_owner_linux.py`：复用既有随机资源/精确归属清理夹具，使用这份 116 树和真实双 PostgreSQL、原启动器/凭据 parser/Journal/Attachment；新增真实 Unix datagram、健康 callback 与外部 guard 故障。notify socket receiver 只是协议接收器，不是 systemd manager。

正式仓库调用：

```text
python -B ops/launch-release-20261112/test_staged_runtime_derive.py
python -B ops/launch-release-20261112/test_staged_runner.py
python -B ops/launch-release-20261112/test_staged_owner_linux.py --local
```

测试前置是仓库已有、由原 `runtime-derive.py` 的固定 LOCAL_PINS 认证的 `.tmp/creation-display-release-20261111-v1/runtime` 110 文件基线、完整 migration ledger 源码、Node，以及已缓存的明确镜像和本地 Docker Desktop。fresh clone 若没有封存基线会在创建输出或 Docker 资源前明确拒绝；不会下载、从实验目录回退或伪造基线。

测试 helper `staged-test-fixture.py` 每次先只读检查这些输入，再从原 110 文件生成 112，调用同目录冻结的 staged derive/modules 生成 116 文件。输入全部就绪后才创建唯一 `.tmp/staged-owner-linux-<UUID>/runtime-input`，逐文件独占写入，并保存 `fixture-generation.json`。证据包含实际使用的原 derive、journal helper、ledger、staged 模块、测试 helper 和入口的摘要，运行结束再复核；不读取任何预生成的 `derived-fixture-input` 实验目录，也不覆盖历史证据。预提交工作副本可仅通过测试变量 `IDO_STAGED_TEST_REPOSITORY` 指定本地来源仓库；产品模块与正式 runtime 不读取该变量，正式仓库默认不需要设置。

实际 systemd manager 的 Type=exec、watchdog、ExecStopPost/OnFailure、重入及凭据 ACL 需独立验证；若采用 marker 数据库 adapter，该验证也仅证明 manager 协议行为。两份局部证据不能拼成完整 staged DB/systemd 集成。`systemdIntegrationVerified=false`、promotion 拒绝和 CLI 禁止执行均保留。

后续仍缺真实停止态模板交接、实际 unit/凭据路径认证、根部署 lease 及相关 timer/service/在途写入管理、coverage、其后双库备份/取回、迁移结果确定、promotion、daily30 和开放入口门禁。本增量不实现这些主控制器职责，也不把 owner.lock 当根维护锁。

治理依据：[经验教训与规则](../../docs/handoff/经验教训与规则.md)，其中 **R3：服务器命令由用户执行**。本组件不提供绕过该边界的远程执行入口。

## 维护回调接线补充

受信调用方可向`run_owned`传入`maintenance(owner)`，在原owner启动双库后执行维护并调用有门禁的promotion；同一锁与进程随后继续监督。回调不由CLI参数或JSON标志产生，宿主适配器未接通时standalone仍拒绝。库级验证及合成边界见[提升证据](staged-promotion-validation.json)，不代表现有systemd审阅制品可以直接部署。
