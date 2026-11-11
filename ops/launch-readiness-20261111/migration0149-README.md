# 0148 → 0149 有界迁移模块（准备完成，未部署）

这是下一次发布控制器可组合的数据库步骤，**不是完整在线发布包**。本轮没有连接服务器、构建安装包、发布免费政策或恢复线上数据库。经验与发布规则见 [经验教训与规则](../../docs/handoff/经验教训与规则.md)。

## 范围与顺序

固定目标数据库 `ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867`。仅接受完整 `0148_display_payload_erasure_candidate` 账本，每个历史 ID/checksum 必须匹配当前已审核清单；原准入函数 SHA-256 必须为 `59ceed7c8a4db539b1ca0bc6196d6b6ea96df5070518384dd5028dd1ef19a7cb`。

- 仅追加 `0149_ai_experience_admission`，不修改旧账本校验值，不重置信用余额、有效期、历史任务、预约或已有免费周期。
- `require-installed` 要求政策和运行时均已完整安装。`install-missing` 明确允许在本次同一事务内复用既有 `installExperiencePolicySchema` / `installExperienceRuntime`，缺哪项才安装哪项；半安装或摘要不符拒绝。
- 运行时安装会新增 schema、触发器及任务的 `billing_failure_policy` 列（旧任务默认仍为原有 `provider_invoked` 语义），并替换三个已审核的结算/失败守卫片段。原 0148 准入函数不在这三个片段内，**已安装运行时也必须满足相同旧准入摘要**。
- 原政策（含草稿、计划发布、历史发布）与已有周期保持；没有政策时只安装空配置。不会调用 `save_draft` / `publish`，不会自动开启每日 30 次。
- 迁移后通过真实启动/健康检查，再独立运行 `daily30-cli.ts` 的只读计划与发布步骤。新 APP 的源码允许 0149 不等于用户已安装验收，iOS 35 / 安卓 27 也不能作为下一版兼容性证据。

最终发布控制器仍须完成：真实线上只读预检 → 已交付兼容客户端的版本/安装证据 → 关闭入口、等待任务清空、停止相关服务 → 按现有模块备份并实际还原演练 → 应用本模块 → 启动匹配新 schema 的 API/Agent → 全部健康和业务入口核验 → 有序配置 30 次 → 开放入口。任何一步失败都保留证据并维持必要的关闭状态，不自动恢复数据库或启动旧版本。

0148 的还原演练必须先建 `ido_display_source_eraser_v1` 等源库角色；复用 [既有数据库备份机制](../database-backup-20261109/README.md)，不得只凭 Git 或快照名称宣称可回滚。后续如恢复历史业务数据，必须核对并重放恢复点之后的账号注销完成事件；本模块没有实现或执行这一独立恢复编排。

## 计划、事务与幂等

导出 `planMigration0149(database, operationId, installation)`、`captureMigration0149Plan(input)` 和 `applyMigration0149(database, plan)`。

计划使用只读可重复读事务，绑定 PostgreSQL cluster `system_identifier`、数据库名/OID、执行角色、完整前后账本摘要、新迁移 checksum、政策/运行时 SQL checksum、安装状态、原政策状态摘要和结算守卫摘要。计划不包含密码、任务正文或用户资料。DB 角色须已有读 `pg_control_system()` 及维护 DDL 权限；本工具不授予权限。

应用持有既有迁移锁 `1908202608` 及既有政策/运行时安装锁。数据库任务表锁、活跃任务检查、政策锁和重新读取防止计划后状态变化被覆盖。三个运行时触发器同时核对事件、更新列、行级类型、启用状态和 PostgreSQL 16 的完整 `pg_get_triggerdef(oid,false)` 输出（含 WHEN 条件）；主准入触发器还必须没有 WHEN，不能用 `WHEN(false)` 绕过。所有 DDL、仅一条新账本记录及末尾验证共享一个真实数据库事务；事务内失败会回滚，提交确认丢失则必须核对真实数据库状态。这里的表锁只保护迁移事务，不代替服务停止与关闭入口。

若完整 0149 账本、实际新准入函数、运行时和规范化原结算守卫均已匹配，则只返回 `migration0149-reconciled`，不再执行迁移，不覆盖后来政策/用量。它证明当前迁移状态已经一致，**不证明本次 operation UUID 曾经执行成功**；返回 `operationOwnershipProven: false`。本模块不新增运维表，也不冒用平台管理员审计。发布控制器必须保存真实结果字节、计划摘要、代码摘要和时间，作为该次操作回执。

