# A3 展示 Agent 输入与归属准备

2026-09-08，独立分支下一批实现。对应 App 展示模块的 DisplayAgent（原引擎内部 PresentationAgent），不改变创作 Agent 的职责。

后续接线更新见 [确认记录读取展示联调](./A1-A3-确认记录读取展示联调.md)：已补 PostgreSQL resolve，允许受控引用轮换；下文保留本批当时的完成边界。

## 已实现

- `server/context/display-agent-command.ts`：按原引擎 CreatePresentationRequest 组装独立展示输入。保留完整 design_brief，核对确认 ID、来源任务与版本、独立指纹、brief 内指纹和 SHA-256，要求视觉与质量审核均通过。
- 按原 Python ProductIdentityFingerprint 的完整序列化结构核对指纹。明确只接受版本 1.0；中文和 emoji 的 golden digest 用 Python 标准库独立计算并写入测试，避免两种语言排序或编码不同导致交接失败。
- 根据指定输出设置 model_display/scene/poster，关闭自动挑选。需要模特展示时必须提供已解析模特引用，显式传入 model_reference_url 和 scene_description；不生成重复图片冒充多视角。
- `server/orchestration/display-agent-preparation-service.ts`：根据登录用户及确认 ID 从确认仓库读取记录；核对项目、创作任务、私有图片摘要与 MIME。模特通过素材 ID 解析，调用方不直接提供模特 URL。解析期间撤权、确认记录改变或取消都不能返回准备好的命令。
- 服务返回不可变序列化命令及来源绑定。此处的来源查询、图片权限检查是准备时检查；未来真正领取/派发任务时仍须重新检查，不允许把准备结果当永久授权。

## 当前接入边界

这是实际的输入组装与服务编排代码，尚不是已注册公网入口。确认仓库和模特解析器为显式注入的接口，当前没有生产实现；未声称设计确认已经持久化。确认仓库要求返回相同不可变记录快照，不能在两次读取中静默刷新 URL；资产引用更新须建立清晰版本边界。

现有平台私有结果只存图片、归属与审核回执，没有完整 design_brief/identity_fingerprint。因此下一批需要把原 CreativeAgent 的设计元数据绑定到同一任务/资产并持久化，再实现用户确认记录；不能接受客户端自报“审核通过”或任意 brief 来填这个缺口。

独立展示的持久派发、未知回执恢复、实际模型调用及结果审核/下载尚未接上；主 Worker、公网服务、手机和 SDK registry 均未变动。不直接调用旧内存展示 API 来绕过持久任务流程。

## 验证

展示专项 20 项，连同创作输入与提交观察回归共 89 项通过。覆盖原请求字段、完整 brief 保留、Python 摘要对齐、版本/指纹冲突、审核失败、过期资产、模特选择、跨账号拒绝、图片替换、解析期间撤权及取消。HTTP/确认仓库/模特/图片均未使用真实服务；不是 App 体验或生成质量证据。服务端类型与相关 ESLint 通过。
