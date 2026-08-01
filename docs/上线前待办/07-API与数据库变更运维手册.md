# 关键写接口、数据库变更与运维手册

更新时间：2026-08-01

本手册固定商品、内容、评论和 AI 生成的关键写入契约，并说明迁移 80–82 的发布、观测和恢复方式。它是开发与值班基线，不代表迁移已经在预发布或生产执行；远端操作仍须按《生产发布与恢复手册》取得授权并留存证据。

## 一、通用 API 契约

### 1. 身份与权限

- 消费者写接口必须使用真实登录会话，服务端从会话取得 `user_id`，不接受请求体冒充用户。
- 商家商品写接口必须通过店铺管理权限校验；平台审核、治理和人工重试必须通过对应平台权限校验。
- 浏览器只调用 API。策略评估、原子写入和运维 RPC 仅授权 `service_role`，不得把服务端密钥或 RPC 参数拼到前端。

### 2. 幂等与并发

- 商品创建/更新的 `idempotency_key` 为 UUID v4；内容、评论和平台运营键按各接口校验，调用方在收到超时或未知结果时必须复用原键和原请求体。
- 同一幂等键搭配相同指纹返回原结果；搭配不同内容返回 `409`，不得自动换键掩盖冲突。
- 商品更新还必须携带服务端最近返回的 `expected_updated_at`；审核必须携带当前 `review_version_id`。状态或版本已变化时返回 `409`，客户端刷新后让操作者重新确认。
- 数据库事务先检查幂等重放，再重新核对当前策略。这样已成功但响应丢失的请求可重放，新请求不能使用过期策略快照。

### 3. 错误响应

统一错误体：

```json
{
  "message": "可公开的简短说明",
  "requestId": "服务端请求追踪标识",
  "code": "STABLE_MACHINE_CODE",
  "retryable": true,
  "retryAfterSeconds": 60
}
```

`code`、`retryable` 和 `retryAfterSeconds` 按场景可省略。500 级内部异常不向客户端暴露 SQL、堆栈、策略原文、密钥或用户输入；排障使用 `requestId` 关联服务端结构化日志。

## 二、关键写接口矩阵

| 接口 | 成功 | 必要输入/并发条件 | 原子提交内容 |
| --- | --- | --- | --- |
| `POST /api/products` | `201`；幂等重放可为 `200` | `idempotency_key`；提交审核时需完整商品、类目属性和权利资格 | 商品、审核版本、策略摘要、幂等回执 |
| `PATCH /api/merchant/products/:id` | `200` | `idempotency_key`、`expected_updated_at` | 商品变更、审核版本转换、策略摘要、幂等回执 |
| `PATCH /api/admin/product-reviews/:id` | `200` | `decision`、`review_version_id`；驳回需原因 | 审核版本、商品状态、策略/权利复核、通知、审计 |
| `POST /api/admin/product-reviews/batch` | `200` | 最多 50 项；每项 `product_id` 与 `review_version_id`；批次幂等键 | 批次、逐项结果；每项在独立子事务边界校验，未知数据库错误使整批失败 |
| `POST/PATCH /api/content/publications` | `201/200` | `idempotency_key`；当前作品所有权与发布状态 | 发布状态、策略摘要、事件回执 |
| `POST /api/content/creations/:id/comments` | `201` | `idempotency_key`、1–1000 字正文，可选 `parent_id` | 评论、策略摘要、互动事件、可见评论通知 |
| `POST /api/ai/generations`、`POST /api/ai/scenes` | `202` | 登录用户、生成输入；产品重试还需当前额度价格版本 | 安全事件、生成任务、准入记录、额度预留和账本 |
| `PATCH /api/admin/operations/ai/tasks/:id`，`action=retry_generation` | `200` | 平台 AI 权限、原因、幂等键；任务仍为可处理失败任务 | 当前安全事件、重试准入、额度预留、任务解决、运营事件和平台主管审计 |

AI 供应商调用不在数据库事务内：事务只负责“允许排队”的一致证据；Worker 领取任务后仍会在调用供应商前刷新安全检查。外部调用不能依靠长数据库事务包裹。

## 三、稳定失败码与调用方动作

| HTTP/代码 | 含义 | 调用方动作 |
| --- | --- | --- |
| `409 POLICY_SNAPSHOT_CHANGED` | 评估后策略或权利状态发生变化 | 保留输入，刷新规则/资源后重新确认；不要原样无限重试 |
| `422 SENSITIVE_POLICY_BLOCKED` | 当前内容命中禁止规则 | 提示修改内容；不得自动换幂等键绕过 |
| `503 POLICY_ENFORCEMENT_SCHEMA_UNAVAILABLE` | API 已升级但数据库函数/字段未就绪 | 停止放量，核对迁移 80–82；禁止回退到本地规则继续写 |
| `409 PRODUCT_MUTATION_IDEMPOTENCY_CONFLICT` | 商品幂等键被不同请求占用 | 刷新记录，生成新操作键并由用户再次确认 |
| `409 CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT` | 互动幂等键被不同请求占用 | 查询原结果或刷新，不自动重复创建 |
| `429 CONTENT_COMMENT_RATE_LIMITED` | 评论频率超限 | 尊重 `retryAfterSeconds`，不在客户端紧密轮询 |
| `409 AI_ADMISSION_IDEMPOTENCY_CONFLICT` | 生成标识对应的安全指纹不同 | 停止重试并刷新任务状态 |
| `503 AI_SAFETY_EVENT_INVALID` | 安全事件字段或摘要不完整 | 视为发布/契约错误，停止放量并检查 API 与迁移版本 |
| `429 AI_DAILY_QUOTA_EXCEEDED` / `AI_ACTIVE_LIMIT_EXCEEDED` / `AI_REQUEST_TOO_FAST` | 额度、并发或节流限制 | 展示额度/队列状态，按提示等待或调整套餐 |

