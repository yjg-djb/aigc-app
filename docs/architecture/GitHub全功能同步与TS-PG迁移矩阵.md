# GitHub 全功能同步与 TypeScript/PostgreSQL 迁移矩阵

- 日期：2026-08-02
- 共同基线：`f2091bd`
- 结构基线：`e8331a0` / `safety/refactor-e8331a0`
- 功能基线：`a7d69d2` / `upstream/github-a7d69d2`
- 集成分支：`sync/a7d69d2-ts-postgres`
- 架构决策：`docs/adr/ADR-0002-TypeScript与PostgreSQL全功能同步.md`

## 1. 已核对的输入规模

| 输入 | 数量 | 说明 |
|---|---:|---|
| GitHub 功能提交 | 82 | `f2091bd..a7d69d2` |
| GitHub 变更文件 | 777 | 包含源码、测试、迁移、素材和运维文件 |
| 本地结构变更文件 | 170 | `f2091bd..e8331a0` |
| 双方重叠文件 | 35 | 包括 App、server bootstrap、API、认证、结算和订单 |
| GitHub 服务端路由 | 20 | `server/routes` |
| GitHub Service 模块 | 53 | `server/services` |
| GitHub 数据库迁移 | 85 | `supabase/migrations`，需转换为规范 PG 迁移 |
| GitHub 变更测试文件 | 223 | 其中远端含 209 个 unit test 文件 |
| GitHub 前端变更文件 | 215 | 页面、后台、品牌、素材和前端 API |
| GitHub 服务端变更文件 | 86 | 路由、服务、配置、Worker 和运行生命周期 |

这些数字用于检查覆盖面，不代表可以按文件批量复制。

## 2. 同步规则

1. 远端行为是功能验收源，本地五层结构是代码落位源。
2. 每批必须形成“数据库 → Storage/Engine → Context → Orchestration → API → 前端 → 测试”的闭环。
3. 不 merge 远端整棵树，不把远端 `App.tsx`、`server/index.mjs` 或聚合 API 覆盖到本地。
4. 不使用双写同步订单、库存、退款、结算或通知。
5. 每批独立提交；失败时回滚到上一批，不回滚整个同步项目。
6. 远端测试不能只复制文件，必须在新接口和新 Repository 上证明同一行为。

## 3. 批次矩阵

