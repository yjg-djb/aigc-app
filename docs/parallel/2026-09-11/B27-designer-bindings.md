# B27：现有创作控件接入真实设计师契约

## 固定 UI 约束

用户明确现有 UI 布局没有问题。以 `7dafa4bf` 为视觉基准，不增删或移动控件、面板、卡片、提示条，不改尺寸、间距、颜色或操作步骤。本轮仅修改类型、数据、控制器及既有控件事件绑定；不构建 IPA/APK、不上传 EAS/OTA、不调用付费模型。

对比四个已有页面文件的 JSX 标签结构及全部 `StyleSheet.create`，均与基准相同。`CreatePromptComposer.tsx` 和 `CreateCanvasPreview.tsx` 整个文件与基准相同。验证脚本在本地 `.tmp/b27-layout-invariant.mjs`，结果见同目录 B27-layout-invariant.json；这是源码约束检查，不代表真机视觉验收。

## 接入行为

- 键盘“发送”只调用真实设计师 turn，回复映射为原对话区域的文本，不使用本地理解、概念或候选卡作为真实结果。
- 原生成按钮显式调用 designer generate。若输入尚未发送，同一次明确生成意图先等待文字设计准备；需要澄清时只呈现原对话回复并结束，不生成图片。等待期间发生新编辑或离开页面，不继续提交过时的图片意图。
- 每个账户、模板分别恢复服务端会话、设计版本与最新生成任务；同一页面生命周期内保留各模板未发送草稿。按 projectId/taskId 读取画布，防止其他模板或账户的私有图片串入。
- 商品定制入口显式提供真实 productId；不把静态模板的展示来源作为店铺归属发送。后台负责查询商品和店铺。仅发送用户实际修改的属性，不提交未操作的全局默认值。
- 清空属性使用显式空字符串删除标记（例如 `engraving: ""`），请求和恢复均保留；未出现的属性不视为删除。清空刻字后先更新设计版本再显式生成，恢复不重新提交或复活旧值。后台负责从设计内容及生成约束中删除旧刻字。
- typed client 沿用统一平台网络客户端的鉴权和 session binding，写请求 replayPolicy=never。拒绝 demo 设计、错模板、错项目、错生成 UUID 与计价版本的响应。
- 文字和生图超时保留原命令标识。只 GET 核对，不自动创建新付费意图；后台、切模板及账户替换使旧响应失效。文字轮询最多 8 次退避读取，耗尽后沿用原错误区域的重新加载入口，状态仍由服务端裁决。

## 文件归属

移动端客户端：`apps/mobile/src/shared/ai/designerClient/`。

会话控制：`apps/mobile/src/features/create/designerSessionController.ts`、`useDesignerSession.ts`。

画布恢复：`apps/mobile/src/features/agents/useAgentWorkspace.ts` 增加按项目和任务隔离的模式，展示模块继续使用既有默认模式。

页面绑定：`CreateScreen.tsx`、`CreateConversation.tsx` 的文本消息类型、`CreatePanels.tsx` 的 productId 类型、`apps/mobile/App.tsx` 的商品来源传递。

后端由 `IDO｜AI创作与展示全流程开发` 任务负责，契约记录在该任务工作树 `docs/parallel/2026-09-10/AI-designer-flow-contract.md`。本轮不修改服务器文件。

## 验证与交付边界

- mobile TypeScript、移动架构守卫、staging 绑定守卫通过；守卫直接执行仓库原脚本，未改变依赖或工具链。
- 901 项原移动契约测试通过。
- 56 项客户端、控制器、画布、输入和键盘组件测试通过，覆盖：发送不生图、显式生成、澄清停止、未知回执、版本冲突、恢复失败、有限轮询、模板/账户隔离、迟到响应、商品身份、清空刻字的请求及恢复、图片加载、计费失败及现有键盘行为。
- 新增逻辑 ESLint 无错误。已有 CreateConversation / CreatePanels 常量导出存在原有 Fast Refresh 警告。
- 后端接口尚未完成部署验收。本地受控响应测试不能证明生产模型、真实账户或 Release 真机全流程可用。语音识别、图片上传和 IP 素材能力不属于本轮服务接入。
