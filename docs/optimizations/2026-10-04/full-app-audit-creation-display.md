# 2026-10-04 创作、展示及发布专项审查

## 范围与证据边界

- 实际审查 worktree：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；实读 HEAD：`58dcbda1b34900b4ec570833f0462280195f33a3`。
- 已完整读取 AGENTS.md、ADR-0003、移动端 AI 强制规约、mobile-architecture-policy、mobile-sdk-registry。未修改业务代码、UI、依赖、服务端状态，未发起生成、发布、删除或新安装包构建。
- 本文 `路径:行` 均相对上述活动 worktree，行号为该 HEAD 实读证据。行为结论主要为源码路径及本地测试；没有本轮登录私有账号现场核验。
- 为压缩矩阵，`features/`、`shared/` 均以 `apps/mobile/src/` 为前缀；表内只列文件名时，创作文件以 `apps/mobile/src/features/create/`、展示文件以 `apps/mobile/src/features/studio/`、发布文件以 `apps/mobile/src/features/publication/` 为目录；`ProfileOwnedWorks.tsx` 在 `apps/mobile/src/features/profile/`。`CreateScreen.tsx`、`StudioScreen.tsx` 等同此规则。
- build 18 已完成构建，含最新创作反馈、基础属性、保存/删除等代码；Windows IPA 静态核验不等于安装及业务验收。不要继续沿用旧计划“尚待新包”的结论，应改为“build 18 已交付，待实际安装和真机验收”。
- `docs/optimizations/2026-10-04/creation-repair-live-observation.json` 明确 `evidenceSource=user-terminal-screenshot`、`independentHostVerification=false`、`deviceAccepted=false`。用户已成功切换 API/Agent 的既有回执有效，但新窗口没有独立复核私有业务状态。不可重复已消费的镜像/切换命令。
- 9 月 23 日展示服务成功回执也明确 `deviceAccepted=false`；系统人物一致性、山形 T 恤同模特、耗时仍未关闭。

## 主要结论

1. **创作是“部分接通”，不是“全未实现”，也不能写“已经真正跑通”。** 主入口已有商家模板、typed designer session、真实 Agent 任务、服务端价格/积分、私有图片、权威确认保存链。此前普通输入误拦、无意义多视图、候选精修没有传真实候选图、确认保存反馈和商家基础属性均已有修复交付。本轮还缺 build 18 上原月弧戒指需求的完整新任务证据，不能用离线 330 项等证明真实模型成功率。
2. **展示也是“部分接通”。** 系统模特/衣服搭配，以及已保存首饰等单件作品的有模特/无模特场景，均有真实 typed API、服务端任务及私有结果路径。历史质量失败和人物一致性尚未用同作品/同模特重新验收。本人照片、分享、相册保存、多角度/360°不是已可用功能。
3. **“保存到我的作品”存在跨页面集合断点。** 创作确认写 `ai_design_confirmations` 和 `saved_work.assets`，展示页“我的作品”读取这套已确认私有结果；个人页“作品”及“发布作品”读取 `creation_projects`。没有证据表明创作确认会自动建立对应社区发布管理草稿。个人页空集合不能直接说保存失败；两处名称相近但数据对象不同，用户会找不到已保存生成图。应在 C05/D05/X04 下作为高优先级跨模块修复，不能擅自把私有图公开。
4. **展示生成→发布生成图的用户链未接通。** 展示页无发布回调，分享抽屉没有可交付媒体；发布页“新建文字草稿”只保存标题/说明，缺少选择本人的 AI 创作/展示结果及归属资产转换。服务端 `ai-private-publication-service` 是私有结果落库交付，不是社区公开发布接口，不能因同名 publication 误判已打通。
5. **离线未同步草稿的跨杀进程保留未实现。** 现有内存 workspace + 450ms 服务端草稿保存可覆盖同步后重启、同会话切页；断网时未同步内容仅留在内存。要用批准的本地持久化 repository 实现，不能称“草稿永久保存”。

## 逐入口/抽屉/返回矩阵

状态含义：`部分接通`=存在真实前后端链但缺环或缺本版端到端证据；`未接通`=当前用户入口不能完成目标；`待真机确认`=静态/本地回归支持但原生实际交互未证；本审查不把代码或合成测试标成真实业务“已跑通”。