| 批次 | GitHub 功能证据 | 目标 TypeScript 模块 | PostgreSQL/外部能力 | 关键验收 | 状态 |
|---|---|---|---|---|---|
| B0 同步与契约基线 | 质量门禁、设计令牌、路由拆分、API 域拆分、CI | `core`、共享 DTO、API contract harness | 无写入 | 双线已实测；远端 20/20 路由模块已分批；当前 API 合同已版本化 | 完成 |
| B1 运行时与数据库基础 | server config、HTTP、trace、origin/rate limit、graceful lifecycle、release probe | `bootstrap.ts`、`api/middleware`、`storage/postgres` | `DATABASE_URL`、连接池、迁移表、健康检查 | strict TS；启动/关闭/超时；空库迁移；无 Supabase 数据请求 | 完成 |
| B2 只读目录与市场 | catalog、category schema、market experience、discovery search、product detail consistency | `catalog`、`marketplace`、`discover` Feature；Catalog 用例 | 商品、规格、分类、市场体验只读模型和索引 | 列表/详情/搜索一致；分页稳定；刷新恢复；查询计划达标 | 完成 |
| B3 身份、账号与隐私 | account、profile privacy、session recovery、MFA、AAL2、role isolation、backup TOTP | `auth`、`profile`、`context/access-policy`、Identity Engine | OIDC/JWT；profile、角色、隐私生命周期；RLS 上下文 | 两买家零交叉；店主/管理员 403；会话过期恢复；MFA 门禁 | 完成 |
| B4 商家目录与制造 | store application、qualification、product templates、manufacturing profiles/bindings、catalog tasks/import | `merchant`、`catalog`、`production` | 店铺、模板、制造约束、任务租约、导入任务 | 申请/审核/发布闭环；店铺归属；约束只对合法商品生效 | 完成 |
| B5 库存与商品治理 | inventory alerts/ledger、variant merchandising、review versions、product mutation idempotency | `catalog` Context、库存/审核 Orchestration | 库存流水、告警、审核版本、幂等键和唯一约束 | 并发更新不超卖；重复操作可重放；审核历史完整 | 完成 |
| B6 AI 创作与 Worker | design pipeline、generation jobs/worker、billing/cost、安全审计、manual tasks、three-view、try-on sessions | `ai`、`creation`、`display`、AI Engine、Worker | AI 任务、版本、额度、成本、审计、租约、私有素材 | queued→terminal；超时/取消/有限重试；不重复计费；私有素材隔离 | 完成 |
| B7 购物车、订单与履约 | checkout consistency、order idempotency、multistore、inventory restore、atomic notifications、replay-safe actions | `cart`、`orders`、`notifications`、支付边界 | 订单/明细/履约、事务、行锁、库存恢复、Outbox | 重复键同载荷返回原单；异载荷 409；库存只扣/还一次；非法状态拒绝 | 完成 |
| B8 内容发布与互动 | publication、appeals、social interactions、comments、abuse controls、interaction notifications、library | `discover`、`creations`、`notifications`、内容安全 Context | 内容、版本、申诉、互动、举报、限流和通知 | 发布/撤回/申诉；点赞收藏幂等；越权不可见；滥用边界 | 完成 |
| B9 售后、退款与结算 | after-sales、conversations、logistics、refund ledger/provider results/retries、settlement batches/reconciliation | `orders/after-sales`、`merchant/settlements`、Payment Engine | 售后、物流、退款、结算、对账和 Provider 事件 | webhook/退款幂等；资金事实不可后台伪造；批次可重跑；差异可追踪 | 完成 |
| B10 平台后台与治理 | platform admin、RBAC、store/product governance、content safety、AI operations、audit、policy governance | `admin` Feature；治理和访问 Context | 角色分配、队列 read model、审计、策略版本和原子执行 | AAL2；最小权限；队列分页稳定；治理写入原子；完整审计链 | 完成 |
| B11 可观测性与发布 | telemetry、SLO alerts、alert outbox/operations、conversion funnel、deployment/release safeguards | `operations`、Observability/Alert Engines | 指标、告警 Outbox、隐私最小化漏斗、发布证据 | trace 可贯通；告警重试；无 PII 泄漏；发布/回滚/恢复演练 | 完成 |
| B12 品牌、素材与最终收口 | IDO 品牌、WebP 素材、可访问性、视觉回归、bundle/media budget | 前端 shared UI、assets、release gates | 对象存储路径和缓存策略 | 视觉基线通过；素材预算通过；全部 E2E/契约/架构/性能门禁通过 | 完成 |

## 4. 远端路由覆盖索引

| 远端路由 | 迁移批次 |
|---|---|
| `account.mjs` | B3 |
| `after-sales.mjs` | B9 |
| `ai.mjs` | B6 |
| `alert-delivery-operations.mjs` | B11 |
| `catalog.mjs` | B2/B4/B5 |
| `client-telemetry.mjs` | B11 |
| `content-interactions.mjs` | B8 |
| `content-publication.mjs` | B8 |
| `content-safety.mjs` | B8/B10 |
| `conversion-funnel.mjs` | B11 |
| `discovery-search.mjs` | B2 |
| `library.mjs` | B8 |
| `market-experience.mjs` | B2 |
| `notifications.mjs` | B7/B8 |
| `operations.mjs` | B11 |
| `orders.mjs` | B7/B9 |
| `payment-webhooks.mjs` | B9 |
| `platform-admin.mjs` | B10 |
| `policy-governance.mjs` | B10 |
| `settlements.mjs` | B9 |

