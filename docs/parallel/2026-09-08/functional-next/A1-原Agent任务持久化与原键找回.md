# A1 原 Agent 任务持久化与原键找回

2026-09-09，承接 `ee0466b`。本批修改获授权迁入的原 Agent 副本及当前 App 服务端候选代码，未部署、未改正式数据库、未发起真实模型或支付调用。

后续更新：本批之后已实现 [双 Agent 队列与展示持久化](A1-A3-双Agent队列与展示持久化.md)。下文保留当时的工作流事实；新的 PostgreSQL API 已改为只入队，原 FastAPI 生命周期负责可配置队列的启动与停止，展示存储也已接入同一可靠存储机制下的独立工作流。

## 实际实现

新增 `PostgresTaskStore` 和显式迁移 `0003_durable_creative_tasks.sql`。存储任务完整上下文、任务版本、状态、结果、提交绑定与事件；创建时将输入和 task_received 一起写入事务。不存在只保存任务号、尚无执行输入的可见半成品。

同一用户、操作和提交键只对应一个任务。项目、原请求摘要不同则冲突；查询同时限制用户、项目、操作、键。生产创建及修订入口使用 **实际收到的 HTTP body 字节 SHA-256**，与平台已提交请求的摘要逐字节对应；JSON 重排或增加空格也视为不同请求，平台恢复应保留原始请求字节。内部通用任务提交未提供原始摘要时，使用排序后的完整结构化请求摘要。

状态修改在行锁下比较版本。允许 queued→queued/running、running→completed/failed，终态不可改；不允许恢复为 queued。并发执行只允许一次 queued→running，失败领取者读取原状态。开始与终态事件随状态在同一事务提交，进度事件序号也由数据库原子分配。

执行器只捕获工作流本身的异常，持久化终态的异常不会再被误处理成工作流失败。若结果已提交但确认回执丢失，新执行器可读取已保存结果，不覆盖成失败或再次生成；若执行中进程中断，原任务继续保存为 running，不能凭重启就安全推断模型没有执行。

原生产接口的创建与修订已消费 `Idempotency-Key`；通用 `/tasks` 创建也支持该键。新增只读接口：

```text
GET /api/v1/production/submissions/{idempotency_key}?user_id=<uuid>&project_id=<uuid>
```

返回作用域字段、`request_sha256` 和 `task` 快照；查不到为 404，不触发创建或执行。`task.task_version` 是实际快照版本。本批创建改为单次原子保存，正常新任务版本是 queued 1、running 2、completed/failed 3，平台不应硬编码。

原 manifest 新增 `creative_submission_lookup`，标明版本、是否配置 PostgreSQL 和原 HTTP body 摘要语义。原 `pre_integration_only`、真实流量关闭等边界保留；配置声明不是数据库迁移或服务验收证据。

## 平台恢复接线

现有 staging adapter 新增 `findSubmission`，只有上游明确声明持久原键查询且平台配置服务认证时才查询。它校验返回的用户、项目、操作、提交键、请求摘要格式、任务上下文归属和实际版本。

新增 `createCreativeAgentSubmissionReconciliationService(...).reconcile(userId, generationId, signal)`：

1. 从平台读取并校验原始已保存命令；prepared 不需要找回，已绑定记录直接返回。
2. 对 dispatching/outcome_unknown 按原键查询，不进行 POST。
3. 核对返回摘要和平台已保存请求摘要完全一致，再次读取不可变绑定，防止等待期间记录被替换。
4. 用原 dispatch token 调用现有数据库 bind；一旦开始写入就等待实际回执，不用调用者取消覆盖已提交事实。

查不到仍保持待核对，绝不视作可以重发的证据。普通 `recover` 的只读语义保持不变；新的 reconciliation 是显式写绑定的恢复服务，目前尚未装配到平台主 Worker 或公开 App API。它只恢复任务关联，不结算积分、发布图片或标记本地生成完成。

## 运行配置与权限

- 原 Python 的 `TASK_STORE_BACKEND=postgres` 已接到实际 `get_task_orchestrator` 构造路径，复用现有 SQLAlchemy/asyncpg 依赖；无新依赖。
- 迁移由部署所有者显式执行，应用不在启动或请求中自动建表。数据库或迁移不可用时不降级内存。
- memory 只允许 development/test；staging/production 禁止内存创作任务。
- 持久任务的 `/tasks` 与 `/production` 创建、查询入口要求服务端 Bearer 认证，原 Python 配置 `TASK_SERVICE_TOKEN`，平台使用既有 `AI_ENGINE_API_TOKEN` 发送；短于 32 字符或未配置的引擎令牌会拒绝服务。密钥通过服务端配置管理，不写文档或手机代码。
- 这是平台服务与 Agent 服务间的认证；user_id 来自已鉴权的平台服务，不构成手机可自行填写的用户权限证明。现有其它 Agent 路由不是本批改造范围，整套引擎仍不能直接作为公网手机后端发布。

## 验证与边界

Python 全量 **261 项通过**（原 245＋10 项隔离 PostgreSQL＋6 项运行配置/认证测试），Ruff 通过，mypy **127 个源文件**通过。现有 Starlette/httpx 弃用提示仍为 warning。

隔离 PostgreSQL 16 使用本任务新建无卷容器、127.0.0.1:56434 和合成账户；每个测试使用独立随机 schema。验证并发八次提交只有一条完整任务、跨用户/项目/操作隔离、连接池关闭及执行器重建后找回、并发执行只开始一次、运行中断后不重跑、终态事务回滚、初始事务回滚、提交成功但回执丢失、事件序号并发和真实 FastAPI 生产路由的认证/重复提交/查询/冲突。工作流中的图像/视觉供应商为测试实现。

平台 17 个相关文件 **483 项通过**；最终审查再补一项本地状态一致性用例后，新恢复文件 **14 项通过**。服务端与新测试 TypeScript 检查、ESLint 及架构门禁通过，265 个模块无越层或循环依赖。平台 HTTP 返回使用合成传输，不是跨公网真实 Agent 联调证据。

## 下一项

1. 补持久 queued 任务的恢复调度：当前创建接口仍使用 FastAPI BackgroundTasks。数据库保留了排队任务，但尚无启动扫描/持续队列消费者；重建执行器后显式执行 queued 的安全性已测，自动恢复调度未实现。
2. 对重启后仍为 running 的任务建立清晰核对流程；LangGraph 中间 checkpoint 仍在内存。当前不会自动重跑，不声称可从任意模型步骤断点续跑。
3. 装配平台原键恢复、主 Worker 唯一领取、私有结果入库及候选 API；完成实际存储、审核和受控调用条件。
4. 继续展示 Agent 的独立持久派发/查询/结果与费用边界。原 PresentationTaskStore 本批未改。

新表没有本批自动过期删除任务或提交键的逻辑；后续清理必须保留必要的幂等记录，并与账号数据删除流程共同设计，不能删除键后允许原请求重新生成。
