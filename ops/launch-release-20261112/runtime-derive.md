# 0149 runtime 派生

`runtime-derive.py` 从已封存的 creation/display 0148 runtime 派生完整文件树；不启动服务、不迁移数据库、不发布每日额度政策。`derive_runtime()` 可供发布装配器和本地 full-startup 夹具直接调用。

## 输入与输出

```python
files = derive_runtime(
    before_files, {"manifest": expected_manifest_sha256, "template": expected_template_sha256},
    source_commit=sealed_source_commit,
    api_image=verified_api_image_id,
    agent_image=verified_agent_image_id,
    ledger=api_exported_ledger,
)
```

- `before_files` 是完整的相对路径到 bytes 的字典；基线 manifest、template 和每个文件必须与独立固定的 pins 完全一致。
- `source_commit` 是 40 位固定提交，API/Agent 为实际构建取得的 `sha256:` 镜像 ID。函数仅校验格式与变更范围；镜像内容、版本和启动证明由调用者提供。
- `ledger` 是同一 API 源码 `server/candidates/ai-experience-release-migrations.ts` 导出的完整 137 项 `[{id, checksum}]`；同时验证原 136 项前缀和 0149 全账本，不能只提供最新一项。
- 返回 112 个文件：保留原 110 个成员，并新增 `operations/launch0149-ledger.json`、`operations/deletion-journal-control.mjs`。manifest 重算每个文件 pin，部署状态仍为未完成。

脚本 CLI 只接受当前本地基线 pins，输出必须是仓库 `.tmp/` 内尚不存在的目录：

```text
python -I -B ops/launch-release-20261112/runtime-derive.py --baseline .tmp/creation-display-release-20261111-v1/runtime --ledger <API导出的ledger.json> --source-commit <固定提交> --api-image <本地API镜像ID> --agent-image <本地Agent镜像ID> --out .tmp/<本轮独立输出>/runtime
```

CLI 结果分别列出 `localImages` 和 `serverImages: null`。本地镜像及派生成功不能作为服务器已构建或已部署的回执；服务器装配须使用独立确认的真实基线及服务器镜像。

## 实际更新范围

1. 新 runtime 根目录，实际挂载的 API 启动器 schema、资源绑定器 profile。
2. API 0149 host profile、deployment profile、release SHA、按服务端属性顺序编码的 contract；同步 contract 与启动器 pins。
3. API/Agent 镜像及两端显式 `AI_SERVICE_MODE=internal-test`；不将公众 AI 准入假设为已获批。
4. runtime template 与真实读取器内的 template pin；完整 0149 ledger。
5. API 强制启用独立注销日志的非秘密配置、持久日志挂载、只读 key credential 挂载，以及只供显式安装/核查的 journal helper。

现有支付、身份、数据库卷、网络、安全限制、edge 和后台静态文件保持原内容（仅关联 runtime 的路径重定位）。`webChanged=false` 是明确限制；新后台产物需要独立构建并作为下一装配步骤，不能把旧网页声称为新版本。历史 `operations/` 文件仅留作来源记录，不能拿其旧 schema 执行本轮迁移。

主控制器应继续执行关闭准入、等待任务闲置、备份恢复演练、停止旧服务、追加 0149、启动对应新镜像、校验账本与 API/Agent、发布并回读每日 30 次政策，最后恢复准入。迁移与额度政策由已有事务模块完成；本派生器不重复它们，也不提供自动回库。

## 独立注销日志接线

固定部署身份为 `34bcd68236c945dcaa6c181b1d505867`。普通运行只给 API 增加以下两个 bind；`create_host_path=false`，不存在时容器装配失败，不会自动创建一个空目录来放行：

| 用途 | 主机路径 | 容器路径 | 权限 |
| --- | --- | --- | --- |
| 持久注销日志 | `/var/lib/ido-account-deletion/34bcd68236c945dcaa6c181b1d505867/journal` | `/var/lib/ido-account-deletion/journal` | API UID 1000 所有，0700，读写 |
| 独立 key credential | `/etc/ido-account-deletion/34bcd68236c945dcaa6c181b1d505867/key` | `/run/ido-account-deletion/key` | UID 1000 所有，0400，单链接，只读 bind |

两者及各级父目录必须为规范绝对路径、无符号链接、不可被组/其他用户写入。只读 key 文件内容由独立凭据安装环节提供：随机 32 字节 key 的标准 Base64，恰 44 个 ASCII 字符、无换行。**本派生器和 helper 都不生成 key，不复制 key，不把 key 内容放进环境、发布文件或回执；也不能把 key 备份与数据库 dump/journal 放在同一未隔离包内。** `/etc` 的持久 credential 避免额外依赖尚未实现的 `/run` 重启物化服务；容器内仍以 `/run` 路径只读消费。

API 环境新增四项：

```text
ACCOUNT_DELETION_RECOVERY_REQUIRED=true
ACCOUNT_DELETION_JOURNAL_DIRECTORY=/var/lib/ido-account-deletion/journal
ACCOUNT_DELETION_JOURNAL_KEY_PATH=/run/ido-account-deletion/key
ACCOUNT_DELETION_JOURNAL_SCOPE=SHA256("ido-account-deletion-recovery-v1:" + 固定部署ID)
```

