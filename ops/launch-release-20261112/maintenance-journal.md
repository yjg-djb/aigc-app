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

## 0149主流程接线

`maintenance_flow.py` 将现有父日志、合作任务子日志和固定 MAIN/RECOVERY 停止操作连接为一次性流程：关闭入口→控制外部触发任务→停止旧owner。`suppress-writers` 的确认只表示完整父清单中、旧owner之外的触发者已被控制；旧owner在下一动作停止，全局停写仍须后续单独证明。这明确了顺序，不把“全部已停写”提前当作停止旧owner的前置条件，也不由子域成功直接确认整个父动作。

其他域的认证观察必须覆盖完整清单，缺一项便在关闭入口前拒绝。每次派发沿用现有持久attempt；旧owner停止后同时检查manager、原资源清单及两个源卷身份。只有state.json变为stopped仍不足以通过，必须由受信宿主适配器确认原容器/网络缺席及原卷保留。超时或回包未知保留attempt，不重派、不自动恢复旧服务。组件CLI继续拒绝，宿主适配器尚未接齐。

正式本地入口：`python -B ops/launch-release-20261112/test_maintenance_flow.py --local`。四场已通过：正常串联、遗漏其他域时前置拒绝、停止已派发但回应丢失、资源停止证据不足。真实WSL服务管理器、root flock和父/子日志在同一链中运行；原owner、资源登记、入口及其他域来源认证均为合成夹具，没有启动生产六服务或数据库。结果见[本地证据](maintenance-flow-validation.json)。该结果不等于C执行包完成或D全链演练完成。

服务器执行继续遵守[经验教训与规则](../../docs/handoff/经验教训与规则.md)R3；本模块不直接操作服务器。
