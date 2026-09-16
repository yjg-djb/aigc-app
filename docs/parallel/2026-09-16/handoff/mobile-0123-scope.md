# 保持现有 0123 服务时的手机范围判断

本次只查历史提交/证据及 24d1 当前本地源码，没有访问或修改 staging，没有重跑候选组合或创建补丁。因此下面明确区分“曾实际验证的最小集合”和“没有新协议依赖的可选改动”；不把候选拆分叫作已验收。

## 能直接给出的已验证最小集合

以 B37 固定源码 51fd051e26082201d6fc9ce829488518868426a7 为基础，仅运行时代码加入 937a679b4cc29b5e87952c4ae23bddc397add7cf 的 apps/mobile/src/shared/api/runtimeCompatibility.ts 改动（以及其兼容测试）。此提交针对真实 0123 HTTPS 的原移动读取客户端做过 8 个 GET、189 项本地检查。实际公开读取证据 docs/optimizations/2026-09-14/evidence/public-client-result.json。

这是我能提供的“对现有 0123 做过实际兼容验证”的最小增量，不等于承诺当前所有登录写入/支付都已在线验收。24d1 或 f45d 额外移动改动应独立核对，不能把本条延伸成批准其他提交。

## 没有新增后端协议依赖，可选择整合后复测

|提交|改动和关键路径（相对仓库）|依赖/边界|
|---|---|---|
|c443265b1ab07cf3552616fc274449ee5851cd2c|apps/mobile/src/features/commerce/ConnectedCheckoutScreen.tsx 的地址保持/默认地址|只取该提交增量，不能从最终 HEAD 整文件取回；其父级已含部分结算，测试上下文也含该行为。抽出地址逻辑仍需在旧全购物车协议复测，不能直接称组合已通过。|
|a0d2c1e7f04d8126743423238d88cbc3d4e75c39|apps/mobile/App.tsx、features/orders/OrderCenterScreen.tsx、orderCenterViewState.ts|保存关键词/筛选/详情返回；继续旧版“已加载订单”搜索语义，不含后续 /orders/search。App.tsx 是并行热点，只取增量。|
|9624e9018362a2df85e82332efac56a0d595f51e → b768db18b3b94f849f3b063c4a5ddfd45c6fc435|apps/mobile/src/features/content 下评论/互动控制器/hooks，features/discover/PublicDiscoverScreen.tsx、PublicStoryPage.tsx、discoverMessages.ts，shared/content/publicContentFeedContinuity.ts|H1/H2 同现有内容协议，按序引入；本地原有交互检查通过。作者列表 H3 是后续不同能力，不能顺手取最终 HEAD 的 feed/story 文件。H1/H2 原测试为合成请求，不是当前服务器真实写入验收。|
|2e6c0189cfc77222bf579e57efe4d51b3c33575a|ContentMutationFeedbackView.tsx、PublicContentDetailScreen.tsx、shared/messages/zh-CN.ts|详情待确认按钮与文案本身无新接口，但提交上下文已含 H3/H5 authorWorks；只取本提交按钮/文案增量且依赖 H1/H2，不能把其父级详情实现整体带入。|

以上是候选兼容修改列表，不是已测试的 cherry-pick 闭包。若本次要求“只使用已经在线验证的最小包”，就用前一节；若要增加本节改动，由统一任务在冻结候选上跑相关组件/类型/门禁后再定。

## 当前服务必须先配套，不能单装手机部分

