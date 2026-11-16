# 固定宿主注销日志凭据首次安装模块

`host-journal-provision.py` 只准备新的持久目录和随机凭据。它不是正式发布入口，当前仅在本地合成 Linux 文件系统中验证；不提供服务器执行命令。宿主状态认证、发布锁、停写、coverage、双库备份和离机取回由后续主控制器负责。

## 固定边界

- 唯一显式动作是 `provision`。必须是 Linux、UID/GID 0，hostname 首段为 `ido-staging-app-01`；无路径、key、覆盖、修复或恢复参数。
- 部署 ID：`34bcd68236c945dcaa6c181b1d505867`。
- scope：`c4501120712ecb9a784fbcf6475e844f0bdec4ef65ce777113ce73cdb99d45bf`，即 `SHA256("ido-account-deletion-recovery-v1:" + 部署ID)`。这是非秘密身份摘要，不是 key 摘要。
- journal：`/var/lib/ido-account-deletion/34bcd68236c945dcaa6c181b1d505867/journal`，UID/GID 1000、0700，创建后仍为空。
- key：`/etc/ido-account-deletion/34bcd68236c945dcaa6c181b1d505867/key`，UID/GID 1000、0400、普通文件、单链接。内容为 `os.urandom(32)` 的标准 Base64，恰 44 个 ASCII 字节，无换行。
- 两个部署专用父目录任意一个已存在即拒绝，即使其中没有 key、看起来完整或权限正确。只允许复用 root 所有、无组/其他用户写权限、无符号链接的顶层 `ido-account-deletion` 目录及系统祖先；不会调整其权限或内容。

此处 hostname 检查是固定目标范围检查，不能代替 `host-baseline.py` 的既有部署认证，也不证明源/目标服务器是正确的实际生产资产。

## 创建与失败处理

安装前完成两边的只读检查，再创建任何对象。全过程持有逐级 `O_DIRECTORY|O_NOFOLLOW` 目录 FD，复核路径与 FD 的设备、inode、类型、所有者、组和模式。创建目标始终相对已持有的 FD；不解析环境变量，不读取宿主部署代码，不执行子进程，不访问数据库、Docker、网络或服务管理器。

新建顶层及部署专用父目录为 root:root/0700。先独占创建 key 一侧的部署目录作为首次安装占位，接着创建另一侧部署目录和空 journal。key 通过 `O_CREAT|O_EXCL|O_NOFOLLOW` 的只写 FD 创建，写入短写循环完成后设定最终模式/UID/GID，并对文件及父目录 fsync。仅对新建对象设置所有者/模式；不打开既有 key。key 编码往返校验只在内存中进行；磁盘文件通过同一个写 FD 的 fstat 和路径 inode 复核检查长度/权限/链接，不读取 key 内容。

进程关闭 core dump 并设置不可 dump；生成 key 的可变缓冲区在 finally 中清零。Python/加密库内部可能存在短暂不可变副本，这不是抵御特权宿主内存读取、内核或 swap 取证的保证。

- 任意错误均只输出固定 JSON 状态/错误码，无底层异常文本、堆栈、key 或 key hash。
- 本次已经创建对象后失败，统一返回 `PARTIAL_PROVISION_REQUIRES_READONLY_REVIEW`，退出 1；不删除任何目录/key、不自动重试、不重新生成 key。
- 一旦部署专用目录创建，后续再次执行由“已存在部署目录”检查强制拒绝，须先进行独立只读核查；本模块没有清理/修复入口。
- 若恰在顶层目录创建后、部署专用目录创建前崩溃，磁盘可能只留下安全顶层目录。再次调用无法仅凭该目录区分来源，因此操作流程仍禁止直接重试，先核查。SIGKILL/断电也可能没有 JSON 回执；缺回执应按状态未知处理。
- 两条目标位于不同文件系统时没有原子提交保证。部分状态保留是刻意的失败边界，不能把错误后的目录自动收编为“安装完成”。

成功退出 0 只报告固定身份/路径及新建对象元数据，状态为 `host-journal-provisioned-not-enabled`。`credentialReadBack`、`coverageInitialized`、`writerQuiescenceVerified`、`baselineBackupVerified`、`offHostKeyRecoveryTested`、`deploymentReady` 均为 false。未提供任何密钥备份输出或外部取回接口。

## 与发布步骤的关系

当前旧服务不使用这两个新路径，因此经认证的独立准备环节可先安装目录/key，而不停止现有服务；必须保持 journal 为空且不启动强制日志的新 API。正式控制器仍须在全部写入者停写后显式初始化 coverage，再生成与该 coverage、快照开始时间及两个 dump 摘要绑定的双库基准备份，验证独立保管的 key/最新日志/认证 checkpoint 能在隔离目标取回，最后才考虑开放服务。

每日备份的 `systemd-creds --with-key=host` 密封/同机解密，不构成 journal key 或备份解密依赖的离机取回证明。不能把目录创建成功、key 元数据或同盘 checkpoint 当作这些门禁已完成。本模块自身仍不提供保管渠道。用户后续已选择Windows加密目录；2026-11-16新增[第24段配套接线](../../deliverables/takeover-0149-20261114-v1/24-注销日志与完整恢复门禁/24-结果与接续.md)，负责受保护初始化、DPAPI接收及同一备份的日志恢复证明。它尚待接入最终v2入口，不代表服务器已安装或整包演练通过。

## 本地 Linux 验证

从本目录运行 `python -B test_host_journal_provision.py`，测试器使用已知绝对路径的 Docker.exe，移除继承的 `DOCKER_*` 环境覆盖，并先只读验证 `desktop-linux` context 的端点恰为 `npipe:////./pipe/dockerDesktopLinuxEngine`；通过后才使用已缓存 `python:3.12-slim` 的实际 image ID，`--pull=never`。容器断网、只读根、no-new-privileges；只挂载这两个源码文件为只读，以专用 tmpfs 承载 `/etc`、`/var`、`/tmp` 合成目录。丢弃所有 capabilities 后，仅为真实 UID/GID 创建添加 CHOWN，为测试夹具读取 UID1000/0400 的合成 key 添加 DAC_OVERRIDE。测试不挂载仓库环境文件、宿主密钥、Docker socket 或生产数据。

测试使用真实 Linux 文件、所有者、权限、软/硬链接和进程；错误分支另有明确的系统调用故障注入。覆盖：真实 CLI 成功/重复拒绝，两个并发 CLI 恰一个成功，非 root CLI 拒绝，固定目标/参数/进程保护，祖先及部署目录异常，全程禁止 key 回读与越界修改，短写及写入/权限/fsync 失败，目录和 key inode 置换，已有 key 并发冲突，journal 被填充，错误文本包含合成 key 时脱敏，以及部分状态保留和后续重试拒绝。测试读取合成 key 只用于验证，模块本身不读取。

本地通过不代表宿主安装、coverage、数据库备份、异机恢复或正式发布通过。现有真实宿主 journal/key 缺失事实不因本文件出现而改变。