| 编号/原计划 | 用户操作、当前真实结果 | 断点与根因 | 证据（活动 worktree） | 状态/优先级 | 修复与依赖/验收条件 |
|---|---|---|---|---|---|
| CR01 / C01 | 底栏创作；商品详情“定制”带当前商品进入 | 真实主入口是 CreateScreen；旧 ConnectedCreateScreen 并非主页面。已配置环境不会因网络错误切演示。已登录仍需商品模板、价格/账号就绪 | `apps/mobile/App.tsx:431,464`；`features/create/aiTaskPresentation.ts:24`；`CreateScreen.tsx:98` | 部分接通 / P0 验收 | 当前环境同一商品 ID→模板原图→首次改图证据；保留 productId 和保存设计版本，不混用本地样例 |
| CR02 / C01,C06 | 切换模板全屏弹层：推荐/关注/收藏、搜索、清空、更多、换一批、关闭 | 推荐匿名可读；关注/收藏需登录。空列表、搜索无结果、读取失败分开。选择会 flush 原 workspace 后换新 workspace。当前账号真实关注/收藏内容待验 | `ShopTemplatePicker.tsx:14-32`；`useShopTemplates.ts:22-30`；`CreateScreen.tsx:175`；`shared/ai/designerWorkspaceClient.ts:43` | 部分接通 / P1 | 数据零条是空状态；接口失败不可当零；真机切模板再返回、搜索分页、登录回跳核对原输入归属 |
| CR03 / C01 | 产品属性抽屉→材质/颜色/尺寸等基础属性→关闭 | 已从真实 SKU 读取并选择合法规格组合，刻字/图案位置已从面板移除，归聊天表达；无商家规格不得造选项 | `ProductAttributePanel.tsx:6`；`useProductAttributes.ts:10`；`productAttributes.ts:7,24,45`；`CreateScreen.tsx:367` | 待真机确认 / P1 | build 18 核对戒围/链长/材质与商家实际数据一致，快速切模板不串响应；保留已修复，不重新开发 |
| CR04 / C02,C03,C04,C08 | 文本/快捷建议→发送→引导/明确修改→自动出图 | typed /sessions/turns；服务端生成 continuation 存在。文字 ready_to_generate 不等于图已成功。未知回执只读恢复；明确拒绝映射已有修复 | `CreateScreen.tsx:181`；`designerSessionController.ts:30,116,127,146,205`；`shared/ai/designerClient/index.ts:34`；`server/candidates/designer-session-service.ts:29,41` | 部分接通 / P0 | 同原戒指请求：明确修改进入生成；纯询问只沟通；记录 session/turn/generation ID 和价格积分；需有范围的真实付费验收 |
| CR05 / C01,C08,D03,D04 | 模型生成→质量检查→必要精修→交付 | 10-04 默认单图、真实候选+原模板精修已交付；结构、核心意图与具体质量失败仍可阻断。最新上线回执不是实际图成功 | `docs/optimizations/2026-10-04/source-composition.md`；`ring-refinement.md`；`creation-repair-live-observation.json` | 部分接通 / P0 | 新任务同月弧戒指、同请求；保存初始/精修/审核关联与积分结果，验证核心尺寸、刻字；不能降低质量检查或重放旧终态 |
| CR06 / C02,C04,X01 | 出图中切页/前后台/重进；错误条“重新加载” | 任务读取和轮询已有服务器状态；失败待核账与失败已释放区分。刷新不能自动再生成。手机点击至首见的全程耗时仍缺本轮证据 | `features/agents/useAgentWorkspace.ts:93,143,152,180`；`CanvasGenerationStatus.tsx:19-34`；`designerSessionController.ts:98` | 待真机确认 / P0 | 后台/断网/丢提交响应恢复相同任务；只 GET 的重载不得增加任务/扣费；记录真实阶段与客户端总时长 |
| CR07 / C05,D05 | 出图后右上角确认保存→完成反馈→留创作页 | 先 flush、重新读权威任务、confirm，收到成功才动画完成；保存时新增未发文字保留。确认只存当前完成版，不自动跳展示 | `CreateScreen.tsx:237-268`；`features/agents/useAgentWorkspace.ts:234`；`server/orchestration/agent-app-task-service.ts:60`；`server/storage/postgres/confirmed-design-repository.ts:53` | 部分接通 / P0 | build 18 新图保存→展示我的作品→重开→跨原临时有效期读取；晚到回复和重复点击只一个确认；未确认图仍只在草稿 |
| CR08 / C05,D05,X04 | 保存后去“我的→作品”找刚保存图 | 个人页读取社区 creation_projects；创作确认写私有设计确认表，两者无该 UI 链的统一映射。空“作品”不证明创作保存失败 | `features/profile/ProfileScreen.tsx:55,111`；`ProfileOwnedWorks.tsx:38,45`；`shared/content/ownedContentRepository.ts:110,136`；`server/storage/postgres/confirmed-design-repository.ts:73`；`server/storage/postgres/content-community-repository.ts:41,49` | 未接通（跨集合定位） / P0 | 统一作品资源引用/阅读入口，在用户明确发布前保持私有。验收同 generation/confirmation 对应作品能从预期入口找到、重进、版本正确；UI 方案需按仓库既有明确审批 |
| CR09 / C06,C07 | 草稿按钮→列表/分页/恢复/关闭，未发送文本切页后回来 | 服务端草稿 API、内存 workspace、保存重试和冲突提示均接线。已保存草稿可恢复，不自动产生付费生成 | `CreationDraftPicker.tsx:9-35`；`designerDraftWorkspace.ts:25-59`；`creationWorkspaceRegistry.ts:20`；`useDesignerSession.ts:12`；`shared/ai/designerWorkspaceClient.ts:29` | 部分接通 / P1 | 本机输入中文、切页、模板切换、相同/不同账号、保存失败、旧版确认并发更新；重开后该草稿归属正确 |
| CR10 / C06,C07 | 断网输入草稿→杀进程→重开 | 没有本地 SQLite/repository 存储该未同步输入；entries、dirty、pending、text 都在内存；仅等网络 saveDraft | `creationWorkspaceRegistry.ts:13`；`designerDraftWorkspace.ts:16,25,39,59` | 未接通（离线跨进程） / P1 | 本地 repository 分账号保存少量草稿及未决写标识；需能力登记/原生准入视采用方案而定；离线杀进程后恢复，禁止自动重放付费写 |
| CR11 / C06,C07,X03 | 设计师头像/名称编辑弹窗、关闭；键盘收起/历史阅读 | 名称是 CreationWorkspace 的 useState，只影响当前页面；不写账号或服务端人格配置。键盘/滚动已有本地回归，真机中文输入法待验 | `CreateScreen.tsx:82,337,373`；`CreatePanels.tsx`；`features/create/useCreationKeyboardDismiss.ts` | 待真机确认 / P2（名称持久化按需求） | 确认这是显示名称偏好；若要求永久保存再实现相应设置；读屏焦点、键盘、大字和返回不丢未发内容 |
| CR12 / 新媒体关联 | 参考图按钮→选择相册/拍摄→作为生成参考 | live 模式直接提示 referenceUnavailable，未调用媒体 adapter/上传；演示面板不能算真实上传 | `CreateScreen.tsx:345,371`；`config/mobile-sdk-registry.json` camera-gallery-upload=spike-required；`apps/mobile/package.json` | 未接通 / P1 | 批准媒体模块/typed adapter→权限→签名上传→服务端归属和审核→与设计参考身份绑定；真机拒绝/取消/重试/杀进程 |
| CR13 / 新语音关联 | 语音按钮→麦克风权限→录音/识别→填入聊天 | live 模式直接提示 voiceUnavailable，演示 VoicePanel 只有 permission/listening/error 本地状态，没有真实录音或识别 | `CreateScreen.tsx:142,347,372`；`apps/mobile/package.json` | 未接通 / P1 | 建语音 SDK 卡/typed adapter、麦克风目的说明、录音取消/超时、服务端识别；识别结果用户确认发送，不自动扣生成费；原生构建+真机 |
| CR14 / 新能力边界 | IP/创作辅助入口 | 点击只 notice ipUnavailable | `CreateScreen.tsx:348` | 未接通 / P2 | 明确产品范围后接素材/授权来源或保留明确不可用说明；不能把示例当真实 IP 服务 |
| CR15 / 新多角度 | 创作视角轨道：正/侧/背/细节等 | 只更改 viewMode，非正面显示 missingAngle，没有请求新视角资产，画布仍同图 | `CreateAngleRail.tsx:25`；`CreateScreen.tsx:293` | 未接通 / P2 | 后端真实视角资产契约+是否收费、来源版本一致；无需把 AI 多张图冒充 3D/360° |
| ST01 / D05,D07,D08,X04 | 底栏展示→我的作品/收藏/购物车→分页/选件 | work 为已确认设计，favorite/cart 为商品来源；slot、失效、缺图、规格缺失分别标注。数量是当前加载条数，loading/error 的“—”是临时状态，不是旧硬编码占位 | `StudioScreen.tsx:298-305`；`CanvasDisplayControls.tsx:63-90`；`shared/ai/agentClient/client.ts:129`；`useTryOnCatalog.ts` | 部分接通 / P0 | 三来源各真实样本，列表→选中→预览→生成源摘要一致；账号隔离、分页、撤销；收藏/购物车非服装不自动可试戴 |
| ST02 / D01,D02,D05 | 我的服装作品/收藏衣服/购物车衣服→系统模特→场景→生成试穿 | typed prepareTryOn→saveDraft→submit→GET→私有结果已接；模特必须有效，价格/额度/并发由服务端裁决 | `StudioScreen.tsx:184-199`；`features/agents/useAgentWorkspace.ts:180,221`；`shared/ai/agentClient/client.ts:60,80`；`server/api/routes/try-on-routes.ts:91`；`server/orchestration/agent-app-task-service.ts:27` | 部分接通 / P0 | 同山形 T 恤、同系统模特新任务验证人物/衣服/部位、首张交付率和真实耗时；需付费验收范围，不能用 202 受理代替成图 |
| ST03 / D01,D02,D05 | 已保存戒指等非服装→系统模特或无模特→场景生成 | 只对特定 AI_TRY_ON_SLOT_UNAVAILABLE 转入单作品场景；GET confirmation 重新确认读取，不把未保存图自动保存。9-22“无人物入口拒绝”旧问题已修复 | `useStudioTryOn.ts:78-91`；`useStudioScene.ts:13,45`；`useDisplayWork.ts:17`；`features/agents/useAgentWorkspace.ts:229` | 部分接通 / P0 | 新确认首饰有模特和纯场景各一路，来源真实摘要、人物/商品结构、私有图授权一致；保留已有修复，不重新修旧入口 |
| ST04 / D05 | 收藏/购物车的戒指/配饰→试戴 | 这些商品未有服装槽位，不走个人已确认设计路径；当前限制明确，不代表所有商品均已支持 | `CanvasDisplayControls.tsx:22,32-45`；`docs/optimizations/2026-09-23/ios13-creation-display-feedback.md:45` | 未接通 / P1 或按首发范围 P2 | 设计配饰试戴专用输入/人物部位/原图来源协议及服务端准备；不得伪造服装 slot 或绕过来源校验 |
| ST05 / D07,D08,D09,X03 | 数字人抽屉→选模特/分页/无人物/场景文字→应用/遮罩/系统返回 | liveSettings 使用服务器 models；未知列表不当作用户选无人物；完成结果可切 model_display/poster/scene 资产；关闭只改局部状态 | `StudioPanels.tsx:47-100`；`CanvasDisplayControls.tsx:94`；`StudioScreen.tsx:349-355`；`useStudioTryOn.ts:29` | 待真机确认 / P1 | 弹层键盘、大字、系统返回、焦点恢复；改变模型/场景后隐藏旧结果，回页不被旧响应覆盖 |
| ST06 / 新媒体关联 | 数字人→本人照片→隐私同意→相册 | liveSettings 模式隐藏 system/self 切换；遗留隐私面板 onChoosePhoto 只 unavailable。虽存在 personalPhotos typed API/服务端 route，主手机 UI 没接相册 | `StudioPanels.tsx:62`；`StudioScreen.tsx:364-373`；`shared/ai/agentClient/client.ts:63`；`server/api/routes/try-on-routes.ts:108` | 未接通 / P1（沿既有后置范围） | 相册/权限 adapter 准入后接上传、内容检查、明确授权、删除/撤回；验收本人照片/拒绝/撤销/跨账号；不可自动扩大现有后置范围 |
| ST07 / D03,D04,D09 | 展示排队/检查失败→取消等待/刷新 | canCancel 来自服务端；取消后重读并显示已释放积分；未知结果不重复提交；检查故障与质量失败已有分类，但同历史样例待实测 | `StudioScreen.tsx:292`；`CanvasGenerationStatus.tsx:19-35`；`shared/ai/agentClient/client.ts:182` | 待真机确认 / P0 | 真实失败对应持久审核理由，未知不得造成功或退款；取消与晚到完成并发只一个终态；刷新 GET 不新建任务 |
| ST08 / D05,C05 | 我的作品长按→管理→删除→二次确认→返回 | 已接 typed DELETE /private-results/:id；成功 204 才移除，丢回复为 unknown，关闭/刷新不伪造成功；收藏/购物车无删除作品动作 | `StudioScreen.tsx:82,300,346`；`useSavedWorkRemoval.ts:24-48`；`shared/ai/agentClient/client.ts:113`；`docs/optimizations/2026-10-03/saved-work-long-press-delete.md` | 待真机确认 / P0 | build 18 专用作品长按/滚动不误触→删除→重开不可读→来源/当前预览同步；保留确认保存长期有效及用户主动删除规则 |
| ST09 / D05 | 当前搭配商品小浮卡→作品定制报价/商品详情/购物车 | work 走权威确认+DesignerPurchaseScreen；favorite 有 productId 打开原款；cart 回真实购物车，不把 AI 作品 UUID 当商品 ID | `StudioScreen.tsx:231,271-289`；`features/agents/useAgentWorkspace.ts:241` | 部分接通 / P0 联合验收 | 同确认版本报价/库存/订单需交易专项联验；本轮不真实下单，不能由浮卡可跳断言购买完成 |
| ST10 / 新分享关联 | 分享当前预览→微信/朋友圈/保存图片/复制链接 | 只向通用 ShareSheet 传 title，无 result 资产/链接；每个 action 都 unavailable | `StudioScreen.tsx:248,383`；`shared/ui/ShareSheet.tsx:49` | 未接通 / P1 | 区分私有图片下载/用户授权公开分享；分享 typed adapter、签名素材/有效公开链接、SDK准入、iOS/Android取消回跳；禁止把临时私有URL直接对外分享 |
| ST11 / 新多角度 | 展示 360°/正侧背 | 控件只在 local preview generationState=generated 出现；live 不设置该本地状态。演示只是换标签/同一静态素材 | `StudioScreen.tsx:219,247,252` | 未接通 / P2 | 明确多图展示与真实 3D 差别；服务端生成资产一致性及付费策略，非首发必要可后置 |
| PB01 / C05,D05,X04 | AI 创作/展示结果→发布到首页/个人主页 | 主展示页没有 onPublish；创作确认保存不创建社区 creation/asset；发布页仅从独立 owned content 集合选记录 | `StudioScreen.tsx:60,383`；`CreateScreen.tsx:253`；`ContentPublishingScreen.tsx:12,44`；`server/storage/postgres/confirmed-design-repository.ts:73`；`server/storage/postgres/content-community-repository.ts:32,41,49` | 未接通 / P1（若公开发布为首发核心则P0） | 建立显式选择本人生成结果→内容草稿→授权公开资产→审核→发布→首页权威回读的桥；ID/版本/来源不可混用，必须用户点发布后才公开 |
| PB02 / 社区发布 | 我的→发布作品→新建文字草稿→选中→作品/场景→发布→撤回 | typed createDraft/publish/withdraw 与服务端幂等、版本、审核、归属校验都有实现；此链不等于发 AI 图，真实账号发布未执行 | `PublicationComposer.tsx:49,62,74`；`shared/content/ownedContentRepository.ts:136,147,163`；`server/api/routes/content-community-routes.ts:20,27,32` | 部分接通 / P1 | 用户授权后专用内容：草稿私有→公开→首页可见→撤回后不可见；pending review不能当 published，丢回复按权威版本恢复 |
| PB03 / 新视频关联 | 发布页选择视频/上传视频/发视频 | “视频未开放” disabled；后端 video 要已归属视频资产，移动端没有选择/上传/绑定 | `PublicationComposer.tsx:77`；`server/storage/postgres/content-community-repository.ts:32` | 未接通 / P1 | 媒体录制/选择、上传、服务端处理和审核、CDN播放再发布；与原生播放器专项联合验收 |
| RT01 / C06,D07,X03 | 创作/展示底栏互换、弹层关闭、Android返回/iOS滑回、杀进程恢复 | App retained entry + typed 内存 stack；弹层有 onRequestClose；正式 navigation runtime 和 safe-area 仍 spike-required。代码回调不证明硬件/手势返回与冷启动恢复 | `apps/mobile/App.tsx:463`；`CreateScreen.tsx:355,360,364`；`StudioPanels.tsx:47`；registry consumer-navigation-runtime / safe-area-insets | 待真机确认 / P1 | 同原页面状态、抽屉优先、账号隔离、前后台、冷启动恢复实机矩阵；需要原生导航时按登记/隔离 spike/新二进制流程 |

