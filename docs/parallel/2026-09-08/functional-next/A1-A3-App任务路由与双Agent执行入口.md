# A1/A3 App 任务路由与双 Agent 执行入口

2026-09-09。本批把此前独立的创作派发、设计确认、展示派发、私有结果服务装配为可由宿主接入的 App API 和调度组件。已通过本机 HTTP＋隔离 PostgreSQL 联调；未部署、未修改 mobile，也未开启实际模型或真实用户流量。

同日后续增量：0109 增加未派发取消、服务端等待期限及到期释放。下方原装配说明配合 [未派发取消与预留释放](A1-A3-未派发取消与预留释放.md) 使用；当前运行时须安装 0109 并显式配置两个 Agent 的 `dispatchTtlSeconds`。

最新增量：当前运行时还须安装 0110，显式配置 `undeliveredPolicy`；已派发明确失败的保存与结算见 [已派发失败证据与积分处置](A1-A3-已派发失败证据与积分处置.md)。下方旧批次的 needs_review 行为继续适用于 hold 策略及没有足够证据的异常。

## 本批实现

- 新增候选迁移 `0108_agent_app_task_candidate`。任务、原积分预留、项目及创作/展示归属在同一事务内创建。请求只能选择产品输入和预期价格版本；用户身份取自宿主认证，价格、模型与服务范围由服务端配置。
- 创作命令固定 `skip_presentation=true`，展示命令只接受已确认设计的编号、版本、身份摘要、输出集合和模特素材 ID。页面不能提交供应商 URL、质量审核记录或扣费金额。
- 创作和展示各领取各自范围内的任务。首次领取产生一个 attempt；进程退出或租约到期后，接管沿用原 attempt、原提交键和原预留，每次领取使用新的租约属主，旧执行不能重新取得权限。
- 未收到创建回执时按原键查询；404 保持待核对，不再次 POST。已保存私有交付清单后只读取原对象恢复。创作结果交付成功但设计信息入库中断，会单独恢复设计信息，不再生成或结算。
- 新增任务详情、项目内最近 50 项任务、确认设计以及展示附图读取接口。GET 只读本平台数据库；上游 completed 不直接成为 App completed。创作需私有图片与确认所需设计信息齐备，展示需完整结果包发布完成。
- 上游明确失败、创作内容审核未通过、展示部分成功或内容审核未通过均显示 `needs_review`，保留原预留，停止自动重复执行/送审。它们尚无人工处置或退款的 API，不能把待核对当成已完成。
- 装配主图及展示附图两个清理消费者，复用既有撤权、宽限期、存储身份检查和重试逻辑。执行、主图清理、附图清理分别运行；一次失败不会跳过另外两项。

装配入口为 `server/candidates/agent-app-runtime.ts` 的 `createAgentAppRuntime`，返回 `routes`、`service`、`scheduler` 和 `genericGenerations`。宿主接入时使用返回的通用任务仓储，才能在扫描时排除新 Agent 任务。数据库另有归属和完成事务约束：未配置的新旧 Worker 也不能直接领取或用通用失败/取消/重试结束这些任务；私有结果未登记的“完成”事务会回滚。

## App 接口合同

均需现有登录认证。沿用宿主统一错误响应；本组接口错误不回传供应商/数据库原始诊断，客户端不自动重发生成请求。

| 方法与路径 | 用途 |
| --- | --- |
| GET `/api/ai/agent-tasks/policies` | 读取创作/展示当前服务端价格版本、积分数及首次派发等待期限 |
| POST `/api/ai/agent-tasks/creative` | 创建创作任务，202 返回任务与 `replayed` |
| POST `/api/ai/agent-tasks/display` | 从确认设计创建展示任务，202 返回任务与 `replayed` |
| GET `/api/ai/agent-tasks/{id}` | 原任务查询、退出重进恢复 |
| GET `/api/ai/agent-tasks?projectId={id}` | 本人项目最近 50 项任务，按创建时间倒序；尚无更早历史分页 |
| POST `/api/ai/agent-tasks/{id}/confirm` | 确认已交付创作结果；返回 `confirmationId` 与 `replayed` |
| POST `/api/ai/agent-tasks/{id}/cancel` | 0109 增量：原子核对尚未派发后取消并释放原预留，接受取消幂等键 |
| GET `/api/ai/display-results/{id}/assets/{assetId}/content` | 登录校验后的单张展示图字节 |
| GET `/api/ai/private-results/{id}/content` | 复用既有创作/展示主图读取 |
| DELETE `/api/ai/private-results/{id}` | 复用既有完整结果撤权；不能用于取消生成中的任务 |

创建请求外层统一为 `{ idempotencyKey, expectedPriceVersion, input }`。幂等键由客户端为一次明确生成意图产生 UUID；网络重试复用原键，修改设计/模特/场景等输入则是新意图。预期价格版本从 policies 读取；不在 App 硬编码测试报价。

