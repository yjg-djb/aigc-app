# 6bec579 中断后的单次旧版恢复

本组件只恢复已停止的 R10。它不重跑 R11 发布、不重新构建、不回灌数据库、不删除原 claim。`recover-previous.py` 是可接入真实 Linux/Docker 主机的协调器；封装、上传和实际执行由独立入口负责，本地验证不等于服务器恢复成功。

## 接入合同

```python
operation = RecoveryOnly(host, modules, sealed_v4,
                         original_entry_bytes, recovery_entry_bytes)
try:
    receipt = operation.run()
finally:
    operation.close()
```

`modules` 使用原认证包的 `journal/actions/boundary/lifecycle/observation/runtime/v4/controller`。`controller` 只复用 `checked_scan`，不得调用原 `run/_recover`。Host 使用原 `DeploymentLease`、`DailyFiles`、实际 unit/state/TLS/health/credential 算法；其 `folder` 和 `controller_entry` 保留原 switch 目录与原入口，新恢复入口 hash 单独进入新计划。

原入口固定 1,047,342 bytes，SHA256 `9d9a38c7350fc28ee378454b2e2a648f7b38bb5b89fa9898405680a287ce24ec`；业务来源固定 `631f201c90eafcd9560931a756e0b5f4a7f4556c`，原工具固定 `6bec579a3f0ebb09450847bf64748338dd6d170f`。新恢复根固定为 PRIVATE 下 `creation-review11-recover-previous-20261022-v1`，必须一次 O_EXCL 创建，重复运行拒绝。

## 实际执行顺序

1. **认证原中断。** 直接只读核验原计划、失败回执、主事件链和两套 action 链，包括 root/inode/owner/mode/hash/顺序/闭链。只接受 maintenance-takeover 前的四个完整动作：candidate-stage、close-entry、stop-timer、stop-runtime；原自动恢复只有 emergency-close/stop。任一 DB claim、pending、额外文件或缺失字段均拒绝。原 journal 构造器不会被打开，原记录不变。
2. **重新确认停写。** 旧版仍被选择、两个入口关闭、旧 timer/job 和业务服务停止；新 R11 三个 retention 资产均不存在，固定两个 unit 都确认为 not-found。两个业务卷没有附件，原前向及原恢复 execution 的维护容器都不存在。不能把用户截图当成当前授权证据。
3. **创建一次新恢复计划。** 新 execution/lease/window/claim 和 30 分钟窗口，绑定原执行、两版 manifest/template、原双库身份、原/新入口与 v4 hash。新目录和新链承载所有后续动作，原 poisoned log 不复用。
4. **接管并重新检查。** 正确 launcher 来自固定 template 的 `release/34bcd68236c945dcaa6c181b1d505867/service-start.sh`，不再引用原错误的 runtime-public 路径。真实 `MaintenanceDatabases.takeover()` 同时接管 app-db 和 identity-db；固定只读 SQL 核对两库 database/systemIdentifier/databaseOid 与原计划一致，然后真实执行一次停写后的 v4 快照和既定工艺兼容校验。
5. **真实归还后再开旧版。** `release()` 成功、两卷无维护附件、持久归还回执核验后才允许开始旧版恢复。保持已选择的 before，不调用 transition worker 或 daemon-reload；`recovery-select` 记录 selectionChanged=false。`recovery-start` 只有一次固定旧业务 unit 启动，前后检查租约、TLS、旧镜像、旧 unit、旧健康与双库绑定。随后一次开启旧入口。
6. **恢复旧定时清理。** 仍用原 30/90 天脚本和 unit pins，只一次 enable --now 旧 timer。Persistent timer 可能补跑，因此最多 30 秒只读观察 job 回到停止态，不重发 enable/start/SQL。新 R11 timer 必须始终不存在。成功回执为 previous-runtime-restored、oldRuntimeReopened=true；rolloutReady 仍为 false。

## 未知结果与止损

任何 mutation claim 被消费后不重试、不自动恢复数据库。异常后另开一个固定 stop-only journal，只关闭入口，disable/stop 已认证的旧 timer/job，再 stop 固定业务 units。该独立 guard 保留实际租约和本次根/链校验，不再读取导致前向失败的旧 incident 或候选文件。它不启动、不选择、不清理未知维护容器。只有真实复查关闭及停写通过才报告 writersCurrentlyStoppedVerified=true，否则为 unknown。

固定只读 `absent_unit_probe` 直接查询 `/usr/bin/systemctl show` 的两个新 R11 unit；限 16 KiB 输出、10 秒、stderr 丢弃。仅 exit 0/4 且精确 not-found 状态可接受；省略 PID 字段只对不存在的服务允许。其他退出码、运行态、未知字段、非零 PID、查询前后新资产出现都拒绝。这也用于新恢复专用 stop-only 路径，避免原 reader 在 exit 4 或 sparse PID 字段上误判。

## 本地验证边界

`test_recover_previous.py` 的 28 项在无网络、只读公开源码挂载的本地 Linux 容器运行。使用真实 POSIX journal/action 文件与原 Controller 生成的 incident；覆核破链、pending、错执行、inode替换、硬链接/符号链接、两库身份错配、旧证明复用、归还未证、租约/时限、单次停止与独立止损。absence probe 使用真实本地子进程管道测试输出上界、退出码与字段判定。

数据库业务、Docker/systemd 服务及网络健康在这些定向测试中为 I/O 替身。独立全链测试另验证原封包加载及真实 Boundary/Lifecycle/Host/Runtime 算法接线。它们均未连接服务器，未证明生产数据兼容或旧版已恢复。正式证据只能由本次真实维护扫描、归还和旧版健康检查产生。

测试可用 `REVIEW11_DEPS`、`REVIEW11_HOST` 指定公开依赖目录；默认先找同级 `ops/creation-review11-release-20261021`，再找工作区 fallback。`REVIEW11_TEST_V4` 可指定固定 v4 公共文件，默认使用仓库 deliverables 路径。
