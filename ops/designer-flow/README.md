# 设计师流程服务端源码交付

此工具只封装已提交源码。它不会构建手机安装包、调用付费模型、连接线上数据库或切换服务。

在仓库执行 `python -B ops/designer-flow/prepare.py <完整40位源码commit>`。
工具从 Git 对象读取源码，忽略未提交修改；交付文件和 SHA-256 输出至 `.tmp/designer-flow-<commit前12位>/`。
必须先提交本目录全部工具以及本轮服务端、引擎修改。依赖变更、源码删除、符号链接会拒绝封装。

覆盖范围为基线 `92cd2b7570a51aa94f159b7dd4b80f335a79a3b0` 之后的 `server/**` 与 `ido-ai-engine/backend/app/**`。
这是指定旧镜像上的源码覆盖包，不代表旧镜像未覆盖文件全部等同新 commit。
API 基础镜像固定为 `sha256:5be3b16df7fda40fab4f9d509ed55b662b88b150aaba006c8085423ebf6e178d`；
引擎基础镜像固定为 `sha256:d2f60407a1b786122a247ca1a86f9ec1d9c72812de7c11bb584aa48a1c4e2c0c`。
历史 `ai-operations-source.json`、引擎 `display-repair-source.json` 保留，离线检查合并历史清单后验证完整源码集合和逐文件摘要。

另外只提取指定文件 `ops/mobile-candidate/edge-response.ts`，封装为独立 `edge-source-patch/`。
其中保留仓库基线源码、目标源码、统一差异文件 `edge-response.diff` 及各自 SHA-256。
此基线仅用于审查代码差异，不代表已观察到的线上网关源码。网关基础镜像与父源码均标记为 `not-yet-observed`；
后续必须取得实际父网关源码、核验差异后单独派生。该包不生成网关 Dockerfile、不构建网关镜像，也不自动应用差异。
须使用包含网关补丁的最新完整源码提交生成归档；若指定提交的网关源码与基线相同，封装会拒绝。

## 后续离线镜像检查（与 prepare 分开）

确认源码归档、delivery.json 摘要后，可分别运行：

```text
python -B source/offline-build.py api --delivery-sha256 <prepare输出的deliverySha256>
python -B source/offline-build.py agent --delivery-sha256 <同一摘要>
```

需要本地已有两个固定基础镜像。不联网拉镜像、不安装依赖；Docker build 与导入检查均禁用网络。
先逐文件校验交付内容，再构建，验证基础层与运行配置保持一致。构建结果写到 source 目录外的独立回执。
重复构建需要另行审核新的输出目录，已有回执和镜像别名不会被覆盖。
这里只生成服务端镜像，不更新任何运行中容器；当前变更尚未完成此步骤。

## 数据库扩展：独立、显式安装

只读核查与安装脚本为新 API 镜像内 `/app/schema-operation.mjs`。它仅使用运营人员配置的 `DATABASE_URL`，不读取或输出凭据文件。
先取得离线 API 校验输出的 `schemaChecksum`，确认数据库名称并准备独立的数据库恢复方案，再通过受控运维入口执行：

```text
node /app/schema-operation.mjs --operation check --database-name <实际库名> --expected-checksum <schemaChecksum>
node /app/schema-operation.mjs --operation install --apply --database-name <实际库名> --expected-checksum <schemaChecksum>
```

默认模式是只读 check。安装是单独命令，只新增 `designer_generation` 扩展；保留历史迁移账本，重复安装验证摘要，不重写旧迁移。
脚本不修改服务入口、额度、运行开关，不运行生成任务。校验不等于授权切换运行时。

## 运行时与恢复边界

尚未读取当前线上 runtime manifest 的可信摘要，因此交付清单明确记为 `not-yet-observed`，不猜测或复用历史摘要。
后续切换需要重新核验实际父 manifest、服务状态、挂载与数据库扩展，单独派生可回滚的新 runtime，并保留旧 manifest。
最初的源码归档不包含服务切换脚本，也不会自动开启 `AGENT_APP_DESIGNER_GENERATION_FLOW_ENABLED`。
回退镜像和运行清单不能撤销数据库操作；数据库恢复必须依据独立备份与前向修复方案。

## 2026-09-24 后续运行时交付

现已收到服务器两个新镜像和父运行目录摘要。`prepare-rollout.py` 单独封装固定来源的 stage/check/apply 工具；操作范围、摘要、备份及回退边界见 `docs/optimizations/2026-09-24/designer-flow-server-rollout.md`。这是新交付，不修改旧源码归档。数据库扩展也包含兼容的公共校验函数与终止原因扩展，不能简单描述为只新增一张表。线上成功状态和 App 验收仍需分别确认。
