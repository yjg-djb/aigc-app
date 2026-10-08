# 商品布局、作品价格与店铺定制费规则（2026-10-08）

已完成代码和本地校验；服务器、店铺管理站点和手机安装包尚未更新。本记录不能作为线上、真实数据库或双端真机验收。

- 基线 `93ca5fc6b928a53090a3b9c9142f8882cb00d2c8`，检查点 `checkpoint/catalog-pricing-polish-20261008`。
- 服务端/店铺/初始化候选 `2447507a99e7a52736e8c251ae1a5df4b1f486c7`。
- 手机端 `503264fa4ba309b5fe34c8c0db147b9c6fd8c1d3`。
- 用户本轮明确同意先前方案，并要求店铺制定定制费、默认 0。这里的 0 指定制附加费，商品/规格原价保留；AI 生成积分为另一项费用。

## 规则与权限

每件作品价格 = 当前商品或规格价格 + 每件定制附加费。订单按数量计算，运费另算。

新建可定制商品写入显式 version=1、mode=included、fee_minor=0 及基础定制范围；店铺表单默认值一致。现有 fixed、disabled、未知版本等规则不被普通编辑覆盖；旧商品缺失规则仍拒绝报价，不能在读取时悄悄变为免费。

入口为店铺管理 → 商品管理 → 新增/编辑商品 → 定制购买计价。可设置已含定制费、每件固定附加费、暂不支持定制购买和适用范围。只有所属店铺可编辑自己的商品，其他店铺及消费者请求被拒绝。修改沿用草稿/提交审核流程，已上架商品编辑会先下架为草稿；审核快照包含费用规则，客户端不决定最终成交价。

现有体验目录的店铺没有绑定商家账号（导入 owner_id=null），不能将代码权限支持描述成这些体验店已可直接商家登录定价。本轮不分配商家账号或平台权限。

## 价格原因与修改

此前对云白重磅T恤、交叠开口戒指、极夜黑滑雪服做公开只读详情检查：基础价格/库存存在，但 customization_schema 为空。服务端按规则拒绝定制报价，原界面统一显示重新读取价格。导入脚本只标记 customizable=true、没写 commerce_rules，是这一批体验商品缺规则的来源。没有调用私人作品报价、下单或支付接口。

- 修复后新导入商品明确写入零附加费规则；历史导入 SQL、manifest 和压缩包未重建。
- 新增认证接口 POST `/api/ai/designer/purchase-summary`，仅接受 designVersionId、按账户隔离并禁缓存。
- 以当前可售规格中最低价格为基准，再用已有权威报价逻辑计算定制费；多规格标示“起”。某个规格缺货不会遮蔽其他可售规格。
- 进入详情与提交订单仍按用户实际选择重新核价，列表起价不作锁价承诺。
- 界面区分计价待配置、缺货、不可购买、读取失败；拒绝格式错误或跨账户迟到的价格。

## 布局与生成提示

市场与展示列表共用 8 间距/边距、18 圆角和 1.14 图片比例；按容器实际宽度分配列宽，避免百分比列宽叠加 gap。奇数末项不拉宽；大字号单列，列表仍可滚动。

图片与卡片采用同一裁切容器，选中描边叠加在容器上、不占图片宽度。价格紧跟店铺说明，保留选择/重试的最小触控区域。

常驻积分提示移至生成进度条上方，仅新提交时显示 3 秒，切出即清除、返回不重播。提示计时不控制任务完成，进度和完成继续依据服务端状态。

## 检查结果

- 手机 TS、服务端 TS、管理端 TS 均通过。
- 手机组件 99/99；服务端/店铺单元 98/98；移动端契约 941/941；数据初始化保护 4/4。
- 积分提示去除新增渲染警告后单独复核 4/4，并重跑手机 TS。
- 架构门禁通过（537 模块）；pnpm check:mobile-guardrails 通过，保留已有原生候选/文件规模提示。
- 修改文件 lint 无错误；市场组件原有 3 个未使用绑定警告未扩大处理。
- PostgreSQL 集成真实尝试未执行断言：`127.0.0.1:56437 ECONNREFUSED`，Docker Desktop 无法启动；241 个用例因此跳过。**不能计为通过。**
- 7 个 DOM 布局场景（375/430 宽度、2 倍字号、生成态）无横向溢出/页面异常，另保存大字号滚动图。使用真实 TSX 加浏览器模拟边界与合成数据，模糊效果/原生字体/手势仍待 iPhone、Android 真机验证。

[检查记录](evidence.json) · [展示预览](visual/studio-375.png) · [市场预览](visual/market-430.png) · [大字号滚动预览](visual/studio-large-scrolled.png)

复现主要检查：

```text
node node_modules/typescript/bin/tsc --noEmit -p apps/mobile/tsconfig.json
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.server.json
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.app.json
pnpm check:mobile-guardrails
node scripts/check-architecture.mjs
node --test apps/mobile/scripts/mobile-contracts.test.mjs
node node_modules/vitest/vitest.mjs run --config apps/mobile/tests/navigation-lifecycle.config.ts apps/mobile/tests/studio-work-product.test.tsx apps/mobile/tests/canvas-feedback.test.tsx apps/mobile/tests/ai-canvas-generation.test.tsx
node node_modules/vitest/vitest.mjs run tests/unit/designer-purchase-summary.test.ts tests/unit/designer-purchase-routes.test.ts tests/unit/merchant-commerce-rules.test.ts tests/unit/product-governance-authorization.test.ts tests/unit/product-review-commerce.test.ts tests/unit/designer-purchase-price.test.ts
python -I -B scripts/experience-catalog/test_initialize_customization_fee.py
```

固定 Node/pnpm 运行时；本机 pnpm 自动依赖检查会误用全局 pnpm 版本，因此运行时使用 `--config.verify-deps-before-run=false` 避免自动安装，实际两个移动端门禁脚本完整执行，未关闭它们的检查项。

## 发布前尚需完成

1. 恢复隔离测试 PostgreSQL，以固定合成账户运行扩展后的接口集成；执行初始化脚本的真实数据库事务/并发验证。
2. 在现有 materials 运行版本上准备受控服务端更新，包含 summary 路由、服务、runtime 包装及仓储模块；不能把整个当前工作树直接覆盖线上。先确认认证/no-store/跨账户/缺货/费用变化，再更新手机端，否则旧服务没有 summary 接口。
3. 更新店铺管理界面及后端默认值；真实商家核对其归属商品保存/审核/定价流程。
4. 按 [体验目录处理步骤](deployment-plan.md) 初始化限定体验商品，取得回执，再核对基础价保持且作品报价可用。
5. 用户后续单独批准安装包构建时统一构建；真机核对首屏、旋转、大字号、切后台、3 秒提示和重新核价。

## 回退

源码回退以基线为准，先检查未提交内容，再评审 `git revert 503264fa4ba309b5fe34c8c0db147b9c6fd8c1d3`、`git revert 2447507a99e7a52736e8c251ae1a5df4b1f486c7`。不使用 reset/clean，不覆盖其他改动。

Git 不回退数据库。若初始化已执行，保留服务器 before/after/receipt 三份证据；只在当前值仍与 after 一致且没有后续店铺编辑时，按 before 逐项恢复 customization_schema，并生成新的 price_version 防止复用旧报价。不得恢复整库或覆盖已有新费用。此数据回退需要独立受控事务，未自动执行。
