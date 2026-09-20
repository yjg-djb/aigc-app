# 单次审核执行器的 Linux 进程故障演练

本轮在本地 Docker 完成 6 个隔离场景。使用已有 Python 镜像 `sha256:782412e85d0f0984994c290652577d4018aff08145c85b262bb63dc0c7522254`，没有拉取镜像。容器 network=none、根文件系统只读、cap-drop=ALL、no-new-privileges，仅 /work 为 32 MiB 临时内存盘，没有主机目录、Docker socket 或凭据挂载。所有带本轮标记的临时容器已按 ID、名称、标签和挂载归属核对后删除，结束时再次列举为空。

脚本：[rehearse-session-review-linux.py](../../../scripts/rehearse-session-review-linux.py)。输出：[演练证据](./session-review-linux-evidence.json)。

## 实际执行边界

使用当前 renew-session-review.py 的真实控制流程，以及从已验真当前交付取出的 deployment-common.py 文件读写、fsync、Progress 和 flock 实现。辅助文件 SHA256 固定为 `4aebcbbdb1115a3f9cce3cc706c9dfe484897dd4ccfb644f833d9a5e9adb64d6`。每个调用运行在独立 Python 子进程，真实 UID=0、Linux 权限、只读意图文件、内核文件锁、进程终止和磁盘 API；测试宿主名、部署路径/日志基线、运行状态、数据库和供应商由隔离夹具替代。

合成供应商用 O_EXCL 创建派发标记，任何第二次派发都会失败；合成接受结果先写入文件并 fsync，再模拟回执丢失。没有真正的 PostgreSQL 事务或外部 HTTP。真实 fsync 在 tmpfs 上执行，只验证调用顺序与进程崩溃后的可见性，不证明掉电、宿主机重启或物理磁盘耐久性。

| 场景 | 已验证结果 |
| --- | --- |
| 正常完成后核对与重复执行 | 核对保留同一回执，重复 renew 被明确拒绝，无第二次派发 |
| 写入意图后 SIGKILL | 新进程读到原意图，拒绝重发，未进入凭据读取阶段 |
| 合成接受结果落盘后 SIGKILL | 新进程可补写回执，不再派发 |
| 两个进程竞争 | 第一进程持锁时，第二进程因真实 flock 的 BlockingIOError 被拒绝 |
| 持锁文件被替换 | inode 检查明确拒绝，未读取凭据或派发 |
| 意图文件为符号链接 | 真实 O_NOFOLLOW 读取拒绝，未读取凭据或派发 |

失败场景同时核对退出码和预期错误类型/固定错误码，避免把其他异常误当作门禁通过。子进程有时间上限，并发测试失败时也会终止测试子进程。

## 重现所需输入

在相同隔离容器的 /work/src 放入以下五个公开文件：已验真的 deployment-common.py、当前 renew-session-review.py 和 .mjs、由本地 managementAppRuntimeMigrations 导出的 expected-management-ledger.json，以及演练脚本。运行 `python -I -B /work/src/rehearse-session-review-linux.py`。必须使用新的空 /work；脚本不覆盖先前场景，遇到已有 cases 目录即拒绝。真实服务器不得运行此演练脚本。

第一次容器准备尝试中 docker cp 被只读根文件系统拒绝，容器已清理；后续保持原隔离限制，通过 stdin 将这五份文件写入 /work 内存盘。没有因此改成可写根目录或添加主机挂载。

## 未完成的范围

尚未验证真实审核服务、PostgreSQL 回执、现有临时审核容器的故障清理、完整上游控制链在实际执行器加载时的行为、systemd 服务切换及失败恢复，也没有生产停服或登录 30/90 天更新。下一步为启动绑定切换与恢复执行器准备及其隔离演练；本结果不提供线上维护授权。
