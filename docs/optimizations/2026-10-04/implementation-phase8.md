# IDO 4.2：第八批——退款申请资格与剩余金额

日期：2026-10-04。继续 F07-F，补齐消费者退款申请前的服务器资格查询，并修复部分退款后的新申请仍记录原履约总额、重复申请暴露数据库约束错误的问题。仅修改服务端、测试和文档；APP UI、组件、布局及客户端代码均未改，没有构建安装包、发布 OTA、部署或执行真实交易。

## 基线与提交

- 活动工作树：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；分支：`codex/mobile-ux-3-20260919`。
- 修改前基线：`ba37afae34736b424e1267ddfc880562f3103587`。
- 检查点：`checkpoint/uiux-42-phase8-20261004`。
- 逻辑和测试提交：`6c5b33c5c76c5c333385f1aed2ff0f4719238a6b`。
- 无依赖、原生 SDK、Expo 配置、数据库 schema 或渠道配置变更；三个既有 `__pycache__` 目录未纳入提交。

## 问题与修复

旧创建接口只检查履约状态，并始终把履约单 `subtotal` 写成申请金额。50 元履约单已退 40 元，再次申请时仍记为 50 元；订单支付状态异常时也可能只因履约快照为已支付就建单。不同幂等键并发申请同一履约单，则由唯一索引报 `23505`。这些行为已在修复前用隔离 PostgreSQL 复现。

1. 新增 `GET /api/after-sales/fulfillments/:id/refund-eligibility`，复用既有认证和售后服务。只读取当前账号所属履约单；未知或他人资源统一返回 404，商家／平台路由不开放此消费者入口。
2. 单条 SQL 读取同一快照中的履约、支付、历史退款及活动售后。计算金额取“本履约剩余额度”和“成功支付剩余额度”较小值，使用数据库 `numeric` 运算；已退、待处理和处理中的退款均占额，确认失败不占额。已全额退款的支付不会因明细不完整而重新出现余额。
3. 没有成功支付记录、多笔成功支付需要核对、金额／币种归属异常时，返回不符合申请条件的原因，不能确定的可退金额为 `null`，不冒充 0 元或可退款。退款记录单位异常时已退、退款中金额也为 `null`。
4. 创建退款申请时先锁定履约单，再重新读取上述快照；不接受前端金额、币种或先前查询作为申请金额依据。`cancel_refund`、`refund_only`、`return_refund` 的 `requested_amount` 使用当时剩余额度；这只是申请金额，仍需审核和执行退款时再次校验。
5. 活动售后返回 `AFTER_SALE_ALREADY_ACTIVE`，不依赖裸数据库错误。不同意图并发时只建立一份申请、事件、幂等回执和通知；相同幂等键仍返回原申请，即使后续金额或状态已经变化。
6. 换货、补发继续按既有规则处理，不因退款金额为零而直接取消申请资格。没有新增普通／定制商品的退货政策、售后期限、逐商品分摊或退款渠道开放规则。

接口返回 `fulfillment_id`、`order_id`、`currency`、`eligible`、`reason`、`available_amount`、`refunded_amount`、`pending_refund_amount`、`active_request_id` 和 `as_of`；响应设置 `Cache-Control: no-store`。不返回账号、店铺、支付流水标识、商户密钥或审核内部材料。`eligible` 仅表示该快照允许提交履约级退款申请，不代表退款已获批、渠道已配置或资金已退回。

第七批退款授权保护继续保留。对应测试中超额批准样本明确标为旧版本已存在的申请，以验证即便历史申请金额偏大，最终授权仍能拦截；没有放宽正常创建接口。

## 验证

**16 个测试文件，205 项通过，无失败或跳过。** 重复运行不累计计数。

| 范围 | 文件／测试数 | 结果 |
|---|---:|---|
| 新增资格与创建金额 PostgreSQL 集成测试 | 1／30 | 普通及含定制信息的订单快照、金额重读、账号隔离、成功支付核对、退款状态、币种异常、已退清保护、并发和幂等均通过 |
| 第七批履约退款授权回归 | 1／16 | 通用 Stripe、支付宝／微信候选授权、占额、重试与并发保护通过 |
| 售后结算、退款库存授权、库存补偿 PostgreSQL 回归 | 3／41 | 23＋11＋7 项通过 |
| 资格路由及既有售后、消息、Web API、渠道契约单元测试 | 11／118 | 含新增 7 项，全部通过 |

