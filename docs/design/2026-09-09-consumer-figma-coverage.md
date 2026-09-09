# 消费者 Figma 页面覆盖核对 · 2026-09-09

基于 [.tmp/figma-ui-20260909/metadata.txt](../../.tmp/figma-ui-20260909/metadata.txt) 中画布 `193:162` 的 **69个直接frame**，核对当前 `App.tsx`、页面与局部弹层入口。Figma文件 `bpoJi41zjHK1yU0kFtkpKI`，页面 **10 · Full Consumer Prototype**。69包含同屏组合状态、筛选态和浮层，**不等于69个页面，更不表示69/69完成**。

“布局已实现”仅表示存在对应结构和入口，不表示逐像素一致；“复用状态”指同一组件根据筛选/服务返回呈现；“差异/无入口”指当前无法按设计路径验收。“服务未接通”与UI是否存在分别记录。默认按配置真实API的内测包判断，仅本地预览可达的页面单列，不当作真实包已覆盖。

**本表所有节点的本轮真机状态均为：尚未验证。**组件交互、类型与静态契约测试不能替代手机安装、系统浏览器登录、键盘与真实服务验证。下面明确区分已实现布局、未接服务与尚未验证的真机状态。

## 69个设计节点

| Figma节点名 / ID | 当前实现文件 | 入口 | 布局/状态覆盖 | 服务边界与剩余差异 |
| --- | --- | --- | --- | --- |
| Discover · 推荐沉浸流<br>`193:169` | [PublicDiscoverScreen.tsx](../../apps/mobile/src/features/discover/PublicDiscoverScreen.tsx)、[PublicStoryPage.tsx](../../apps/mobile/src/features/discover/PublicStoryPage.tsx) | 底栏首页 | 布局已实现 | 公开内容/互动控制器已连接；视频只显示封面。 |
| Create · 完整创作画布<br>`193:223` | [CreateScreen.tsx](../../apps/mobile/src/features/create/CreateScreen.tsx)、[CreateConversation.tsx](../../apps/mobile/src/features/create/CreateConversation.tsx) | 底栏创作 | 布局已实现，仍有差异 | 模板画布/输入已具备；配置API时新生成任务未开放。 |
| Studio · 固定画布与独立列表<br>`193:300` | [StudioScreen.tsx](../../apps/mobile/src/features/studio/StudioScreen.tsx)、[StudioPanels.tsx](../../apps/mobile/src/features/studio/StudioPanels.tsx) | 底栏展示 | 布局已实现，本地状态 | 模特画布/独立列表已具备；试穿、衣橱和角度未接真实服务。 |
| Market · 推荐双栏商品流<br>`193:358` | [ConnectedMarketScreen.tsx](../../apps/mobile/src/features/market/ConnectedMarketScreen.tsx) | 底栏市场→推荐 | 布局已实现 | 读取真实目录，商品卡进入真实详情；需真机核对比例。 |
| Profile · 创作作品<br>`193:508` | [ProfileScreen.tsx](../../apps/mobile/src/features/profile/ProfileScreen.tsx)、[ProfileOwnedWorks.tsx](../../apps/mobile/src/features/profile/ProfileOwnedWorks.tsx) | 我的→作品→创作作品 | 布局已实现 | 读取本人作品；作品卡主要进入发布管理，非逐作品详情。 |
| Search · 全部结果<br>`194:25` | [PublicSearchScreen.tsx](../../apps/mobile/src/features/content/PublicSearchScreen.tsx) | 首页搜索→全部 | 布局已实现 | 真实搜索、分类、图文列表与准确ID跳转。 |
| Content Detail · 视频作品<br>`194:76` | [PublicContentDetailScreen.tsx](../../apps/mobile/src/features/content/PublicContentDetailScreen.tsx)、[ContentRelatedProducts.tsx](../../apps/mobile/src/features/content/ContentRelatedProducts.tsx) | 首页标题/搜索作品 | 布局已实现，仍有差异 | 封面、作者、说明、商品图卡已具备；视频未接；作者卡可进公开摘要并返回作品。 |
| Creator Detail · Z.D.Y LAB<br>`194:117` | [PublicEntityDetailScreen.tsx](../../apps/mobile/src/features/content/PublicEntityDetailScreen.tsx)、[CreatorDetailScreen.tsx](../../apps/mobile/src/features/content/CreatorDetailScreen.tsx) | 首页作者/内容作者卡/真实搜索创作者结果/本地预览 | 部分布局已实现 | 公开摘要和相关搜索；缺专属作品/粉丝统计。首页头像/作者名、详情作者卡和搜索结果均可进入；摘要来源于当前公开作者数据。 |
| Product Detail · 熔岩雪脊<br>`194:638` | [PublicProductDetailScreen.tsx](../../apps/mobile/src/features/market/PublicProductDetailScreen.tsx)、[PublicProductCartPanel.tsx](../../apps/mobile/src/features/market/PublicProductCartPanel.tsx) | 市场/搜索/关联商品 | 布局已实现 | 实际规格、评价、购物车；交易依服务状态。 |
| Cart · 3 件商品<br>`194:672` | [ConnectedCartScreen.tsx](../../apps/mobile/src/features/commerce/ConnectedCartScreen.tsx) | 市场/商品详情→购物车 | 布局已实现 | 实际购物车读写；不要求固定3件示例。 |
| Checkout · 地址与支付偏好<br>`194:718` | [ConnectedCheckoutScreen.tsx](../../apps/mobile/src/features/commerce/ConnectedCheckoutScreen.tsx)、[CheckoutSections.tsx](../../apps/mobile/src/features/commerce/CheckoutSections.tsx) | 购物车→结算 | 布局已实现 | 实际地址、预检、下单；不伪造支付成功。 |
| Order Detail · Pending Payment<br>`194:762` | [OrderDetailScreen.tsx](../../apps/mobile/src/features/commerce/OrderDetailScreen.tsx) | 订单中心→订单 | 复用实际订单状态 | 需实际待支付订单验收该状态。 |
| After Sales · Apply<br>`194:813` | [AfterSalesScreen.tsx](../../apps/mobile/src/features/afterSales/AfterSalesScreen.tsx) | 订单详情/订单中心→售后 | 布局已实现，服务未接通 | 类型/原因/描述可填，上传/金额/提交不可用。 |
| Created Product · 专属版<br>`194:911` | [CreationFlowScreen.tsx](../../apps/mobile/src/features/creation/CreationFlowScreen.tsx) | 仅本地预览创作完成 | 真实API分支无正常完成入口 | 专属版布局存在；真实分支完成按钮进入草稿工作区。 |
| Content Publishing · Review States<br>`194:1003` | [ContentPublishingScreen.tsx](../../apps/mobile/src/features/publication/ContentPublishingScreen.tsx) | 我的→发布管理/作品卡 | 布局已实现，复用状态 | 真实审核/发布状态，需对应数据验收。 |
| Account Center · Privacy & Security<br>`194:1059` | [AccountCenterScreen.tsx](../../apps/mobile/src/features/account/AccountCenterScreen.tsx) | 我的设置/全部功能→账号设置 | 布局已实现 | 实际资料/隐私/安全仓库，未执行危险动作。 |
| Template Picker · Full Screen<br>`194:1226` | [CreatePanels.tsx](../../apps/mobile/src/features/create/CreatePanels.tsx) | 创作左上→切换模板 | 布局已实现 | 全屏TemplatePicker；静态模板作为本地参考。 |
| Store Detail · Full Screen Modal<br>`194:1313` | [PublicEntityDetailScreen.tsx](../../apps/mobile/src/features/content/PublicEntityDetailScreen.tsx)、[StoreDetailScreen.tsx](../../apps/mobile/src/features/market/StoreDetailScreen.tsx) | 真实搜索店铺结果/预览市场 | 部分布局已实现 | 真实摘要/相关商品搜索；缺自有目录和店铺关注统计。 |
| Overlay Host · Comments Sheet<br>`198:340` | [PublicContentCommentsSheet.tsx](../../apps/mobile/src/features/content/PublicContentCommentsSheet.tsx) | 首页/详情→评论 | 复用评论弹层 | 实际分页/发送/删除/登录；上部缩小静态封面已补，未实现视频播放。 |
| Overlay Host · Share Sheet<br>`198:341` | [ShareSheet.tsx](../../apps/mobile/src/features/../shared/ui/ShareSheet.tsx) | 首页/详情/展示→分享 | 布局已实现，服务未接通 | 选项可见但未接SDK/实际分享，不计作分享成功。 |
| Overlay Host · Attribute Panel<br>`198:345` | [CreatePanels.tsx](../../apps/mobile/src/features/create/CreatePanels.tsx) | 创作→产品属性 | 布局已实现 | 材质/配色/尺寸/标识为本地属性，未生产。 |
| Overlay Host · Subject Privacy Consent<br>`198:346` | [StudioSubjectPrivacySheet.tsx](../../apps/mobile/src/features/studio/StudioSubjectPrivacySheet.tsx) | 展示→人物选择→本人照片 | 独立弹层已实现 | 照片上传尚未接通；同意、选择、删除、切回系统模特入口具备，无虚构照片。 |
| Overlay Host · Specification Sheet<br>`198:347` | [PublicProductDetailScreen.tsx](../../apps/mobile/src/features/market/PublicProductDetailScreen.tsx)、[PublicProductCartPanel.tsx](../../apps/mobile/src/features/market/PublicProductCartPanel.tsx) | 商品详情→规格/加购 | 布局已实现 | 实际库存/价格/变体选择，未登录跳转。 |
| Overlay Host · Address Sheet<br>`198:348` | [CheckoutSections.tsx](../../apps/mobile/src/features/commerce/CheckoutSections.tsx)、[ConsumerSheet.tsx](../../apps/mobile/src/features/../shared/ui/ConsumerSheet.tsx) | 结算→选择收货地址 | 布局已实现 | 选择/管理关闭、取消/系统返回已通过组件测试。 |
| Discover · 关联商品半屏<br>`215:340` | [PublicStoryPage.tsx](../../apps/mobile/src/features/discover/PublicStoryPage.tsx)、[DiscoverScreen.tsx](../../apps/mobile/src/features/discover/DiscoverScreen.tsx) | 首页→关联商品 | 布局已实现 | typed catalog实际图卡/价格/准确商品ID；半屏进入和关闭经组件测试。 |
| Discover · 关联商品全屏<br>`215:394` | [PublicStoryPage.tsx](../../apps/mobile/src/features/discover/PublicStoryPage.tsx)、[DiscoverScreen.tsx](../../apps/mobile/src/features/discover/DiscoverScreen.tsx) | 关联商品→展开 | 布局已实现，复用查询 | 展开/收起复用同一商品查询，切换不重复GET；按钮切换已测，拖拽手势未实现。 |
| Message Center · 全部通知<br>`252:404` | [ProfileDestinations.tsx](../../apps/mobile/src/features/profile/ProfileDestinations.tsx)、[ProfileNotifications.tsx](../../apps/mobile/src/features/profile/ProfileNotifications.tsx) | 我的消息/全部功能→消息中心 | 布局已实现，复用状态 | 实际通知分类/已读，缺数据显示空态。 |
| Discover · 关注沉浸流<br>`259:410` | [PublicDiscoverScreen.tsx](../../apps/mobile/src/features/discover/PublicDiscoverScreen.tsx) | 首页→关注 | 复用信息流状态 | 未登录跳转；真实关注列表依服务关系显示。 |
| Search · 作品结果<br>`260:442` | [PublicSearchScreen.tsx](../../apps/mobile/src/features/content/PublicSearchScreen.tsx) | 搜索结果→作品 | 复用分类状态 | 使用content类型真实搜索。 |
| Search · 商品结果<br>`260:493` | [PublicSearchScreen.tsx](../../apps/mobile/src/features/content/PublicSearchScreen.tsx) | 搜索结果→商品 | 复用分类状态 | 使用product类型真实搜索。 |
| Search · 店铺结果<br>`260:544` | [PublicSearchScreen.tsx](../../apps/mobile/src/features/content/PublicSearchScreen.tsx) | 搜索结果→店铺 | 复用分类状态 | 使用store类型搜索，结果可进实体摘要。 |
| Overlay Host · Inline Angle Rail · 正面<br>`307:449` | [CreateAngleRail.tsx](../../apps/mobile/src/features/create/CreateAngleRail.tsx) | 创作→视角按钮→正面 | 四向展开条及选中态已实现 | 展示现有正面参考素材。 |
| Overlay Host · Inline Angle Rail · 背面<br>`307:468` | [CreateAngleRail.tsx](../../apps/mobile/src/features/create/CreateAngleRail.tsx) | 创作→视角按钮→背面 | 四向展开条及选中态已实现 | 背面素材缺失，保留正面图并短提示，未虚构背面效果。 |
| Overlay Host · Inline Angle Rail · 左侧<br>`307:487` | [CreateAngleRail.tsx](../../apps/mobile/src/features/create/CreateAngleRail.tsx) | 创作→视角按钮→左侧 | 四向展开条及选中态已实现 | 左侧素材缺失，保留正面图并短提示。 |
| Overlay Host · Inline Angle Rail · 右侧<br>`307:506` | [CreateAngleRail.tsx](../../apps/mobile/src/features/create/CreateAngleRail.tsx) | 创作→视角按钮→右侧 | 四向展开条及选中态已实现 | 右侧素材缺失，保留正面图并短提示。 |
| Overlay Host · Edit Designer Note<br>`308:449` | [CreatePanels.tsx](../../apps/mobile/src/features/create/CreatePanels.tsx) | 创作→设计师编辑图标 | 居中备注对话框已实现 | 取消不写入；保存仅影响本次创作中的显示称呼。 |
| Overlay Host · Prompt Sent<br>`308:464` | [CreateConversation.tsx](../../apps/mobile/src/features/create/CreateConversation.tsx)、[CreateScreen.tsx](../../apps/mobile/src/features/create/CreateScreen.tsx) | 仅本地预览→发送描述 | 真实分支无发送成功态入口 | 配置API时保留输入并提示未开放，不生成假结果。 |
| Order Center · 我的订单<br>`342:449` | [OrderCenterScreen.tsx](../../apps/mobile/src/features/orders/OrderCenterScreen.tsx) | 我的→我的订单 | 布局已实现 | 实际订单列表/搜索，无订单显示空态。 |
| Viewing History · 观看历史<br>`342:489` | [ViewingHistoryScreen.tsx](../../apps/mobile/src/features/history/ViewingHistoryScreen.tsx) | 我的→观看历史 | 布局已实现，本地状态 | 条目为本地样例，清除亦为本地状态，未接浏览历史。 |
| Wallet · 我的钱包<br>`342:516` | [ProfileDestinations.tsx](../../apps/mobile/src/features/profile/ProfileDestinations.tsx) | 我的钱包/全部功能→钱包 | 布局已实现，服务未接通 | 金额/AI额度为—，不假设余额0或流水。 |
| Feature Center · 全部功能<br>`342:540` | [ProfileDestinations.tsx](../../apps/mobile/src/features/profile/ProfileDestinations.tsx) | 我的→全部功能 | 布局已实现 | 六项入口与返回已通过组件测试。 |
| Profile · 作品收藏<br>`343:484` | [ProfileScreen.tsx](../../apps/mobile/src/features/profile/ProfileScreen.tsx) | 我的→收藏→创作作品 | 二级筛选布局已实现 | 真实收藏聚合服务缺失，显示未开放状态；本地样例仅用于未配置API的预览。 |
| Order Center · 待支付<br>`346:481` | [OrderCenterScreen.tsx](../../apps/mobile/src/features/orders/OrderCenterScreen.tsx) | 订单中心→待支付 | 复用过滤状态 | 按实际订单状态过滤。 |
| Order Center · 待发货<br>`346:516` | [OrderCenterScreen.tsx](../../apps/mobile/src/features/orders/OrderCenterScreen.tsx) | 订单中心→待发货 | 复用过滤状态 | 按实际订单状态过滤。 |
| Order Center · 待收货<br>`346:551` | [OrderCenterScreen.tsx](../../apps/mobile/src/features/orders/OrderCenterScreen.tsx) | 订单中心→待收货 | 复用过滤状态 | 按实际订单状态过滤。 |
| Market · 关注双栏商品流<br>`357:481` | [ConnectedMarketScreen.tsx](../../apps/mobile/src/features/market/ConnectedMarketScreen.tsx) | 市场→关注 | 仅入口及不可用状态 | 真实分支未提供关注双栏商品流。 |
| Market · 众筹双栏商品流<br>`357:620` | [ConnectedMarketScreen.tsx](../../apps/mobile/src/features/market/ConnectedMarketScreen.tsx) | 市场→众筹 | 仅入口及不可用状态 | 真实分支未提供众筹双栏商品流。 |
| Profile · 分享作品<br>`367:545` | [ProfileScreen.tsx](../../apps/mobile/src/features/profile/ProfileScreen.tsx)、[ProfileOwnedWorks.tsx](../../apps/mobile/src/features/profile/ProfileOwnedWorks.tsx) | 我的→作品→分享作品 | 复用作品过滤状态 | 按本人真实作品类型过滤，需分享作品数据。 |
| Profile · 分享收藏<br>`367:634` | [ProfileScreen.tsx](../../apps/mobile/src/features/profile/ProfileScreen.tsx) | 我的→收藏→分享作品 | 二级筛选布局已实现 | 真实分享收藏聚合服务缺失，显示未开放状态。 |
| Overlay Host · Studio Product Mini Card<br>`394:615` | [StudioProductMiniCard.tsx](../../apps/mobile/src/features/studio/StudioProductMiniCard.tsx) | 展示→画布左下商品→浮动卡片 | 浮动单商品小卡已实现 | 点击卡片进入原商品操作Sheet；此展示仍为本地预览。 |
| Discover · 评论 · 顶部缩小播放<br>`411:616` | [PublicContentCommentsSheet.tsx](../../apps/mobile/src/features/content/PublicContentCommentsSheet.tsx)、[PublicStoryPage.tsx](../../apps/mobile/src/features/discover/PublicStoryPage.tsx) | 首页→评论 | 上下布局已实现，播放未接通 | 上部展示实际作品静态封面，下部62%评论区；短屏/大字优先90%评论区。键盘和比例待真机。 |
| Discover · State · Liked<br>`411:731` | [PublicStoryPage.tsx](../../apps/mobile/src/features/discover/PublicStoryPage.tsx)、[usePublicContentActions.ts](../../apps/mobile/src/features/content/usePublicContentActions.ts) | 首页→点赞 | 复用权威互动状态 | 登录并经服务确认，不虚增计数。 |
| Discover · State · Favorited<br>`411:788` | [PublicStoryPage.tsx](../../apps/mobile/src/features/discover/PublicStoryPage.tsx)、[usePublicContentActions.ts](../../apps/mobile/src/features/content/usePublicContentActions.ts) | 首页→收藏 | 复用权威互动状态 | 服务确认收藏；收藏列表缺口另计。 |
| Discover · State · Liked + Favorited<br>`411:845` | [PublicStoryPage.tsx](../../apps/mobile/src/features/discover/PublicStoryPage.tsx)、[usePublicContentActions.ts](../../apps/mobile/src/features/content/usePublicContentActions.ts) | 首页→点赞+收藏 | 复用组合状态 | 两次操作均服务确认，非独立页面。 |
| Discover · State · Followed<br>`419:711` | [PublicStoryPage.tsx](../../apps/mobile/src/features/discover/PublicStoryPage.tsx)、[usePublicContentActions.ts](../../apps/mobile/src/features/content/usePublicContentActions.ts) | 首页→关注作者 | 复用权威互动状态 | 登录后服务确认关注关系。 |
| Discover · State · Followed + Liked<br>`419:768` | [PublicStoryPage.tsx](../../apps/mobile/src/features/discover/PublicStoryPage.tsx)、[usePublicContentActions.ts](../../apps/mobile/src/features/content/usePublicContentActions.ts) | 首页→关注+点赞 | 复用组合状态 | 依同一账号实际viewer字段。 |
| Discover · State · Followed + Favorited<br>`419:825` | [PublicStoryPage.tsx](../../apps/mobile/src/features/discover/PublicStoryPage.tsx)、[usePublicContentActions.ts](../../apps/mobile/src/features/content/usePublicContentActions.ts) | 首页→关注+收藏 | 复用组合状态 | 依实际viewer字段，保留失败恢复。 |
| Discover · State · Followed + Liked + Favorited<br>`419:882` | [PublicStoryPage.tsx](../../apps/mobile/src/features/discover/PublicStoryPage.tsx)、[usePublicContentActions.ts](../../apps/mobile/src/features/content/usePublicContentActions.ts) | 首页→关注+点赞+收藏 | 复用组合状态 | 需同一账号三状态成立才能验收。 |
| Market Search · 输入历史与推荐<br>`462:837` | [ConnectedMarketScreen.tsx](../../apps/mobile/src/features/market/ConnectedMarketScreen.tsx)、[PublicSearchScreen.tsx](../../apps/mobile/src/features/content/PublicSearchScreen.tsx) | 市场搜索框 | 入口已实现，布局复用 | 市场搜索框打开独立PublicSearchScreen；输入/浏览历史、横向词和真实公开内容推荐图卡复用；记录限本页会话。 |
| Search Overlay · Voice<br>`467:837` | [PublicSearchScreen.tsx](../../apps/mobile/src/features/content/PublicSearchScreen.tsx)、[SearchInputOptions.tsx](../../apps/mobile/src/features/content/SearchInputOptions.tsx) | 搜索初始页→语音搜索 | 弹层已实现，服务未接通 | 麦克风图标与未开放提示；关闭保留关键词，不录音、不虚构转写。 |
| Search Overlay · Image<br>`467:848` | [PublicSearchScreen.tsx](../../apps/mobile/src/features/content/PublicSearchScreen.tsx)、[SearchInputOptions.tsx](../../apps/mobile/src/features/content/SearchInputOptions.tsx) | 搜索初始页→图片搜索 | 弹层已实现，服务未接通 | 拍照/相册/文件入口显示未开放提示；关闭保留关键词，不产生假附件。 |
| Search Overlay · History Cleared<br>`467:863` | [PublicSearchScreen.tsx](../../apps/mobile/src/features/content/PublicSearchScreen.tsx)、[SearchLandingPanel.tsx](../../apps/mobile/src/features/content/SearchLandingPanel.tsx) | 搜索→清空历史 | 布局/动作已实现 | 当前历史独立清空并显示短提示，输入历史与浏览历史互不清除。 |
| Search Overlay · Refreshed<br>`471:837` | [PublicSearchScreen.tsx](../../apps/mobile/src/features/content/PublicSearchScreen.tsx)、[SearchLandingPanel.tsx](../../apps/mobile/src/features/content/SearchLandingPanel.tsx) | 猜你喜欢→换一换 | 反馈已实现，本地切换 | 轮换Figma推荐词和已加载图卡，提示推荐词已更新；不宣称服务端生成新推荐。 |
| Home Search · 输入历史与内容推荐<br>`483:837` | [PublicSearchScreen.tsx](../../apps/mobile/src/features/content/PublicSearchScreen.tsx)、[SearchLandingPanel.tsx](../../apps/mobile/src/features/content/SearchLandingPanel.tsx) | 首页→搜索未提交 | 布局已实现，仍有差异 | 横向词、输入历史、真实公开内容图卡具备；历史仅当前页面会话，热门/作者/商品推荐分类仍未实现。 |
| Home Search · 浏览历史与内容推荐<br>`485:837` | [PublicSearchScreen.tsx](../../apps/mobile/src/features/content/PublicSearchScreen.tsx)、[SearchLandingPanel.tsx](../../apps/mobile/src/features/content/SearchLandingPanel.tsx)、[ViewingHistoryScreen.tsx](../../apps/mobile/src/features/history/ViewingHistoryScreen.tsx) | 搜索初始页→浏览历史 | 布局已实现，本地状态 | 仅记录本页实际打开的搜索结果/推荐作品，缺记录显示空态；重入页面不保证持久化。 |
| Studio · Try-on Result · 熔岩雪脊 Applied<br>`565:888` | [StudioScreen.tsx](../../apps/mobile/src/features/studio/StudioScreen.tsx) | 展示→选衣→试穿预览 | 部分布局，本地演示 | 衣物未实际合成到人物图，真实试穿服务未接。 |
| Overlay Host · Create Prompt Input Focused<br>`577:919` | [CreateConversation.tsx](../../apps/mobile/src/features/create/CreateConversation.tsx)、[CreateScreen.tsx](../../apps/mobile/src/features/create/CreateScreen.tsx) | 创作→聚焦输入 | 复用原生键盘状态 | 键盘避让已具备，聚焦布局/底栏遮挡待真机。 |
| Viewing History Overlay · Cleared<br>`652:945` | [ViewingHistoryScreen.tsx](../../apps/mobile/src/features/history/ViewingHistoryScreen.tsx) | 观看历史→清空确认 | 复用清除状态 | 确认后本地空态，未验证同款小浮层，不清远端历史。 |
| Order Center · 待评价<br>`684:1086` | [OrderCenterScreen.tsx](../../apps/mobile/src/features/orders/OrderCenterScreen.tsx) | 我的→我的订单→待评价 | 独立状态入口已实现 | 评价服务未开放；已完成订单不会被自动认定为待评价。 |