## 原 4.1 编号完整延续

来源：`docs/optimizations/2026-09-27/uiux-4.1-status-and-plan.md:448-480`。以下不新建重复修复项：

| 原编号 | 本轮更新/保留状态 | 下一步验收 |
|---|---|---|
| C01 | 原图/二次修改来源和类别固定已有交付；10-04 候选精修/单图补丁已收到上线截图 | 同模板首次修改、保存后第二次修改的参考字节/版本正确 |
| C02 | 服务端生成意图续接已有，build18代码包含状态反馈 | 回复中切页、后台、杀进程恢复同 generation，不重复扣费 |
| C03 | 结构化回复/错误分类已交付，不能当真实模型永远合法 | 截断、无效结构、拒答保留输入及对应错误；普通需求新样本 |
| C04 | 明确准入拒绝和未知回执已有区分 | 422/429及时结束；网络未知只读原键核对 |
| C05 | 确认归属、并发草稿、长期保存、长按删除均已有交付/本地证据；新增跨“我的作品”集合断点 | 同图保存→展示→个人页定位→跨期→主动删除；不得自动公开 |
| C06 | 同会话/服务端草稿已接，未同步离线输入跨杀进程缺实现 | 中文输入、切页、重开及断网杀进程分开验证 |
| C07 | 发送滚动、旧错误归属、收键盘已修 | build18 中文输入法/读历史不拉走/新回复可达 |
| C08 | 普通原创误拦修复保留；山形创作旧成功不等于展示成功 | 正向/否定语义保留回归；真实新需求正常进入生成 |
| D01 | 阶段约束分离和人物参考已修 | 同设计单件展示和服装搭配分别验收 |
| D02 | 付费前固定私有参考字节已修 | 生成/复核/精修同来源摘要；不可读在派发前停止 |
| D03 | 检查故障停止无效重绘、失败分类已有；旧v4未上线描述需按最新实际镜像来源逐项核对 | 真实检查故障和质量拒绝分开，不重复重绘 |
| D04 | 历史山形重绘后拒绝仍未有本版成功闭环 | 同山形/同模特，具体不符项和重绘预算/时长 |
| D05 | 确认来源、排序/分页、长期保存、删除已交付；旧11缺图/2撤销未恢复 | work/favorite/cart 来源矩阵；集合定位、跨期、删除同步 |
| D06 | 大图网关历史精确8MiB/30s修改已有交付，不重新当未实现 | 当前网关摘要和对应图片只读大图；不修改普通API限制 |
| D07 | 选择/来源恢复和晚到结果隔离已修 | 删搭配一件→离页→回页保持，冷启动原模特/场景/版本 |
| D08 | 模特未知≠无模特，标签/结果模式恢复已修 | 收藏标签、私有图刷新、来源失效清晰 |
| D09 | 可见图错误优先级修复已有 | 任务失败不被隐藏输入图错误盖住，重载只GET |
| X01 | 已有任务阶段状态和服务端计时；客户端完整等待未闭合 | 点击到首见、排队/出图/检查/保存分段关联同任务 |
| X02 | 不可变字节复用和素材/交付计时已有 | 真实项链重绘、双件额外20.836秒依证据定因，不外推旧百分比 |
| X03 | 恢复/闪烁本地回归通过，缺本包连续实机证据 | 连续录屏+前后台/弱网+图片重载次数 |
| X04 | 排序/分页已进build18；名称/颜色及私有/公开集合语义未完成 | 新图首屏、可定位、名称颜色一致；不改用户确认后留创作页决定 |
| X05 | 颜色、版型、人物一致性样本不足 | 固定外套/裤/首饰/多件参考，首张交付率，不靠换人或降门槛 |
| X06 | 历史证书/权限/保存规则交付阻塞已关闭；10-04镜像切换回执已消费 | 只核对当前来源/配置，不重放旧命令；返回业务整链验收 |

