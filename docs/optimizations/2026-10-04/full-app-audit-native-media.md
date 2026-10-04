# 4.2 原生能力专项：分享、语音、视频、媒体、推送

基线和证据口径见[总报告](full-app-function-audit.md)。以下是当前主APP审查，不把spike、Web版、schema字段或面板动画当手机能力。

## 逐入口矩阵

| ID / 用户操作 | 当前真实结果与根因 | 证据（相对仓库路径） | 状态 / 优先级 | 修复方案、依赖与验收条件 |
|---|---|---|---|---|
| N01 首页/作品详情/商品/实体主页/展示→分享 | 四个选项统一setNotice(unavailable)，没有原生分享调用；props只有title，无资源ID/URL/图 | apps/mobile/src/shared/ui/ShareSheet.tsx:20,49；PublicStoryPage.tsx:65,89；PublicContentDetailScreen.tsx:110；PublicProductDetailScreen.tsx:159；PublicEntityDetailScreen.tsx:70；StudioScreen.tsx:383 | 未接通 / P1 | 先定义资源ID、公开URL、标题封面、私有结果授权策略及typed sharing adapter；真实系统分享取消/失败/返回不得算送达；需要组件方案批准 |
| N02 分享→微信好友/朋友圈 | 微信OpenSDK仍spike-required；主包无wechat模块或依赖。支付/登录/分享共用准入不等于均已实现 | config/mobile-sdk-registry.json:wechat-open-sdk；apps/mobile/package.json；app.config.mjs:53 | 未接通 / P1（能力卡P0发布门禁保留） | 自有Expo Module/config plugin、微信开放平台AppID/包名签名/Bundle/Universal Links绑定、隐私披露；Development/Release真机冷暖回跳/未安装/取消/失败；注册批准后新二进制 |
| N03 分享→复制链接 | 当前也只提示unavailable，没有复制动作；fcztcx自定义深链白名单不等于公众HTTPS落地页 | ShareSheet.tsx:49；src/platform/navigation/deepLinkPolicy.ts:88 | 未接通 / P1 | 稳定公开页面链接+typed clipboard边界；公开内容可访问、下架明确、未装APP可落地；不得复制私有图鉴权URL或token |
| N04 分享→保存海报 | 无海报生成、文件导出或相册写入 | ShareSheet.tsx:16,49；package.json；platform/media/personalPhotoGallery.ts:23 | 未接通 / P1 | 明确保存内容/权限后接海报产物及媒体保存适配器；只保存用户选择的图，拒绝/有限权限/失败不报成功；若需新native依赖先spike和新包 |
| N05 创作→语音输入 | live模式直接notice“语音输入暂未开放”；demo的permission/listening/error只是本地状态变化 | CreateScreen.tsx:143,347,371；CreatePanels.tsx:106；CreatePromptComposer.tsx:53；shared/messages/zh-CN.ts:32 | 未接通 / P1 | 增加语音能力卡，录音/系统权限typed adapter、ASR受控后端、识别文本回填可编辑；明确同意才开始、结束/取消释放、失败保留文字，不能识别后自动付费生成 |
| N06 搜索→语音搜索 | 打开提示面板，无录音或识别请求；用户文字仍可搜索 | SearchInputOptions.tsx:18,27；zh-CN.ts:7 | 未接通 / P1 | 复用N05能力；识别→用户确认→原搜索API，取消/无声/拒绝权限/断网完整覆盖，不另建分散网络层 |
| N07 语音权限/服务配置 | 主包无录音/语音依赖、无麦克风config声明，registry无独立speech/voice能力卡；本轮server与mobile源码关键字检索未找到ASR接入 | apps/mobile/package.json；app.config.mjs:17-66；config/mobile-sdk-registry.json；platform文件清单 | 未接通 / P1 | 先选录音与识别的职责、服务提供者、区域/隐私/保存删除策略，再填卡/密钥在服务端；系统键盘自带听写不算APP语音已实现；不得先加权限或SDK |
| N08 创作参考图/搜索拍照、相册、文件 | 创作live先阻断；搜索各来源同一unavailable；demo文件名不是真实文件 | CreateScreen.tsx:346；CreatePanels.tsx:102；SearchInputOptions.tsx:27 | 未接通 / P1 | 统一媒体选择/格式校验/受控上传/权威素材确认；相机与相册分能力验收；权限在用户动作时申请，失败保留草稿 |
| N09 展示本人照片→隐私同意→选择上传 | liveSettings时本人照片切换隐藏，onChoosePhoto只设置unavailable；gallery.choose返回registry-not-approved。已有personalPhotos typed begin/upload/complete/status/revoke与服务端不等于入口接通 | StudioPanels.tsx:62；StudioScreen.tsx:371；platform/media/personalPhotoGallery.ts:23-27；shared/ai/agentClient/personPhotos.ts；server/api/routes/try-on-routes.ts:109 | 未接通 / P1 | 沿用B32计划与已有服务端，不重写；补原生选择、实际字节/摘要/方向/大小验证、同账号恢复/撤销。按统一签名直传、校验及权威确认规则补齐；保留现有鉴权二进制上传作例外须先按规约第19节形成ADR并批准，不能当已批准主包路径 |
| N10 首页视频项→播放 / 内容详情视频 | decoder接video_url，但首页显示“视频封面·播放暂未开放”；详情仅RemoteImage，没有播放器。当前推荐抽样10项无视频，不构成播放验收 | PublicStoryPage.tsx:54；discoverMessages.ts:9；PublicContentDetailScreen.tsx:74-77；publicContentDecoder.ts:70；package.json | 未接通 / P1（short-video-feed卡P0门禁仍阻断） | 按registry候选策略补播放器adapter及准入；当前/上/下最多3个，离屏暂停、后台/来电释放、弱网重试；30条连续滑动/首帧/内存/发热/音频焦点在Release真机测量 |
| N11 发布→视频选择/拍摄 | video tab disabled，说明图片与视频上传未开放；主包无相机/媒体选择模块 | PublicationComposer.tsx:63,78；app.config.mjs；package.json | 未接通 / P1 | 先N08媒体基础，再视频来源、时长/大小/格式、草稿恢复；拍摄需独立相机/麦克风声明与授权，不能拿相册图片spike替代 |
| N12 视频上传→处理→审核→播放→发布 | 只有video_asset_ref及public/private内容字段、发布引用校验；未找到主APP视频上传、转码/封面/媒体ready状态的完整链 | shared/content/ownedContentTypes.ts:18；server/context/content-community.ts:103；server/storage/postgres/content-community-repository.ts:16,50；schema-migrations.ts:766 | 未接通 / P1 | 设计服务器媒体job、签名上传/校验、转码/封面、审核、ready才可发布及CDN鉴权；同素材重试幂等，拒绝/超时/撤回不留可公开访问脏对象；完成N10/N11后端到端验证 |
| N13 APP支付 | 默认适配器所有渠道registry-not-approved；旧Alipay候选到期且build18排除 | physicalPaymentAdapter.ts:29-33；app.config.mjs:32；package.json:expo.autolinking；ios-device-build-v1.md | 未接通 / P0 | 见交易矩阵；保留服务端权威查单/幂等已有实现。不能恢复过期模块或改日期；重新批准native实现和匹配包之后才能执行另获授权的真实支付/退款 |
| N14 系统通知→订单/AI结果 | 有站内通知读写，不存在已批准push依赖；china-mobile-push仍spike-required | config/mobile-sdk-registry.json:china-mobile-push；package.json；shared/notifications/notificationTypes.ts | 未接通（系统推送）；部分接通（站内通知） / P1（push卡P0门禁保留） | typed push adapter、APNs/目标Android厂商、用户/设备/环境绑定，通知仅提示，点击按ID重新GET权威状态；拒绝/退出/换号/杀进程均取证 |
| N15 外部链接/系统返回 | 自定义scheme白名单及登录续接有代码；HTTPS universal/app links没有当前主config绑定；routeStack仅字符串，标准导航尚spike-required | deepLinkPolicy.ts:88；App.tsx:110,117-118,201-225,383；consumerNavigationStack.ts；app.config.mjs | 部分接通 / P1 | 先修每栈项参数/查询恢复；标准导航另按registry。真机冷暖/死进程、重复链接、需登录订单、iOS侧滑、Android返回、弹层优先、VoiceOver焦点验证 |
| N16 安全区/键盘/弹窗 | RN核心SafeAreaView兼容层，Android读取StatusBar.currentHeight；现代safe-area候选尚未批准；不能说完全没处理或已全设备通过 | shared/ui/AppSafeArea.tsx:4-18；AppModal.tsx:7-40；config/mobile-sdk-registry.json:safe-area-insets | 待真机确认 / P1 | 沿用当前修复，按375–430宽、刘海/灵动岛、Android手势/三键、中文键盘、200%字体、读屏验证；发现缺口再批准单边界原生迁移 |

