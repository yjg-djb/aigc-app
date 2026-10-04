# IDO 4.2：第七批——分店履约退款额度保护

日期：2026-10-04。继续 F07-E 的退款可退额核对，修复多店铺订单分次退款可能占用其他店铺金额的问题。仅修改服务端退款授权逻辑、测试和文档；没有修改 APP UI、依赖、原生 SDK、Expo 配置或数据库 schema，没有构建安装包、发布 OTA、部署或执行真实支付／退款。

## 基线与提交

- 活动工作树：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；分支：`codex/mobile-ux-3-20260919`。
- 修改前基线：`ed50acd0a0089a01097c96351d110c1a7494257a`。
- 检查点：`checkpoint/uiux-42-phase7-20261004`。
- 逻辑和测试提交：`67b1866b8460200faf1a09bdcf13c496f76ff18b`。
- 原有三个 `__pycache__` 目录保持原状，未纳入提交。

## 问题与修复

现有通用退款以及支付宝、微信候选退款授权会校验整笔支付的剩余金额，但没有统一限制同一店铺履约单的累计退款。例如订单 100 元分给两家店铺各 50 元，第一家已退 40 元，再申请 20 元时，整笔支付仍剩 60 元，原逻辑会继续授权，导致第一家累计退款超过自己的 50 元。

本地 PostgreSQL 测试先复现了三个授权路径均放行上述超额申请；加入保护后，三个路径均拒绝 20 元申请，仍允许剩余的 10 元。

1. 新增共享的 `assertRefundFulfillmentAmount`，在新退款绑定库存授权证据前核对履约单归属、币种和剩余额度。通用 Stripe 路径、支付宝和微信候选路径共用此检查。
2. 同一履约单的 `pending`、`processing`、`succeeded` 退款全部占用额度，跨支付提供方和商品范围累计；不会因为售后工单已关闭而漏算。确认失败的退款不占额。
3. 通用退款对渠道确认失败后的重试重新核对额度，防止失败期间其他退款已经占额后仍重放旧授权。相同幂等键的重复请求返回原记录，不重复扣占，也不重复创建退款命令。
4. 先锁定履约单，再以独立 SQL 语句读取退款记录，确保等待锁后能看到前一事务刚提交的占额。额度比较使用 PostgreSQL `numeric`，请求金额要求为精确到分的正数。
5. 超额、归属或币种异常时，在新增退款、命令、事件和通知前拒绝；已有渠道退款结果的投影处理不加此门禁，避免拒绝记录渠道已经发生的资金事实。原库存授权快照、补偿和结算逻辑保留并回归。

本批按现有履约单 `subtotal` 保护店铺总额度；未新增逐商品累计额度规则，也未调整运费、优惠等分摊政策。

## 验证

**12 个测试文件，161 项通过，无失败或跳过。** 重复运行不累计计数。

| 范围 | 文件／测试数 | 结果 |
|---|---:|---|
| 新增履约退款额度 PostgreSQL 集成测试 | 1／16 | 三渠道超额拒绝、准确余款放行及幂等回放；三种占额状态、跨渠道及已关闭工单、失败重试、其他店铺隔离、分金额、币种和归属异常、并发占额均通过 |
| 既有售后结算、库存授权和库存补偿 PostgreSQL 回归 | 3／41 | 23＋11＋7 项通过 |
| 既有售后批准金额、消费者授权、路由及支付宝／微信业务与候选契约 | 8／104 | 全部通过 |

- 服务端 TypeScript 检查通过；四个改动代码／测试文件 ESLint 0 错误、0 警告。
- 移动规约、staging binding、服务端分层检查通过（508 个服务端模块）。沿用已记录的 pnpm 包装器版本不匹配限制，直接运行 `check:mobile-guardrails` 对应的两个原始 Node 脚本，未升级工具或依赖，不声称 pnpm 包装命令本身通过。
- 移动规约仍提示 `mobileOidcAdapter.ts` 526 行、`App.tsx` 513 行超过审查阈值；两文件本批未改。
- `git diff --check` 通过。
- 数据库测试只使用本机回环 PostgreSQL 的隔离临时库，执行完成后确认清理并将原测试容器恢复为停止状态。支付宝／微信响应来自本地合成签名传输，Stripe 结果也是合成事实输入；没有请求真实渠道，不代表真实资金、生产装配或真机验收。

主要检查命令（PostgreSQL 测试需由本地隔离库运行器提供测试连接；缺少连接时相应测试会跳过，本次运行均已提供）：

```powershell
node node_modules/vitest/vitest.mjs run --project ordinary tests/integration/refund-fulfillment-amount-postgres.test.ts --reporter=verbose
# 以下三个文件分别在独立临时库执行，使用 TEST_DATABASE_URL：
node node_modules/vitest/vitest.mjs run --project ordinary tests/integration/after-sales-settlement-postgres.test.ts --reporter=verbose --hookTimeout=90000
node node_modules/vitest/vitest.mjs run --project ordinary tests/integration/refund-inventory-authority-postgres.test.ts --reporter=verbose --hookTimeout=90000
node node_modules/vitest/vitest.mjs run --project ordinary tests/integration/refund-inventory-compensation-postgres.test.ts --reporter=verbose --hookTimeout=90000
node node_modules/vitest/vitest.mjs run --project ordinary tests/unit/after-sale-approved-amount.test.ts tests/unit/after-sales-settlement.test.ts tests/unit/after-sales-consumer-authority.test.ts tests/unit/after-sales-routes.test.ts tests/unit/alipay-refund-business.test.ts tests/unit/wechatpay-refund-business.test.ts tests/unit/alipay-refund-candidate.test.ts tests/unit/wechatpay-refund-candidate.test.ts --reporter=dot
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.server.json
node node_modules/eslint/bin/eslint.js server/storage/postgres/refund-fulfillment-amount.ts server/storage/postgres/after-sales-repository.ts server/storage/postgres/refund-inventory-effects.ts tests/integration/refund-fulfillment-amount-postgres.test.ts
node scripts/check-mobile-guardrails.mjs
node scripts/check-mobile-staging-build-binding.mjs
node scripts/check-architecture.mjs
git diff --check
```

## 剩余范围与回退

本批完成服务端履约额度保护的本地代码修复，未关闭 F07 完整售后流程。下一批继续普通／定制订单售后资格与消费者可退额 API、商品与整单退款范围的金额分配、通用售后与支付宝／微信候选退款命令的实际装配及店铺履约支持。渠道正式准入、部署和真实限额支付／退款验收仍保留原门禁；没有把候选服务测试当作线上可用证明。

未具体批准的 APP 售后表单、列表等 UI 变更继续保留原审批边界；第五批两个 schema overlay 也未在本轮部署。

回退采用审查后的 `git revert 67b1866b8460200faf1a09bdcf13c496f76ff18b`，保留其他批次与无关文件。此次无线上数据库或远程状态变更需要撤销；回退此提交会撤销新增额度保护，应在回退前评估退款入口的替代控制。Git 回退不代表已部署服务或安装包自动回退。