## 四、迁移 80–82 变更说明

必须按文件名顺序执行：

1. `20260731161303_add_policy_enforcement_read_models_v1.sql`：增加敏感规则和商品权利的版本化数据库评估函数。
2. `20260731163743_add_atomic_policy_enforcement_writes_v2.sql`：增加商品创建/更新、单件/批量审核、内容发布的 v2 原子写函数；策略治理变更与业务判定使用同一事务级 advisory lock。
3. `20260731170548_add_atomic_comment_and_ai_admission_v3.sql`：为评论增加策略摘要；增加评论 v2、AI 新建/重试 v3 和平台人工重试 v2；把安全事件、任务、额度和审计纳入同一提交。

共同约束：

- 新函数均为 `security invoker`、空 `search_path`，先撤销所有角色权限，再只向 `service_role` 授权。
- 新表约束先以 `NOT VALID` 添加，再显式 `VALIDATE`，便于定位既有数据不一致；预发布必须记录验证耗时和锁等待。
- 业务表只保存策略决定、规则 ID 摘要、匹配数、截断标记和版本；标准化原文只在事务内参与比较，不进入事件元数据。
- 批量审核最多 50 项，持久化输入会剥离标准化文本和内部策略明细；无法识别的数据库异常向上抛出，不能伪装成普通单项失败。
- 迁移会收回若干旧写 RPC 的 `service_role` 执行权。数据库升级后不能回滚到仍调用旧 RPC 的 API；应前向修复或发布与当前迁移兼容的 API。

## 五、发布与验收顺序

1. 在独立预发布从零重放全部迁移，随后执行 `pnpm run verify:supabase-types`；无 Docker/Podman 的本机结果不能替代数据库编译。
2. 运行 `supabase db push --dry-run` 并评审只包含预期迁移，再执行迁移 80–82。
3. 执行 `ops/sql/policy-enforcement-preflight.sql`，验证远端最后迁移版本为 `20260801060925`、22 个策略函数与 4 个约束完整，运行 Security/Performance Advisor，并检查 `anon`、`authenticated` 不能执行新 RPC；第 83–84 条告警迁移与第 85 条转化漏斗迁移按各自独立运维清单验收。
4. 发布 API，确认 `/api/health/ready` 就绪；再发布同一 release SHA 的 Worker，最后发布前端。
5. 使用隔离账号验证：商品提交与审核、内容发布、评论正常/复核/阻断、AI 新建/响应丢失重放/失败重试、平台人工重试。
6. 对每个路径核对业务记录、策略或安全摘要、额度账本、通知/运营事件和审计记录数量，确认同一请求无重复、失败无半成品；按《策略原子边界预发布证据》填写脱敏证据并运行 `pnpm run verify:policy-enforcement-evidence -- <证据 JSON 路径>`。

## 六、只读运维检查

以下查询只看摘要，不读取评论正文、生成提示或策略标准化原文：

```sql
-- 数据库是否存在锁等待；不输出 query 文本
select wait_event_type, wait_event, count(*)
from pg_catalog.pg_stat_activity
where wait_event_type = 'Lock'
group by wait_event_type, wait_event;

-- 各作用域生成队列
select deployment_scope, status, count(*)
from public.generation_jobs
where created_at >= now() - interval '24 hours'
group by deployment_scope, status
order by deployment_scope, status;

-- 安全决定与执行模式分布
select deployment_scope, stage, enforcement_mode, decision, count(*)
from public.ai_content_safety_events
where created_at >= now() - interval '24 hours'
group by deployment_scope, stage, enforcement_mode, decision;

-- 待复核评论积压
select moderation_status, count(*)
from public.content_comments
where created_at >= now() - interval '24 hours'
group by moderation_status;
```

告警建议：

- `POLICY_ENFORCEMENT_SCHEMA_UNAVAILABLE` 或 `AI_SAFETY_EVENT_INVALID` 出现即视为发布阻断，关联 `requestId` 检查 API/数据库版本。
- `POLICY_SNAPSHOT_CHANGED` 短时增加可来自规则发布；持续增加则检查治理写频率、锁等待和客户端重复提交。
- 队列深度、最老 queued 年龄、Worker 心跳、失败率、额度预留与结算差异继续使用 AI 运营中心现有阈值，不用截断列表推算全量。
- 人工重试必须同时出现 retry 安全事件、生成准入、额度预留、任务 resolved、运营事件和平台主管审计；任一缺失均暂停重试入口并调查。

## 七、故障与恢复

- 迁移事务失败且已自动回滚：停止 API 发布，修复后重新从零验证。
- 迁移成功、API 未发布：保持流量在旧版本可能不安全，因为旧 RPC 权限已收回；应尽快发布已验证的新 API，不通过重新授权旧写函数绕过。
- API 已发布但返回 schema unavailable：下线关键写入口或保持 503，核对迁移记录、函数签名与角色权限。
- 策略锁等待异常：暂停策略批量变更，确认没有长事务；不要终止未知生产会话，须由值班负责人核对会话来源和影响后处理。
- 数据出现半成品：先停止对应写入口并保存 `requestId`、幂等键、资源 ID、迁移版本和时间窗；只读核对后采用前向修复。不得直接删除账本、审计或安全事件来“对齐”。

## 八、阶段验收记录要求

每阶段在 `03-验证记录.md` 追加：范围、文件/迁移、结构安全检查、测试数量、构建预算、未执行的外部验证及原因。只有“代码完成 + 本地门禁通过 + 预发布数据库编译/权限/关键路径通过”三类证据齐全，才能标记为可发布。
