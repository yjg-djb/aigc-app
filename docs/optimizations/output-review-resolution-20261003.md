# 输出审核待处理任务的结束与结算

本次解决的是创作/展示主链：供应商已给出明确的 `review` 回执，但该主链没有人工复审处理入口，任务此前长期停在 `needs_review`。旧的通用人工审核任务不在本次改动范围内。

## 行为与证据

- 新增失败原因 `review_unavailable`，API 返回 `state=failed`、`reason=AI_AGENT_OUTPUT_REVIEW_UNAVAILABLE`、`billing.state=released`，不发布图片。客户端可以编辑新需求后重新提交。
- 仅接受已经写入 `ai_agent_safety_reviews`、`purpose=asset`、`state=completed`、`decision=review` 的精确回执。用户、生成任务、项目、供应商任务、原请求指纹、图片ID、摘要、类型、长度、供应商请求ID和审核scope均参与绑定。
- 复用原 `release_undelivered_v1` 失败收据、行锁、租约、无交付校验、积分预留释放和账本事务。不改变积分价格/扣费规则。
- 明确 `block` 仍走原 `content_rejected`。未知响应、丢失回执、摘要不符、未持久化回执均不按 review 结算；不再调用供应商盲目重试。
- 同一回执重放不重复退积分；失败收据和人工修复审计不可修改、删除。原展示审核行保留审计历史，由任务终态覆盖对外显示。
- 功能关闭的旧运行时保留原行为。对旧 `needs_review`，只提供单任务显式维护入口，不能按状态批量结束。缺精确原始图片/审核绑定的任务仍不修改。

## 安装及启用条件

新 schema 独立于已生效的 `app_schema_migrations`、`designer_generation`、`designer_workspace`、`saved_work`，不修改这些历史 checksum。

- SQL：`server/storage/postgres/agent-output-review.sql`
- 安装及核验：`server/storage/postgres/agent-output-review-schema.ts`
- schema version：`output_review.schema_version = 1`
- schema checksum：`ee446770b123dda08f7d7b470d7913ef17260ca417e24882dee847f43dc80d32`
- 必须把上述 SQL、所有新 TS 文件和运行时改动打入对应 API 镜像。
- 两条主链现有 `undeliveredPolicy` 必须已经是 `release_undelivered_v1`；开关开启且策略不匹配会拒绝启动。本次不自动修改策略。
- 必须在目标数据库显式安装后，才在新候选运行时配置 `AGENT_APP_OUTPUT_REVIEW_RESOLUTION_ENABLED=true`。未设置默认 `false`；源码/镜像更新或只装 schema 均不会自动开启。
- 配置链：`agent-app-experience-entry.mjs → startConfiguredAgentAppHost → loadAgentAppHostConfiguration → startAgentAppHost → createAgentAppRuntime`。主机在启动、每轮调度、就绪检查中核验新 schema；缺失、函数/触发器/约束被替换均不通过。启动不自动安装。
- 新schema安装使用原迁移 advisory lock、单事务执行并验证。原失败guard必须匹配固定源码摘要，仅增加新失败证据分支。任何失败均回滚整次安装。
- 回退时关闭开关并回退代码；保留新 schema、已结算记录与审计，不删除或改写历史证据。关闭开关不会撤销已经释放的积分。

## 显式维护入口

`ops/designer-workspace/output-review-operation.mjs` 读取操作环境已有的 `DATABASE_URL`，不打印其内容。必须绑定精确数据库名、PostgreSQL system identifier、database oid 和上述 schema checksum。默认只读，检查数据库、schema 摘要、实际函数和触发器/约束。

以下为部署编排使用的参数形式，目标参数须来自该候选库的已核验身份；本次没有执行任何远端操作。

```bash
node ops/designer-workspace/output-review-operation.mjs \
  --operation check \
  --database-name "$DATABASE_NAME" \
  --system-identifier "$DATABASE_SYSTEM_IDENTIFIER" \
  --database-oid "$DATABASE_OID" \
  --expected-checksum ee446770b123dda08f7d7b470d7913ef17260ca417e24882dee847f43dc80d32
```

安装沿用同样四个固定参数，增加 `--operation install --apply`。检查数据库身份和实际安装在同一连接、同一事务完成；重复安装验证后不再写入。

历史任务使用 `--operation recover --apply --evidence-file <file> --evidence-sha256 <sha256>`，保留同样的目标与schema参数。证据文件为单个 `OutputReviewRecovery` JSON：

- `metadata`：原图片回执元数据，类型定义见 `server/context/agent-output-review.ts`。
- `decision`：原持久化审核回执（decision、sha256、reviewId、policyVersion），必须为 review。
- `taskVersion`、固定 `idempotencyKey` 和本次操作的 `authorizationRef`。
- 文件须是普通单链接文件、不可被组/其他用户写入、最大 128 KiB；提供完整文件 SHA-256。不能通过重新生成图片或猜测元数据补齐证据。
- 仅未交付、首次调用、旧审核状态、租约已过期的匹配任务可处理；持有有效租约、回执未知、已有冲突终态或不符退款策略均拒绝。
- 成功后只输出处理数、是否重放等摘要。错误输出固定 `stage` 和白名单 `code`；不输出原始数据库错误、文件内容、用户标识或图片地址。

代码入口为 `createPostgresOutputReviewRepository(database).recover(command)`，没有接入公开API或启动自动修复。维护程序不启动/重启服务，不迁移旧记录，不发起模型或审核调用。

## 本地验证与复跑

使用已有的本地 PostgreSQL 16 容器 `ido-designer-flow-20260924`，地址严格限定为下方合成凭据。每个测试创建随机命名的独立数据库并在结束时清理。没有读取生产环境变量文件，没有远端写入或付费调用。

容器本轮开始前处于停止状态，测试完成并核对无其他连接后已停回；没有删除容器或卷。复跑先启动此专用本地容器，结束后可停回。

PowerShell：

```powershell
docker start ido-designer-flow-20260924
$env:AGENT_APP_TEST_DATABASE_URL='postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app'
node node_modules/vitest/vitest.mjs run --config tests/fixtures/agent-output-review.config.ts --reporter=dot
node node_modules/typescript/bin/tsc --noEmit --pretty false -p tsconfig.server.json
```

2026-10-03：4 个测试文件、42 条测试通过；服务端类型检查通过。最终测试清理辅助函数修正后，相关维护入口回归再次通过（4 条定向执行，其余14条按过滤条件跳过），新增文件定向ESLint通过。覆盖：

- 创作/展示 review 结束、积分释放、无图片交付、新需求可提交；
- block、unknown、丢失/伪回执、错用户/图片等区别处理；
- 事务中断全回滚、回放不重复供应商调用、并发/幂等结算与历史精确恢复；
- 新schema幂等安装、错误原guard安装全回滚、替换函数/约束被拒；
- 开关关闭旧行为、开关开启但schema缺失拒启动、安装后真实HTTP主机就绪；
- 完整 0138 主机schema gate，以及 generation/workspace/saved-work 核验全部通过，原checksum和ledger不变；
- 真实命令行维护入口：只读检查、目标/摘要不匹配拒绝、缺apply拒绝、schema安装、旧任务修复重放、固定可诊断错误码；
- 原失败结算和供应商审核日志的既有集成测试。

这些是本地合成集成证据，不代表远端已安装/启用，也不代表已完成真机或真实供应商验收。
