# A1/A3 原 Python 双 Agent 整链联调与资源装配

2026-09-09。本批把候选 HTTP 宿主与迁入的原 Python 工作流连起来。创作执行 CreativeAgent→ImageAgent→DesignValidationAgent；用户确认设计后，展示经独立的 PresentationAgent 和展示队列执行。两个 App 模块的 Agent 保持独立。

## 实现与启动合同

`server/candidates/agent-app-resources.ts` 提供 `startConfiguredAgentAppHost`。它固定一份环境快照，用同一份配置校验宿主开关、双 Agent scope 和存储归属，构造数据库、JWT 验签、两个 Agent HTTP 适配器、两种图片下载适配器与 S3 SDK，复用原运行入口的迁移核验、自动调度、健康检查和关闭等待。

宿主全局 `AI_ENGINE_ENABLED=false` 保留；仅在本地候选资源装配内显式创建原 pre-integration 适配器。不改进程环境，不读取 `.env`，不导入旧 bootstrap/Worker；显式开启真实流量会被拒绝。factory 创建的数据库与 S3 客户端由它幂等关闭，外部审核/素材/模特客户端由调用方在宿主 shutdown 完成后关闭。

```ts
const report = diagnoseAgentAppResourceFactory({ environment: capturedEnvironment, services });
const host = await startConfiguredAgentAppHost({ environment: capturedEnvironment, services, logger });
// readiness 返回 200 后开始候选验收；结束时 await host.shutdown("SIGTERM")。
```

`diagnoseAgentAppResourceFactory` 为纯诊断，集中返回 database、identity、creative、display、artifacts、storage、review、issuer、models 的缺项，只含组件名称与固定错误码，不返回输入值、不发请求或记录凭据。`ready=true` 仅表示配置和适配器结构齐全；现场可用性仍由启动预检判断。

`services` 必须提供已有 typed port 的 `review.review`、`issuer.issue`、`models.resolve` 及各自只读 `preflight(signal)`。缺适配器会拒绝构造；没有测试 allow、默认模特或固定图片签发作为现场回退。各外部适配器需有有限超时。可选 `transports` 用于测试或明确管理的传输；不提供时直接使用现有 fetch/S3 SDK。

启动预检新增：

- 两个 Agent 的公开合同及持久原键查询能力。分别用随机 UUID 查询不存在的原提交，要求认证 GET 返回 404；不创建或重试任务。只读公开 manifest 不再被当作服务令牌已验证。
- OIDC JWKS 至少有一个现有实现可用的验签公钥。实际用户请求继续验证签名、issuer、audience 和有效期，再同步已验签账户主体；没有默认用户或账号请求头回退。
- S3 `preflight(signal)` 复用既有隐私、属主反向挑战及版本配置检查，只发桶级只读请求，不上传、删除或扫描对象。
- 审核、设计素材签发、系统模特解析各自的只读预检。任一失败阻止监听，并等待其他预检收尾后关闭资源。

## 服务端配置

上一批宿主公开配置全部保留，本批增加下列配置。值由服务端环境/密钥管理提供，不在文档填写实际密钥。

| 配置 | 要求 |
| --- | --- |
| `DATABASE_URL` | 显式 PostgreSQL URL，包含服务端认证；没有默认开发/测试库 |
| `OIDC_ISSUER_URL`、`OIDC_AUDIENCE`、`OIDC_JWKS_URL` | 已有登录系统配置，URL 必须 HTTPS，无凭据、查询和 fragment |
| `AGENT_APP_CREATIVE_BASE_URL`、`AGENT_APP_CREATIVE_SERVICE_TOKEN` | 原创作服务 API 基址和至少 32 字符服务令牌，基址必须 HTTPS |
| `AGENT_APP_DISPLAY_BASE_URL`、`AGENT_APP_DISPLAY_SERVICE_TOKEN` | 原展示服务对应配置；可同属一个 Python 服务，operation、scope 和任务链路仍独立 |
| `AGENT_APP_ARTIFACT_ORIGINS` | 1–20 个明确 HTTPS origin 的 JSON 数组，不接收任意客户端 URL |
| `AGENT_APP_ARTIFACT_RETENTION_MS` | 60000–86400000，保留期从原任务完成时间计算 |
| `AGENT_APP_UPSTREAM_TIMEOUT_MS` | 1000–30000，用于双 Agent API 和创作图片下载；展示图片下载沿用现有固定 15000ms |
| `AGENT_APP_S3_ENDPOINT`、`AGENT_APP_S3_REGION`、`AGENT_APP_S3_BUCKET`、`AGENT_APP_S3_EXPECTED_OWNER` | 存储基址、区域、桶与属主；计算出的存储 identity 必须匹配宿主配置 |
| `AGENT_APP_S3_ACCESS_KEY_ID`、`AGENT_APP_S3_SECRET_ACCESS_KEY`、可选 `AGENT_APP_S3_SESSION_TOKEN` | 仅服务端凭据，不进入诊断、日志或 App |
| `AGENT_APP_S3_TIMEOUT_MS` | 1–30000，沿用现有 SDK 的有限请求边界 |