## 登录单列（不计入69个frame）

| 设计来源 | 实现与入口 | 当前状态 | 待验收 |
| --- | --- | --- | --- |
| 原截图 `codex-clipboard-f78acf37-0c1c-4ec0-ad8b-8e6d805f4fd6.png`，本地保留 `assets/login-design-reference.png` | [SignInPanel](../../apps/mobile/src/features/account/SignInPanel.tsx)、[loginNavigation](../../apps/mobile/src/platform/navigation/loginNavigation.ts)、[服务端主题](../../ops/mobile-login-theme/README.md)；受限操作/我的→登录→系统浏览器OIDC | 原图Logo、渐变、卡片已应用；SignInPanel负责跳转与重试，账号口令在真实服务端表单输入。**新服务端主题待部署、公网核验**；短信未接，第三方仅实际配置后启用 | 验证自动跳转、取消返回、认证成功返回原页面；原图全部登录方式不能算已交付。真机尚未验证 |

## 主要剩余UI缺口（五组）

1. **首页内容交互**：视频仍为静态封面，未接真实播放；作者作品/粉丝专属数据缺失。关联商品半/全屏、作者摘要入口和评论上下布局已补，需真机核对比例、滚动与返回。
2. **搜索页与浮层**：热门作品/创作者/商品推荐分类和历史持久化未实现；输入/浏览历史、换词反馈和真实推荐图卡已补。语音/图片弹层有入口，但采集/识别服务未开放。
3. **创作与展示结果**：四向展开条已补；真实分支提示词发送→专属成品的完整入口缺失；试穿没有真正合成衣物到人物图。
4. **我的/市场/订单细分状态**：收藏/分享收藏二级筛选、待评价独立入口已补；真实聚合与评价服务未开放。市场关注/众筹、钱包和售后有入口但服务未开放。
5. **登录最终呈现及真机验收**：服务端登录主题待部署；须安装新包逐页验证布局、弹层、键盘、登录返回，不能用网页预览代替。

