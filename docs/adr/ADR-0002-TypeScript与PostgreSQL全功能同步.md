# ADR-0002：以 TypeScript 与 PostgreSQL 承接 GitHub 全功能同步

- 状态：Accepted
- 日期：2026-08-02
- 决策者：产品负责人、系统架构审查
- 关联决策：`ADR-0001-生产化分层与渐进式模块化.md`
- 功能来源：`upstream/github-a7d69d2`（`a7d69d2`）
- 结构来源：`safety/refactor-e8331a0`（`e8331a0`）
- 集成分支：`sync/a7d69d2-ts-postgres`

## 背景

仓库出现了两条从 `f2091bd` 分开的开发线：

1. 本地结构线在 `e8331a0` 完成 R0-R3，建立了前端 Feature 边界、URL 路由、后端五层依赖、Repository/Engine 接口、架构门禁和 133 个自动化测试。
2. GitHub 功能线在 `a7d69d2` 包含 82 个提交，相对共同基线变更 777 个文件，新增或扩展 AI 生产管线、商家制造约束、目录和库存、订单履约、售后退款、结算、内容社区、平台治理、可观测性和发布门禁。
3. 两条线有 35 个重叠文件，其中包括 `src/app/App.tsx`、`server/index.mjs`、前端 API、认证、结算、订单和数据库配置。这些文件虽然数量不大，却处于关键装配和交易边界。

直接合并 GitHub 功能线会同时引入另一套页面装配、服务层和 Supabase 运行时结构。只挑选提交也无法保证依赖完整，因为远端功能线的 82 个提交具有连续的数据库、API、UI 和测试依赖。

产品负责人已确认：

- 以 `e8331a0` 的五层架构作为结构主线。
- 同步 GitHub `a7d69d2` 的全部功能，而非只同步用户可见页面。
- 停止在旧结构上继续开发新功能。
- 后端目标语言选择 TypeScript。
- 生产数据访问目标改为直接 PostgreSQL，不再以 Supabase PostgREST/RPC 作为运行时数据层。

## 决策

### 1. Git 同步策略

不把 `origin/main` 整体 merge 或 rebase 到结构主线。采用“功能前移”策略：

- GitHub 代码是功能行为、数据库能力和测试案例的来源。
- 本地代码是目录结构、依赖方向、运行模式和错误语义的来源。
- 每次只迁移一个可独立验收的业务垂直切片。
- 远端提交可用于追踪需求证据，但不要求保持原提交形状。
- 每个切片必须同时迁移 API、业务规则、Storage/Engine、前端入口、数据库变更和自动化测试。

`main` 在全功能验收前继续指向稳定的结构基线；所有同步工作只进入 `sync/a7d69d2-ts-postgres`。

### 2. 后端语言与运行时

后端采用严格 TypeScript，并在现有 `server/` 目录内渐进迁移 `.mjs`，不建立第二套长期并存的业务后端。

目标结构保持 ADR-0001 的依赖方向：

```text
server/
  bootstrap.ts
  api/
  orchestration/
  context/
  core/
  storage/
    postgres/
    memory/
    demo/
  engines/
```

依赖规则：

```text
API → Orchestration → Context/Core ← Storage/Engines
```

- API 只负责 HTTP、输入校验、认证上下文、状态码和统一错误。
- Orchestration 编排完整用例，并通过接口使用 Storage/Engines。
- Context/Core 保存领域模型、状态机、幂等规则和权限策略。
- Storage 只实现 Repository 和事务边界。
- Engines 只适配 AI、支付、对象存储、通知和外部身份服务。

TypeScript 类型在运行时不会提高性能。本决策选择 TypeScript 的原因是迁移风险、共享契约和开发效率；性能必须通过直接 PostgreSQL、受控并发、异步任务、索引和压测保证。

### 3. PostgreSQL 数据边界

生产目标使用 `DATABASE_URL` 连接 PostgreSQL，业务代码不再依赖：

- Supabase PostgREST 表接口。
- Supabase `rpc/*` HTTP 接口。
- Supabase Service Role Key。
- 前端直接访问业务表。

数据库访问必须经过 Repository；事务必须经过显式事务接口：

```ts
export interface TransactionManager {
  run<T>(operation: (transaction: TransactionContext) => Promise<T>): Promise<T>;
}

export interface RequestContext {
  actorId: string | null;
  roles: readonly string[];
  traceId: string;
}

export interface IdentityProvider {
  verifyAccessToken(token: string): Promise<RequestContext>;
}

export interface ObjectStorage {
  putPrivate(input: PrivateObjectInput): Promise<StoredObject>;
  createReadUrl(objectKey: string, expiresInSeconds: number): Promise<string>;
}
```

订单、库存、退款和结算必须使用 PostgreSQL 事务、唯一约束、条件更新或行锁实现并发正确性。Redis 不得成为资金、库存或订单状态的唯一事实源。

### 4. Supabase 能力拆解

Supabase 本身包含 PostgreSQL 以外的认证、对象存储、Realtime、RLS 上下文和 REST API。本迁移逐项替换，禁止把这些能力误认为普通表迁移：