路由索引覆盖 20/20。每个路由完成迁移时，还必须核对其引用的 Service、SQL 能力和前端入口。

## 5. Supabase 到 PostgreSQL 能力清单

| 能力 | 当前/远端实现 | PostgreSQL 目标 | 切换门禁 |
|---|---|---|---|
| 表数据 | PostgREST | 参数化 SQL Repository | 契约测试与账号隔离通过 |
| RPC | Supabase HTTP RPC | TS Orchestration + PG 事务/函数 | 幂等与并发测试通过 |
| `auth.uid()` | Supabase JWT 注入 | RequestContext + 会话变量/RLS | 身份提供方和角色映射确认 |
| Auth | Supabase Auth SDK | OIDC/JWT IdentityProvider | 登录/MFA/找回/注销方案验收 |
| Storage | Supabase Storage | S3 兼容 ObjectStorage | 私有对象、签名 URL、删除与审计通过 |
| Realtime | Supabase Realtime 或未使用 | 按用例选择事件/WebSocket Engine | 明确消费者、重放和背压策略 |
| Service Role | 服务端密钥 | PG 最小权限账号 | 权限审计无超级权限依赖 |
| Migration history | 两套 Supabase 迁移 | 规范 PG 迁移链 | 空库重建、升级、回滚和 schema diff 通过 |

## 6. 每批统一验收模板

每个批次只有同时满足以下项目才可标记完成：

- [ ] 已列出对应远端提交、路由、Service、迁移、前端入口和测试。
- [ ] 领域规则没有落入 API、组件或 Storage。
- [ ] 新服务端代码为 strict TypeScript，无新增 `any`。
- [ ] API 成功响应与 endpoint 保持兼容；错误使用统一模型。
- [ ] PostgreSQL Repository 有内存实现和真实 PG 契约测试。
- [ ] 生产/预发失败时不回退 Demo 或 Supabase。
- [ ] 账号归属、角色权限、幂等和非法状态具有拒绝测试。
- [ ] 前端直达、刷新、前进后退和错误恢复通过。
- [ ] `pnpm verify`、架构门禁和该批新增测试全部通过。
- [ ] 提交可独立回滚，数据库变更有兼容期和恢复说明。

## 7. B0 当前检查点

- [x] GitHub 最新 SHA 已通过 GitHub API 与 Git 对象核对为 `a7d69d2`。
- [x] 本地结构线固定为 `safety/refactor-e8331a0`。
- [x] 远端功能线固定为 `upstream/github-a7d69d2`。
- [x] 集成分支建立为 `sync/a7d69d2-ts-postgres`。
- [x] ADR-0002 明确 TypeScript、PostgreSQL、五层边界和非双写策略。
- [x] 生成远端 20 个模块、137 个路由表达式的静态覆盖盘点。
- [x] 在相同环境分别构建并运行两条基线；结构线全绿，功能线构建通过但 Unit/E2E 未全绿。
- [x] 建立版本化 `method + path + auth + status + response` 合同注册表；远端新增合同随对应批次进入注册表和动态测试。
- [x] 建立首个 B1 TypeScript server 编译入口、PostgreSQL 测试容器、事务/迁移契约和健康探针。

双基线详细证据见 `docs/architecture/B0-GitHub双基线验证记录.md`。

## 8. B2 验收证据

