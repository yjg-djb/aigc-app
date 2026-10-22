# R11 POSIX 持久租约、停止意图与单次 claim

本组件已经执行真实 Linux 文件操作和跨进程测试，不是内存状态机替身。它仍然只是主机适配层的一部分：不连接服务器、不关入口、不停止服务、不接管数据库、不备份、不回滚，也没有服务器执行入口。

## 接口

```python
from posix_release_journal import Binding, ReleaseJournal

binding = Binding(
    deployment_id=verified_deployment_id,
    execution_id=verified_execution_id,
    lease_id=verified_lease_id,
    window_id=verified_window_id,
    stop_claim_id=verified_stop_claim_id,
    plan_sha256=verified_plan_sha256,
)

with ReleaseJournal(fixed_deployment_journal_root, binding, owner_uid=0) as journal:
    journal.read_state()                   # 只检查；从不授权重放
    journal.persist_intent()               # O_EXCL + 文件/目录 fsync
    claim = journal.consume_stop_claim()   # 此次成功调用才返回 freshDispatchClaim
    # 主机适配器在仍持有两把锁时消费该 claim，并实施一次经审查的停止动作。
    journal.append_event("entry-closed", verified_evidence_sha256)
```

构造函数即取得非阻塞 `flock` 并保持至 `close()`，无独立加锁后忘记持锁的窗口。同进程独立打开、另一进程打开都会互斥。fork 子进程不能使用继承 handle；close 只关 fd，不显式 `LOCK_UN`，避免子进程解除父进程共享的锁。

真实适配器必须**同时持有原部署 `C.Progress` 全部署锁**，并固定同一个 R11 deployment journal root。调用方不能用新的随机 root、执行目录或 claim 名称绕过已存在的执行状态。原部署锁与 R11 锁的固定获取顺序、启动前来源认证和固定 root 的预置仍是上层适配器职责。本组件不自动建立或接受新的发布基线。

## 文件和绑定

- root 必须预置，owner 与 `owner_uid` 一致、权限精确 0700。所有祖先必须 owner 为 root/指定 owner，且不可 group/world 写；`/tmp` 这样的可写祖先不会被接受。
- 每级目录都以目录 fd、`O_NOFOLLOW` 和 `openat` 风格访问；每次动作核对祖先和最终目录的路径对应 inode、权限、owner。检测父目录替换后拒绝继续写。
- 固定文件名仅为 `owner.lock`、`intent.json`、`stop-claim.json` 和连续 `event-000001.json` 等事件文件。任意额外文件拒绝；调用者不能指定记录文件名。
- `owner.lock` 为 0600、空普通单链接文件。记录为 0400、普通单链接文件；符号链接、硬链接、错误权限和读取期间变化均拒绝。
- 每份记录绑定 deployment/execution/lease/window/claim/plan，以及 root 路径和目录身份摘要。前一份记录摘要形成顺序链；它用于检测替换和错序，不声称能对抗已掌控 root 的恶意管理员。
- 记录只使用 `O_CREAT|O_EXCL` 写入，从不 replace、覆盖或删除。写入后必须 `fsync(file)`、`fsync(directory)` 并重新验证，才返回确认。

## 崩溃与恢复边界

`consume_stop_claim()` 返回的 `freshDispatchClaim=true` 仅属于此次成功调用。停止动作必须由上层在同一持锁窗口中消费；本模块没有任何停止服务的隐藏副作用。

若文件已经创建而写入、fsync 或返回过程被中断，当前 handle 被标记不可用，错误码为 `CLAIM_OUTCOME_UNKNOWN`，保留文件。重新打开后，即使 execution、owner、plan 完全相同，也不能再次 consume。现存 claim 的 `read_state()` 始终给 `claimDispatchAuthorized=false`。

重开 handle 只允许检查已有状态，不能追加执行事件；这可避免“崩溃后继续”隐含重放。真实恢复流程必须单独审查、重新获取全部状态证据，而不是删除 claim 或让原操作自动重试。本模块没有恢复或重开服务 API。

事件只接受固定名称和 64 位证据摘要，不能传原始用户数据或异常正文。正常顺序为入口关闭、维护停止、旧 runtime 停止、writer 停止、数据库接管、新鲜扫描、加密备份、隔离恢复验证、恢复环境清理、数据库卷归还和阶段完成；`recovery-required` 为提前终止事件。

## 已验证与未验证

本地固定镜像 `sha256:6ab976fc578362a3ef82eb2001dfc734687986f9ba58c180b35860b01cfa2b7c`，Python 3.12.14；容器禁网、只读根文件系统、仅 `/var/lib` 临时内存目录可写，无镜像拉取。14 个测试方法通过，包括真实多进程锁冲突、fork handle、写完未 fsync 即进程退出、写一半即退出、fsync 异常/中断、父目录和锁替换、权限及链接攻击、同绑定重放和双 fsync 顺序。

测试证明系统调用与受测故障路径行为，不是断电或硬件持久性验证。目录/文件安全仍建立在可信主机管理员和可靠本地 POSIX 文件系统上；不承诺 NFS 等远程文件系统语义。固定镜像运行结果及精确文件摘要见 `local-posix-journal-linux-validation.json`。

`productionHostAdapterComplete=false`、`rolloutReady=false`。此组件不能单独把已完成的线上只读扫描升级为真实停写/备份证明。