| 现有能力 | 目标边界 |
|---|---|
| PostgREST / RPC | TypeScript API + PostgreSQL Repository/事务 |
| Supabase Auth | `IdentityProvider`；最终接入标准 OIDC/JWT 服务 |
| `auth.uid()` RLS | API 鉴权 + PostgreSQL 会话上下文/RLS 防御层 |
| Supabase Storage | `ObjectStorage` 的 S3 兼容实现 |
| Realtime | 仅在有已验证用例时接入事件或 WebSocket Engine |
| Service Role Key | 删除；改用数据库最小权限账号和独立外部服务凭据 |

不自行实现密码保存、MFA、密码找回和登录风控。身份服务选型是认证切换前的门禁，但不阻塞业务 Repository 改为 PostgreSQL。

### 5. 数据迁移规则

- 现有本地 15 个迁移和 GitHub 功能线 85 个迁移均作为历史输入保留，不直接拼接文件名或覆盖远端函数。
- 先对两个最终 schema 生成结构差异，再建立新的规范 PostgreSQL 迁移序列。
- 任何真实环境变更前必须完成备份、还原演练和迁移版本审计。
- 读接口允许短期影子读取并比较结果。
- 交易写接口不允许双写；每个 endpoint 在任一时刻只能有一个权威写路径。
- 表或字段变更采用 expand → migrate → contract，旧字段只在所有读写方完成迁移后删除。
- `auth.*`、`storage.*` 和依赖 `auth.uid()` 的对象不得作为普通 `public` schema 数据直接复制。

### 6. API 与前端兼容

- 现有公开 endpoint、HTTP 状态码和成功响应默认保持兼容。
- 错误保持 `{ code, message, traceId, retryable, details? }`。
- 前端继续按 Feature 使用 API，不得重新引入聚合 `services/api.ts`。
- 路由继续只传稳定 ID，不传完整业务对象。
- GitHub 新页面和工作台迁入对应 Feature，不回填到根 `App`。

### 7. 性能验收

TypeScript/PostgreSQL 版本必须在相同机器、相同数据库和相同数据规模下建立基线，至少记录：

- 吞吐量和错误率。
- P50、P95、P99 延迟。
- Node 事件循环延迟、CPU 和 RSS。
- PostgreSQL 活跃连接、连接池等待、慢查询和锁等待。
- AI/对象存储/支付外部耗时与本地处理耗时的拆分。

只有真实压测证明 TypeScript 无法满足已确认的 SLO，才允许将明确的热点 Worker 或服务迁移到 Go；不得以语言印象替代测量。

## 迁移顺序

1. 固定 Git 双线、安全分支和行为基线。
2. 冻结公开 API，建立远端功能与本地模块迁移矩阵。
3. 建立 TypeScript server 构建、契约测试和 PostgreSQL 基础适配器。
4. 先迁只读目录/搜索，再迁认证账号和用户资产。
5. 迁移商家目录、库存、制造约束和审核。
6. 迁移 AI 任务、Worker、额度、成本、安全和试穿任务。
7. 迁移购物车、订单、库存事务、履约和通知。
8. 迁移内容社区、搜索、互动和市场体验。
9. 迁移售后、退款、结算、治理和平台后台。
10. 完成可观测性、发布门禁、全量回归和 Supabase 运行时删除。

## 不采用的方案

### 直接 merge `origin/main`

不采用。它会把远端结构和本地结构同时带入，并使功能存在不等于功能被正确装配和验收。

### 先完整合并 Node.js 后端，再整体改写 TypeScript

不采用。`.mjs` 到 TypeScript 应在每个功能切片内完成，避免同一功能搬运两次。

### 立即重写为 Go 或拆分微服务

不采用。当前没有量化证据证明 TypeScript 不能满足目标，也没有稳定契约支撑多服务拆分。

### PostgreSQL 与 Supabase 双写

不采用。双写会在订单、库存、退款和通知中制造不可恢复的不一致。

## 后果

正向影响：

- GitHub 全部功能可以进入同一结构主线。
- 前后端使用 TypeScript 契约，降低迁移期接口漂移。
- PostgreSQL 成为业务数据唯一事实源，Supabase 运行时依赖可逐项退出。
- 性能决策以证据为准，同时保留未来引入 Go Worker 的边界。

代价与风险：

- 85 个远端迁移需要按能力重建规范迁移链，不能机械复制。
- 认证和对象存储必须单独选型并迁移。
- 全功能同步需要多个可独立回滚的批次，不能以一次大合并完成。
- 在同步完成前，GitHub 功能线和集成线都需要保留以便对照。

## 验收条件

- `safety/refactor-e8331a0`、`upstream/github-a7d69d2` 和集成分支均可定位到准确 SHA。
- 迁移矩阵覆盖 GitHub 功能线的全部路由、Service、数据库能力、前端入口和测试类别。
- 新后端文件使用 TypeScript strict，并通过五层架构门禁。
- 生产业务请求不直接调用 Supabase PostgREST/RPC。
- 新 PostgreSQL 可从空库重建，真实数据迁移可回滚。
- 账号隔离、订单幂等、库存、履约、退款和结算具有并发测试。
- GitHub 功能行为回归与本地结构回归全部通过。
- Supabase Auth/Storage/Realtime 的去留均有显式替代，不存在隐式删除。