|能力/提交|后端依赖和旧服务结果|手机关键路径|
|---|---|---|
|部分购物车结算 34142a11b28e349e40e70a89002fa92671ea3693|旧 assertCartAuthority 要求购物车全部条目匹配，部分结算会被拒绝。需 memory/Postgres 子集校验和账号/库存/幂等回归；无需仅为此升级 schema，但必须发布 API 实现。|ConnectedCheckoutScreen.tsx、checkoutModel.ts|
|缩短购买流程 9f4f144092f883d1ab00ab5be538d975552970f5，以及 1123d201a、daf552b08、ec254e7fc|“立即购买”只选择目标商品，购物车有别的商品时依赖上述子集结算。后续登录接续、地址返回、加购重试依赖新购买路由结构。不能以这些提交主要是客户端文件就判成对旧服务独立可用。|App.tsx、CommerceFlowScreen.tsx、ConnectedCheckoutScreen.tsx、CheckoutCashier.tsx、checkoutSelection.ts、PublicProductCartPanel.tsx、PublicProductDetailScreen.tsx、loginNavigation.ts|
|整单报价 4d1d56065d601c203cfb0b45fe4cf51fd9a1fc93|既有商品 price_version / expected_price_version 已有；新增的是 quote_version / expected_quote_version，旧 preflight 不返回，严格 decoder 会阻止结算。必须同时部署 quote 生成、准备/建单复核/恢复及其依赖。不要删严格校验来适配旧服务。|checkoutModel.ts、useCheckoutController.ts、shared/commerce/commerceDecoder.ts、commerceRepository.ts、commerceTypes.ts|
|服务器全订单搜索 14d4a9c0d0ae54f20e0617ab76e55cf2a72a32aa|新增 /api/orders/search、查询绑定游标、两仓储过滤；旧服务缺入口会失败。无需新增迁移，但需新路由/服务/仓储实际部署。不能把普通列表冒充搜索结果。|features/orders/OrderCenterScreen.tsx、features/commerce/useCommerceReads.ts、shared/commerce/commerceRepository.ts 等|
|作者作品 6d0a7ae708e45e2d244b4d896f69f064f0a4c06b，以及 4357c541aa11a401192e259ef70ceffccad6c4b4|公开 feed 新增 creatorId 范围，必须服务端分页前按作者过滤并返回作者范围。手机核对返回范围及作者；旧端将失败，不能用未筛选推荐列表冒充。H5详情作者入口依赖H3。|PublicEntityDetailScreen.tsx、usePublicContentFeed.ts、PublicStoryPage.tsx、PublicContentDetailScreen.tsx、shared/content/publicContentRepository.ts、publicContentTypes.ts|
|售后接线 4d5dbbffa4b74cd9b3bb99e0847eda1dde035f2f|旧已有 after-sales 不够；新手机提交前调用 /api/after-sales/refund-readiness，依赖最小解释投影/重复处理/成功退款同步订单状态。旧端缺 readiness 会停止提交。渠道实际可用还须对齐后续支付宝/微信退款治理，不能只把退款按钮打开。|features/afterSales/AfterSalesScreen.tsx、useAfterSales.ts、shared/commerce/afterSalesRepository.ts、messages/afterSales.ts、platform/network/idempotencyKey.ts、shared/ui/CompactChip.tsx|
|统一多设计/店铺购买规则 133fd3ef4d62e5aab516e843b50d2a5f7866a324|依赖购物车设计身份、部分数量、商家收费规则、报价及订单快照的完整契约/迁移，原0123实现不能直接承接。结合管理累计补丁整体核对，不单装最终 commerceDecoder。|CheckoutSections.tsx、ConnectedCartScreen.tsx、ConnectedCheckoutScreen.tsx、OrderDetailScreen.tsx、checkoutModel.ts、checkoutSelection.ts、shared/commerce 三个类型/解码/展示文件|

## 本次只读比对发现

24d1 当前 server/storage/postgres/commerce-repository.ts 的 assertCartAuthority 仍有 rows.length!==input.items.length，全购物车比较；preflightResult 返回逐行 price_version，但没有 quote_version。当前 commerce-routes 没有 orders/search；content-community 查询没有 creatorId 过滤（setFollow 的 creatorId 不是作者作品列表能力）；after-sales-routes/service 没有 refund-readiness。此为本地源码事实，不以 schema0123推断线上代码完全相同；如接收方已有额外部署补丁，应以其精确部署清单及验收覆盖更新本表。

推荐本次不要直接取 cf6a HEAD 的整个 apps/mobile：会一并带入全部新接口依赖。以上表格与 inventory.json 的逐提交/文件清单交叉使用。未新增开发、构建或部署。
