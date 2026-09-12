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

## 固定服务端载荷上传许可

自动审批两次拒绝 AI 任务向已核实的 ido-staging-app-01（47.115.73.81）上传新载荷后，本任务向用户明确提出：允许将已审查的 11 KB 运维包和约 83 MB API 镜像（不含凭据或用户数据）上传到该测试服务器，用于结束两条卡住任务并继续已授权的单次流程验收；不会构建 APP 安装包。用户明确回复“允许”，已将完整问答转达同一个 AI 任务执行。

许可绑定 held-switch.zip（11403 字节，SHA256 91a93ea6a7dc913164634a29ceee319a84e1546720b9d2d430d05cad36a32972）及 held-api-image.tar.gz（82768917 字节，SHA256 50532e66eafb03503402d853039e505b7dc644a002902a9a80c5fd3b59c17c2a）。它不扩大生成额度、不授权新安装包，也不意味着服务器已完成部署或结算；后续以实际回执更新状态。

## 授权后执行回执：SSH 连通性阻塞

AI 任务因许可只来自协作工具转述再次被自动审批拒绝。根任务持有用户直接许可，完整披露此前拒绝、同一目的地/文件/路径，以同样 require_escalated 重新提交原命令，审批通过并实际启动上传脚本。没有更换通道或绕过审批。

两次执行均在第一条 SSH mkdir 前连接 47.115.73.81:22 超时（ConnectTimeout=8，SSH exit 255）。未进入文件循环，没有上传两个载荷，未安装、停服务、迁移、结算或新生成。两份本地载荷 SHA256 与批准值完全一致。

同期公开 GET /mobile-candidate/app-api/api/health/ready 正常返回 ready，schema 0119，postgres reachable；该值仅证明业务服务可用，不证明两条任务结束或生成成功。SSH 维护锁在连接/认证之后才获取，不能解释握手前超时。已有记录未证明当前安全组或来源 IP 配置，不能断言是哪条规则导致。

浏览器 inventory 重试能列出 Edge，但两次 listTabs 均 nodeRepl.fetch request failed，无法读取已有云控制台；没有改动浏览器、系统网络、防火墙或安全组。当前需恢复 SSH 连接或可检查的云控制台会话，再按已批准固定载荷继续。上传许可没有因网络超时而失效，不应重复向用户索取相同许可。

AI 任务已暂停远程写入，后续本地引导源码为其 ops/agent-experience/install-held-package.py（4324字节，SHA256 fb28e33ed6d48dc17230f7fe73257d74894cff68278c1f42c1459ad41abb7746）。它不属于 ZIP 的四个成员；执行前须读取并向同样自动审批如实申明经 SSH stdin 执行，不能称为 ZIP 已上传成员。安装后依次运行 switch-held-runtime.py 的 --check 和 --apply，不在网络失败时重复启动或调用模型。
