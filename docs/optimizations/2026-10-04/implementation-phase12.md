# IDO 4.2：第十二批——混合退款金额分配与独立复核

日期：2026-10-04。继续 F07，补齐第九批 `REFUND_ITEM_ALLOCATION_REQUIRED` 所缺的可审计金额分配流程。完成服务端接口、证据存储、独立复核与三渠道共同额度校验的本地代码。消费者 APP、Web 页面与管理端页面均未改；没有构建安装包、发布 OTA、部署、安装线上数据库结构、启用支付渠道或执行真实退款。

## 基线与提交

- 工作树：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；分支：`codex/mobile-ux-3-20260919`。
- 修改前基线：`bd03dac73bbb2a3264e302fba3f25b543a237182`。
- 检查点：`checkpoint/uiux-42-phase12-20261004`。
- 逻辑和测试提交：`5b295b037d33dc744dd71d3866552dfd57c193ea`。
- 无依赖、原生 SDK、Expo 配置、既有迁移或渠道参数变更。原有三个 `__pycache__` 目录保留。

## 问题与结果

同一店铺履约单有 30 元和 70 元两件商品，历史履约级退款共 20 元时，仅凭总额和库存范围无法判断哪件商品已退多少。第九批会阻止后续单商品退款。本批允许平台财务提交明确的逐项分配，经另一名财务人员复核后成为后续额度校验的依据。例如审核确认 20 元全部属于第一件商品后，第一件仅剩 10 元额度，11 元仍被拒绝。

1. 只受理已成功、履约级、包含 2–100 个订单项且原始快照完整的退款。逐项范围摘要、订单／履约／支付归属、币种、当前商品和原行金额必须相符。退款中、失败、缺证据或价格变化不通过；不会按比例、任选商品或从库存数量猜分配。
2. 每个原订单项都必须明确填写整数分，零金额也保留。合计须精确等于原退款总额，各项不得超过原行金额；提交与审核均重查已有退款占额。待处理、处理中和成功退款继续计入额度，确认失败沿用原释放规则。
3. 每笔退款最多一个待审或已批准方案，拒绝后可提交新的方案，总尝试上限为 20 次。申请人不能批准或拒绝自己的申请；复核后形成不可修改、不可删除的独立记录。方案保留原退款快照、分配明细、证据引用、原因、申请人、审核人、审核意见、时间和幂等指纹。
4. 查看要求管理员 AAL2 和当前 `platform.finance.read`；提交／复核要求 `platform.finance.manage`。审计角色只能读，订单操作员不能借售后权限操作资金分配。每次请求、包括幂等回放，重新读取岗位权限；缺少治理依赖、权限读取故障或撤权均不执行仓库操作。
5. 幂等键按操作人保存；同键同内容返回原方案或审核结果，不重复写入。同键改内容明确冲突。分配与退款授权共用履约锁，两个审核请求只能成功一次；审核时遇到迟到资金事实导致余款不足，方案保持待审。
6. Stripe 通用退款、支付宝和微信候选授权继续经过同一订单项额度检查。只有已独立批准、摘要与当前原始记录仍相符的分配才计入；待审／拒绝方案无效，多笔历史退款仅审核其中一笔也不能跳过其他未分配记录。原支付总额和店铺履约总额保护保留。
7. 分配本身不生成新的退款指令，不改变付款或售后状态，不恢复库存、不重写旧退款金额。已发生的渠道资金事实仍由原查证／回调投影流程接收，不以新分配校验拒收已发生资金。

当前范围是订单项金额归属，订单项仍可包含多件数量。没有新增按单件数量退款、运费／优惠分摊、凭证上传或已批准分配更正流程；证据引用为受控内部材料标识，接口不会上传或抓取材料。

## 接口与数据库启用边界

所有接口位于平台管理命名空间，返回 `Cache-Control: no-store`。写入要求请求头 `Idempotency-Key` 与正文 `idempotency_key` 一致，成功返回 `X-Idempotency-Key`、`X-Idempotency-Replayed`；首次创建为 201，复核和回放为 200。

| 方法／路径 | 用途 |
|---|---|
| `GET /api/admin/refund-item-allocations/refunds/:refundId` | 读取当前原退款快照、`sourceFingerprint` 和已有分配方案 |
| `POST /api/admin/refund-item-allocations/refunds/:refundId/proposals` | 提交分配：`sourceFingerprint`、`items[{orderItemId,amountMinor}]`、`reason`、`evidenceRef`、`idempotency_key` |
| `GET /api/admin/refund-item-allocations/proposals/:proposalId` | 回读方案及独立审核记录；即使原商品后来变化，仍可读取原审计记录 |
| `POST /api/admin/refund-item-allocations/proposals/:proposalId/review` | 另一名财务提交 `decision: approve/reject`、`note`、`idempotency_key` |

新增独立 `refund_item_allocation` schema overlay，版本为 1；不修改历史迁移，不占用已有候选迁移序号。`server/storage/postgres/refund-item-allocation-schema.ts` 的 `installRefundItemAllocationSchema` 仅供明确的迁移管理操作调用，使用事务和既有迁移锁；服务启动与业务请求都不执行 DDL。本批仅在本机临时测试库安装，未在任何线上或 staging 库安装。