- [x] 新增公开目录五层切片：`public-catalog-routes → public-catalog-service → public-catalog Context ← PostgreSQL/Memory Repository`。
- [x] PostgreSQL 迁移建立分类、分类属性、商品、规格、评价、作品搜索、市场体验版本和条目，并建立全文/稳定分页索引。
- [x] `/api/product-categories`、`/api/products`、`/api/products/:productId/detail`、`/api/search` 和 `/api/market/experience` 已进入 B2 版本化合约。
- [x] 前端商品详情可按稳定 ID 直达和刷新；发现页统一搜索、市场体验均通过 Feature API 获取，演示 Fixture 仅在显式演示模式使用。
- [x] `pnpm verify:postgres` 通过：运行时 4/4、公开目录真实 PostgreSQL 集成 5/5，健康与 readiness 探针通过。
- [x] `pnpm verify` 通过：154 个单测、6 个 Playwright E2E、58 个服务端模块架构门禁和生产构建通过；Lint 为 0 error、36 个既有 warning。
- [x] `.env.local` 仍由 `.gitignore` 排除；本批未引入双写，未配置 `DATABASE_URL` 时不会把 PostgreSQL 失败伪装为 PostgreSQL 成功。

B0/B1/B2 已完成；目录业务写路径仍保持原实现，直到对应 B4/B5 批次完成事务与权限验收。

## 9. B3 验收证据

- [x] 建立通用 OIDC/JWT `IdentityProvider`，本地校验 ES256/RS256/EdDSA、issuer、audience、过期时间和 JWKS；旧 Supabase Auth 仅作为身份提供方迁移兼容，不再作为 B3 账号数据仓库。
- [x] 服务端从受保护的 `app_metadata` 解析平台角色；管理员接口同时要求 `admin` 与 `aal2`，普通角色和弱认证管理员均返回 403。
- [x] PostgreSQL 迁移建立身份映射、角色、账号偏好、幂等记录、数据导出、注销冷静期和最小化安全事件；账号表启用用户上下文 RLS，并且 Repository 仍显式限定 `user_id`。
- [x] `/api/account`、资料、偏好、导出/下载、注销/撤销共 8 个 endpoint 已进入 B3 合约；资料与偏好使用乐观版本和幂等指纹，冲突返回 409。
- [x] 前端增加 401 单次会话恢复、MFA 登录门禁、管理员强制绑定、多个/备用 TOTP 选择与管理，以及 PostgreSQL 账号中心；演示模式继续使用原本地设置。
- [x] 真实 PostgreSQL 账号契约 4/4 通过：两账号资料和偏好零交叉、幂等同载荷重放、异载荷 409、跨账号导出拒绝、7 天注销冷静期和撤销均已验证。
- [x] JWT 真签名、最近认证、角色/AAL2、前端 API、路由和会话恢复均有独立单测；`pnpm verify` 通过 164 个单测、6 个 E2E、64 模块架构门禁和生产构建，Lint 0 error、36 个既有 warning。

B0–B3 已完成。B3 不改变现有登录注册界面，身份提供方可在后续替换而不改业务 Repository。

## 10. B4 验收证据

- [x] 建立 `merchant-catalog-routes → merchant-catalog-service → merchant-catalog Context → PostgreSQL/Memory Repository` 五层切片；API 与 Orchestration 均不直接访问数据库。
- [x] PostgreSQL 迁移建立店铺申请与治理事件、资质生命周期、制造档案、唯一商品模板、目录任务、任务项、幂等指纹和 Worker 租约字段；商家私有表启用 owner RLS。
- [x] 店铺审批和恢复营业必须先有有效或 30 天内到期的资质；管理员写操作要求 `admin + aal2`，状态转换和相同幂等键异载荷均返回 409。
- [x] 制造档案启用时要求设备、材料、工艺、限制和质检完整；商品模板仅可在已上架、可定制商品且制造绑定匹配时启用，制造能力变更会自动停用不兼容模板。
- [x] 批量目录任务在事务内记录任务、逐项前后快照、幂等指纹和租约；导入保持现有 `/api/products/import` 入口与响应兼容，并支持安全回滚草稿/待审核导入商品。
- [x] 前端平台店铺治理补齐资质、停用/恢复和历史记录；商家商品管理补齐制造档案与商品模板配置，原有新增、编辑、规格、导入和审核交互保持不变。
- [x] 真实 PostgreSQL 契约 3/3 通过：申请/资质/AAL2/店铺隔离、制造绑定、目录任务同载荷重放/异载荷 409/回滚均已验证；运行时健康与 readiness 探针通过。
- [x] `pnpm verify` 通过：167 个单测、6 个 Playwright E2E、69 个服务端模块架构门禁和生产构建通过；Lint 为 0 error、37 个 warning。

