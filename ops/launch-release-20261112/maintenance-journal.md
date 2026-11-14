# 维护意图与单次动作记录

本库在已认证的原 root deployment lease 下，独占创建 `launch0149-maintenance` 目录及 `plan.json`、`events.json`。原 Progress 完全只读。目录名是固定的单一位置，换 operation UUID 不能绕过既有或未决记录。没有清空、修复、回放或服务器 CLI；独立运行固定拒绝。

plan 固定来源提交、deployment/operation、authority、原 Progress 原文摘要与 revision、旧/新 manifest/template、触发者清单摘要、交接意图摘要、维护截止及 stop-only 恢复原则。JSON/hash 不是授权；完整来源、当前状态及权限仍由受信装配器认证。链式摘要只检测一致性，不抵御有 root 写权限的任意改写。

七步顺序固定为关闭入口→抑制关联写入触发者→停止旧 owner→核实业务写入方静止→交接模板→启动维护双库→核实维护双库。两次静止/健康核对是不同事实：首次核对在交接与新双库启动之前，后者不表示全平台停写，也不涉及 coverage、迁移、promotion 或开放入口。本库不执行任何这些动作，不把记录成功冒充动作完成。

每步 `attempt()` 先持久追加 attempted 事件；文件 fsync、原子替换、目录 fsync 和末端复读全部确认后才返回内存令牌。`authorize_dispatch(token)` 每个令牌最多尝试一次，运行窗口与真实 guard 都通过后才准许调用方执行动作。令牌“已消耗”和“已获准执行”分别记录：guard 拒绝、超时或末端检查失败不会获得后续确认资格。调用方必须在成功返回后立即执行唯一绑定动作，不能缓存或转交权限。

`complete()` 必须收到该进程已获准的令牌和受信观察验证器，追加 confirmed 或 unknown。它可在运行窗口到期后记录已经执行动作的结果，但不授予新动作。unknown 为终点，未确认的 attempt 不能重派；confirmed 不等于后续 guard 可省略。守卫应持续核验根租约、实际 unit 与写入状态，而不是接受报告中的布尔值。

events 是单个有界快照，最多 14 条事件、64 KiB，revision 连续，逐项绑定完整前像摘要及 plan。文件句柄通过持有的目录 fd 访问，root/0700 目录、0400 plan、0600 单链接普通 events 文件严格复查；不跟随链接。所有写入只涉及新目录，原数据库、凭据、服务和 Progress 不写入。

首次创建失败保留部分文件并拒绝重建。更新写入确认未知会使当前 writer 永久失效，在同租约下只读分类 before/after/different/unreadable；分类与文件系统持久性确认分开。临时文件身份不能确认时保留，清理失败不恢复写权限。`open_readonly()` 可核对完整已存在记录，即使窗口过期也不重新获得派发权；部分目录缺失必需文件则明确拒绝。它不会通过补 fsync、改状态或启动旧服务来“修好”未知结果。

可复跑入口：Linux root 下执行同目录 `python3 -B test_maintenance_journal.py`。测试在随机 `/run/ido-maintenance-journal-test-<UUID>` 中使用真实原 deployment lease、flock、文件系统、fork、fsync/replace 注入故障；全部来源、业务动作和观察证明是合成内容。真实服务、定时任务、原业务数据卷、systemd 接管不由这组测试证明。测试创建的目录在核对归属后清理。

`writerQuiescenceVerified=false` 和 `deploymentReady=false` 始终保留。父 suppress-writers 的一个 attempted 不能代替每个 unit 子动作的持久记录；该细分控制及最终启动/恢复控制器仍需组合验证。生命周期中持有 root lease 不等于所有业务写入方静止，实际证明必须另行取得。

遵守[经验教训与规则](../../docs/handoff/经验教训与规则.md)R3：服务器命令由用户执行。本库只提供受信装配接口，不生成服务器执行命令。
