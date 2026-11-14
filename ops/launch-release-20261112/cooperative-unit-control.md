# 合作写入入口的有限停止组件

本组件仅处理已认证的 backup、review33 retention 合作域：它们的原入口在工作前获取同一 root deployment flock，并在该工作流程中保持锁。组件在原租约仍由调用者持有时，依次停止精确选择的 timer 和 service，记录每一次动作，再核对 Job、MainPID、ControlPID 和 cgroup。它不安装 mask、不覆盖 unit、不 reload manager、不启动或恢复服务。

当前只交付可审查的库及显式本地测试，没有服务器执行 CLI。现场 unit 字节与调用入口尚须认证，不能将本地来源清单当成服务器事实。命令由用户执行的规则保持不变。

## 父记录不会被子域成功关闭

调用者必须提供真实 `MaintenanceJournal`、已获准派发的原 `suppress-writers` 一次性 token、完整父触发清单的 canonical bytes，以及其中精确选出的合作子域。父清单摘要匹配不可变 plan 的 `triggerInventorySha256`；子条目必须逐项等于父清单中对应角色，受信回调还必须认证来源和选择范围。仅传 JSON 或摘要不能获得权限。

原父 run guard、子 guard、父 token 的连续身份与状态都在每次派发前检查。清单认证回调之后再次检查 token 的 `completed` 和 `dispatched`，不能由回调期间撤销权限后继续派发。

子域完成后只有 `subdomainComplete=true`。`parentCompleted=false`，父记录仍停留在 `suppress-writers/attempted`；原 14 日志因此拒绝前进到 `stop-old-owner`。本模块没有任何 `MaintenanceJournal.complete` 调用，也不提供可凭子域成功关闭父动作的回调。完整控制器必须取得其他域的证据，再决定整个父动作能否完成。

结果固定保留：

- `exclusionDependsOnLiveLease=true`：合作入口的互斥依赖仍持有原租约。
- `globalQuiescence=false`、`writerQuiescenceVerified=false`：不证明全部写入已停止。
- `isolationAfterLeaseRelease=false`：进程退出、释放锁或重启后不宣称持续隔离。
- `activationMaskInstalled=false`、`restoreImplemented=false`、`deploymentReady=false`。

MAIN 与 recovery 使用另外的 owner.lock，必须由后续旧 owner 停止阶段处理。certbot、signer、历史或第三方入口及人工操作不能未经认证归入合作域。已派发到 Docker 的 exec、数据库事务或其他脱离 service cgroup 的工作，也不能由“cgroup 已空”推断结束；它们需要独立的写入方与数据库会话核对。

## 子动作与未知结果

子目录 `cooperating-unit-actions` 以 EXCL 创建，绑定父 plan、父 attempt、完整清单、operation 和 boot。每个 timer/service 只有一次 `stop-unit` attempt，先完成文件与目录 fsync、按字节读回及实时 guard，再消费一次性 dispatch。父记录不能代替这些子记录。

StopUnit 返回超时、非零或观察失败时保留 unknown，不继续派发其他 unit，不自动重试。观察到 unit 已停止与命令回包已确认分别记录。现存、部分或 unknown 记录不能重新打开获得派发权；没有删除状态、重建 plan 或恢复 timer 的入口。

timer 停止后仍独立处理 service；timer 不具有的 PID/ControlGroup 字段按类型处理。只有目标 cgroup 目录确实消失可视为不存在；目录仍在而 `cgroup.events` 缺失必须拒绝，不能当成空组。最终记录是当次观测，并不是持续监视保证。

## 来源证据与适用边界

本轮固定的写入入口清单摘要是 `75e79b37478681a61ad42897d14fc9fc86d496111cda3576701a1746f3769d3a`（`writer-inventory.json`，22,187 字节）。它对应封存 Progress 类及 `ops/database-backup-20261109/backup.py`、review33 prune 入口的源码研究；不是服务器已认证 unit 清单。原入口不读取新 maintenance journal，所以 journal 存在本身不会在控制器退出后阻止工作。

`backup.py` 的非 status 主流程在获取锁之后执行 install（如适用）、backup_once 和 retention，最后释放；review33 prune 同样使用原 Progress 租约。安装启动器的准备写入、原锁文件创建行为、当前磁盘 unit 内容与所有间接触发者不能由此泛化通过。完整清单和源码证据由本轮交付单独封存。

不采用 runtime mask：官方 systemd unit 查找顺序中 `/etc/systemd/system` 高于 `/run/systemd/system`，不能假设在 `/run` 写 mask 可以覆盖本地 `/etc` unit。本轮没有执行 `/etc` mask 实验，也没有以 transient unit 成功推断服务器适用性。[systemd unit 查找规则](https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html)

## 显式本地回归

正式仓库入口：

```powershell
python -B ops/launch-release-20261112/run_cooperative_unit_control_tests.py --prepare-only
python -B ops/launch-release-20261112/run_cooperative_unit_control_tests.py --local
```

前置只检查同目录四份 Python 来源并编译，不创建目录或调用 WSL。`--local` 在已安装的 Ubuntu WSL/systemd 中使用随机独占 `/run` 目录与 transient timer/service；不依赖 Docker，不触碰业务卷、真实备份或服务器。工作副本可显式传 `--module-directory` 和 `--artifacts`；正式路径默认不需要它们。

测试包括两场真实 manager 组合：真实原部署锁、原 14 父日志、子日志、timer/service 停止及正常结果；实际 StopUnit 派发后模拟丢失响应，保存 unknown、只读重开父记录并拒绝重放。其余场景使用真实 Linux 文件系统和原日志，验证父/子 guard 撤销、实际父 `complete(..., unknown, verify)` 回调中只允许读取子证据、现存子记录拒绝重开、fsync 未知，以及缺失 cgroup.events 的拒绝规则。

父完成回调测试由测试代码明确把父动作记为 unknown；库没有关闭父动作。授权回调中改变 token 的独立红绿测试另行保留，不能与实际 manager 场次混算。

业务工作、Progress 历史、入口关闭及现场清单认证仍是明确的合成夹具。竞争进程只尝试同一个真实 flock 并记录结果，不运行备份、prune 或 SQL。systemd 与锁/日志组合在同一进程链实测，不把独立锁实验拼成“原业务全链通过”。

每次保留 source pins、原始 stdout/stderr、proof 与精确清理结果。只停止本次 UUID units，确认不存在后，按明确文件/目录清单和元数据、逐文件摘要删除独占测试树；额外对象拒绝清理并保留报告。无全局 daemon-reload、reset-failed、mask、prune 或递归泛化删除。

本轮原 16 manager/双数据库正式复跑仍因 Docker Desktop 当前 PID 视图无法定位 dockerd 而未重跑；与本组件不依赖 Docker 的测试分开记录。

遵守 [经验教训与规则 R3](../../docs/handoff/经验教训与规则.md)：服务器命令由用户执行；此组件不操作服务器，不构建 APP。