- 服务端 TypeScript 检查通过，九个改动代码／测试文件 ESLint 0 错误、0 警告。
- 移动架构规约与 staging binding 脚本通过；服务端架构检查通过，510 个模块无循环依赖、反向依赖或数据库越层。检查中发现的类型文件循环引用已通过调整依赖方向修复，没有关闭检查。
- 沿用此前的 pnpm 包装器版本限制，直接运行 `check:mobile-guardrails` 对应的两个 Node 脚本，未升级依赖；不声称 pnpm 包装命令本身通过。既有 `mobileOidcAdapter.ts` 526 行、`App.tsx` 513 行审查阈值警告保留，两文件未改。
- `git diff --check` 通过。所有数据库测试使用回环地址的隔离临时库，完成后确认清理，原容器恢复为停止状态。
- 定制样本验证共同订单／履约模型下的金额规则，没有重跑真实创作、定制下单及付款全链。渠道响应来自本地合成传输；测试不代表生产渠道装配、真实资金或真机验收。

主要检查命令（数据库测试由本地运行器提供隔离连接；本次均实际执行）：

```powershell
node node_modules/vitest/vitest.mjs run --project ordinary tests/integration/after-sale-refund-eligibility-postgres.test.ts --reporter=verbose
node node_modules/vitest/vitest.mjs run --project ordinary tests/integration/refund-fulfillment-amount-postgres.test.ts --reporter=verbose
# 既有三个 PostgreSQL 文件分别使用独立 TEST_DATABASE_URL 临时库：
node node_modules/vitest/vitest.mjs run --project ordinary tests/integration/after-sales-settlement-postgres.test.ts --reporter=verbose --hookTimeout=90000
node node_modules/vitest/vitest.mjs run --project ordinary tests/integration/refund-inventory-authority-postgres.test.ts --reporter=verbose --hookTimeout=90000
node node_modules/vitest/vitest.mjs run --project ordinary tests/integration/refund-inventory-compensation-postgres.test.ts --reporter=verbose --hookTimeout=90000
node node_modules/vitest/vitest.mjs run --project ordinary tests/unit/after-sale-refund-eligibility.test.ts tests/unit/after-sale-approved-amount.test.ts tests/unit/after-sales-settlement.test.ts tests/unit/after-sales-consumer-authority.test.ts tests/unit/after-sales-routes.test.ts tests/unit/after-sales-message-authority.test.ts tests/unit/after-sales-web-api.test.ts tests/unit/alipay-refund-business.test.ts tests/unit/wechatpay-refund-business.test.ts tests/unit/alipay-refund-candidate.test.ts tests/unit/wechatpay-refund-candidate.test.ts --reporter=dot
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.server.json
node node_modules/eslint/bin/eslint.js server/context/after-sale-refund-eligibility.ts server/context/after-sales.ts server/orchestration/after-sales-service.ts server/api/routes/after-sales-routes.ts server/storage/postgres/after-sale-refund-eligibility.ts server/storage/postgres/after-sales-repository.ts tests/integration/after-sale-refund-eligibility-postgres.test.ts tests/integration/refund-fulfillment-amount-postgres.test.ts tests/unit/after-sale-refund-eligibility.test.ts
node scripts/check-mobile-guardrails.mjs
node scripts/check-mobile-staging-build-binding.mjs
node scripts/check-architecture.mjs
git diff --check
```

## 剩余范围与回退

本批完成服务器退款申请资格与金额校验，没有把新接口接入 APP 呈现，也没有关闭 F07。下一批继续核对商品与履约单混合退款范围的金额分配、通用售后与支付宝／微信候选退款命令的实际装配及平台财务权限。客户端 typed 读取和申请控制逻辑可按既有非可视授权推进；新增或修改售后表单、列表、布局仍需具体批准。

退款政策、逐商品金额、运费／优惠分摊、第五批 schema overlay 部署、渠道正式准入及真实限额交易／退款和真机验收分别保留，不用资格查询成功替代这些门禁。

回退采用审查后的 `git revert 6c5b33c5c76c5c333385f1aed2ff0f4719238a6b`；会移除新接口及申请时剩余金额保护，但保留第七批退款授权保护。本次没有线上数据库、渠道或安装包变更；Git 回退不会自动回退任何已部署环境。
