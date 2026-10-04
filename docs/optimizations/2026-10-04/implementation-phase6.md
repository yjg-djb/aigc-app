# IDO 4.2：第六批——订单前台恢复与权威状态回读

日期：2026-10-04。按计划继续 F07 的订单支付／退款状态回读，并覆盖 F18 的履约状态同步。只修改非可视 hook、测试与文档；APP JSX、样式、布局和控件未改。没有构建安装包、发布 OTA、部署、线上读写或真实支付／退款。

## 基线与提交

- 活动工作树：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；分支：`codex/mobile-ux-3-20260919`。
- 修改前基线：`c32acbcfbc3f8759a7a7cdd7356f12a57d40d18e`。
- 检查点：`checkpoint/uiux-42-phase6-20261004`。
- 逻辑和测试提交：`2fb314a99d18411a48ff636506e41f29669a25da`。
- 无依赖、原生 SDK、Expo 配置、数据库或支付渠道配置变更；原有三个 `__pycache__` 目录保留。

## 问题与修复

订单支付卡已有前后台查单处理，但订单详情及列表使用的读取 hook 只绑定账号、资源和手动重试。支付卡片重新确认状态后，外围订单快照可能仍保留旧的待付款、退款或发货状态；后台的旧列表请求也没有接入页面请求取消机制。

1. 订单详情和订单列表复用现有 `useScreenRequestGate`。初始位于后台或失焦时不发送请求，页面可见且 APP 回到前台后重新读取服务器；后台、失焦和卸载关闭该次读取，取消请求并拒绝过期回执。
2. 切换账号、订单或读取周期后，旧的重试、翻页回调不能再发起新一轮请求或更新当前结果。认证、离线及订单不存在仍走原有状态处理，不用旧成功状态替代读取失败。
3. 同账号、同订单的前台恢复期间暂时保留已有快照，以保持支付确认控制器挂载；新服务器结果到达后替换快照。没有通过客户端支付返回推断已付款，也没有自动创建订单、支付意图或退款。
4. 订单列表恢复时重新读取第一页并重置分页。第一页尚未返回时，旧快照的游标不能发起新翻页；原分页的迟到结果不能覆盖新的付款／退款状态。
5. 普通结算依赖的地址、购物车继续保留原来的读取生命周期，避免前后台恢复导致未提交选项和结算控制器被重置。其账号隔离和权威回读回调有回归覆盖。

修改文件为 `apps/mobile/src/features/commerce/useCommerceReads.ts`；新增测试为 `apps/mobile/tests/commerce-read-lifecycle.test.tsx`。页面组件和支付控制器实现未改。

## 验证

- **11 个测试文件，330 项通过**：3 个移动端 hook／组件／导航文件 73 项，加 8 个 Node 交易契约文件 257 项；没有失败或跳过。重复运行不累计计数。
- 新增 22 项测试使用真实 hook、页面请求门禁和 typed repository，覆盖已付款、退款中、已退款、已发货、已完成、取消，后台初始挂载、焦点恢复、过期回执、换号、切换订单、卸载、认证／离线／404、分页恢复及结算读取兼容性。另将实际支付状态 hook 放在订单内容生命周期内，确认恢复读取期间支付控制器不被卸载。
- 修复前已复现订单状态在前台恢复后仍停留于旧值；修复后读取服务器新值。测试数据和网络传输均为本地合成替身，不代表真实资金或设备验收。
- 移动端完整 TypeScript 检查通过。改动文件 ESLint 0 错误；修复原有 hook 依赖警告，保留原有 `react-hooks/set-state-in-effect` 警告。此 effect 负责发布当前读取作用域，没有新增关闭规则或忽略注释。
- 移动端架构、staging binding 和服务端分层检查通过（507 个服务端模块）。沿用上一批已查明的 pnpm 版本不匹配限制，直接执行 `check:mobile-guardrails` 对应的两个原始 Node 脚本，未升级工具或依赖；不声称 pnpm 包装命令本身通过。
- 移动规约仍提示 `mobileOidcAdapter.ts` 526 行、`App.tsx` 513 行超过审查阈值；两文件本批未改。新增实现位于现有读取 hook，没有把业务逻辑放入页面或新增状态系统。
- `git diff --check` 通过。无 UI 改动，因此未做新布局截图；未运行未经批准的安装包或 Release 构建。

执行的检查：

```powershell
node node_modules/vitest/vitest.mjs run --config apps/mobile/tests/navigation-lifecycle.config.ts apps/mobile/tests/commerce-read-lifecycle.test.tsx apps/mobile/tests/alipay-main-payment.test.tsx apps/mobile/tests/navigation-session.test.tsx --reporter=dot
node --test apps/mobile/scripts/commerce-read-session.test.mjs apps/mobile/scripts/commerce-mutation-session.test.mjs apps/mobile/scripts/payment-contracts.test.mjs apps/mobile/scripts/payment-confirmation.test.mjs apps/mobile/scripts/payment-presentation.test.mjs apps/mobile/scripts/checkout-order-authority.test.mjs apps/mobile/scripts/checkout-session.test.mjs apps/mobile/scripts/checkout-snapshot.test.mjs
node node_modules/typescript/bin/tsc --noEmit -p apps/mobile/tsconfig.json
node node_modules/eslint/bin/eslint.js apps/mobile/src/features/commerce/useCommerceReads.ts apps/mobile/tests/commerce-read-lifecycle.test.tsx
node scripts/check-mobile-guardrails.mjs
node scripts/check-mobile-staging-build-binding.mjs
node scripts/check-architecture.mjs
git diff --check
```

## 剩余范围与回退

本批完成订单状态恢复的本地代码修复，未关闭 F07 的完整售后流程。下一批继续核对普通／定制订单的售后资格与可退额、通用售后与支付宝／微信候选退款命令的装配，以及店铺履约权威状态。APP 售后表单、列表等呈现变更仍需具体批准；支付渠道准入、部署及真实限额交易／退款验收分别保留原门禁。第五批的两个 schema overlay 也仍未在本轮部署。

回退采用审查后的 `git revert 2fb314a99d18411a48ff636506e41f29669a25da`，保留其他批次与无关文件；检查点标记变更前源码。此次没有数据库或远程状态变更需要撤销，Git 回退不代表任何已部署服务或安装包自动回退。