创作 `input`：`{ projectId, requestText, productType?, constraints? }`。

展示 `input`：`{ projectId, modelId, selection: { confirmationId, sourceTaskId, sourceTaskVersion, identityFingerprintSha256, outputs, scene, headline? } }`。`outputs` 为 `model_display`、`scene`、`poster` 的非重复子集；含 `model_display` 时必须有已授权的 `modelId`，否则为 null。三者不是正面/侧面/背面，尚不能向用户声称三视图验收通过。

详情返回：`id`、`agent`、`projectId`、`state`、`reason`、`submissionState`、`taskVersion`、`updatedAt`、`billing`、`assets`、`design`，0109 增加 `dispatchExpiresAt` 与 `canCancel`。图片集合只含资产 ID、种类、受保护的 API 路径与期限；不含桶名、对象键、供应商 URL、派发凭据和存储身份。

| state | 页面含义 |
| --- | --- |
| queued | 已预留，等待专属任务执行 |
| processing | 原任务尚在处理，或回执/执行状态需要核对；检查 reason |
| delivering | 正在核实已保存图片，或补创作设计信息；尚不可确认设计 |
| needs_review | 暂停自动推进，等待明确处置；不得提供自动重新生成或已扣款完成的提示 |
| completed | 本平台私有结果已发布并完成原预留结算 |
| unavailable | 历史结果已撤权或过期；assets 为空，不展示缓存的旧访问入口 |
| cancelled | 0109 增量：本人取消或未派发等待超时；原预留已释放 |
| failed | 0110 增量：已确认未交付异常，按任务入队时的释放策略结束；原预留已释放，无可访问资产 |

`billing.state` 单独显示预留/已结算/已释放。`reason` 中的 `AI_AGENT_RECEIPT_PENDING`、`AI_AGENT_EXECUTION_RECOVERY_REQUIRED` 表示继续查询同一任务；`AI_AGENT_DESIGN_METADATA_REQUIRED` 表示私有图片已完成、设计信息正在恢复。待核对类型有 `AI_AGENT_UPSTREAM_FAILED`、`AI_AGENT_INPUT_REVIEW_REQUIRED`、`AI_AGENT_CONTENT_REVIEW_REQUIRED`、`AI_DISPLAY_PARTIAL_RESULT_REQUIRES_REVIEW` 和 `AI_DISPLAY_CONTENT_REVIEW_REQUIRED`。

创作 completed 后，确认请求为 `{ idempotencyKey, taskId, taskVersion, identitySha256 }`，后三项取详情中的 `design`，不能由页面自行拼装。确认结果与该详情组成下一步展示选择。读取图片须带现有认证；读取前后重新核对权限，删除/换号后不能继续沿用旧缓存。

## 验证与边界

相关回归 **34 个文件、806 项通过**，包括既有双 Agent、私有存储、原 Python API 桥接和真实清理宽限期。随后补创作内容审核暂停用例，本批新增用例最终 **38 项全过**（22 项输入边界、16 项 PostgreSQL/HTTP 联调）；本轮合计验证 807 项不同测试。服务端严格类型、新增测试严格类型、ESLint 和 287 个模块的架构检查已通过。

本批 HTTP 测试使用原仓储、派发、结果审核绑定、S3 SDK、积分结算与完整装配组件。模型、审核、素材授权和 S3 网络传输使用测试实现。既有跨语言回归继续使用原 Python API/队列；这些证据不能替代真实模型效果、实际存储兼容性或手机体验验收。

主 `server/worker.ts`、API 启动入口和冻结迁移清单未切换。运行时必须显式注入已验收的两个 Agent、各自服务范围、内容下载/审核、私有存储、设计图片临时引用发行器、系统模特授权器、价格配置及现有认证。返回的 routes 注册、scheduler 调度、通用 Worker 排除范围须作为同一次宿主接入处理。不能只注册 POST 或开启排除开关。

本批不安装依赖、不迁移真实数据库、不改原 Agent 工程目录/固定分支、不改 UI 所有权与 SDK registry。测试仅使用本机端口 56435–56437 的临时 PostgreSQL 数据与合成身份，测试结束清理。

## 后续顺序

1. 未派发取消/到期释放及已派发明确失败、有效部分结果、内容审核 block 的入队策略处置已由 0109/0110 完成。原对象缺件、旧待核对记录和审核待定仍需人工处置与验收。
2. 在宿主启动/配置中接入本批完整组件，补配置校验、启动/关闭与运行状态；落实合格私有存储、内容审核和受控素材服务的具体验证。
3. UI 所有者使用本合同接手机页面，跑当前双平台创作→确认→展示→保存/退出重进。其后继续统一计划中的支付闭环与其他 SDK。