## CLI（由未来已审核控制器/用户执行；本轮没有在线执行）

`DATABASE_URL` 仅由受保护运行环境注入，不在命令行或输出中填写。入口只接受固定库名，不解析主机密钥或其他部署秘密。以下路径是代码入口，不是已经交付的服务器包。

```sh
node ops/launch-readiness-20261111/migration0149-cli.ts plan --operation <新UUID> --installation install-missing --out <新的计划文件.json>
node ops/launch-readiness-20261111/migration0149-cli.ts apply --plan <已审核计划文件.json>
```

已知政策/运行时都已安装时可将 `install-missing` 改为 `require-installed`。计划文件只新建、不覆盖，Linux 权限 0600。`apply` 拒绝重复 JSON 字段、手工格式变动、额外字段、摘要变化及超过 16 KiB 的计划。错误仅输出分类、非敏感错误码与已验证计划的 operationId / planSha256，不输出连接串和驱动异常全文。

- 返回码 0：计划生成成功，或数据库操作已确认 `applied` / `reconciled`。
- 返回码 1、`migration0149-refused`：参数/计划错误，或迁移模块的明确前置校验拒绝。
- 返回码 1、`migration0149-outcome-unknown`：应用开始后出现不能证明未提交的连接、COMMIT 确认或事务资源交接异常。**不能据此宣称数据库未改变。** 保留计划与输出，先只读核对完整账本、实际函数及运行时，确认后再由发布控制器决定下一步。
- 返回码 2、附 `cleanup.status=migration0149-cleanup-failed`：数据库池清理失败。若已取得 `migration0149-applied` / `reconciled`，该成功状态仍保留，只发出一条结果，不改报拒绝；清理失败也不能把原有 `outcome-unknown` 改成已拒绝。控制器应暂停后续发布并保留该结果。

连接不确定或输出丢失后不自动恢复数据库、重新发布政策或无限重试。发布控制器必须同时读取退出码和 JSON 状态，不能把所有非零退出都解释为迁移未发生。

## 独立本地演练

仅本机 `127.0.0.1:56450` 的临时 `pgvector/pgvector:pg16`，无业务卷挂载、无付费模型。测试拒绝其他连接字符串与已存在的目标库；完整建立原 0148 清单，克隆隔离模板逐例验证。HTTP 受理/任务调度/数据库结算使用真实业务链路；图像引擎和私有对象存储明确为合成夹具，不是真实模型效果验收。

```powershell
$env:MIGRATION0149_TEST_DATABASE_URL='postgresql://migration0149_test:synthetic_only@127.0.0.1:56450/migration0149_test'
node node_modules/vitest/vitest.mjs run tests/integration/migration0149-postgres.test.ts --reporter=verbose
node node_modules/typescript/bin/tsc -p ops/launch-readiness-20261111/migration0149-tsconfig.json --pretty false
node node_modules/typescript/bin/tsc -p ops/launch-readiness-20261111/migration0149-test-tsconfig.json --pretty false
node node_modules/eslint/bin/eslint.js ops/launch-readiness-20261111/migration0149.ts ops/launch-readiness-20261111/migration0149-cli.ts tests/integration/migration0149-postgres.test.ts --max-warnings=0
```

演练覆盖旧付费任务/余额/预约及原账本逐项不变、缺安装显式拒绝、已安装形态、账本错误、守卫/运行时篡改、三个触发器的错误事件/列/缺失或变化 WHEN、主准入 WHEN(false)、计划变旧、活跃任务拒绝、失败原子回滚、并发和重复核对、数据库身份错配、伪造完成状态及 CLI 文件检查。CLI 还在真实数据库已经 COMMIT 后人工注入回执丢失，检查结果为 `outcome-unknown` 且 0149 实际已存在；成功后的 close 错误保留 applied，确定拒绝则不生成 0149。最后在升级后的同一数据库上独立发布 30 次，真实受理 29 次创作 + 1 次展示并完成，第 31 次拒绝，免费受理不扣付费余额。

验证次数和源码摘要见 `migration0149-validation.json`。这些是本地证据，不代表线上已经升级、备份已经安装或 APP 已真机通过。
