# 2026-10-04 交易专项审查：市场、商品、购物车、支付、订单、售后与钱包

审查源：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`，HEAD `58dcbda1b34900b4ec570833f0462280195f33a3`，分支由主代理核对。只读检查了 AGENTS.md、移动 ADR、强制规约、policy、SDK registry 和当前代码。未改业务代码，未调用支付/退款/下单/真实发布/生产写入，没有构建。报告中的 `路径:行号` 均相对此活动 worktree。

## 结论

1. **购买全链路尚未跑通。** 真实商品/SKU、加购、结算预检、创建待付款订单、订单读取都有完整的客户端和服务端代码；build18 的付款渠道仍关闭。默认 `physicalPaymentAdapter.ts:29-33` 对任何渠道返回 `registry-not-approved`。微信、支付宝 SDK 均未正式准入；支付宝内部候选已于 9 月 19 日过期，新包明确没有该原生模块。用户看到支付不能用，不是按键样式问题。
2. **不能把服务端支付说成“完全没做”。** 默认主服务网关确实关闭，但存在独立支付宝服务端装配、验签/查单/幂等/退款候选，且 9 月 21 日历史线上证据有 `alipay.workerReady=true`。目前缺少本次商户配置、付款/退款真机矩阵及匹配的批准原生包；本轮没有重新连接商户管理或做交易。
3. **售后、待评价和钱包仍是明确未接通入口。** 售后可以选类型填文本，但上传凭证和提交禁用；订单中心的待评价只显示未开放；钱包的余额/AI额度横杠代表服务未开通，不代表 0 元或接口错误，更不存在充值/提现/钱包付款闭环。
4. **市场关注和众筹是未开放栏目。** 不要与商品详情内已接的真实店铺主页、店铺统计/关系能力混为一谈。
5. **普通商品购买、旧本地设计预览购买、真实设计订单是三条不同路径。** `App.tsx:231-238` 明确拒绝本地预览直接结算并引导真实市场；真实设计订单另有 `/api/ai/designer/order-intents` prepare/review/commit。旧 9 月 19 日“尚无 UI”的记录已不能代表当前代码，但当前仍缺支付及生产履约端到端验收。

## 证据分级

- **本轮独立本地检查**：上述源码与路由逐项读取；6 个既有 Node 测试文件共 **208 项通过、0 失败、0 跳过**，命令：`node --test apps/mobile/scripts/payment-contracts.test.mjs apps/mobile/scripts/payment-confirmation.test.mjs apps/mobile/scripts/payment-presentation.test.mjs apps/mobile/scripts/checkout-order-authority.test.mjs apps/mobile/scripts/checkout-session.test.mjs apps/mobile/scripts/checkout-snapshot.test.mjs`。这些是合成契约/状态机，能证明未批准 SDK 不会发起/伪造付款、订单权威恢复和会话隔离，不能证明资金移动。
- **本轮独立公开线上读取（主代理提供）**：现有 `verify-app-staging.mjs` 通过；北京时间约 09:15，build18 base URL 下商品列表 20、详情 20，市场版本 2 / 14 项，搜索 16、推荐 10、45 个公开图像响应；匿名 account 401；health/ready 自报 schema0138 compatible/publicRead ready。自报旧 `releaseSha a203f32...` 不直接否认后续 overlay，也不确认完整部署或私有交易。主报告应链接主代理保存的原始 JSON。
- **后续主代理补充的本轮独立读取**：店铺 content/product 两个 tab 各返回 5 项，works=5/products=5/followers=0，当前 decoder 验证通过。这证明店铺统计和列表 API 本轮已响应；followers=0 是真实零数据，不是横杠占位。仍未替代 build18 交互验收。
- **历史独立现场证据**：`docs/optimizations/2026-09-21/order-expiry-live-acceptance.md` 记载当日公网 readiness 与只读数据库存量验收，超时取消、库存释放记录核对；不是 build18 全链路，不是本轮新建订单后等待 30 分钟。
- **用户回执**：`docs/optimizations/2026-09-27/test-payment-cancellation.md:3` 用户终端截图确认测试支付作废、`remainingPending=0`，`providerCalls=0`；绝不能把这当真实支付宝付款/退款成功。10 月 4 日 creation-repair 切换也是用户部署回执，不由本报告冒称独立现场。
- **构建静态证据**：`docs/optimizations/2026-10-04/ios-device-build-v1.md:10,19,36,38` 证明 build18 不含过期支付宝模块，并明示不代表真机运行验收。

## 逐入口审查表

状态含义：“已跑通”只在明确范围有真实结果；“部分接通”表示代码/部分环境就绪而完整业务未闭环；“未接通”表示可证明关闭或缺实现；“待真机确认”表示代码已接，本轮无该账号/设备端到端证据。

| ID / 路由或入口 / 用户操作 | 当前真实结果与断点根因 | 证据（源码、接口、记录） | 状态 / 优先级 | 修复方案、依赖与验收条件 |
|---|---|---|---|---|
| T01 市场推荐 → 商品列表、类目、翻页、失败重试 | 使用公开 typed catalog，分类/筛选针对已加载内容；独立公网读取列表/详情成功。页面交互尚未在 build18 真机复验。不是 demo 降级。 | `MarketScreen.tsx:52-54`；`ConnectedMarketScreen.tsx:64-85,201`；`publicCatalogRepository.ts:168,334`；`server/api/routes/public-catalog-routes.ts:65,90`；主代理线上 JSON | 已跑通（只读 API）/ P1 真机 | 在 build18 逐项点开/翻页/返回、空列表与断网重试；商品数量多时不能把已加载筛选当全库结果。 |
| T02 市场 → 关注 | 登录守卫后显示“店铺关注暂未开放”；没有关注店铺商品流请求。 | `ConnectedMarketScreen.tsx:71-85,144`；`marketMessages.ts:4` | 未接通 / P1 | 复用已存在关系 API/真实店铺 ID，补关注商品流契约、分页、取消关注同步；布局/组件更改需用户批准。 |
| T03 市场 → 众筹 | 明确未开放；无众筹商品/项目/支持支付闭环。 | `ConnectedMarketScreen.tsx:144`；`marketMessages.ts:4` | 未接通 / P2 | 先确认业务范围、项目状态和退款规则；独立模型/服务接口/后台，不能普通商品改标签冒充。 |
| T04 市场搜索 → 公共搜索 → 商品详情 | 入口可导航，公网搜索读取成功；搜索结果点击/键盘/返回要真机核对。 | `ConnectedMarketScreen.tsx:145`；`server/api/routes/public-catalog-routes.ts:80`；主代理线上 JSON | 待真机确认 / P1 | 验证准确商品 ID、无结果、加载更多、返回保留查询；无须新增 SDK。 |
| T05 真实商品详情 → 图片、售价、SKU、库存、评价分页 | 真实详情接口 + variants/reviews 分页；已读取 20 条详情，不等于全部 SKU 交易成功。缺货禁选，加载失败可单页重试。 | `PublicProductDetailScreen.tsx:49-74,123-155,222,256`；`publicCatalogRepository.ts:205`；`public-catalog-routes.ts:69` | 待真机确认 / P1 | build18 验证超过首屏 SKU、0库存、价格更新、下架、超长属性；服务端校验仍作权威。 |
| T06 商品详情 → 规格抽屉 → 加购 | 明确选可售 SKU，按账号/幂等键写购物车，再重读核对；同商品/SKU已有定制行时阻止覆盖。没有本轮私有账户写验收。 | `PublicProductDetailScreen.tsx:151-157`；`usePublicProductCart.ts:23-55`；`commerceRepository.ts:357-360` → POST `/api/cart`；`commerce-routes.ts:20` | 待真机确认 / P0 交易验收 | 用受控账户验收加购、重复点击、断网结果不明、换号、同 SKU 定制冲突；真实写入另行获得测试范围授权。 |
| T07 商品详情 → 购买 → 规格抽屉 | 购买实际是先加购，成功后进入真实购物车；并非立即支付。已有购物车同规格直接进车。 | `PublicProductCartPanel.tsx:25-30,95-108`；`PublicProductDetailScreen.tsx:150-157` | 部分接通 / P1 | 与完整支付链一并验收；交互说明调整须批准，不把跳转成功计作购买成功。 |
| T08 商品详情 → 收藏/取消收藏 | 接商品收藏专属 API，有原幂等键与结果恢复；不再只是本地星标。 | `productFavorites.ts:18-40`；`productFavoriteController.ts:24-27`；GET/POST/DELETE `/api/favorites` | 待真机确认 / P1 | 与“我的收藏”真实数量和分页验证，重登/换账号一致、失败保留原意图；不重复把已接代码列为待开发。 |
| T09 商品详情 → 店铺弹窗 → 店铺商品 → 返回 | 真实店铺 ID 传入 `PublicEntityDetailScreen`，本轮店铺 content/product 各5、works5/products5/followers0 已读取且 decoder 通过；旧 `StoreDetailScreen` 是 demo 路径，不能混算。 | `PublicProductDetailScreen.tsx:148,161-162`；`App.tsx:226-229`；主代理当前线上 JSON | 已跑通（只读 API）；待真机确认 / P1 | 新包验证统计到列表跳转、关系操作、打开商品后返回原详情；followers0按真实零数据展示，空店铺/不存在分开。 |
| T10 商品详情 → 客服提示 / 分享抽屉 | 客服明确 unavailable；分享打开统一 ShareSheet，能力闭环见原生专项，不能按抽屉打开算分享成功。 | `PublicProductDetailScreen.tsx:149,159-160`；`productDetail.zh-CN.ts` | 未接通 / P1 | 客服需真实渠道/会话/商家归属；分享需 typed adapter、内容 URL、回跳/取消证据。 |
| T11 旧 product-detail、store-detail、本地作品“购买” | 本地商品有示例 SKU/评分，startCheckout 不提交交易，提示真实购物车后转市场。 | `CommerceFlowScreen.tsx:43-58,95-103,125`；`App.tsx:206-238` | 未接通（真实购买）/ P1 | 逐个清理真实用户可达的 demo 购买来源；将真实商品/设计版本 ID 绑定，禁止放开 demo 结算。 |
| T12 购物车 → 读取、加减数量、移除确认/取消 | GET/PATCH/DELETE 真实 API，变更后重读权威；有版本、幂等、结果不明恢复。没有明细 SKU 名称，仅“已选规格”；无需把参考价误认最终订单金额。 | `ConnectedCartScreen.tsx:17-39,55-85,125-133`；`commerceRepository.ts:262-264,362-372`；`commerce-routes.ts:20-22` | 待真机确认 / P1 | 测服务端价格/库存变化、并发改数量、删除取消/确认、退出重登；规格显示改进单列待批准 UI 提案。 |
| T13 购物车 → 去结算 | 进入真实地址/购物车读取边界；当前无部分勾选结算，结算快照为全部条目。 | `ConnectedCartScreen.tsx:96-101`；`CommerceFlowScreen.tsx:63-68`；`ConnectedCheckoutScreen.tsx:30-82` | 待真机确认 / P1 | 核对是否产品需要部分结算；全量结算需明确用户选择范围，交互调整先批准。 |
| T14 收货地址 → 新增、编辑、默认、删除确认 | typed API + 权威重读，删除有确认/取消；返回按真实栈弹出，头部文案“我的”用于结算入口时需真机检查理解。 | `AddressCenterScreen.tsx:120-139,174-196,225-230`；`commerceRepository.ts:333-349` | 待真机确认 / P1 | 验证新增后返回结算会重读、默认切换、地址被并发删除、换号隔离；真实地址勿落测试报告。 |
| T15 结算 → 选地址/价格版本/购物车版本 → 预检 | 要显式勾选地址、每件价格版本、购物车版本，再 POST safe-read 预检库存/金额；不会付款。 | `ConnectedCheckoutScreen.tsx:118-152,161-164`；`commerceRepository.ts:374-388`；`commerce-routes.ts:23`；`commerce-repository.ts:49-55` | 待真机确认 / P0 | 验证服务端库存/价格改变 409、总额/运费/地址一致；当前技术版本确认 UI 可在批准后简化，但不能删后台校验。 |
| T16 结算 → 确认仅提交订单 → 成功/恢复 | 有 submission-intents prepare/commit/consume，并二次 GET 订单核对；新订单要求 pending_payment/unpaid。确认文案明确不发起付款。 | `ConnectedCheckoutScreen.tsx:177-187,195`；`useCheckoutController.ts:229-243`；`commerceRepository.ts:194-203,390-420`；本轮 208 契约 | 部分接通 / P0 | 验收响应丢失不重复下单、切后台/杀进程/重登恢复、金额一致；最终应衔接可用支付，否则只能证明“创建待付款订单”。 |
| T17 订单详情 → 微信支付 | 默认 adapter 永远 unavailable，registry 未准入；主服务没有装配微信候选，而存在隔离候选代码。 | `physicalPaymentAdapter.ts:28-33`；`paymentRuntime.ts:9-10`；`OrderPaymentStatusCard.tsx:50-52`；registry:104-106；`server/bootstrap.mjs:600` | 未接通 / P0 | 获取已有授权资料的当前有效性：开放平台 AppID、商户绑定、Bundle/包名签名/UL；完成 owned Expo Module、准入真机 spike、服务端候选部署评审、新包授权后验证成功/取消/失败/冷启/重复回调/查单。 |
| T18 订单详情 → 支付宝支付 | 原生候选过期且 build18 排除；runtime 依赖时效/模块/平台匹配，过期自动关闭，不能改日期绕过。 | `mainAlipayRuntime.ts:16-26`；`apps/mobile/config/alipay-main-candidate.cjs:11-12,43-47`；manifest expires 2026-09-19；registry:124-134；build18 文档:10/19/36 | 未接通（build18 调起）/ P0 | 延续已有支付宝接入资产，重新评审当前候选/正式准入及真机矩阵；不重复索要已有 AppID/商户资料，不擅自启用过期模块；新增安装包需单独授权。 |
| T19 SDK 返回 → 支付结果确认 → 权威查单/重试/后台恢复 | 控制器/状态卡已经正确区分原生返回与服务端已付；退款态/异常态也读权威。没有本轮真实资金、SDK返回及进程重启证据。 | `OrderPaymentStatusCard.tsx:22-25,54-61`；`payment-service.ts:29,37`；`payment-routes.ts:21-25`；本轮 208 契约 | 部分接通 / P0 | 真实渠道验签、主动查单、重复/乱序/迟到、金额不符、客户端永不返回、跨号隔离，订单/库存只变一次；不得 mock success。 |
| T20 我的 → 订单中心 → 状态筛选、关键词、更多、详情、返回 | 读取真实订单分页；状态/搜索是已加载范围，标签已明确，返回先清筛选再回“我的”。没有本轮私有订单读取。 | `OrderCenterScreen.tsx:43-89,108-120,138,153-180`；`commerceRepository.ts:266-278,434-437` | 待真机确认 / P1 | 验证真实多页订单、搜索范围、状态变化、弱网下一页、返回路径；不要把筛选无匹配当全账户零订单。 |
| T21 订单中心 → 待评价 | 专门未开放提示，没有消费者评价提交。 | `OrderCenterScreen.tsx:153`；`consumerPages.ts:2` | 未接通 / P1 | 补签收/完成订单资格、评价 API、内容审核、重复约束和详情展示；与现有公共评价只读区分。 |
| T22 订单详情 → 履约与物流 | 可显示服务端履约状态、承运方和运单号；没有物流轨迹查询/刷新、消费者确认收货动作。 | `OrderDetailScreen.tsx:98-107,123-127`；`commerceRepository.ts:434`；`commerce.ts:107,126`（后台动作） | 部分接通 / P1 | 区分“暂无发货”与物流接口缺失；按产品范围接轨迹服务/消费者确认收货 API，验证多商家拆单和权威状态。 |
| T23 待付款订单 → 手动取消 / 超时取消 | App 无消费者手动取消按钮/API；30分钟超时取消服务历史已部署、并非未开发。9/21有存量/隔离验收，9/27测试支付清理不等于渠道退款。 | `OrderDetailScreen.tsx:105-107`；`order-expiry-live-acceptance.md`；`test-payment-cancellation.md` | 部分接通 / P1 | 本次版本核查自动调度与关闭后库存只释放一次；如需手动取消补消费者受限动作；真实等待测试订单和生产更改须限定授权。 |
| T24 订单详情 → 申请售后 → 类型/原因/描述/凭证/提交 | 仅局部表单，无 typed 售后客户端调用；凭证、金额、提交禁用；退出输入不保存。 | `AfterSalesScreen.tsx:13-28`；可复用服务端 `/api/after-sales` route:8,19-24 | 未接通 / P0（付款上线前） | 先接订单/商品/可退金额权威资格，再 typed 售后列表详情/申请/补证/撤销/退货单号，媒体能力前置；订单状态/已退款金额不得本地推算成功。 |
| T25 订单中心 → 退款/售后 | App 清空选中 orderId，直接进入未接表单；没有售后单列表或订单选择。 | `OrderCenterScreen.tsx:141`；`App.tsx:244-246`；`AfterSalesScreen.tsx:20` | 未接通 / P1 | 入口应接真实售后单列表/可售后订单选择；返回保持订单上下文，需 UI 批准。 |
| T26 售后批准 → 微信/支付宝原路退款 → 订单/库存/对账 | 服务端已有独立渠道 refund candidate、命令/事实与库存补偿代码；主通用售后 gateway 是 Stripe，不可假设微信/支付宝自动覆盖全部入口；没有当前真实退款回执。 | `bootstrap.mjs:456,521-525,600-603`；`alipay-server-runtime.ts:34-43`；`after-sales-service.ts:16`；`after-sales.ts:25-28,119-120`；渠道 refund routes/repositories | 部分接通 / P0 | 核对各渠道售后→退款命令→验签/主动查询→ledger→库存/结算路径的实际装配；金额上限、部分退款、重复/超时、失败重试、禁止人工改成功；需商户/服务器配置及单独真实交易验收授权。 |
| T27 我的/常用功能 → 钱包 → 余额/AI额度/交易记录 | 钱包服务未开通，横杠为缺能力；空交易区没有 ledger 请求。不能改成 0 掩盖。 | `ProfileDestinations.tsx:48-56`；`consumerPages.ts:14-17` | 未接通 / P1（若首发承诺） | 产品明确钱包用途；接权威余额/冻结金额/流水、幂等账本。现有 AI 积分系统不等于现金钱包，需梳理账户域。 |
| T28 钱包 → 充值/提现/钱包支付 / iOS数字权益购买 | 当前移动路由/页面无充值提现动作，付款只微信/支付宝；StoreKit capability 未准入。 | routes.ts 全表；`ProfileDestinations.tsx:48-56`；`OrderPaymentStatusCard.tsx:50-52`；registry:170-172 | 未接通 / P2；数字售卖上线前 P0 | 若纳入产品，先定资金/数字权益边界与账本、商户能力、提现审核；iOS AI次数/会员按现有 ADR StoreKit 策略实现，不用实物付款绕开。 |
| T29 真实创作 → 定制购买 → 地址/报价/历史意图/提交 | 当前有 DesignerOrderPanel 及 typed prepare/review/commit；提交后显示订单号及支付边界，无直接打开订单详情回调。旧文档“无 UI”已过时；端到端结论由创作专项合并。 | `DesignerOrderPanel.tsx:13,31-63,85-106`；`designerOrderClient.ts:46-85` | 部分接通 / P0/P1 | 完成来源→设计版本→报价→库存→订单→付款→商家生产图→履约验收；已建订单提供可追踪入口（需批准 UI）；新 schema 存在不证明每条私有接口已接。 |
| T30 所有购物车/结算/规格/店铺弹窗 → 关闭/返回/再进入 | 显式 onBack/onClose 均存在，系统回退由 typed 内存栈；支付/结算状态有会话隔离，但批准导航运行时仍待 spike。 | `App.tsx:201-204,391-399`；`PublicProductDetailScreen.tsx:151,159-162`；registry:269-289；本轮 checkout-session 契约 | 待真机确认 / P1 | Android硬件/手势返回、iOS返回手势、弹窗优先级、键盘、支付后台回跳、杀进程恢复分别验证；不以网页 DOM/单测替代。 |

表内简写 `MarketScreen.tsx` 等属于 `apps/mobile/src/features/market/`；`OrderCenterScreen.tsx` 属于 `features/orders/`；`AfterSalesScreen.tsx` 属于 `features/afterSales/`；`ProfileDestinations.tsx` 属于 `features/profile/`；commerce UI 属于 `features/commerce/`；`commerceRepository.ts` 属于 `shared/commerce/`；API/支付服务路径按上文明确路径。

## 按依赖排期建议

1. **P0：先定义真实交易可验收的边界。** 汇总可用 SKU、已绑定商户、部署 runtime 和 build18 能力矩阵；将“浏览可用、提交待付、付款关闭”写入本轮结论。复用已有 AppID/商户资产和历史证据，不再开重复实施线。
2. **P0：支付宝一个渠道先完成正式准入/有效候选评审与服务端复核，再原生新包和受控真机验收。** 微信并行准备资料/owned module/spike，但不为赶进度绕过 registry。此步需要 native SDK、新二进制和之后单独授权的真实支付矩阵；本轮只做计划。
3. **P0：把订单后半程一并接通。** 普通/定制订单共同验证付款、查单、关闭、库存、发货、售后/原路退款；先补移动售后 typed API 与证据上传，核对 Stripe 通用售后与支付宝/微信候选装配，防止“付得了但退不了”。涉及组件布局修改先给具体提案获批。
4. **P1：完成代码即可推进的缺口。** 客服、市场关注、待评价、售后列表/订单选择、消费者取消/确认收货、物流轨迹、定制订单打开入口；其中物流/客服还需服务端或渠道，不能全部归纯前端。
5. **P1：现有链路集中验收而非重复开发。** 地址/真实 SKU 加购/购物车变更/下单幂等恢复/公共店铺/商品收藏，与 build18 登录后真机状态一起验收。针对真实写入须另外明确受控测试账号和范围，不用本轮审查扩大授权。
6. **P2：众筹/钱包资金功能另立业务阶段。** 无产品范围就不顺手启用充值提现；若 iOS卖 AI 次数/会员则 StoreKit 前置提升为 P0。

需要外部资料的是“缺失或过期证据”，不是重复索要已知配置：当前商户能力及签名/回调一致性、各目标设备/OS 的原生返回证据、真实订单/退款对账记录、物流/客服渠道。已有支付宝商户标识和 staging URL 已在受限候选 manifest，不应当作尚未提供。
