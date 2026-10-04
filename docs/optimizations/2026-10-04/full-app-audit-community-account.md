# 首页、社区、我的与账号审查（4.2 子审查）

审查日期：2026-10-04。源码：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`，HEAD `58dcbda1b34900b4ec570833f0462280195f33a3`。下文相对文件路径均相对此 worktree，行号对应此提交。未改应用代码、未发送短信/评论、未登录生成新会话、未发布/删除真实内容、未构建。

已完整阅读 AGENTS.md、ADR-0003、移动端AI开发强制规约、architecture policy、SDK registry；核对 10-03 社区计数修复与作品长按删除交付、10-04 镜像交付/部署观察及 build 18 记录。AGENTS 的 UI 布局/组件变更须具体批准仍有效，本报告只列修复方案。

## 结论

首页公开浏览、文字搜索、点赞/收藏/关注/普通评论和账号资料写入均有真实 typed API 与服务端实现；不能把整片社区称作占位。10-03 新增收藏总数和创作者真实目录已进入 build 18，不应再次作为“尚未开发”排期。它们仍需本次服务端接口/安装包组合验收。

仍存在用户会实际碰到的断点：

1. **观看历史仍是硬编码样例，而且真实环境也能进入。** 清空仅改内存，作品卡片统一跳旧演示详情；这不是用户真的看过的内容。
2. **首页作品收藏有真实写入，但“我的→收藏→分享”没有读取列表。** 收藏成功后缺少回找入口。商品收藏已独立接通，不要混为一谈。
3. **关闭“允许搜索我的主页”只保存设置，搜索 SQL 没有应用该设置。** 具有公开作品的账号依旧可能被按昵称/简介搜到。这是隐私偏好失效，应优先修复。
4. **返回路径只保存页面名，没有保存每层内容 ID。** 作品 A→作者主页→作品 B→返回会继续使用 B 的全局 ID；搜索进入顶层详情后被卸载，返回也会丢关键词/结果/本页搜索历史。
5. **消息能查、能标已读，但消息卡片没有跳转；手机外推送也不能据此算通过。** 我的关注/粉丝列表没有页面或读取接口；创作者页目前只有计数，无关注列表导航。
6. **钱包明确未接通；账号导出/注销是只读状态页；头像仅填 HTTPS 地址；首页/详情/主页的分享弹层都是“暂不可用”。** 手机注册与手机登录需分开：注册有 API adapter；当前登录按钮仍调用已批准的浏览器 PKCE，应用内手机号密码/SMS 登录未启用。

## 证据等级

- **本轮源码审查**：上述 HEAD 的 UI、controller、typed repository、server route、PostgreSQL 查询。
- **本轮本地测试**：已有组件/生命周期测试 **6 文件、79 项通过**。执行入口为 `node node_modules/vitest/vitest.mjs run --config apps/mobile/tests/navigation-lifecycle.config.ts`，显式筛选 content-subpages-presentation、public-search-lifecycle、profile-owned-works、profile-product-favorites、navigation-session、content-mutation-lifecycle 等文件，以 runner 实际结果 6/79 为准。初次 node_modules 外链读取遇 EPERM，随后经工具批准在同一 worktree 运行成功。测试使用 `native-test-boundary.tsx`，属于 DOM/平台边界测试，不是真机。
- **本轮公开 API**：主审查代理独立执行既有 verify-app-staging，报告推荐 10、搜索 16、商品/详情、市场及 45 张公开图片读成功。另于北京时间 09:21:35–36 专项GET：推荐10条及首条详情save_count均为0（不是null）；创作者content/product两页counts均works10/followers0/products10，各返回10项；搜索返回1店铺，店铺两页counts均works5/followers0/products5，各5项；全部HTTP200且当前移动decoder通过。注册availability返回200、available:false、policy:null。证据 [本轮公开回读](full-app-audit-public-readback.json)。本子审查不重复操作。收藏计数、创作者/店铺目录的公开读段可记“已跑通（本轮匿名 API + decoder）”，UI、登录态写入、私有列表仍不因此通过。
- **历史测试**：build18 文档记录 921 移动契约、25 Alipay 隔离、42 社区单元、487 页面测试。只作为历史证据，不冒充本轮复跑。
- **用户部署回执**：`docs/optimizations/2026-10-04/creation-repair-live-observation.json` 明确 `independentHostVerification:false`、source `277bd84b...`、`deviceAccepted:false`。这是用户截图回执，不是本窗口已登录服务器独立验收。
- **build18 真机**：本子任务无设备操作证据，因此完整用户流程都不能直接标已跑通。

## 路由与入口清单

`apps/mobile/src/shared/navigation/routes.ts:1` 定义 23 个二级 route；`apps/mobile/App.tsx:401` 装配 5 个一级入口：discover/create/studio/market/profile。实际子页面还包含局部 state 和 Modal，不能只数 route。

| route key | 页面注册/当前装配 | 审查归属与特别说明 |
|---|---|---|
| login | App.tsx:412 → SignInPanel | 本报告：浏览器 PKCE、手机号注册子表单、错误详情；手机登录组件未挂主入口 |
| search | ContentFlowScreen.tsx:35 → PublicSearchScreen（configured） | 本报告：文字搜索、筛选、搜索/浏览历史、语音/图片弹层、局部创作者/店铺目录 |
| viewing-history | App.tsx:414 → ViewingHistoryScreen | 本报告：真实环境仍无条件用样例列表 |
| profile-wallet | App.tsx:416 → ProfileDestinations(wallet) | 本报告：未接钱包服务 |
| profile-features | 同上 → features | 本报告：订单/历史/钱包/消息/收藏/账号导航集合 |
| profile-messages | 同上 → messages | 本报告：真实通知只读、批量已读，无卡片跳转 |
| content-detail | App.tsx:449 → ContentFlowScreen/ContentDetail | 本报告：旧演示页，历史记录仍能带入此页 |
| public-content-detail | App.tsx:433 → PublicContentDetailScreen | 本报告：真实作品、互动、作者局部页、分享与评论弹层 |
| creator-detail | ContentFlowScreen.tsx:38 → CreatorDetailScreen | 本报告：旧演示创作者；真实首页/搜索用局部 PublicEntityDetailScreen，二者不能混淆 |
| store-detail | App.tsx:428 → StoreDetailScreen | 旧 DemoStoreId 路径；真实目录使用 PublicEntityDetailScreen 的 store 类型，交易代理复核商品入口 |
| product-detail | App.tsx:437 → CommerceFlowScreen | 旧 DemoProductId 路径，历史样例仍能带入 |
| public-product-detail | App.tsx:430 → PublicProductDetailScreen | 交易审查；本报告覆盖收藏、店铺/客服/分享与返回交叉问题 |
| cart / checkout / order-detail | App.tsx:437 → CommerceFlowScreen | 交易审查 |
| order-center | App.tsx:426 → OrderCenterScreen | 交易审查；我的/功能页可进入 |
| after-sales | App.tsx:448 → AfterSalesScreen | 交易审查 |
| content-publishing | App.tsx:446 → ContentPublishingScreen | 创作/展示代理审查；首页加号、我的卡片/全部作品均到此页 |
| account-center | App.tsx:441 → AccountCenterScreen | 本报告：资料、偏好、安全、数据权利 |
| address-center | App.tsx:435 → AddressCenterScreen | 交易审查；我的设置入口 |
| ai-results / created-product / production-check | App.tsx:439 → CreationFlowScreen | 创作代理审查 |

首页局部入口包括：推荐/关注、发布加号、搜索、作品详情、作者头像/姓名、关注、赞、评论、收藏、分享、关联商品收起/半屏/全屏、互动失败反馈。我的包括：订单、历史、钱包、全部功能、消息、设置、作品创作/分享筛选、收藏商品/分享筛选、账号公开资料折叠、偏好、安全连接详情、数据与注销折叠、手机号注册、注册协议外链。下表覆盖其业务结果和关闭/返回。

## 用户路径审查矩阵

“部分接通”表示有真实段落但仍有确定断点；“待真机确认”表示源码路径及本地契约具备、尚无本次包真机证据。此两类均不等于真实业务验收完成。

| ID / 用户操作 | 当前真实结果 | 断点及根因 | 证据（worktree 相对路径:行） | 状态 / 优先级 | 修复方案、依赖与验收 |
|---|---|---|---|---|---|
| H01 首页推荐上下翻、刷新、续页 | configured 走 PublicDiscoverScreen → GET content/feed；有 loading/empty/error/retry、分页与内容 ID 保持；推荐实际按发布时间排序 | 没有个性化推荐算法；“推荐”标签不证明个性化已生效。API通不证明大屏滚动/封面性能 | features/discover/DiscoverScreen.tsx 的 configured 分支；features/discover/PublicDiscoverScreen.tsx:35,54,55；features/content/usePublicContentFeed.ts:78；server/storage/postgres/content-community-repository.ts:46（均 apps/mobile/src 下的 features，除 server） | 待真机确认（公开读段本轮通过）/ P1 | 先验 build18 实际 30 条翻页、弱网、后台回前台、回详情保持当前项；若要个性化再单独定义推荐行为与偏好语义 |
| H02 首页关注页、在作品上关注/取消关注 | 未登录引登录；authenticated 请求 following feed；PUT creators/:id/follow 后权威内容回读；只看关注作者公开作品 | 没有“我关注的人”名单；这是内容流与关系写入通、管理关系不全 | PublicDiscoverScreen.tsx:44；usePublicContentActions.ts:50,88；shared/content/publicContentRepository.ts: setFollow；server/api/routes/content-community-routes.ts:33；server/storage/postgres/content-community-repository.ts:46,55 | 部分接通 / P1 | 验同账号关注后换页/重登、取消后关注流移除；补 following/followers 列表接口+页，账号隔离、分页、私有/注销策略 |
| H03 首页/详情点赞、取消 | 真请求 + 幂等回执 + 权威 GET 核验 viewer 和数量；无本地伪成功 | 缺本次账号写入真机证据 | usePublicContentActions.ts:22,50,72；server/api/routes/content-community-routes.ts:34 | 待真机确认 / P1 | 专用测试作品/账号验点赞取消、重复点击、弱网回执不明、后台回来一致；需明确真实写入授权 |
| H04 首页/详情收藏、取消与总数 | 内容 save reaction 已真实存储；10-03 修复新增真实 save_count；本轮独立GET推荐10条与首条详情均真实0、当前decoder通过；缺字段仍保留 null→横杠 | 本次真机及登录写入未验；不能重复排“固定收藏横杠”已修事项 | PublicStoryPage.tsx:64；shared/content/publicContentDecoder.ts；server/storage/postgres/content-community-repository.ts:46,48；full-app-audit-public-readback.json；docs/optimizations/2026-10-03/community-counts-and-ring-diagnostic.md | 已跑通（本轮公开计数读段）；待真机确认（互动闭环）/ P1 | 以 build18 + 当前服务器，记录原数→收藏→刷新→取消→重登的真实计数；缺字段与请求错误分开显示 |
| H05 我的→收藏→分享，找回首页收藏 | 固定显示“收藏暂不可用” | 没有 content save 收藏目录读取；商品 favorites 服务不是此表。收藏写入闭环止于无法回找 | ProfileScreen.tsx:125-126；shared/messages/zh-CN.ts:189-190；shared/content/publicContentRepository.ts:接口列表；server/api/routes/content-community-routes.ts:22-38 | 未接通 / P1 | 新增按 content_reactions(save) 查询本人收藏目录，typed decoder/controller接现有区域，分页/撤回/失效内容可解释，重登后找回刚收藏内容 |
| H06 评论抽屉：读取/发送普通评论/删除自己的评论/关闭 | GET/POST comments、DELETE own comment 已有；失败保留输入、发送成功后读评论及作品权威状态；遮罩、关闭按钮、Modal系统返回均关闭 | UI只有一级发送，createComment固定parentId=null；回复、举报入口未接；删除直接发请求没有确认（是否加确认属产品决策） | PublicContentCommentsSheet.tsx:60,88,98；usePublicContentComments.ts:65,150-158；server/api/routes/content-community-routes.ts:35-36 | 部分接通 / P1普通评论验收，P2回复 | 验真实发评/取消失败/删除/跨账号权限；后续补回复与举报入口，不把后端 parent_id/举报API当客户端已开放 |
| H07 举报内容/评论、查看处理、申诉 | 服务端存在 reports/appeals 与管理审核接口 | 移动公开内容/评论组件及 repository 没有举报方法/入口；不能从页面完成举报 | server/api/routes/content-community-routes.ts:38-40；shared/content/publicContentRepository.ts:36-47；PublicContentDetailScreen.tsx、PublicContentCommentsSheet.tsx 的实际 actions | 未接通 / P1（公开社区前） | 定义必要类别/对象/收据，接 typed API；审核处理与申诉结果可读。UI方案需批准；实际提交需测试授权 |
| H08 首页或详情点作者，作品/商品/介绍页签、加载更多、返回 | 当前真实路径为 PublicEntityDetailScreen，通过真实creator ID GET entities；本轮独立GET创作者counts10/0/10、店铺5/0/5，content/product列表相符且decoder通过；失败横杠并可重读，真实空列表单独展示 | 没有关注按钮/粉丝列表；点击其他作品后的上层返回丢ID见N01；介绍未填写≠读取失败 | PublicStoryPage.tsx:82-83；PublicContentDetailScreen.tsx:71；PublicEntityDetailScreen.tsx:29-37,52-68；server/api/routes/content-community-routes.ts:25；full-app-audit-public-readback.json | 已跑通（本轮公开目录读段）；部分接通（关系和返回）；UI待真机 / P1 | 不重做已修目录与计数，直接验build18显示与跳转；增加关系管理需新接口/导航；修栈参数 |
| H09 搜索文字、切全部/作品/商品/店铺/创作者、建议词、续页 | 真实 GET /api/search，typed校验 query/type/游标，结果精准ID；空、错、续页错区分 | 搜索回来丢状态见N02；“允许搜索我”开关未被SQL尊重见A05 | ContentFlowScreen.tsx:35；PublicSearchScreen.tsx:26-31,42-70；shared/catalog/publicCatalogRepository.ts:search；server/api/routes/public-catalog-routes.ts:80；catalog-read-repository.ts:422 | 部分接通（匿名读本轮通过）/ P0偏好，P1返回 | 按路径验搜索→各种详情→逐层返回；隐藏主页设置验搜索结果不可出现；不以接口200替代 |
| H10 搜索本页关键词历史/浏览历史与清空 | 记录真实本页提交/打开的关键词和ID；没有伪造本页访问 | 数组仅 useState，卸载后消失；与“我的观看历史”完全不同数据来源 | PublicSearchScreen.tsx:37-49,57-66,101-105；content-subpages-presentation.test.tsx:129,227 | 部分接通 / P2（持久策略），P1跨页返回 | 保留已明确的本页与账号历史区别；若需长期历史建立用户范围repository与删除策略，验退出/换号不串 |
| H11 搜索语音/图片、相册/拍照来源 | 仅打开弹层与不可用提示；关闭和返回有实现，输入保留 | 不申请麦克风/相册权限、不录音、不识别、不选图、不搜图 | SearchInputOptions.tsx:14-32；content-subpages-presentation.test.tsx:188,205 | 未接通 / P1 | 与主报告语音/媒体专项合并：准入与权限→adapter→ASR/图像搜索API→输入结果确认→真实错误与取消验收 |
| H12 首页关联商品抽屉：收起/半屏/全屏、上下拖动、点商品 | 真实产品ID延迟读取；半/全屏共用已加载数据；开商品先关闭；Android返回 full→half→close | 原生拖动/读屏/字体/层叠还需build18真机 | RelatedProductsSheet.tsx:17,45-60,87；ContentRelatedProducts.tsx；content-subpages-presentation.test.tsx:147,276 | 待真机确认 / P1 | 实机验30条流与抽屉共存、全屏返回、拖拽不误开商品、失效关联/404与零项分开 |
| H13 作品详情（说明、相关商品、作者、分享、评论、返回） | 真实 /content/creations/:id；title/body/author/products真实；撤回/未发布与错误不同 | 视频只封面（主报告专项）；分享未接；嵌套返回有ID问题 | PublicContentDetailScreen.tsx:27-34,71-125 | 部分接通 / P1 | 以真实来源逐一验详情及撤回404/错误，不让旧content-detail演示页混入正式路径 |
| H14 所有首页/作品详情/真实主页分享入口 | 均传 title 到同一 ShareSheet；按钮只提示不可用 | 没有资源ID/分享URL/原生adapter调用；后端POST shares未被此UI调用，也不能把“点开弹层”计分享成功 | PublicStoryPage.tsx:89；PublicContentDetailScreen.tsx:124；PublicEntityDetailScreen.tsx:70；shared/ui/ShareSheet.tsx:19-25,49；server/api/routes/content-community-routes.ts:37 | 未接通 / P1 | 与主报告分享专项合并；先定义签名安全URL/落地深链与资源生命周期，再接渠道SDK/系统分享/取消回调；计数只记实际语义明确事件 |
| P01 我的主页身份、头像、昵称、简介、消息徽标 | 从session/account及notification服务读真实身份/未读；未验证/错误/离线有明确状态，不把未知未读当0 | 主profile没有关注/粉丝统计和列表；头像失败用占位（不是虚构头像） | ProfileScreen.tsx:54-86；profilePresentation.ts；ProfileNotifications.tsx:38 | 待真机确认（身份）、未接通（关系列表）/ P1 | 验同号刷新/换号/失效token，资料和徽标一致；关系接口/页面另补 |
| P02 我的→作品→创作/分享、卡片、全部 | 读 /content/publications/mine 的真实本人记录，按kind过滤，预览前6条；更多和任何卡片都到通用发布管理页 | “确认保存的私有生成图”和“发布管理记录”不是同一个API；卡片未传 work.id，不能直达该作品；可能需要用户先在展示→我的作品选私有图 | ProfileScreen.tsx:106-112；ProfileOwnedWorks.tsx:37-59；useOwnedContentPublications.ts:60；shared/content/ownedContentRepository.ts:106-111 | 部分接通 / P1 | 与创作代理核对作品归属，统一用户可理解的保存/发布目录；卡片传明确ID，全部列表保留筛选及分页；真机验保存未发布图、发布图、草稿不混淆 |
| P03 我的→收藏→商品、继续选商品/移除 | ProfileProductFavorites已有真实 /api/favorites 读取和详情跳转（与C05内容收藏不同） | 真机账户数据/取消收藏权威同步待验 | ProfileScreen.tsx:125；ProfileProductFavorites.tsx；server/api/routes/content-community-routes.ts:22-23；profile-product-favorites.test.tsx | 待真机确认 / P1 | 用真实测试商品收藏→我的→详情→取消→返回→重登；下架/失效也不伪造商品 |
| P04 我的→观看历史、筛选/搜索、点详情、清空/取消 | 始终6条硬编码demo；筛选/搜索只过滤它们；清空仅把cleared=true；系统重启恢复样例 | 没有历史事件/存储/读取/持久清空，App无环境隔离；content卡片无ID统一去演示详情，商品用lava等DemoProductId | ViewingHistoryScreen.tsx:38-45,76-94,119-123；App.tsx:414；ContentFlowScreen.tsx:38-39 | 未接通 / P0停止样例冒充个人记录，P1真实历史 | 先在批准后移除真实环境样例展示/诚实不可用；补ID/账号范围的历史repo、真实浏览落点、分页和清空事务；新账号无记录、跨号隔离、重启/重登清空保持 |
| P05 我的→钱包与交易记录 | 明确服务未配置、余额“—”、额度不可用，没有API请求 | 不是余额0，也没有真实收支列表；不能承担退款或AI积分查询 | ProfileDestinations.tsx:52-61 | 未接通 / P1取决业务上线范围 | 明确钱包是否首发；如保留需账本/金额单位/退款与积分边界、余额和流水一致；不得前端凑余额 |
| P06 全部功能→订单/历史/钱包/消息/收藏/账号、返回 | 指向对应现有route；收藏回profile的收藏tab；普通钱包/功能多层返回已有组件测试 | 导航可到达不代表目标功能完成；保留钱包/历史等断点 | ProfileDestinations.tsx:16-23；App.tsx:416-423；navigation-session.test.tsx:240 | 部分接通 / P1 | 依赖目标功能补齐；验每个入口/返回正确、不是只验6个按钮可点 |
| P07 我的→消息，分类/分页/标记已读 | 真实列表、未读数、续页、PATCH批量已读后权威核验；分类在已加载列表本地过滤 | 卡片是View不能打开订单/作品；typed通知没有target。全局未读>0但当前页全已读时按钮可仍亮，语义是“当前已加载” | ProfileNotifications.tsx:38-45；useNotificationCenter.ts:142；shared/notifications/notificationTypes.ts:1-8；notificationRepository.ts:39-45 | 部分接通 / P1 | 服务端通知加入受控resource target，decoder白名单，导航后重查服务器；分别验订单/互动/创作/系统，未授权/已删除目标有说明；推送本身另行SDK验收 |
| P08 设置抽屉→地址/观看历史/账号，通知偏好 | 原有Modal关闭/遮罩/系统返回，跳子页前关设置；通知偏好有真实GET/PATCH | 通知偏好存储不证明已接APNs/厂商推送；设备权限与离线提醒未验 | ProfileScreen.tsx:130-153；NotificationPreferencesSwitches.tsx:14-24；notificationRepository.ts:44-45 | 待真机确认（设置/站内通知）、部分接通（推送）/ P1 | 验开关保存、版本冲突/失败重试、重登一致；系统通知权限与真实投递另验 |
| A01 登录→浏览器PKCE→验号→返回原入口、刷新、退出/换号 | 主按钮调用session.signIn/verify；已批准OIDC/secure-store；App按session key清空账号树；退出/刷新路径不是模拟 | 本次build18真机回跳/注销远端会话/重登仍需验；原生应用内手机号密码/SMS登录未启用 | SignInPanel.tsx:14,47-54；AccountCenterScreen.tsx:61-76；App.tsx:72,160-177；config/mobile-sdk-registry.json secure-credential-storage/first-party-phone-authentication | 待真机确认（PKCE）、未接通（第一方手机登录）/ P1 | 用本次安装包验取消、冷启动回跳、杀进程、401/refresh、退出/换号、原入口恢复；不因此启用spike能力 |
| A02 登录→注册、发短信/提交、协议外链 | 注册adapter真实连 /api/auth/registration/consumer/{availability,sms,complete}；本轮独立GET availability200、available:false、policy:null，因此当前环境不开放注册 | 代码链存在但真实配置未启用；具体短信模板/身份商映射与启用条件仍需配置审查，未实际发短信；不能因手机登录spike而把注册误写为无API | SignInPanel.tsx:46,56；platform/auth/phoneRegistration.ts:8-11；clients/phone-registration/contract.ts:13-15；PhoneRegistrationForm.tsx:13-18,34-45；full-app-audit-public-readback.json | 部分接通（当前环境未启用）/ P1 | 配置清单与真实服务端启用前置逐项核验；真正短信发送/注册需单独测试授权与可测试手机号；协议可达、验证码过期/限流/重放、唯一绑定/MFA/已有用户兼容 |
| A03 账号公开资料：昵称/简介/头像、保存/还原 | PATCH profile，版本/幂等/权威回读；昵称简介有校验 | 头像只能手填HTTPS地址，没有本机选图、裁切、上传；保存文字资料与头像上传应分项 | AccountWriteSections.tsx:41-89；shared/account/accountSessionRepository.ts:294；useAccountWriteController.ts | 待真机确认（文字/URL）、未接通（头像上传）/ P1 | 先验文字更新与换号隔离；头像需媒体准入→typed upload→服务端对象校验→profile保存，不能允许任意本地URI作已上传 |
| A04 自动保存/作品默认公开/个性化推荐开关 | /account/preferences能保存并回读对应bool | 全server与mobile调用搜索仅账户DTO/读写；没有找到autoSave/publishPublic/personality对应业务消费；feed只是倒序公共内容。匿名统计不同：observability-repository确实检查analytics_consent，不合并判无效 | AccountWriteSections.tsx:109-113；accountSessionRepository.ts:315-329；server/storage/postgres/account-repository.ts:258-265；content-community-repository.ts:46；observability-repository.ts:50-51 | 部分接通 / P1 | 写清每个开关实际作用，接入业务使用处并加行为验收；自动保存不得冲突用户已确认保存图长期保留；“默认公开”不能绕过显式发布和审核 |
| A05 关闭“允许搜索我的主页”后搜索该昵称 | bool真实存储，搜索SQL依旧按公开作品存在+昵称/简介匹配 | creator搜索未join/filter discoverable_profile，开关表述和可见性不一致；此结论仅指搜索，不擅自推断应屏蔽所有公开作品/直接访问 | AccountWriteSections.tsx:111；server/storage/postgres/account-repository.ts:259；server/storage/postgres/catalog-read-repository.ts:453-463 | 部分接通但偏好失效 / P0 | 搜索 creator分支使用明确默认策略读取当前偏好；同步缓存/索引策略；隔离SQL集成验off不可搜、on恢复、公开作品可见性按产品定义、搜索页继续分页正确 |
| A06 账号数据副本/注销：展开、更新记录、申请/下载/撤销 | 能从GET account显示已有导出/注销记录、状态、时间并刷新 | 申请副本/下载、申请注销/撤销入口明确未开放，后端routes有POST不等于App具备；没有真实完成链 | AccountRightsSection.tsx:17-47；shared/messages/zh-CN.ts:70-71；server/api/routes/account-routes.ts:76,85 | 部分接通 / P1 | 补近期认证/二次确认/撤销/签名下载/清理与状态链；对删除必须专门审批和隔离验收，不在本次审查执行 |
| A07 客服 | 商品详情客服按钮仅notice；个人消息中心非双向客服 | 没有会话/工单/发送和响应UI | features/market/PublicProductDetailScreen.tsx:149；features/commerce/CommerceFlowScreen.tsx:172 | 未接通 / P1交易正式开放前 | 定义客服渠道和工单归属，至少提供真实有效联系/订单关联、失败重试和个人数据最小化；不伪造已发送 |
| R01 作品A→作者→作品B→返回（同类型嵌套） | 路由栈只保存页面名；global selectedPublicContentId已被B覆盖 | pop不还原前层资源ID，返回A层仍使用B；商品同型深链也有同结构风险 | App.tsx:110,117-118,201-225,430-433；platform/navigation/consumerNavigationStack.ts:8-17 | 部分接通 / P1 | 每层route持有resource ID/必要状态；不用新SDK即可先修typed stack；单测A→B→back=A、cross-type、同ID与删除后回退，随后真机手势/系统返回 |
| R02 搜索→顶层作品/商品详情→返回搜索 | PublicSearchScreen被detailScreen分支替换卸载，其局部query/result/history/visits丢失 | 现有“搜索内部entity返回保持”测试没覆盖父路由替换，不能拿该测试宣称完整返回通过 | App.tsx:410-449；PublicSearchScreen.tsx:37-41；content-subpages-presentation.test.tsx:115（内部entity） | 部分接通 / P1 | 搜索状态归typed route或保留受控screen实例；离屏停止请求、返回恢复查询/筛选/滚动；不能另造全局store |
| R03 Android系统返回、iOS手势、冷启动/杀进程恢复 | 自有字符串stack处理Android BackHandler；具体Modal可优先关闭；账号切换清理路径有测试 | history搜索/注册子模式只在页内back函数处理，根hardware handler只pop；iOS标准导航/进程恢复SDK仍spike-required，无本次Release证据 | App.tsx:390-399；ViewingHistoryScreen.tsx:102-108；SignInPanel.tsx:27；PublicEntityDetailScreen.tsx:32-35；config/mobile-sdk-registry.json consumer-navigation-runtime | 部分接通 / P1 | 逐弹层验系统返回优先级、搜索/注册子模式back；标准导航迁移需正式registry证据与独立原生构建批准，不能借审查安装SDK |

## 排序与可执行验收包

1. **P0：真实数据与隐私行为修复（代码/本地隔离验证）**：修 A05 搜索隐私设置；隔离 P04 正式入口样例历史。前者服务端为主，后者触及组件展示须先做具体方案并获批准。验 off/on 隐私查询、无历史新号、无demo详情回流；不能执行真实用户删除来验。
2. **P1：补完整读写与返回（代码 + 后端接口）**：R01/N02参数栈；C05作品收藏读列表；P02作品目录/卡片ID与保存作品来源；H02/P01关注粉丝；P07通知目标跳转；C07举报入口。先用隔离库和controller测试，再等本次包或下次授权包的账号真机验收。
3. **P1：账号/客服/钱包边界落实**：A04每个偏好要么真实执行要么诚实关闭；A06权利操作端到端（尤其近期认证与撤销）；A07确定客服真实去向；P05由业务确定钱包是否首发。依赖实际服务端账本、客服运营与数据清理作业，不能只加按钮。
4. **P1：原生专项依赖**：C11语音/图片、C14分享、A03头像媒体、站外push，与主报告支付/媒体计划串联。SDK registry仍spike-required的先证据/批准，新增权限配置须新二进制；本轮不建包。
5. **P1：build18真机验收**：先完成不花费且不写生产的阅读/跳转/关闭；再在具体真实写入授权范围验点赞、关注、评论、收藏、资料、短信。记录安装版本、服务器source、账号范围、前后权威结果与失败路径。用户提供截图和本窗口现场检查分别记录。
6. **P2：完善体验**：回复评论、长历史策略、个性化推荐定义、更多筛选。不能以这些延后项掩盖P0/P1的断点。

本报告不要求用户重复已提供的服务器回执、旧注册设备或重新批准已消费构建；也不把现有 build18 产物完整性当作手机端业务通过。
