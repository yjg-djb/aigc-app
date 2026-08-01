# B0 GitHub 双基线验证记录

- 日期：2026-08-02
- 执行环境：Windows / Node.js `v24.15.0` / pnpm `11.9.0`
- 结构基线：`e8331a039618495ce11f82184760e801f8328eb7`
- GitHub 功能基线：`a7d69d2f433fcb9b6d32a4152a674c0ca2a0f35e`
- 集成分支：`sync/a7d69d2-ts-postgres`
- 集成检查点：`d0b1279945103e4a6fecc5a585b83a9946910c63`

## 1. 结论

结构基线是当前可交付绿线；GitHub 功能基线是功能、API、迁移和测试的证据源，但不是可直接发布的绿线。

两条线不得直接 merge。GitHub 功能必须按迁移矩阵逐个垂直切片进入 TypeScript/PostgreSQL 五层结构，并在每批重新满足本地质量门禁。

## 2. 结构基线验证

在 `D:\AIAIGC-DISIGN\aigc-app` 的 `sync/a7d69d2-ts-postgres` 分支执行：

```text
pnpm verify
```

| 门禁 | 结果 |
|---|---|
| TypeScript | 通过 |
| ESLint | 通过，0 error、37 个既有 warning |
| 架构门禁 | 通过；43 个服务端模块无反向依赖、数据库越层或循环依赖 |
| Unit | 22 个文件、133 个测试全部通过 |
| Production build | 通过；1742 个模块完成转换 |
| Playwright E2E | 5/5 通过 |

该结果证明 ADR-0001 的现有结构在同步前仍可独立构建和运行。

## 3. GitHub 功能基线验证

只读对照工作树：`D:\AIAIGC-DISIGN\aigc-app-upstream-a7d69d2`。

### 3.1 安装与构建

| 命令 | 结果 |
|---|---|
| `pnpm install --frozen-lockfile` | 通过；锁文件和供应链策略通过，安装 447 个包 |
| `pnpm build` | 通过；1831 个模块完成转换，bundle/media budget 通过 |
| `pnpm check` | 未通过；TypeScript 和 ESLint 通过，Unit 阶段失败 |
| `pnpm test:e2e` | 未通过；70 个用例中 51 通过、13 失败、6 跳过 |

### 3.2 Unit 失败证据

Unit 汇总为 209 个测试文件：200 通过、9 失败；835 个测试中 829 通过、6 失败。

其中 4 个失败套件没有进入测试体，在导入 `server/services/asset-storage.mjs` 时抛出 `supabaseUrl is required`：

- `contentPublicationDatabase`
- `contentSafetyQueueDatabase`
- `productReviewQueueDatabase`
- `storeGovernanceReadModelDatabase`

另外 6 个断言失败主要暴露 Windows 换行和脚本解析的可移植性问题：

- `deploymentPackage`
- `orderHttpRecoveryScript`
- `orderInventoryRestorationScript`（2 个）
- `roleIsolationScript`
- `policyGovernanceReadModelMigration`

这些失败应转换为新 TypeScript/PostgreSQL 实现的回归要求，不应通过复制旧运行时或放宽断言来掩盖。

### 3.3 E2E 失败证据

13 个失败集中在以下可见行为：

- 认证壳：根路径未呈现测试期望的 IDO 标识或登录入口，影响桌面、移动端、无障碍、缩放、减少动画和视觉基线。
- 消费者购物车：加入购物车后未出现期望文案 `已加入购物车并同步`。
- 商家发布旅程：未呈现期望文案 `当前账号还没有已审核通过的店铺。`。

因此“远端生产构建通过”只证明代码可打包，不等于完整交互已经稳定。

## 4. 静态 API 路由盘点

以下数字通过扫描路由模块中的 `/api/` 字符串和正则表达式得到。它用于检查迁移覆盖面，不等同于已经锁定 method、状态码和响应体的动态合同。

### 4.1 结构基线

