# AI 设计师出图与确认设计交接

## 用户确定的流程

2026-09-12 用户纠正：右上角是确认设计按钮；生图由 AI 设计师理解用户需求后决定。保留既有 UI 布局，不增加页面或说明栏。本轮没有安装包、上传、OTA 授权，B36 已安装二进制未更新。

## 定位和本地修复

B36 的 designerSessionController.submit 只提交文字。独立 generate 方法由右上角按钮调用，因此即使 AI 返回 ready_to_generate，也没有继续出图。这解释了一类“发了需求但没有生成请求”的断点，不代表它是所有失败的唯一原因。

- 提交文字时保存该轮意图；AI 返回 needs_clarification 时继续对话，ready_to_generate 时接续一次现有 generate API。
- 生成使用本轮已入库的 user turn UUID 作为幂等键，并使用返回的 session version 和已有价格版本。AI 任务确认服务端 turn/generation 幂等命名空间独立，可复用该 UUID。
- 回复丢失先读取权威会话；仅当前持有的同轮意图可以继续。生成回执丢失只查询同一任务，不创建新键。
- 修改草稿、属性、模板或账号后，不拿旧回复自动出图；退出页面取消内存中的待接续意图。
- 右上角 check 只确认服务端已完成且可展示的设计。确认成功将 TaskReference 传入既有 StudioScreen，不进入本地硬编码产品演示页。确认失败不导航，重试同一确认键；账号切换清空来源。
- held 上游失败仍只能刷新已存在任务；权威结算释放后才允许新输入接续新任务。
- 页面样式、尺寸、图标、组件布局未改变；唯一文案变更是该按钮的无障碍名称“确认设计”。

## 验证

- 9 个相关文件 96 项通过：designer-controller、designer-client、ai-canvas-generation、create-canvas、navigation-session、try-on-catalog-lifecycle、create-keyboard-dismiss、create-prompt-composer、create-preview-layout。
- 移动端 TypeScript、mobile guardrails、staging build binding 检查通过。架构门禁保留既有 OIDC 文件规模与支付宝内部候选例外警告。
- 覆盖 clarification/ready 分支、连续提交、超时/丢回执、固定生成键、跨模板/账号隔离、确认回执丢失及确认后导航。
- 这些是本地边界替换测试，不是实际 AI 收据或 iPhone 原生验收。不能据此宣称用户已成功收到图。

## 未完成项和负责人

AI 任务 01a09607-712f-73b2-a7b7-dfa1b8266249 正在处理两条 held 任务的线上失败终结/账务释放，随后按用户许可最多一次文字、一次创作、一次试穿真实链路。23:35 时仅报告本地数据库及运行时验证，尚未提交线上完成回执。不得把本地 failed/billing.released 测试值写成线上结果。

AI 理解期间页面离开或进程关闭后，内存意图消失；恢复页面只读服务端已保存的文字和已提交任务，不自动发起付费生成。完整后台接续需要服务端持久化、可去重的同轮生成意图，尚未实现。当前明确报告此限制，不把“防重发”当作后台流程已完成。

图片读取另有已合入的 React Native AbortSignal 兼容修复 2a98bb7d0，键盘修复为 a1c8369f5。服务端旧图过期、质量约束冲突与 held 结算是独立问题，需真实链路逐项确认。