## 注册与真实配置的证据边界

主包依赖只有Expo/RN/React及已批准的auth-session、dev-client、secure-store、web-browser，不包含原生支付、分享、视频、相机、音频、push、StoreKit。app.config仅开启secure-credential-storage能力；通过构建并不会自动获得上述原生能力。

- **已知**：Bundle/applicationId/scheme、候选API/OIDC、build18与原一台设备分发已有记录，本轮无需再次向用户索要。
- **已知缺失**：微信/Alipay/push/视频/媒体/StoreKit准入未完成；旧支付宝例外2026-09-19到期、productionEligible=false。
- **尚未独立核实**：当前真实商户开通、平台证书/签名与URL绑定、媒体/ASR provider服务配置和配套真机证据。缺证据不直接推断商户没开通。
- **不需立即索要**：用户已有服务器截图回执和本地文档应先用；后续任务只列确实需要的外部验证资料，密钥不得贴聊天或进JS。
- 系统分享、复制链接等可先做代码设计，但任何引入native-like依赖、权限、entitlement或config变更必须spike批准后新二进制；每次构建授权单独核对。不能JS OTA补native。

参考已有方案：[B32本人照片计划](../../parallel/2026-09-11/B32-personal-photo-gallery-spike.md)。本轮只复核，未安装SDK、启用候选或更改布局。
