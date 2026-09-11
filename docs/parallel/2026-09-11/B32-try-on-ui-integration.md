# B32：原展示界面接入单件与多件试穿

基于 UI 提交 `932e7b7b`，整合 AI 任务的固定功能提交 `e0af3640` 与提交回执保护补丁 `264db298`。用户授权协调并要求不改变现有 UI、不随意添加布局或文字。本轮没有部署、调用真实 AI、上传源码或构建安装包。

## 页面接线

- 原“我的作品 / 我的收藏 / 购物车”分别读取真实 work/favorite/cart 来源，保留三标签与两列卡片。来源错误使用已有错误/重试区域，不当作空成功。
- 原选中操作跨标签保留同一套搭配。服务端 garmentKey 去重，同类服装替换；上衣、下装、外套可一起选择，连体服装与上衣/下装互斥。
- 原左下商品按钮和浮卡显示全部已选商品；同一来源 ID 在不同来源间也不会冲突，真实商品操作使用服务端 productId。
- 原模特设置、场景输入与生成按钮接到 `generateTryOn`。首次未选择时默认第一个系统模特，此后即使列表重排也不擅自换人；显式“不使用模特”保留 null，用现有校验反馈，不回退旧 display 场景生成。
- 生成与审核中只使用原按钮转圈。已完成结果必须匹配当前模特、服装来源/槽位和场景，且为单个 model_display，仍在原画框中完整显示。
- 重新进入时重新读取服务端来源；用户新选择优先于迟到恢复。从新的创作进入展示时，旧的已完成搭配不会覆盖新来源。未知回执沿用同一草稿/任务 ID，观察、切标签、失焦恢复不会自动提交。
- 首次提交收到明确的服装/模特准入拒绝时释放选品；如果原请求回执曾丢失，或从服务端恢复到无法确认提交历史的草稿，则后续拒绝仍保留原键。只有服务端任务读取或提交回执能结束不确定状态，避免首个请求仍在途时发起新任务。

## 保留的边界

三个现有文件 `StudioScreen`、`CanvasDisplayControls`、`StudioProductMiniCard` 的完整 StyleSheet 块与 `932e7b7b` 逐字核对一致。未修改 StudioPanels、导航、画框高度、卡片间距、B31 的 contain 或其他主页面。可见标题由服务端商品数据填充，状态复用现有文案资源，没有增加常驻说明行。

`useAgentWorkspace` 仅接入新生成方法和经验证的 admission 错误处理；保留已有项目作用域、账户隔离、held-failure、需要审核的轮询和未知回执保护。核心网络/client/来源 hook 从固定交接逐文件核对。

`runtimeCompatibility` 保留原目标版本，添加已验证完整 `0119_display_try_on_candidate`；中间迁移 0118 仍不可独立就绪。后端必须完成部署及 feature 开关验收后才能安排真实联调；本地 mock transport 不代表线上功能已开通。

## 检查

- 移动 TypeScript、架构 guardrails、staging build binding 与 901 项移动契约检查。
- 相关组件测试 74 项通过：`ai-canvas-generation.test.tsx`、`studio-overlays.test.tsx`、`try-on-catalog-lifecycle.test.tsx` 共 36 项，页面焦点/创作焦点/导航会话共 38 项；覆盖三来源选取、单人多件、丢失回执、私有图片生命周期、切模特竞态、初始模特保持和指定创作来源。新增原页/重新挂载后的“丢失提交回执→明确拒绝→恢复原键”回归，修复前两条均失败。
- `try-on-mobile-client.test.ts` / `try-on-mobile-selection.test.ts` 共 11 项，检查中央鉴权二进制上传、拒绝自动重发、来源解码、组合约束及不可用来源。
- 本地 DOM 图片夹具检查 10 个视口/字体/商品数量场景，结果在 `.tmp/b32-ui/result.json`，截图在 `.tmp/b32-ui/shots/`；未改动图像素材，已查看完整模特截图。它不是 React Native 真机证据。
- 静态检查无错误；StudioProductMiniCard 中已有的 setState-in-effect 告警保持原状。

## 本人照片与构建

现有安装包没有原生相册能力；本轮仅提供 typed unavailable adapter 和 [独立相册验收方案](B32-personal-photo-gallery-spike.md)，不宣称可以选图。真实页先保留原人物选择器的可见布局；若要启用被隐藏的本人照片页签而增加可见行，需先向用户展示具体变化并确认。

未变更主 APP 原生依赖、Expo 配置、签名、SDK registry；未给 camera-gallery-upload 标记批准。每个新的 IPA/APK/EAS 构建仍需用户针对该次构建明确允许，职责协调和早前已经用过的许可不能代替此次许可。
