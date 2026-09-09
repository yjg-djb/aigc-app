# A1/A3 双 Agent 队列与展示持久化

2026-09-09，承接 `1afa626f`，在已授权迁入的原 Agent 副本继续实现运行链路。本批未改 mobile、平台主 Worker、部署配置、正式数据库、支付或模型凭据。

## 两个模块仍是两个 Agent

创作模块使用原 Creative 工作流（`creative_runtime_v3`），展示模块使用原 PresentationAgent（产品名 DisplayAgent，工作流 `presentation_runtime_v1`）。两者复用 PostgreSQL 事务、提交键、版本和事件机制，但分别查询和执行自己的任务。

创作执行器现在对 status、trace、execute、提交查询核对工作流；展示存储也只接受展示工作流。即使知道另一个模块的任务号，也不能让错误的执行器启动它。同用户、同项目、同提交键可分别对应创作与展示的两个独立任务，因为操作作用域不同。

## 排队恢复与实际运行接线

新增 `TaskQueueWorker`，每轮只查询当前工作流的 queued 任务，再由原执行器通过版本比较原子领取。队列扫描本身不代表拥有任务；并发进程读取同一候选时，只有一次 queued→running 能成功并进入模型调用。running、completed、failed 不在扫描结果中，重启不会自动重跑。

每个队列每进程并发默认 1，可配置 1–8；独立队列可以同时执行，所以不是整套服务的全局并发上限。每轮和轮间都有停止检查；查询/执行错误记录事件名、队列名、异常类型，不记录异常消息、输入图片或签名 URL。错误后指数退避，最长轮询间隔 30 秒。

原 FastAPI lifespan 已接 `configured_task_queues`：启用时先检查两个工作流的数据库可查询性，全部通过后才启动两个消费者。退出时先停止领取新任务，给予正在执行的请求宽限期，再发出取消；随后关闭缓存和数据库。已领取任务即使在生成中取消，也保留 running 供核对，不自动退回 queued。取消依赖异步模型/数据库驱动响应，不声称可以强制中断不响应取消的第三方代码。

原 `/tasks`、`/production/tasks`、修订和 `/presentations` 创建入口在 PostgreSQL 模式下 **只保存任务并返回**，不再使用 FastAPI BackgroundTasks 启动生成，因此请求重放也不能绕过队列并发限制。development/test 内存模式保留原请求内后台执行，既有离线 API 测试继续兼容。

## 展示 Agent 的实际变化

- `PresentationTask` 新增真实 `task_version`。运行服务现在保存并使用递增版本；失败也属于不可重跑终态。
- `RuntimePresentationTaskStore` 将原展示 DTO 映射到同一可靠任务仓储，保留完整展示请求、结果、创建/更新时间和错误类型；输入不可在保存时更换。
- `get_presentation_service` 已使用配置的任务存储，PostgreSQL 部署不再仅有内存展示结果。
- 展示创建消费 `Idempotency-Key` 并保存原 HTTP body SHA-256；相同键和请求返回原任务，改内容时返回冲突。
- `/presentations` 创建/查询加入与创作一致的服务端 Bearer 认证；新增下列只读查询，核对用户、项目和操作，返回提交字段、请求摘要与原展示任务：

```text
GET /api/v1/presentations/submissions/{idempotency_key}?user_id=<uuid>&project_id=<uuid>
```

manifest 增加 `presentation_submission_lookup` 配置能力声明。原 `pre_integration_only` 和真实用户流量关闭保持不变。原展示服务接收的平台前置设计确认、素材归属和费用授权仍由平台负责，不能把内部 `/presentations` 当成可直接给手机开放的接口。

## 配置与迁移

`0003_durable_creative_tasks.sql` 已提交的校验和未变。本批新增显式 `0004_task_queue_index.sql`，为 queued 工作流扫描增加部分索引；应用不自动执行迁移。

使用现有依赖，无新增 SDK 或库。部署所有者完成迁移和受控调用条件后，可配置：

| 配置 | 默认与作用 |
| --- | --- |
| TASK_STORE_BACKEND | 默认 memory；部署队列要求 postgres |
| TASK_SERVICE_TOKEN | 服务端配置的既有认证令牌，队列启用要求至少 32 字符 |
| TASK_QUEUE_ENABLED | 默认 false；开启后原 FastAPI 启动两个队列 |
| TASK_QUEUE_POLL_SECONDS | 默认 1，范围 0.05–30 秒 |
| TASK_QUEUE_CONCURRENCY | 默认 1，范围 1–8；每工作流、每进程 |
| TASK_QUEUE_SHUTDOWN_SECONDS | 默认 10，范围 0–30 秒；取消前宽限期 |

持久 API 进程可以关闭队列，但必须另有同数据库消费者在运行，否则任务会保持 queued。队列不能在 memory 模式启用，也不能因数据库异常降级。当前未修改任何实际环境开关。

## 验证

Python 全量 **271 项通过**，含原有 261 项及新增 10 项队列/展示持久化验证；Ruff 通过，mypy **128 个源文件**通过。现有 Starlette/httpx 弃用提示不影响结果。

新增验证覆盖：队列并发上限、停止后不继续领取、取消传播、启动检查全部成功才执行、单任务错误不取消同行任务、日志不含异常私有载荷、真实 FastAPI lifespan 启停两个队列、memory 配置拒绝、两工作流互不串用、并发重复展示提交只建一项、多个消费者只执行一次、连接重建后读取完整展示结果、展示失败不重跑、输入不可替换、服务停止后 running 展示不会被新消费者重跑、展示 HTTP 入队/原键查询/请求摘要和认证。部分场景合并在同一业务用例中。

数据库是本任务专用 PostgreSQL 16 无卷容器和随机测试 schema；图片、视觉供应商均是测试实现。两张展示图片代表合成测试中的 scene/poster，不是实际生成效果或双平台体验验收。测试结束清理容器。原源码目录未修改，固定分支保持原 SHA。

## 仍待接入的产品链路

原 Agent 服务的持久队列已经实际接线；**平台 `server/worker.ts` 仍未改成原 Agent 主流程**。已检查其现状，它仍走通用 Provider 路径。接入时需要一起完成初次路由、私有任务排除/唯一领取、原键回执找回、私有结果发布；实际内容安全审核、合格存储及素材签发依赖仍未具备，不能只开排除开关让任务失去消费者。

本批记录后的更新：平台展示任务归属、幂等、既有预留关联、独立上游派发与原键回执找回已实现并联调，见 [平台展示派发与原键回执](A3-平台展示派发与原键回执.md)。后续仍需私有展示结果接收与结算，以及主 Worker/App 入口装配。running 失联仍需核对：LangGraph checkpoint 在内存，不支持任意模型步骤自动续跑。支付与其它 SDK 的主线顺序按统一计划保持。