## 可执行分阶段建议

### P0：先把现有创作—保存—展示可信地验收

1. **只读核对**当前用户/任务、服务端实际来源、生成与审核开关、模型/用户额度、系统模特和私有作品可读性；区分 health releaseSha 与业务镜像 sourceCommit，不能单凭不同层级 SHA 判补丁缺失。依赖：现场账号/只读诊断。已有用户部署回执不能冒称本轮独立现场检查。
2. **补跨“我的作品”集合设计和实现**：以 generation/confirmation/private result 与 publication creation 的明确关联组织入口；始终默认私有。依赖：纯代码+可能数据库受控关联设计；涉及 UI 的具体方案依 AGENTS 获批准后实施。本轮只交方案。
3. **有范围地真机验收现有新包**：同月弧戒指新生成→确认→重新打开→展示、原山形同模特、失败/取消积分；任务ID、素材摘要、审核原因、到账/释放、截图或录屏成一份回执。依赖：真实付费验收另行授权；不需要为观察现有 build18 自动再建包。
4. **保存和删除**：专用测试作品跨原临时有效期仍可读，主动删除后列表/选中/当前展示/重开均正确，旧缺失11件与2件撤销独列。依赖：用户确认的测试写操作范围。

### P1：补关键用户能力和闭环

5. **发布桥接**：选择已保存创作或展示输出→生成社区草稿→审查可公开副本→显式发布→首页/主页/撤回。需要服务端来源/版本/资产归属/审核/撤回联动；不得把 private-result URL 当公开链接。
6. **参考图、本人照片、分享、语音、视频**：按 root 专项能力表分拆 typed adapter/权限/服务端配置/原生 SDK 准入，不要一次全加 SDK。registry 仍 spike-required 的能力先完成隔离真机证据再接主包，新原生配置需新构建单独授权。
7. **草稿及任务恢复**：本地草稿 repository、明确离线同步失败状态；重启后只读恢复未决任务，禁止本地未知写自动换键再次付费。
8. **真实等待和恢复**：C07/D07–D09/X01–X03 连续真机矩阵，数据错误和零条分开；数量若显示已加载条数需统一产品语义，不能拿首屏数量冒充总数。

