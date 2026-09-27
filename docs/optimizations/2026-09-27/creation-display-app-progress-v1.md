# 创作与展示：主服务进度读取与交付合并

2026-09-27 批次，2026-09-28 收尾。关联统一计划 X01/X02、C02/C04、D03/D09。基线 `cbf1778c748f27b29d2825d55eb6335f754d48a8`，检查点 `checkpoint/20260927-before-app-progress`。

## 本阶段结果

创作与展示共用的主服务只读进度接口已实现，接通上一阶段 Python 引擎阶段协议，并合并主服务已有交付、授权及积分事实。旧任务、列表、保存与客户端响应契约保持兼容。本阶段没有改动 UI 布局、组件或移动端文件，也没有部署、构建镜像/安装包或调用真实模型。

新增 `GET /api/ai/agent-tasks/{generationId}/progress`，使用已有 App 账号认证，不接受查询参数。引擎任务 ID、账号、项目和部署 scope 来自数据库已有绑定，不能由客户端指定；上游 URL 与服务令牌沿用受控服务配置。没有新环境变量或数据库 schema 迁移。

## 行为和数据边界

|字段 / 行为|含义与限制|
|---|---|
|`task`、`billingState`|主服务当前任务和积分事实；引擎完成不能自行改变积分或把任务标记为交付完成|
|`delivery.state`|pending / publishing / authorized / unavailable / not_delivered；authorized 是数据库发布和授权元数据，不能证明客户端已下载、解码或显示图片|
|`runtime.availability`|available / not_bound / unavailable；未绑定、配置缺失、scope 不同、超时、无效协议和读取失败各自明确表达|
|`runtime.progress`|严格转换的 v1 数据：image / vision、initial / refine-1 / refine-2、素材种类/序号、执行状态与耗时；没有原始请求、提示词、图片地址、服务凭据或供应商异常正文|
|时间|`admittedAt` 是主服务受理时间，`observedAt` 是主服务观察时间；引擎 createdAt / elapsedMs 独立保留，不混为从用户发消息起算的完整耗时|
|模型阶段完成|只说明本次网关调用返回；不等于质量通过、新增供应商费用、最终交付或客户端首见|
|网络读取后复核|重新读取所属账号及交付事实；读取期间撤销授权不能被晚到的引擎 completed 恢复；绑定变化或引擎版本落后则丢弃该观察|
|只读限制|每次最多一个内部 GET，最长 5 秒（若原配置更短则沿用），禁止重定向、禁缓存、取消可传播；不 POST 生成、不自动重试、不改变模型额度及任务结算|

解码器限定字段集合、UUID、枚举、时间、整数范围、最多 64 个唯一阶段和结束状态一致性。不可用运行数据以固定错误码呈现，保留仍有效的主服务交付事实；不伪装成成功的阶段响应。跨账号/不存在任务不读取引擎。

进度观察复用主服务已有结果投影，但跳过生成输入正文。素材准备、存储与客户端首见尚无新阶段计时；历史任务不会补造证据。读取接口不提供预计剩余时间、百分比或 worker 心跳。

## 验证及测试修正

- 48 项主服务测试通过，无跳过：25 项协议/传输/合并单元测试、5 项新增真实 PostgreSQL 集成测试、18 项原运行时回归。覆盖两模块、重复 GET、越权、未绑定、scope 错配、授权撤销、旧响应及积分不变。
- 4 项真实 Node/Python HTTP + PostgreSQL 跨进程回归通过，无跳过：两模块及私有结果读取、主服务/引擎重启、丢失创作与展示回执的所属任务恢复。进度 GET 前后模型/额度/参考读取计数不变，跨账号拒绝；重启后的已撤销结果即使引擎 completed 也保持 unavailable。
- 38 项 Python 结构化检查及诊断回归通过，无跳过，包括“缺少人物检查字段必须失败”。Python pytest 缓存目录只读产生警告，不影响测试执行。
- 服务端 TypeScript、全部变更 TypeScript 文件 ESLint、两份变更 Python 夹具 Ruff 通过。
- 全仓架构检查未通过：既有 `server/api/routes/designer-reference-routes.ts` 直接引用 `server/context/designer-session.ts`。相对基线该文件无差异；本轮新增路由未增加越层引用。保留这个阻塞，不关闭门禁或修改无关文件来掩盖。

跨进程回归暴露旧测试夹具未跟上生产参考图流程：补上 `reference_capture`，将本套件的无效 PNG 换成可完整解码的合成图片，并显式启用符合人物检查协议的合成回执。共享 Ark 夹具默认行为保持原样，负例仍拒绝缺字段；没有降低生产图像/人物检查标准。统计命令本身的递增请求编号不算模型调用次数，业务计数和参考图摘要仍完整比较。

验证使用 localhost:56437 的独立 PostgreSQL、真实 Node/Python 进程与 HTTP，以及合成模型、OSS 和 Green 传输。模型次数是测试账本计数，不是付费调用。本轮创建的隔离 PostgreSQL 容器及其临时卷已按准确 ID 清理。现有本地 Python 包仅用于测试运行；没有新增或升级项目依赖。测试不代表真实供应商输出质量或线上山形问题已修复。

复现主服务套件：配置受保护的本地 `AGENT_APP_TEST_DATABASE_URL` 后，运行 `node node_modules/vitest/vitest.mjs run --config tests/fixtures/agent-app-progress.config.ts`。该独立 Node 配置保留迁移模块所需的 `import.meta.url`；默认 jsdom 转换不适用于此套件。

跨进程验证设置同一隔离数据库、`AGENT_APP_TEST_PYTHON` 指向已有 Python 测试环境，`AGENT_APP_TEST_STORAGE=aliyun-oss`、`AGENT_APP_TEST_REVIEW=aliyun-green`，运行 `tests/integration/agent-app-python-e2e-postgres.test.ts`。

## 后续计划与验收

1. 继续补参考素材捕获和结果保存的准确时间边界，解释双件素材准备剩余耗时；模型耗时、调用账本和主服务交付分开核对。
2. P0 仍是 v4 生产主机切换适配、排空/回退材料及现网只读核对。此次未再访问远端，最新现网连接证据仍是先前 SSH 超时。
3. 形成可审阅交付后申请服务部署范围；获准后先复测同山形 T 恤、同模特的创作→保存→展示。真实完整链路仍未验收通过。
4. UI 若接入阶段、等待计时或恢复入口，先提交具体布局/组件/交互清单，得到用户同意后才改。已有“继续推进”不授权 UI 改动。当前 App 尚未消费新增接口。
5. 新安装包单独获准构建，再进行 Android/iOS 真实设备恢复、弱网、图片读取和输入法验收。不得把本地 HTTP 回归计为设备验收。

## 回退

本阶段无 schema 迁移，回退可审查并 revert 本阶段提交；不删除引擎已有事件、历史结果或调用账本。部署前仍须确认是否已有新版消费者，避免单独移除其依赖的进度路径。Git 仅回退源码，不能还原线上数据库与运行状态。
