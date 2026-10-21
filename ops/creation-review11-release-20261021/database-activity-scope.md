# 第 11 轮任务状态计数范围

`database-activity.sql` 的业务依据固定为提交
`631f201c90eafcd9560931a756e0b5f4a7f4556c`。它仅包含一个 `SELECT json_build_object`
语句，返回 26 个固定、平铺、非负整数计数；不返回用户 ID、行内容、请求体、prompt、照片地址、
状态原文或 SQL 错误。`count(*)` 保留 bigint，不窄化为可能溢出的 int。

## 状态及来源

下表路径除特别标注外均相对于固定提交的 `server/storage/postgres/`。

| 计数范围 | 字段与已知状态 | 源码依据 |
| --- | --- | --- |
| 原八项 `jobs/agent/text/personal/pendingPayments/queries/refunds/refundCommands` | 保留原活动状态谓词，增加显式 public schema | `ops/mobile-candidate/session-review-database.py:13–22` |
| 生成任务未知状态 | `ai_generation_jobs.status`: queued、processing、completed、failed、cancel_requested、cancelled | `server/context/ai-generation.ts:7–16` |
| 引擎任务未知状态 | `agent_runtime_tasks.status`: queued、running、completed、failed | `ido-ai-engine/backend/app/schemas/tasks.py:10–14` |
| completed 创作继续交付 | `ai_agent_app_tasks.agent='creative'`、对应 job completed、无 confirmed source | `agent-app-task-repository.ts:170–198` |
| 设计对话未知结果及未知状态 | `ai_designer_turns.state`: queued、running、completed、failed、outcome_unknown | `designer-session-candidate.ts:21–35`；`designer-session-repository.ts:167–177` |
| 持久生成意图 pending 及未知状态 | `designer_generation.intents.state`: pending、admitted、rejected、needs_clarification | `designer-generation-schema.ts:14–52`；`designer-session-repository.ts:179–223` |
| 创作/展示提交的三个未绑定状态及未知状态 | 两 submission 表 `.state`: prepared、dispatching、outcome_unknown、bound | `creative-agent-submission-candidate.ts:7–30`；`display-agent-submission-candidate.ts:7–24` |
| 采购意图 prepared 及未知状态 | `designer_order_intents.state`: prepared、resolved、expired | `designer-order-intents.sql:2–15` |

`designer_generation.intents` 属于独立扩展 schema，必须另查其 schema_version 与真实结构，
不能用迁移头 `0138_designer_order_intents` 代替验证。后者是采购意图，二者不是同一张表。
本文件不检查另一张 `checkout_order_submission_intents` 的完整状态或回放关系。

## 计数含义

- `creativeCompletedWithoutConfirmedSource` 统计全部缺少 confirmed source 的 completed 创作任务，
  不过滤用户是否活跃、审核/失败记录、资产期限或下一次检查时间。它是尚需解释的交付候选库存，
  不能全部称为“正在运行”，也不能因为 generation 已 completed 就忽略。
- `creativeDeliveryEligibleAnyScope` 在上述集合上复用实际 claim 的用户状态、到期时间、reason、
  审核/失败记录以及撤销/过期资产排除条件。它覆盖所有 scope，不声称与当前实例的 scope 绑定；
  使用 `current_timestamp` 固定在本次事务时间，而不是查询过程中推进的 `clock_timestamp()`。
  查询不获取 advisory lock 或行锁，故此计数不证明任务已被领取，也不证明后续交付必然成功。
- `designerGenerationIntentsPending` 不过滤 turn 是否终态或用户是否活跃，保留所有 pending 意图。
  源码会对已终态 turn 继续写 admitted/rejected/needs_clarification，不能用对话队列归零代替。
- submission 的 prepared/dispatching/outcome_unknown 按全表计数，不因关联 job 已终态而排除。
  这些状态需要单独解释其恢复/终止证据，不通过重试、删行或强改状态消除计数。
- `purchaseIntentsPrepared` 不按 expires_at 跳过记录；过期时间已到不等于状态已变 expired。
- 七项 `*UnknownState` 同时计入 NULL 和不在固定全集内的值，只返回数量，不返回未知原文。
  原八项中的媒体、支付、查询与退款仍仅保留历史活动谓词；本文件不声称检查它们的全部未知状态。
- 各项可以重叠，例如 due delivery 属于全部缺 confirmed source 的子集。不得将 26 项相加解释为
  不同任务总数，不得将非零未知/未解决计数自动归为可忽略历史数据。

## 收集与证据边界

collector 应先核对数据库身份与所需表列存在性，并验证实际读取角色不会被 RLS 静默过滤。
在明确的 `REPEATABLE READ READ ONLY` 事务内执行固定 SQL，设置 statement/lock/transaction
超时后 `ROLLBACK`；缺表、查询失败、超时、解析错误、字段缺失或非整数不能当作零。
只允许返回精确 26 键与非负整数（布尔值不是整数）。目录、容器和数据库绑定在读取前后复核。

本查询不是完整关系或 catalog 检查：不验证 submission/confirmed source 的所有身份关系、
intent 回执、engine snapshot、触发器、RLS policy、列约束及索引，也不检查完整工艺 JSON 的旧版兼容性。
上述工作需另有固定范围与测试，不能从计数成功推导为已经完成。

固定源码 `server/candidates/agent-app-runtime.ts:233–236` 的 scheduler 还会运行 cleanup、
draft/media/reference/material prune 等内部写入；timer、支付及其他 writer 同样需要独立约束。
因此即使全部计数为零，也只是一致快照中的有限状态观测，绝不是 writer 静止证明。
应保持 `writerQuiescenceVerified=false`、`rollbackCompatibilityVerified=false`、`rolloutReady=false`，
不得据此直接切换、启动旧 writer、恢复数据库或执行 prune。

此文件的 SQL 执行与边界验证由根代理在缓存 PostgreSQL 的合成 schema 中完成；本说明不预先声称
测试已通过，更不声称已读取线上数据库。
