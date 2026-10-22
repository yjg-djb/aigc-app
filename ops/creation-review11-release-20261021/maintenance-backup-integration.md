# R11 双库加密备份与隔离还原接口

这段代码执行实际 PostgreSQL 备份和还原，不是合成的成功适配器。它只处理已经由本次维护容器接管的业务库、登录库；停止旧系统、取得维护权、把数据库卷交还旧系统，仍由主控制器负责。

`maintenance-encrypted-backup.py` 的公开入口为：

```python
context = BackupContext(
    execution_id, scope_sha256, lease_id, window_id, request_nonce, deadline_ns,
)
worker = MaintenanceBackup(
    boundary=boundary, owned=verified_owned, context=context,
    expected_identities={
        'app-db': {'systemIdentifier': app_system_id, 'databaseOid': app_oid},
        'identity-db': {'systemIdentifier': identity_system_id, 'databaseOid': identity_oid},
    },
    folder=private_backup_directory,
    guard=controller_guard,
    claim=durable_action_log.claim,
    record=durable_action_log.record,
)
receipt = worker.run()
```

`VerifiedOwned` 必须来自同一个 `DatabaseBoundary`，且生命周期是 `running`。模块固定 producer 对象、两个绑定及其签名、runtime 模板和启动脚本 SHA、execution、scope、lease、window、nonce。每次外部命令、SQL、文件验证前后重新检查 guard 和整个双库 containment，持有的来源发生变化即拒绝。`guard(context)` 必须实际证明原写入进程已停止、durable lease 仍有效且窗口未过期，严格返回 `True`；本模块不建立停写屏障。

**停写前必须完成依赖检查。** 主控制器先导入此模块（实际导入 `cryptography`），在同一个准备使用的 Python 环境中调用 `preflight_backup_dependencies(guard)`。它运行 AES-256-GCM 的 NIST 已知答案向量，并实际调用 `systemd-creds` host key 加密/解密随机测试密钥；正式主机必须得到 `hostKeySealerUsed=True`。该检查不读取数据库、也不创建备份归档，但 systemd 工具会访问自己的主机密钥存储。模块字节和 Python 依赖环境在停写后仍须保持不变；停写后不安装缺失依赖。默认 Linux 传输还要求进程 `RLIMIT_CORE=(0,0)`。

业务库历史固定身份是 system identifier `7683155203019587622`、database OID `16384`。登录库身份必须由主控制器在同一个旧进度锁内，停止前，从已验证旧 runtime 的固定 container/image/volume 通过只读 `IDENTITY_SQL` 读取并持久绑定本次计划；接管后逐项相等。不能拿维护容器的首次读数当作可信身份。`IDENTITY_SQL` 是固定 SQL，调用方要在 read-only repeatable-read transaction 中执行，并设置 `row_security=off`。

默认 `LinuxIO` 只接受 Linux、root、`ido-staging-app-01` 和已关闭 core dump 的进程，Docker 端点固定本机 `/var/run/docker.sock`，环境变量固定。`HostKeySealer` 使用实际 `systemd-creds --with-key=host`。备份目录必须提前由控制器创建并验证为 root 所有的 `0700` 目录；`PrivateStore` 以目录 FD、`O_NOFOLLOW`、`O_EXCL` 写 `0400` 新文件，逐文件及目录 fsync，拒绝重写、软链接、硬链接和读前后身份变化。所用目录 handle 由调用方最终 `worker.store.close()` 关闭，不能因为失败而更换目录重新运行。

执行顺序有 12 个单次动作，始终只有一个未完成 claim：

1. `backup-session`：生成随机 AES 密钥，host-seal 后持久保存并回读恢复验证。
2. `backup-app-db`：在同一个 exported read-only snapshot 中取完整指纹及 custom dump，加密并持久回读验证。
3. `restore-app-db-create`、`restore-app-db-start`、`restore-app-db-apply`、`restore-app-db-remove`。
4. `backup-identity-db`，及对应的四个 `restore-identity-db-*` 动作。
5. 两个还原容器移除后，重新读取两套源库指纹，最后执行 `backup-complete`。

