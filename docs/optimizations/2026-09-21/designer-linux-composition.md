# 0138 真实 Linux 双库备份与迁移组合

主线里程碑 1 的数据库维护段已完成一次实际组合演练：同一 Linux Python 进程持有真实 Progress/flock，经统一流程固定停写意图和期限、关闭入口文件，再执行双库导出、加密、隔离恢复、计划固定、容器迁移和数据库回读。尚未完成真实服务控制及升级后服务启动/失败恢复，不是线上升级完成。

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

systemd 服务动作、运行时状态、业务授权和源库绑定来自受控夹具；源库确实独立运行，但未使用完整生产 RuntimeBinding/DatabaseContainment 装配。主机密钥封装使用随机测试密钥的 AES-GCM，未在此组合中调用真实 systemd-creds 或读取宿主凭据。没有证明生产服务真正停止，也未测试升级后镜像选择、服务启动失败及恢复，更不代表主机重启后的完整自动恢复。下一验收目标集中在这些缺口，不能再把数据库段通过等同于整套 App 跑通。

## 复现

本地执行 `tests/ops/run_designer_linux_composition.ps1`。它校验准备好的 Linux Docker CLI 和三个 wheel 的摘要，再在一次性测试容器的临时目录离线加载依赖；不下载、不构建镜像、不修改业务依赖。需要已有 API/PG/Python 镜像及前次固定 deployment-common 夹具。

Linux CLI 来自本机 Docker Desktop 的 `resources/wsl/docker-wsl-cli.iso` 中 `usr/bin/docker`，提取至 `.tmp/designer-linux-tools`。测试依赖为 cryptography 50.0.1、cffi 2.1.1、pycparser 3.0 的指定 Linux wheel，保存在同目录 wheels 下，精确摘要见 runner。临时目录允许共享库执行，仅用于测试；业务迁移容器保持原只读/降权/无 capabilities 配置。Docker socket 仅供本机演练调用已有 Docker 引擎。

环境准备中修正了缺少加密依赖、Python 导入缓存、临时目录共享库加载权限、Docker Desktop 的 Windows 挂载路径和夹具同名字段覆盖；未放宽生产校验。最终可重复 runner 验证通过。

未访问线上服务器、未使用真实业务凭据、未迁移线上数据库、未构建业务镜像或手机安装包。Git 回退只覆盖源码，不撤销数据库或服务状态。