## 证据与更新

- 顶层入口：[App.tsx](../../apps/mobile/App.tsx)、[routes.ts](../../apps/mobile/src/shared/navigation/routes.ts)；局部实体详情、功能页和Sheet不必各新增全局route，但必须有实际可达入口。
- [内容子页测试](../../apps/mobile/tests/content-subpages-presentation.test.tsx) 与 [地址/功能页/钱包/售后测试](../../apps/mobile/tests/consumer-destinations.test.tsx) 现共19项通过（含关联商品半/全屏、作者入口、搜索方式弹层、历史隔离/清空、推荐图卡与评论静态封面）；不能推出69节点真机通过。
- [契约测试](../../apps/mobile/scripts/mobile-contracts.test.mjs) 中11组过时UI文案断言已按现行入口/恢复交互更新并通过；repository、鉴权、幂等与权威回读检查保留。
- 新搜索推荐只复用`usePublicContentFeed("recommend")`，无新增API/SDK；8组搜索/公开内容契约回归通过。19项组件测试明确替换feed服务边界，不访问网络。
- 服务事实继续由typed repository、鉴权及权威读取决定。本地素材、缺失统计—、本地参考画布不作为生成成功、交易成功、真实收藏/浏览记录证据。
- 后续按实际入口、实现与验收证据逐行更新；不得删掉差异、把服务缺失写成真实空列表以提高覆盖率。

## 本轮本地验证

- TypeScript、mobile-guardrails、staging-build-binding通过。
- 移动端1670项单元/契约测试通过；101项组件交互测试通过，含登录自动跳转与取消重试。
- 18组实际页面组件在375/390/430宽度的54个布局检查通过；使用受控本地数据与React Native到DOM的预览适配，不能当作原生像素或真实业务验收。
- 新增四向视角、备注保存/取消、照片隐私与商品小卡11项交互检查通过；空订单入口及不把已完成误认待评价2项检查通过。
- 17种弹层/子状态分别在100%和200%字号的34个检查通过。修复大字号下首页说明区域挡住评论按钮的问题，并把规格选择的加购按钮固定于滚动列表下方；原生Safe Area与键盘仍待真机。
- 新APK、服务器登录主题与本轮真机验收仍待交付/执行。