动作 claim 的 `scopeSha256` 包含本次 context、完整来源摘要、数据库身份摘要和当前动作公开参数；只有返回 `freshDispatchClaim=True` 才派发。后续 record 使用公开结果摘要。任何 claim/命令/写文件/record 的结果不明、中断或异常，都返回固定拒绝码，不自动重试、不自动接受同名旧容器、不执行旧系统重启。失败后可能留下本次加密文件或已经明确创建的临时容器；主控制器要转入已有恢复分支检查 `worker.restore_ids` 和 action log。本模块不在 `finally` 中盲目删除结果不明的对象。

指纹覆盖所有非 `pg_*`、非 `information_schema` 的普通表/分区表行计数与哈希，以及 schema-only dump（保留对象所有者、权限、注释、函数、类型、视图等），序列状态、大对象和数据库编码/排序设置。源备份前、隔离还原后、清理后源库三者必须相等；两个还原流程全部结束后，再核对两个源库各一次。`pg_dump` 与源行哈希共用 exported snapshot。源和还原会话固定 UTC、DateStyle、bytea 输出等设置，避免显示格式差异影响行摘要。序列本身不是 MVCC 数据，所以真实停写仍是前提。外部表不在普通 pg_dump 数据恢复覆盖范围内，遇到便拒绝，并不伪称备份了外部数据。

两套数据库顺序备份，依靠同一个真实停写窗口取得稳定整体；不是跨数据库原子快照。128 MiB 数据库/归档上限、16 MiB schema 文本上限、2 MiB 查询输出上限都在读取过程中执行，临时还原数据库限制为 768 MiB 内存、128 个进程。还原只能创建新的固定名字/labels、相同固定镜像的容器，root filesystem 只读，`network=none`，无端口、无宿主路径/卷，数据库数据和 socket 均在限额 tmpfs。每次都核对确切容器 ID、隔离配置、无加入其网络空间的其他容器；只使用 `pg_restore --single-transaction --exit-on-error`。源库没有 SQL 写操作，也没有 install、prune 或生产 restore 路径。

Docker 的 `inspect.Mounts` 可能完全不列出 `--tmpfs`。因此启动前严格核对 `HostConfig.Tmpfs` 及无额外挂载配置，运行后另在已认证的恢复容器内只读 `readlink -f` 和 `/proc/self/mountinfo`，确认三个固定目录实际均为限额 tmpfs，带 `rw,nosuid,nodev`。只接受 socket 路径 `/var/run/postgresql` 与镜像内的 `/run/postgresql` 等价关系；不因字段省略跳过运行态隔离检查。

明文归档只在有上限的管道和 Python 内存中，加密文件之外只落公开摘要/回执。Python immutable bytes 可能有内存副本，不能承诺清零所有副本；主控制器仍要落实 core dump/swap 的主机策略。错误正文和 PostgreSQL stderr 不输出。回执里的 `rolloutReady`、`sourceVolumesReturned`、`writerBarrierEstablishedByThisModule` 始终是 `False`。单独磁盘回执不是控制器完成证据，必须同时验证完整 action journal、当前窗口和后续交还结果。

本实现复用设计来源是 `ops/creation-review10-release-20261020/database.py` 的 `backup(host, upgrade=False)` 和 `ops/management/backup-rehearsal.py` 的 snapshot、AES-GCM、私有文件与隔离恢复原语，没有调用旧版 install/prune 或旧自动恢复逻辑。

本地验证分两层：`test_maintenance_encrypted_backup.py` 用故障注入测试 orchestration；`run_local_postgres_backup.py` 是交给主代理审核后执行的真实 Docker Desktop/PostgreSQL 试验，创建全新的合成数据卷。它会明确标记本地替代项：Windows encrypted store、test key sealer、fixture lease/有限源容器元数据检查，不能把它当作服务器的 systemd-creds、POSIX 权限或真实停写/完整 containment 已完成证据。

当前验证结果：16 项单元测试方法通过；真实本地双库试验通过，共执行 1,068 条 Docker 命令，验证错误数据库身份提前拒绝、两套 custom dump、AES-GCM 落盘回读、隔离还原、完整非系统 schema/行/序列/大对象指纹一致，以及清理后再次核对双源库。全部新建容器、卷和临时归档已清理，没有拉取镜像、连接服务器或访问业务数据。报告分别是 `maintenance-backup-failure-validation.json` 和 `local-postgres-backup-validation.json`；后者明确保留 `hostSystemdCredsTested=false`、`productionContainmentIntegrated=false`、`posixFilePermissionsTested=false`。