B0–B4 已完成。B5 将把单品/规格写入、库存流水与告警、审核版本和商品写幂等迁入同一 PostgreSQL 事务边界。

## 11. B5 验收证据

- [x] 建立 `product-governance-routes → product-governance-service → product-governance Context → PostgreSQL/Memory Repository` 五层切片；单品、规格、组合生成、库存流水、审核版本与批量审核不再回落旧 Supabase handler。
- [x] PostgreSQL 迁移建立不可变商品审核版本、写幂等回执、规格 SKU/条码/销售属性唯一约束、追加式库存流水和平台批量审核记录；库存流水由数据库触发器阻止更新或删除。
- [x] 商家商品写入采用 `expected_updated_at` 乐观锁；同一幂等键同载荷可重放、异载荷返回 409；待审核快照锁定，平台单件/批量审核均校验当前审核版本。
- [x] 规格组合支持 1–3 个销售属性、最多 100 个笛卡尔积组合，重复销售属性组合安全跳过；商家页保留单规格编辑并增加通用批量组合生成器。
- [x] 库存中心展示缺货/临界/低库存告警与不可变流水；平台商品审核页增加最多 50 件的批量通过/驳回入口，原单件审核交互保持兼容。
- [x] 真实 PostgreSQL 契约 5/5 通过：商品写重放与冲突、审核快照、并发乐观锁、库存流水不可变、规格组合重放与重复跳过；运行时健康与 readiness 探针通过。
- [x] `pnpm verify` 通过：172 个单测、6 个 Playwright E2E、74 个服务端模块架构门禁和生产构建通过；Lint 为 0 error、38 个既有 warning。

B0–B6 已完成。B6 已将 AI 设计编排、持久任务 Worker、额度/成本、安全审计、人工任务和三视图会话迁入 TypeScript/PostgreSQL；任务通过数据库租约抢占，按供应商是否已调用结算额度，并提供独立 Worker 与内联 Worker 两种运行方式。

## 12. B7 验收证据

- [x] 建立 `commerce-routes → commerce-service → commerce Context → PostgreSQL/Memory Repository` 五层切片；PostgreSQL 模式下购物车、地址、结算、订单、履约和通知不再经过 Supabase。
- [x] PostgreSQL 迁移建立地址、购物车、订单、明细、多店履约、动作幂等回执、通知偏好和事务 Outbox；用户资源启用 RLS，Repository 查询仍显式限制账号归属。
- [x] 下单事务按稳定顺序锁定商品、商家和规格，从数据库重新核对价格版本与库存，原子创建多店履约、扣库存、清购物车、写库存流水和 Outbox。
- [x] 相同订单幂等键与相同载荷返回原订单，异载荷返回 409；取消/退款仅恢复尚未标记回补的明细，动作重放不会重复恢复库存或重复通知。
- [x] 后台确认支付明确返回 `PAYMENT_NOT_CONFIGURED`，不允许人工伪造资金事实；商家单笔与批量履约都校验店铺归属、合法状态、物流信息和幂等键。
- [x] 前端结算先调用 `/api/orders/preflight` 获取数据库价格版本，再提交订单；订单详情、地址编辑/删除、通知偏好和商家批量履约接口保持 GitHub endpoint 兼容。
- [x] 真实 PostgreSQL 契约 4/4 通过：双账号隔离、下单重放/冲突、库存仅扣还一次、支付伪造拒绝和 Outbox 投递均已验证；Memory Repository 2/2 通过。
- [x] `pnpm verify` 通过：181 个单测、6 个 Playwright E2E、86 个服务端模块架构门禁和生产构建通过；Lint 为 0 error、38 个既有 warning。

