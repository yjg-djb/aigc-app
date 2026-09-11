# 展示试穿功能接线交接

本次用户明确要求：单件服装和多件衣服裤子搭配均支持，同一人物一张试穿图，点击生成后在原展示画布呈现。保持现有 UI 布局、位置、样式和文字；不添加控件，不跳转任务或设计确认页。UI 整合与 iOS 二进制仍由「IDO｜UI/UX 真机优化」任务负责。本文件不表示已部署或真机通过。

## 固定功能接口

- `features/studio/useTryOnCatalog.ts`：三个真实来源 `work / favorite / cart`，跨标签 `selectedItems`；`toggle` 同类衣物替换、同商品去重；`restore(items)` 重新读取服务端来源后恢复；`cancelRestore()` 在用户手动换模特或场景时使晚到恢复失效；`more / refresh` 只读取。
- `features/studio/tryOnSelection.ts`：`selectionContains`、`toggleTryOnGarment`、`selectedTryOnItems`，支持上衣、裤裙、外套、连衣服装。连衣服装与独立上衣/下装互斥；最多三件互补服装。
- `features/studio/useTryOnSourceImage.ts`：私有图仅当前界面内存，失焦/账号替换/过期清理；`onImageError / retry` 使用已有错误文案与重试入口。
- `features/agents/useAgentWorkspace.ts`：新增 `generateTryOn(items, modelId, scene)`，复用已有幂等草稿、提交与 GET 恢复。`task.tryOn` 可恢复 `{modelId, items, scene}`。
- `shared/ai/agentClient/tryOn.ts`：严格解码来源列表/单项与提交输入，持久草稿仅含 ID、slot、scene，不保存图片 URL 或字节。
- `shared/ai/agentClient/personPhotos.ts`：本人照片 `begin / upload / complete / status / revoke / image`，服务端私有授权和审核后方可成为 modelId。
- `platform/network/apiClient.ts`：限定本人照片端点的内存二进制上传，共用认证、会话边界、禁止自动重发和跨域跳转；不使用 feature fetch 或新增网络栈。

系统模型只在首次未选择时默认首项。用户显式选择现有“不使用模特”后应保留 null，并由原校验/按钮状态反馈；不得静默改选或以场景图充当试穿结果。历史 display 调用继续兼容。

来源 ID：work 为已完成创作 generationId；favorite 为 productId；cart 为 cartItemId。服务端校验真实归属、在售状态、规格、图片、服装类别并冻结快照。收藏使用明确产品主图；购物车保持具体规格，不随机选择颜色。结果必须是一个 `model_display`，逐件视觉评审通过。

## 部署兼容

新服务需要完整 `0119_display_try_on_candidate` 和 `AGENT_APP_TRY_ON_ENABLED=true`，其中 `0118_personal_try_on_media_candidate` 是中间迁移，不能独立当成就绪版本。移动兼容列表增加已验证的 0117 和 0119；原 API 合同仍为 `2026-09-05-b80`。feature 关闭时新路由返回不可用，不伪造空成功。客户端 UI 接线部署应与后台版本一致。

本人相册原生能力不在已安装的 0.1.0(5) 中，`camera-gallery-upload` 登记仍为 spike-required。本次没有增加原生依赖、修改配置或启动构建。本人照片 typed 接口就绪不等于手机可以选相册；先完成独立原生验证并由 UI 任务合包。若启用原先隐藏的本人入口会改变当前可见布局，必须向用户展示具体变化后确认，不能擅自增加。

## 已完成验证

- 新客户端及选择规则 11 项通过；原客户端回归通过。
- 真实 React hook 生命周期 4 项通过：跨标签/返回保持选择，账号变化清空，迟到恢复不覆盖新选择，失焦后拒收图片。
- 移动 TypeScript、mobile guardrails、staging build binding 通过；相关新增 hook lint 无警告。
- 真实隔离 PostgreSQL companion 7 项通过，含 0119 下账号/作品与手机 readiness、未授权拒绝和 0118 中间态拒绝。
- 试穿 TS→Python→真实隔离 PostgreSQL 任务恢复→Ark 请求构建/评审→TS 成果读取已通过单件及上衣裤子组合。测试替换外部模型传输，不是真实模型调用或手机验收。

此提交不包含 StudioScreen/StudioPanels/CanvasDisplayControls 布局文件。合并到 UI 任务时保留其当前版本的 contain、位置和所有样式；旧 AgentWorkspaceParts 仅作新草稿数据兼容，不新增文案。
