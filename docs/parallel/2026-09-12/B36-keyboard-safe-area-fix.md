# B36 iPhone 创作输入栏键盘避让修复

## 范围与基线

- 已安装包：B36 / 0.1.0(7)，构建源码 `969940dc36619981a0667faf7371e6f882ff65f8`。
- 本轮修复基线：`a4638c086`，工作树 f53f；B36 之后原有提交仅为构建和服务器状态交接。
- 用户要求：仅解决键盘遮挡紧凑输入栏，保留静止布局、尺寸、控件和文案。未修改任何页面样式、创作控件、图片读取或 AI 状态逻辑。

## 定位与修正

根 KeyboardAvoidingView 位于 AppSafeArea 的内容容器内，布局坐标从该容器的零点开始，而 iOS 键盘事件给出窗口坐标。原组件未设置 keyboardVerticalOffset，因此漏掉内容容器的窗口顶部偏移。以顶部 59 pt 为例，避让后的内容底端仍可能位于键盘顶端下方 59 pt，足以遮住 44 pt 紧凑输入栏。

在既有 safe-area-content View 上使用 measureInWindow，向根 KeyboardAvoidingView 传入实测顶部偏移。只在 iOS 启用该回调；Android 继续使用原有 height 避让。无固定刘海高度，无额外布局容器、padding 或页面内容。现有键盘显示时隐藏导航、画布按比例缩小、点击上方/下滑收起和草稿保留逻辑不变。

## 验证与限制

- 移动端 TypeScript：通过。
- 移动端架构门禁和候选配置绑定检查：通过。既有 OIDC 文件规模及支付宝单次内部候选例外警告仍在，与本次修改无关。
- 五个相关回归文件共 43 项通过：modal-safe-area、navigation-session、create-preview-layout、create-keyboard-dismiss、create-prompt-composer。
- 新增覆盖实测窗口坐标不同于本地布局坐标、59/62/20/0 pt 顶部偏移、不同键盘高度、Android 不重复补偿、节点和静止样式保留；已有测试覆盖比例缩放、收起恢复、草稿和输入操作。
- DOM 测试不执行 UIKit/Yoga；坐标用 RN 当前 padding 避让公式核对，不能代替真机键盘动画验收。
- 没有上传、OTA 或新建安装包。B36 已安装二进制不会因本次源码修改而改变；新安装包须另获用户明确批准。

## 分工与待验收

AI 续作任务 `01a09607-712f-73b2-a7b7-dfa1b8266249` 持有生成、模特、作品图片和试穿链路；本任务仅修改 App.tsx 的键盘属性和 AppSafeArea 测量。合并时保留 B36 既有图片 transport 注册和 btoa-free 编码，不用旧基线覆盖。

获准新包后在登记 iPhone 检查：点击输入栏、中文/英文键盘切换、连续输入多行、点击上方/下滑关闭、再次聚焦。输入栏应完整在键盘上方、主导航不跟随上移，关闭后原布局和草稿恢复。若仍有遮挡，应记录当前键盘和窗口尺寸继续排查，不以本地检查代替通过结论。

## 图片兼容修复合并回执

键盘修复提交为 `a1c8369f5b460f2534bca2ee2250564a2e8a988a`。随后接收 AI 任务提交 `ce3ce0768801a04408fb33f57cbf05f108bfe4ac`，在本分支合并为 `2a98bb7d0`：以 `assertNotAborted` 替代私图链路三处原生运行时缺失的 `throwIfAborted` 调用。取消时仍拒绝图片；无 reason 的原生信号映射为 REQUEST_CANCELLED，现代信号保留原 reason。

已复核合并差异仅为 helper 导入及调用，保留 B36 无 btoa 编码、取消清理和图片错误处理。集成后 native-private-image-abort / ai-private-result 两文件共 52 项通过（本分支包含额外编码边界回归），移动端 TypeScript 和两项 guardrail 通过。没有新构建，也未宣称现有手机包已更新或全流程已通过。旧作品到期、视觉要求未通过及生成残留任务仍由 AI 任务继续处理，见其 AI-native-image-abort-fix.md 及只读证据。

## 生成诊断补充回执

已读取 AI 任务 f45d 的 `AI-generation-quality-diagnostics.md`，对应服务端诊断提交 `fbf19e243`。它将输出校验失败纳入 node_failed 事件，只记录固定失败代码及布尔/数量摘要，不降低质量标准、不将失败图片交付。负责人报告 11 项工作流/逐资产回归、ruff/mypy 通过；此提交未合入本移动端分支、未部署，不能视为生成故障已恢复。

负责人查明的待办：两条旧 held 失败受不可变政策和账务约束，需事务一致的人工失败裁决路径及独立审计，现有取消接口不适用；两张旧 completed 图片过期，其中一件缺明确服装部位；coat 会话虽文字准备完成但无 generation。此前实现错误地将发送文字与右上角出图分离；用户已明确右上角应为确认设计，修复与验证见 [AI 设计师出图与确认交接](AI-designer-generation-semantics-fix.md)。后续需由 AI 任务完成合法结算、正式来源素材和生成/试穿验证，不能靠隐藏错误、猜 slot、改旧回执或重复构建宣布通过。
