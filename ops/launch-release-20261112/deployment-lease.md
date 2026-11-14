# 原部署锁的只读持有组件

`deployment_lease.py` 提供原有 root 部署锁的既有文件打开、独占持有和反复核对。它与原业务 owner.lock 是两把不同职责的锁。此组件不会停服务、关入口、暂停定时任务、读凭据、改 Progress 或访问数据库，也不能单独启动维护。

`acquire_verified` 只接受已认证原 common 的固定 deployment ID、原私有目录和 target 检查；两个受信回调分别认证源码和完整 Progress 历史。当前 Progress 的原文摘要只用于约束快照，不能由用户回传 JSON 的 `true`、同名字段或任意哈希替代认证。历史 Progress 的 manifest 是原部署租约身份，不是当前发布目录的 manifest。

路径逐级通过目录句柄打开，不跟随 symlink。祖先 root 属主且不可被组/其他用户写入，私有目录 0700；已有 lock 和 Progress 必须是 root 的单链接普通文件、0600。不创建任何缺失文件，保留原 Progress 的 4 MiB 上限。加锁后读取完整原文、检查固定身份及 opened 阶段，拒绝重复 JSON 键，再交给受信历史认证器。

同一进程持有锁至 close；每次 assert 检查祖先与名称/inode、权限、完整快照及源码有效性，失败使该实例永久不可继续使用。不会在 assert 中重新 flock，把意外释放后重获误称持续持有。调用方不得访问/关闭/解锁内部 fd，也不得把它传给子进程。CLOEXEC 防普通 exec 继承；fork 子进程不能使用父租约，关闭其继承 fd 时不会主动 LOCK_UN 影响父进程。

当前组件仅覆盖不改变 Progress 的阶段。未来 durable intent/complete 写入需另外审核迁移协议，不能通过修改 `raw` 或重新构造基线绕过。controller、关联 timer/service 的持久抑制、排空及 PG 会话核对仍未完成；`writersQuiescent=false`、`deploymentReady=false`。独立 CLI 固定拒绝 `DEPLOYMENT_LEASE_CONTROLLER_NOT_IMPLEMENTED`。

本地测试用 WSL root 和随机 `/run/ido-lease-test-<UUID>`，只操作该测试目录。真实 Linux 路径、权限、跨进程锁与 fork 语义实测；Progress 内容和来源认证器是明确合成夹具。没有把两次文件快照核对冒充持续抗 root 篡改或整套部署互斥证明。

正式复跑：在 Linux root 环境执行同目录 `python3 -B test_deployment_lease.py`。脚本只删除自己创建且核对 device/inode 的测试根目录，不操作正式服务或卷。Windows 原生环境不作为 POSIX 锁证明。

治理依据：[经验教训与规则](../../docs/handoff/经验教训与规则.md)。R3 要求服务器命令由用户执行；本组件无服务器执行命令。