### P2：首张效果和扩展体验

9. 名称/颜色/版本信息与生成图一致性；更多品类配饰试戴和多件组合质量；多视角/3D须单独产品定义，不把现有演示按钮当已实现。
10. AI设计师改名是否持久化、IP素材能力、相册保存与社会化分享的呈现，在能力和产品范围确认后落地；不擅自变更布局。

## 本轮本地检查

在活动 worktree 用已安装依赖执行既有测试，没有加测试或安装/升级依赖。

- 6 文件、143 项：`ai-canvas-generation`、`designer-drafts`、`designer-controller`、`product-attributes`、`try-on-catalog-lifecycle`、`try-on-outfit`，通过。
- 2 文件、24 项：`profile-owned-works`、`content-mutation-lifecycle`，通过。
- 合计 **8 文件、167 项**。使用 `apps/mobile/tests/navigation-lifecycle.config.ts`，该配置明确将 react-native 替换为 DOM 测试边界；请求由测试夹具承担。这些证明程序交互/防串账号/来源恢复等已测试行为，不证明真实设备、AI质量、真实发布、当前私有账号或线上模型配置。
- 初始运行因 sandbox 不能读取现有 `f53f` worktree 的 node_modules 链接产生 EPERM；批准正常现有依赖读取后，同一测试命令通过。没有放松断言或改依赖。
- 没有新增真实付费生成、发布、删除、生产数据变更、服务器维护或构建。既有全量 lint/Expo Doctor 限制沿 root 总报告保留，不因本专项测试通过改记全绿。