双 Agent scope 按原适配器合同算法计算，host 的 `AGENT_APP_POLICIES` 引用对应值。切换服务基址时不能把旧 scope 的未完成任务直接搬过去；原任务继续按原服务、原键和原存储归属恢复。

## 跨进程证据与边界

测试为 `tests/integration/agent-app-python-e2e-postgres.test.ts`，Python 夹具为 `tests/fixtures/agent-app-python-server.py`。实际回环 HTTP 服务加载原 FastAPI 路由、CreativeWorkflow、PresentationService、PostgresTaskStore 和两个 TaskQueueWorker；平台经现有 HTTP 适配器调用。平台与 Python 分别使用临时 PostgreSQL 内的随机数据库/schema。

已验证：

1. 签名登录令牌→App 创作任务→原 Python 队列→逐图内容绑定→平台私有保存→确认设计→独立展示任务→两张不同内容摘要的展示图。创作与展示各一次 POST，总计三次测试图片供应商调用，两笔积分预留各结算一次。
2. 换号、伪造 JWT 拒绝；平台和 Python 同时重启仍可读取原结果。删除撤权后重启也不恢复访问。
3. 原创作 POST 已持久入队后丢失回执，关闭两进程；重启由原队列执行并按原键找回，恢复进程没有第二次创作 POST。
4. 原展示 POST 已入队后丢失回执，同样重启并通过展示自己的原键合同恢复，没有第二次展示 POST。

丢失回执测试保留原有 30 秒异常恢复间隔，真实等待下一轮，不改数据库时间或降低业务边界。最初测试的 25 秒等待不足，已调整测试等待时间，业务重试规则未改。

HTTP、原工作流编排、持久队列/版本、JWT 验签、SDK 命令和计费事务为真实执行。模型/视觉质量结果、图片字节、平台内容安全审核、素材签发与模特解析为明确合成夹具；HTTPS origin 在测试传输中映射到本地 HTTP，因此不代表现场 TLS 或真实 S3 兼容验收。没有外部 AI 调用、真实资金、真实桶写入或用户照片。

## 验证与下一项

统一入口、整链、宿主、存储和验签回归 **12 文件、231 项通过**。服务端及专项测试严格 TypeScript、变更文件 ESLint、Python 夹具 Ruff 检查/格式和架构门禁均通过，架构检查 298 个模块。原 Python 业务源码无需修改，未动 mobile、主 bootstrap/Worker、基础迁移或 SDK registry。

下一项优先落地设计素材签发和系统模特解析的服务端适配器，并核定内容安全审核的实际服务合同，使三个必需端口能由真实服务提供。合格存储与受控模型调用条件准备好后，由移动端对当前安装包走真实创作→确认→展示流程。历史缺件/待核对处置以及支付和其余 SDK 仍保留在统一计划中。

2026-09-09 后续实现见 [设计素材授权与系统模特目录](A1-A3-设计素材授权与系统模特目录.md)：显式网关模式已由统一资源工厂构造设计签发、模特解析和预览，扩展候选迁移到 0111；原 Python 测试进程实际读取参考图片。本文记录的 231 项是前一批证据，实际审核与真实服务条件仍未通过验收。