B0–B7 已完成。B8 将迁移内容发布、申诉、互动、举报、滥用控制、互动通知和作品库。

## 13. B8 验收证据

- [x] 建立 `content-community-routes → content-community-service → content-community Context → PostgreSQL Repository` 五层切片；PostgreSQL 模式下私人作品、商品收藏、公开内容流、评论和治理不再回落 Supabase。
- [x] PostgreSQL 迁移建立发布版本与申诉、关注/点赞/收藏/评论/分享、举报、治理事件和内容通知 Outbox；用户资源同时使用 RLS 和显式账号条件。
- [x] 发布、撤回、平台审核与申诉均使用版本检查、事务锁和幂等指纹；重放不重复增加点赞、评论、分享计数或通知。
- [x] 内容安全 Context 执行发布/评论预检、互动限流、自我举报拒绝和合法状态转换；管理操作继续要求管理员角色与 AAL2。
- [x] 非演示环境的发现页读取真实内容流，点赞、收藏、关注、评论和分享调用真实 API；个人中心增加发布、修改、撤回和驳回申诉入口，演示交互保持不变。
- [x] 真实 PostgreSQL 契约 4/4 通过：双账号私人资产隔离、发布/撤回幂等与版本冲突、互动重放不重复计数、举报/隐藏/申诉/恢复全链路。
- [x] `pnpm verify` 通过：186 个单测、6 个 Playwright E2E、90 个服务端模块架构门禁和生产构建通过；Lint 为 0 error、38 个既有 warning。

B0–B8 已完成。B9 迁移售后、物流、退款事实、结算批次与对账。

## 14. B9 验收证据

- [x] 建立 `after-sales/settlement routes → services → Context → PostgreSQL Repository ← Refund Engine` 五层切片；售后、对话、退款事实、结算和对账不再经过 Supabase。
- [x] PostgreSQL 迁移建立售后状态/事件/消息、真实支付与退款 Provider 事件、不可变结算台账、批次、渠道对账和双人复核调账；关键证据表禁止更新或删除。
- [x] 后台 `confirm_refund`/`fail_refund` 一律拒绝；只有 Stripe API 结果或通过 HMAC、时间窗验证的 Webhook 能写入资金结果，未配置渠道时 `prepare_refund` 不改变售后状态。
- [x] 用户订单详情、商家/平台订单后台增加售后入口，商家工作台增加真实结算账本；演示订单因没有 `remoteId` 不发真实请求，原有演示交互不变。
- [x] 结算按完成履约追加销售/佣金流水，退款成功追加冲销流水；批次创建可幂等重放，创建人与审批人分离，打款必须有渠道和凭证，对账差异可申请并由另一管理员复核。
- [x] 真实 PostgreSQL 契约 4/4 通过：售后隔离/幂等、对话可见性、Provider 重放与库存/退款流水、结算批次/对账/调账全链路；`verify:postgres` 的九组数据库套件与运行时探针全部通过。
- [x] `pnpm verify` 通过：190 个单测、6 个 Playwright E2E、99 个服务端模块架构门禁和生产构建通过；Lint 为 0 error、39 个 warning。

## 15. B10 验收证据

- PostgreSQL 迁移 `0009_platform_governance` 建立平台角色、一次性灾备接管、策略资源、策略事件和不可变审计表；旧身份提供商只负责认证声明，细粒度授权来自数据库。
- API 保持 GitHub 功能线的 `/api/admin/access`、`overview`、`roles`、`takeover-*`、`audit-events`、`policy-governance/*` 与 `/api/merchant/policy-options` 路径，合同版本提升为 `2026-08-02-b10`。
- 平台操作强制 AAL2；角色按最小权限展开；最后一个有效 `super_admin` 不可撤销；接管凭证只保存 SHA-256 哈希并且只能消费一次。
- 品牌、IP 授权和敏感词规则使用幂等、带版本的原子状态变更；有效 IP 授权必须有私有证据路径且处于生效期，商家只能读取自己店铺的有效选项。
- 新增 `PlatformAdminCenterPage`，提供队列总览、角色分配、灾备接管、策略治理和脱敏审计入口；根路由只增加稳定 URL `/admin/platform`。
- `pnpm verify` 通过：193 个单测通过、41 个环境测试跳过、6 个 Playwright E2E 通过、生产构建通过、架构门禁检查 103 个服务端模块。