启用前需受控安装 overlay、核对版本／摘要／保护函数与触发器，并配置运行账号的必要 schema 和表权限。运行时会检查结构版本及不可变保护。完全未安装时，新分配接口明确返回 `REFUND_ALLOCATION_SCHEMA_REQUIRED`；旧退款检查继续按原规则阻止缺少分配依据的单商品退款。若存在不完整或保护异常的结构，禁止使用分配，不假装验证成功。

主服务已加入路由装配代码；管理页面操作入口仍待接入。本记录不将“代码已装配”视作线上已开放。

## 验证

**19 个测试文件，295 项通过，无失败或跳过。** 重复运行不累计计数。

| 范围 | 文件／测试数 | 结果 |
|---|---:|---|
| 订单项退款与新分配 PostgreSQL | 1／48 | 原有 25 项保留，新增 23 项覆盖三渠道按准确余款授权、待审阻止、超额、明细合计、重复／外部商品、自审、拒绝重提、原始数据变化、迟到资金事实、多笔历史退款、并发审核、幂等和数据库证据保护 |
| 既有履约额度与消费者资格 PostgreSQL | 2／51 | 没有安装新 overlay 的环境仍按原规则工作，35＋16 项通过 |
| 既有售后结算、库存授权、库存补偿 PostgreSQL | 3／41 | 23＋11＋7 项通过，逐文件独立临时库 |
| 分配权限／路由与既有售后、三渠道单元回归 | 13／155 | 新增 22 项，包括 AAL2、岗位权限、撤权、未知权限、整数分输入、只读与幂等头合同 |

新集成测试含真实本机 HTTP→服务→PostgreSQL 的读取、提交、自审拒绝、另一人审核、幂等回放和撤权拒绝。HTTP 身份与财务权限为合成测试主体，渠道传输沿用本地替身，不代表真实 OIDC、支付渠道或资金验收。数据库测试只连接 loopback；自建库与旧测试专用库均已清理，容器恢复为原停止状态。

- 完整服务端 TypeScript、改动代码和测试的严格定向类型检查通过。修正了被检查的既有测试辅助函数默认 UUID 参数推导过窄的问题，没有降低类型规则。
- 改动 TS 源文件和测试 ESLint 0 错误、0 警告；主服务 `node --check` 通过。初始路由的跨层类型导入被门禁检出，已按现有路由结构改为自包含接口，最终架构检查通过：518 个服务端模块，无反向依赖、数据库越层或循环依赖。
- 移动端 guardrails 和 staging binding 原始 Node 脚本通过；沿用既有 pnpm 包装器版本不匹配限制，未升级依赖。原 `mobileOidcAdapter.ts` 526 行、`App.tsx` 513 行职责阈值提示保留，本批未改这些文件。
- `git diff --check` 通过，`apps/mobile` 与 `src` 无改动。未执行构建、发布或真机检查。第十一批记录的全量 Web 类型债务本批未处理，不宣称全量发布门禁通过。

关键验证命令：

```powershell
node node_modules/vitest/vitest.mjs run --project ordinary tests/integration/refund-order-item-amount-postgres.test.ts --reporter=verbose
node node_modules/vitest/vitest.mjs run --project ordinary tests/integration/refund-fulfillment-amount-postgres.test.ts tests/integration/after-sale-refund-eligibility-postgres.test.ts --reporter=dot
# 旧库测试由本机 runner 逐文件分配 TEST_DATABASE_URL 临时库，连接凭据不写入文档。
node node_modules/vitest/vitest.mjs run --project ordinary tests/unit/refund-item-allocation.test.ts tests/unit/refund-finance-authorization.test.ts tests/unit/after-sale-refund-eligibility.test.ts tests/unit/after-sale-approved-amount.test.ts tests/unit/after-sales-settlement.test.ts tests/unit/after-sales-consumer-authority.test.ts tests/unit/after-sales-routes.test.ts tests/unit/after-sales-message-authority.test.ts tests/unit/after-sales-web-api.test.ts tests/unit/alipay-refund-business.test.ts tests/unit/wechatpay-refund-business.test.ts tests/unit/alipay-refund-candidate.test.ts tests/unit/wechatpay-refund-candidate.test.ts --reporter=dot
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.server.json
node scripts/check-architecture.mjs
node scripts/check-mobile-guardrails.mjs
node scripts/check-mobile-staging-build-binding.mjs
node --check server/bootstrap.mjs
git diff --check
```

## 后续与回退

下一批继续店铺履约权威状态和平台金额分配的操作入口；商家／平台功能属于用户已有优化授权范围，消费者 APP UI 仍遵守具体批准边界。APP 售后页面、第五批与本批 schema 的受控部署、真实支付渠道准入、匹配安装包和真实限额交易／退款验收分别保留。

回退使用审查后的 `git revert 5b295b037d33dc744dd71d3866552dfd57c193ea`，不重置其他批次。旧代码恢复为缺少金额分配依据时阻止后续单商品退款。若将来已有真实分配记录，必须保留审计 schema 与原始证据，不用删库／删表撤销核准记录；另行审核已批准分配的更正与兼容方案。此次没有线上数据库或远程业务状态需要回退，Git 不会自动回滚服务或安装包。
