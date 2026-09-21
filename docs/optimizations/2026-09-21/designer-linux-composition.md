# 0138 真实 Linux 双库备份与迁移组合

主线里程碑 1 的数据库维护段已完成一次实际组合演练：同一 Linux Python 进程持有真实 Progress/flock，经统一流程固定停写意图和期限、关闭入口文件，再执行双库导出、加密、隔离恢复、计划固定、容器迁移和数据库回读。后续已加入同库上的真实 App/Agent 启动和启动失败清理；生产 systemd 切换与宿主恢复仍未完成，不是线上升级完成。

源码基线 `cf9517843`，检查点 `checkpoint/designer-linux-composition-before-20260921`。`maintenance-flow.py` 新增 `prepare_with_engine`，直接装配 BackupEngine 与 BackupEvidence；调用者不再自行填充备份成功证明。已核验加载器仍负责源库隔离和主机密钥提供者。

实际参与本次组合的实现：

- 两个独立 PostgreSQL 临时容器，无外网和发布端口，业务库真实初始化为 0123；回环连接使用 SCRAM 密码校验。
- 原始 Linux Snapshot/select 管道、pg_dump 导出、AES-GCM 加密、全新隔离数据库 pg_restore、源/恢复/源复查指纹一致，备份和证明文件使用真实 Linux 权限与 fsync。
- 同一份真实 Progress 的独占锁、原子日志更新；真实入口文件关闭算法及不可刷新的维护窗口。
- 固定备份摘要的最终计划、持久化容器绑定、原始 Linux Docker attach 和双向管道、私有密码前置帧、实际 Node 协调器、事务迁移与只读回读。没有使用 Windows 管道替身。

顺序演练覆盖四个数据库执行结果，均通过：

1. 在真实事务完成工作、提交之前抛错：事务回滚，回读 source，保留 migration-intent。
2. 随后真实提交、故意丢弃提交回复：回读 target，账本 127 条，仍保留 migration-intent。
3. 重读原备份、计划及日志，正常入口恢复：补齐 migration-complete，Progress revision 从 9 增至 10。
4. 完成后再次执行正常入口：账本原始 JSON（含时间字段）完全一致，Progress 不再增加。

整个演练只派发一次停止命令，原双库备份完成记录字节不变，未因失败重建备份，入口始终关闭。测试清理自己创建的迁移容器、两个源库容器和隔离恢复容器。

## 明确的测试替身与剩余边界

systemd 服务动作、运行时状态、业务授权和源库绑定来自受控夹具；源库确实独立运行，但未使用完整生产 RuntimeBinding/DatabaseContainment 装配。主机密钥封装使用随机测试密钥的 AES-GCM，未在此组合中调用真实 systemd-creds 或读取宿主凭据。没有证明生产服务真正停止，也未完成生产服务镜像选择、systemd 启动失败及恢复，更不代表主机重启后的完整自动恢复。以下 App 进程级验收不能替代这些宿主验收。

## 迁移后真实 App 启动和失败清理

基线 `e154c0936`，检查点 `checkpoint/designer-post-migration-start-before-20260921`。在原组合末尾复用同一个已经升级至 0138 的数据库，运行固定新镜像中的 `startAgentAppExperience`、真实 Agent host 和 App HTTP 服务。探针新增明确的 post-maintenance-0138 模式，仅接受固定合成数据库 URL，并先核验完整目标账本；该模式不再初始化或补迁移数据库。

- 固定旧镜像 `sha256:7a8117250553f56a24ece39aa3cfb72f1303a72f2317392cffa7173681947e3e` 内的 0123 schema gate 对同库返回不兼容。这是旧镜像检查器的证据，不是已经实现生产回退调度的声明。
- 注入 App 运行时加载失败时，真实 Agent host 已先启动；组合入口抛出预期错误后，host 状态为 stopped，实际请求其原监听端口得到 ECONNREFUSED，确认监听已关闭。
- 再次正常启动成功。独立合成签名服务停止/恢复时，实际就绪 HTTP 顺序为 200 → 503 → 200；故障期间支付意图请求返回 503。使用合成密钥和上游替身，无真实支付、审核或外部 AI 调用。
- App 演练前后迁移账本原始字节不变，维护入口仍关闭。启动测试容器先创建并登记 ID，包含异常情况在内均由测试清理。

首次连接发现夹具辅助脚本缺失及非 root 签名进程无法写 root 所有的 /run。修正只读辅助脚本挂载，并将测试 socket 的 tmpfs 设为 1000:1000、0700；服务保持非 root、只读根目录及 cap-drop ALL。最终语法、ESLint 与统一 Linux runner 检查通过。未更改生产服务代码、业务镜像或线上状态。

## 复现

后续扩展（基线 `4afb0e457`）：同一双库迁移演练在 migration-complete 后，将旧生效配置观察设为失效，使用 MaintenanceFlow.select_with_engine 两次重建选择前置检查。实际原加密备份/密钥认证/恢复证明、原不可变范围窗口、迁移日志及真实数据库回读全部参与；期限、计划、备份收据、Progress 版本及停止次数不变。最终整套演练通过（约 34 秒）。此步骤仅检查选择前置条件，未在此测试中替换 systemd 文件；部分文件替换恢复由独立选择器组合验证覆盖。

本地执行 `tests/ops/run_designer_linux_composition.ps1`。它校验准备好的 Linux Docker CLI 和三个 wheel 的摘要，再在一次性测试容器的临时目录离线加载依赖；不下载、不构建镜像、不修改业务依赖。需要已有 API/PG/Python 镜像及前次固定 deployment-common 夹具。

Linux CLI 来自本机 Docker Desktop 的 `resources/wsl/docker-wsl-cli.iso` 中 `usr/bin/docker`，提取至 `.tmp/designer-linux-tools`。测试依赖为 cryptography 50.0.1、cffi 2.1.1、pycparser 3.0 的指定 Linux wheel，保存在同目录 wheels 下，精确摘要见 runner。临时目录允许共享库执行，仅用于测试；业务迁移容器保持原只读/降权/无 capabilities 配置。Docker socket 仅供本机演练调用已有 Docker 引擎。

环境准备中修正了缺少加密依赖、Python 导入缓存、临时目录共享库加载权限、Docker Desktop 的 Windows 挂载路径和夹具同名字段覆盖；未放宽生产校验。最终可重复 runner 验证通过。

未访问线上服务器、未使用真实业务凭据、未迁移线上数据库、未构建业务镜像或手机安装包。Git 回退只覆盖源码，不撤销数据库或服务状态。