## 16. B11 验收证据

- PostgreSQL 迁移 `0010_observability_release` 建立体验指标、匿名转化漏斗、SLO 状态、不可变告警事件、告警投递任务、尝试与人工重排证据；客户端指标保留 7 天、漏斗事实保留 30 天并分批清理。
- API 保持 GitHub 功能线的 `/api/telemetry/*` 与 `/api/admin/operations/*` 路径，合同版本提升为 `2026-08-02-b11`；遥测只接收白名单字段，漏斗不保存用户标识并强制分析同意。
- SLO 状态转换和告警 Outbox 在同一数据库事务中提交；投递任务使用租约、指数退避、最大尝试、死信和幂等人工重排，供应商引用只保存 SHA-256 摘要。
- 告警 Adapter 未配置时明确失败关闭，不伪造投递成功；生产就绪探针检查数据库 schema、Worker release 和告警通道配置。
- 平台管理页增加体验、漏斗和告警运维视图；浏览器遥测仅采集路由分组、性能值和 API surface/outcome，不上传 URL、错误正文、token、地址或其他 PII。
- `pnpm verify` 通过：198 个单测、6 个 Playwright E2E、108 个服务端模块架构门禁和生产构建通过；真实 PostgreSQL 的 11 组数据库套件及健康/就绪探针通过。

## 17. B12 验收证据

- 同步 GitHub `a7d69d2` 的 IDO 品牌资产并建立 `brand`/`IdoBrand`/`OptimizedImage` 共享组件；登录页接入统一应用图标，原登录、注册和找回密码交互未改变。
- 商品集合、试穿模型和首页视频海报共 36 张 PNG 替换为 WebP，引用全部迁移；公共媒体从约 84.44 MiB 降至 24.79 MiB，首页海报总量 0.41 MiB。
- 新增 bundle/media budget 并纳入 `pnpm verify`：入口 JS 328.63 KiB（gzip 94.22 KiB），首屏 JS 663.06 KiB（gzip 192.95 KiB），首屏 CSS 165.96 KiB（gzip 25.09 KiB）。
- 新增 axe WCAG serious/critical 门禁、320px 横向溢出检查和两个稳定视觉基线；发现并修复创作页 AI 额度异常提示的颜色对比度问题。
- `/api/products/assets` 迁入 TypeScript 的 API → Orchestration → Context ← ObjectStorage 切片，先校验账号角色、店铺归属、文件大小和真实文件签名；存储未配置时明确返回 503，不伪造上传成功。
- production/staging 现在强制要求 `DATABASE_URL`，本地 JSON 业务路由只允许显式 Demo 运行模式；API 合同版本已在移动端地址/购物车幂等回执落地后提升为 `2026-08-13-b13`。运行时身份与对象存储随后已分别切换到 Keycloak OIDC 和标准 S3 Adapter。
- `pnpm verify` 通过：207 个单测、10 个 Playwright E2E、111 个服务端模块架构门禁、生产构建和两项资源预算通过；`pnpm verify:postgres` 的 11 组真实 PostgreSQL 契约及健康/就绪探针通过。

B0–B12 已完成。GitHub `a7d69d2` 功能已同步到 TypeScript/PostgreSQL 五层主线；下一里程碑是外部环境凭据、真实对象存储、真实支付和正式发布演练，不再属于结构同步范围。