最后一项在派生器中计算为真实 64 位小写十六进制字符串，不把上述表达式写进运行环境。升级继续复用同一 scope/key/目录，不与其他部署或本地演练共用。既有 API readonly、UID、资源限额、数据库卷和网络保持原值；Agent 不获取 journal 或 key。

`operations/deletion-journal-control.mjs` 被 manifest 固定字节摘要。安装控制器应使用同一已验证 API 镜像，把它单独只读挂载，使用与运行时完全相同的四项环境和两个挂载，以 UID 1000、`--network=none`、`--read-only` 执行。只有两个显式入口：

- `node <helper挂载路径> --check`：通过真实 runtime loader 认证 key、目录和已有 coverage，并认证全量 journal/checkpoint；缺失或不匹配即拒绝。
- `node <helper挂载路径> --initialize-baseline`：仅在真实 loader 已完成其他校验、唯一失败是尚无 coverage 时，调用真实 journal 的显式初始化。非空无基准目录拒绝，旧基准只读返回，换 key/改 scope 不能重置。之后再次调用真实 runtime loader 并认证 checkpoint。

**正常 API 启动绝不调用初始化入口。** 现有启动器继承这四项配置；缺配置、缺 key、错误权限或缺覆盖基准均不能获得“恢复已启用”的状态。helper 无 Docker socket、不访问数据库、不发网络请求，也无法证明宿主停写，因此返回的 `writerQuiescenceVerified`、`baselineBackupVerified`、`deploymentReady` 始终为 false；该局部回执不能代替正式上线验收。

首次启用仍由发布主控依次完成：

1. 验证关闭准入、任务闲置，停止注销 worker 及所有业务/身份/定时清理写入方，保留现有备份。
2. 核验固定宿主目录、credential 权限及来源，显式建立 coverage；记录 coverage ID/scope/establishedAt。
3. 取得 coverage 建立**之后**的业务库和身份库基准备份，认证元数据绑定 coverage、快照开始时间及两个 dump 摘要。旧的启用前备份保留，但不能当作受新日志覆盖的可自动重放备份。
4. 独立保管并验证 key、最新 journal 和认证 checkpoint 的取回；然后启动强制日志的新 API，重新核查日志与恢复门禁，最后才开放准入。

不得因为缺日志/旧备份不兼容而新建空日志、重建基准或自动恢复旧库。异机 key 取回、独立 checkpoint 新鲜度和真实双库恢复仍是正式验收事项。本次仅完成本地接线，`hostProvisioningVerified=false`、`coverageVerified=false`、`baselineBackupVerified=false`；没有安装到线上。

## 本地验证

```text
python -I -B -m unittest discover -s ops/launch-release-20261112 -p test_runtime_derive.py -v
```

17 项 Python 回归使用真实封存基线与 API 账本；实际导入派生后的资源绑定器、host selector、准入契约检查及 runtime template 读取器。其中一项在现有缓存 Node Linux 镜像、无网络/只读根文件系统/UID 1000/私有 tmpfs 内运行 8 项真实 journal 回归：派生配置缺 key/缺项、禁止自动初始化、显式初始化幂等、scope 不匹配、非空旧目录、权限/编码错误、换 key 不得覆盖基准。key 仅为容器内随机合成数据，不读取宿主凭据，不创建数据库。测试镜像 ID 为显式合成值，仅用于纯派生，不是镜像构建或启动证明。

## 完整真实启动演练

```text
python -I -B ops/launch-release-20261112/rehearse-startup.py --images .tmp/<本轮镜像装配>/local-image-receipt.json --management-build .tmp/<本轮管理网页构建>
```

脚本直接读取已有 runtime 基线，采用回执中的实际缓存 API/Agent 镜像；不执行旧的多层装配控制器。它在本地 Docker Desktop 上创建本轮唯一标签的 internal 网络和 tmpfs PostgreSQL，使用已有 `planMigration0149/applyMigration0149` 把真实 0148 账本追加为 0149，再启动实际 API、Agent 和 edge。身份、对象存储及签名依赖均为隔离合成服务，HTTPS 探测连接合成容器内的 `127.0.0.1`；历史域名仅用于原合同的 Host/SNI 和网络内别名。禁止发布主机端口与外部网络。

结果保存在独立 `.tmp/ido-launch0149-<会话前缀>/startup-proof.json`，包括真实镜像、源回执摘要、runtime pins、迁移结果、HTTP 观察和清理记录；失败同样留证。成功时校验两端 internal 准入合同、0149 health/managed host、原有路由和私图权限/缓存，确认未产生模型调用或生成任务。失败后的清理路径只删除本轮标签的容器、网络、卷和夹具镜像标签；不删除源镜像或线上任何资源。

完整启动通过只证明这对本地镜像及派生 runtime 的启动与路由兼容。它未发布每日 30 次政策、未执行客户端真机验收，也不是服务器部署完成凭证。源码或镜像换版后须对新回执重跑。
