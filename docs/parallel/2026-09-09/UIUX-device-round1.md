# 真机 UI/UX 续作 · 首轮核验

## 隔离基线

- 目录：`C:/Users/pp/.codex/worktrees/f53f/app-ui-opt`。
- 初始 detached HEAD：`a7d69d2f433fcb9b6d32a4152a674c0ca2a0f35e`，工作区干净。
- 已创建 `codex/mobile-device-ui-20260909`，承接 `8b3b70dfe25eaff24fc318fb82f4d84bc23abd59`。
- 未修改旧 1ba3、功能 0d1f 工作区或旧固定分支，未复制旧 WIP。
- 已读取 AGENTS.md、移动架构四份必读文件、交接、覆盖表；已使用 Figma design-to-code 与 UI/UX skill。
- 读取 Figma `193:223` 的设计上下文与截图：画布、独立对话滚动、固定输入区、五入口底栏。此轮尚未重新读取其余 68 个 frame，不宣称全部设计已审查。

## 首批样式修复

- 创作输入工具栏允许换行，发送组换行后仍靠右，避免大字条件下两组控件只能挤在同一行。
- 设计师编辑按钮补足共享最小点击高度，名称在右侧额度占位后允许收缩。
- 底栏数字角标由固定高度改为最小高度，允许随系统文字高度增长。
- 未改变导航参数、会话、API、原生依赖、登录主题或构建配置。

## 下一批优先核查

| 项目 | 代码证据 / 当前结论 | 下一步 |
| --- | --- | --- |
| Safe Area / 系统栏 | App 使用 core SafeAreaView，Android 顶部使用 StatusBar.currentHeight；未有统一现代底部 inset 来源。registry 中 safe-area-insets 仍是 spike-required。 | 按第 5 版设备的手势/三键导航与刘海核对；若需引入原生依赖，走既有准入流程。禁止用固定底部数字冒充 inset。 |
| 创作键盘与底栏 | 根 KeyboardAvoidingView 同时包含页面与底栏；创作 hero 不收缩、对话壳 minHeight=260。可用高度压缩时存在相互挤占风险。 | 测量实际页面可用高度，验证键盘开合、短屏、200% 大字及附件状态，再决定画布收缩/滚动回退。此轮未修改这条布局路径。 |
| 系统字号 | 已修复工具栏换行和角标高度；仍有固定高、单行名称、输入框 maxHeight。 | 按真实文字度量核查主要操作、价格、错误、表单，不以 DOM 交互测试充当大字布局证据。 |
| 图片比例 | 创作和展示主图使用 cover，评论上部静态图使用 contain。 | 对照具体服装素材与对应 frame 检查裁切，未确定缺陷前不全局替换 resizeMode。 |
| 浮层/滚动 | ConsumerSheet 使用百分比高度和独立 body；评论另有 KeyboardAvoidingView；它们不等同于统一原生 inset 管理。 | 覆盖规格、评论、地址、属性、模板、备注等入口的底部操作、关闭/系统返回及长列表。 |
| 返回/自动登录 | 本轮已有登录与创作交互测试通过，未改 route/session 契约。 | 真机验证受限操作自动登录、取消重试和认证后回原目标；保留服务端权威状态。 |
| 登录 | V2 已于交接所述 13:04 公网验证；无需再安装主题或初始化账号。 | 对照 assets/login-design-reference.png 与新截图核对系统浏览器页面和回跳。 |

## 验证

使用 pnpm 11.9.0、冻结锁文件、离线缓存和 ignore-scripts 恢复本任务根目录及移动端现有依赖，未升级包或改变锁文件。

- mobile-guardrails 与 staging-build-binding：通过。
- 移动端 TypeScript：通过。
- mobile-contracts：892 项通过；首次缺失 Expo 依赖的失败已在恢复依赖后解决。
- create-canvas、sign-in-panel、login-navigation：3 文件、21 项通过。
- 以上为本地代码/交互验证，无本轮布局截图、Android 真机或 iOS 验收证据。静态键盘断言仅确认组件存在，不能证明布局可见。

## 并行与交付边界

本批只有两个移动端样式文件，未触及后续功能任务的服务端或 agent-tasks 契约。共享底栏须在整合版本回归五入口；未来导航、会话、typed API 和新 Agent 接线单列提交。合并前仍需重新核对双方最新文件交集，不能沿用交接时交集为 0 的快照。

本轮未构建 APK、未部署服务器。Android 基准仍为 0.1.0(5)，当前任务等待最新截图/录屏以确认具体设备症状；全页面、浮层和登录真机优化尚未完成。