| 路由模块 | 路由表达式数 |
|---|---:|
| `address-routes.mjs` | 1 |
| `ai-routes.mjs` | 4 |
| `cart-routes.mjs` | 3 |
| `catalog-routes.mjs` | 9 |
| `creation-routes.mjs` | 1 |
| `favorite-routes.mjs` | 2 |
| `notification-routes.mjs` | 2 |
| `order-management-routes.mjs` | 4 |
| `order-routes.mjs` | 1 |
| `store-routes.mjs` | 3 |
| `system-routes.mjs` | 1 |
| **合计** | **31** |

### 4.2 GitHub 功能基线

| 路由模块 | 路由表达式数 | 迁移批次 |
|---|---:|---|
| `account.mjs` | 7 | B3 |
| `after-sales.mjs` | 12 | B9 |
| `ai.mjs` | 16 | B6 |
| `alert-delivery-operations.mjs` | 3 | B11 |
| `catalog.mjs` | 30 | B2/B4/B5 |
| `client-telemetry.mjs` | 2 | B11 |
| `content-interactions.mjs` | 5 | B8 |
| `content-publication.mjs` | 8 | B8 |
| `content-safety.mjs` | 5 | B8/B10 |
| `conversion-funnel.mjs` | 2 | B11 |
| `discovery-search.mjs` | 2 | B2 |
| `library.mjs` | 9 | B8 |
| `market-experience.mjs` | 3 | B2 |
| `notifications.mjs` | 3 | B7/B8 |
| `operations.mjs` | 2 | B11 |
| `orders.mjs` | 9 | B7/B9 |
| `payment-webhooks.mjs` | 1 | B9 |
| `platform-admin.mjs` | 7 | B10 |
| `policy-governance.mjs` | 4 | B10 |
| `settlements.mjs` | 7 | B9 |
| **合计** | **137** | **20/20 模块已分批** |

## 5. B0 退出状态

已满足：

- 两个 SHA、三个安全分支和只读对照工作树可定位。
- 两条基线已在同一机器和工具链完成安装、构建及测试实测。
- 本地结构线保持全绿。
- 远端 20 个路由模块已全部归入 B2-B11。
- 远端自身的 Unit/E2E 失败已记录，不会被误称为稳定发布基线。

B0 已满足：当前 API 已建立按 `method + path + auth + status + success/error shape` 组织的版本化合同注册表；远端 20 个路由模块已经全部分配到 B2-B11，其新增合同在对应垂直切片迁移时进入注册表和动态测试。远端基线自身未通过的接口测试保留为迁移失败证据，不作为可发布快照。

## 6. B1 首个运行时检查点

已建立并实测：

- `server/bootstrap.ts` 已纳入 strict TypeScript project reference。
- `Database`、`QueryExecutor`、`TransactionManager` 位于 Core；`pg` 连接池实现位于 Storage。
- 迁移账本使用事务内 advisory lock，重复迁移不重放，checksum 漂移会拒绝启动。
- `/api/health` 可返回实时 PostgreSQL 配置、连通性、数据库名和延迟。
- TypeScript HTTP 外壳已实现精确 CORS、读写分离限流、统一 request/trace ID、脱敏 JSON 日志、优雅停机和 readiness/release/schema 探针。
- 当前 43 个 `method + path` 合同已在 `server/api/contracts.ts` 版本化并检查重复。
- `pnpm verify:postgres` 使用一次性 PostgreSQL 16 容器验证真实连接、迁移幂等、失败回滚、checksum 漂移和 HTTP 健康探针；不会读取或写入 Supabase。
- `pnpm verify` 继续通过：147 个常规测试、5 个 E2E 和生产构建通过；4 个 PG 集成用例在常规测试中显式跳过，并由 `verify:postgres` 独立全部执行。

业务 Repository 仍按原有切片使用 Supabase；只有新 PG 基础和迁移账本访问 `DATABASE_URL`。production/staging 继续保留原 Supabase fail-closed 门禁，直到首个业务读切片完成 PostgreSQL 迁移。这属于 B2 之后的渐进切换，不是 B1 缺口。

## 7. 下一实现任务

开始 B2，不迁业务写路径：

1. 建立目录、分类、市场体验和搜索 PostgreSQL schema/read model。
2. 用 Repository 契约测试验证分页、筛选、详情和搜索稳定性。
3. 对比旧实现与新 PG 实现的公开响应，再切换只读 endpoint。
4. 保持所有业务写路径不变，直到 B2 只读行为全绿。
