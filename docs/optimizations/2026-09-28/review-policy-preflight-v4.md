# v4 切换前检查：主服务队列与生成中间态

2026-09-28。基线 `8b1bc2a346fb37d45ef908043c1b06c911c880f3`；检查点分支 `checkpoint/20260928-before-review-preflight`。工作目录仍为 `C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`。关联统一计划 C02、D03、X06。

## 本轮结果

修复参考图 API 越层依赖，补齐 v4 切换前的只读排空证据和控制门禁。真实数据库回归确认：设计师回复完成后、持久生成意图尚未入队时，引擎与 API 活跃任务均可为零；只查这些任务会漏掉该中间态。新检查保留这项阻塞。

未改 UI 布局、组件或移动代码；没有部署、镜像/安装包构建、现网数据库写入、额度变更或真实模型调用。本地回归的模型和存储传输为合成夹具，不是提供方验收。生产主机适配器仍未接入，不能据此宣布 v4 已具备实际切换能力或展示流程已修复。

## 只读证据

`ops/review-policy/drain.sql` 在调用方的 `REPEATABLE READ READ ONLY` 事务内一次返回 12 项计数。`readback.py` 将它插入原只读事务的 `ROLLBACK` 之前，因此策略快照、旧账本计数和新增排空证据使用同一事务快照。运行配置仍只输出既有公开白名单。

|计数|阻塞状态|
|---|---|
|modelUnresolved|提供方调用尚无回执|
|reservedCredits|用户积分仍预留|
|agentActive|引擎任务 queued / running|
|apiActive|主服务生成任务 queued / processing|
|creativeSubmissionUnknown|创作派发 dispatching / outcome_unknown|
|displaySubmissionUnknown|展示派发 dispatching / outcome_unknown|
|designerActive|设计师对话 queued / running|
|designerOutcomeUnknown|设计师对话 outcome_unknown|
|designerPendingIntents|持久生成意图 pending，包括回复已完成但尚未生成任务|
|privatePublicationPending|已有私有发布意图但主任务尚未 completed|
|displayPublicationPending|展示发布 prepared / publishing|
|creativeMetadataPending|创作主任务已完成但设计来源元数据尚未入库|

计数覆盖将要停机的整组 worker，采取保守范围；不同项可以重叠，不能相加当作不同任务总数。查询不返回图片、任务输入、账号标识、访问令牌或模型回执正文。旧未决记录也会阻塞，必须独立核对，不能为了发布自动取消、退款、补成功或重复派发。

`drain.py` 严格要求协议版本 1、完整且无额外键的 12 项非负安全整数及 UTC 时间。布尔值、字符串、缺项、过期（超过 30 秒）或未来时间均被拒绝。缺表由数据库查询报错，不按零处理。全零仅表示该次快照排空，返回 `scope=snapshot_only` 和 `deploymentAuthorized=false`，不代表关闭受理、停止进程或部署获准。

## 切换核心与实际主机的边界

`switch.py` 现在要求 `host.drain()` 返回上述新鲜快照；旧的 `None`、布尔值或 `{drained: true}` 不再可用。关闭受理后先检查一次，停 worker 并验证停止后再读一次。任何非零或无效证据都阻止迁移并保持受理关闭；第二次检查覆盖排空与停止之间产生新意图的窗口。原有完整计划授权、持久单次执行 claim、迁移结果不明时审计核对而不重发的流程保留。

实际 host adapter 仍须完成并验证：

1. 绑定实时核对的数据库身份、容器、运行清单、源码和镜像摘要；将 `drain.py`、`drain.sql` 和调用方一并固定到可审阅交付摘要，不能只复制旧 `switch.py`。
2. 关闭所有受理入口并证明覆盖范围，同时允许已有任务在限定时间内完成。`host.drain()` 使用新读事务和有界等待；不能复用旧快照或通过写库伪造排空。
3. 在得到零计数后停止全部相关 worker，验证真实停止，再创建新快照。若出现非零、失联或未知状态，保持关闭并报告具体阻塞，不自动继续或恢复受理。
4. 按已验证的暂停设置与绑定执行迁移，持久记录操作 claim 和审计；只在实际运行版本、健康和策略都核对通过后重新开放。
5. 故障回退需要停机后的当前快照、独立事件键和反向计划，保留新产生的使用量与账本，不回灌旧计数。按具体交付申请部署授权。

本轮没有用模拟 host 代替这些实际主机证据，也没有更改既有 `transition.py` 或迁移 SQL。历史迁移数据库回归未重复执行。

## 架构门禁修复

`server/api/routes/designer-reference-routes.ts` 原先为了生成错误而直接引用业务上下文模块，违反 API 层依赖规则。现在在路由内构造相同的错误：`AI_DESIGNER_REFERENCE_UNAVAILABLE`、HTTP 404、原提示文字和 `expose=true`。参考图字节、令牌校验、账号校验、缓存响应头均保持原行为。

全仓架构检查通过：492 个服务端模块。此前报告记录的这一门禁阻塞已解除；它们作为历史检查结果保留。

## 验证与复现

本轮 **37 项定向测试通过，无跳过**：

- 23 项 TypeScript 测试：参考图服务、真实 HTTP/账号与令牌校验、真实 PostgreSQL 派发/恢复；其中新增 4 项数据库检查，验证全零快照、主服务预留→交付结算、对话完成后的 pending 意图以及引擎无活跃任务时仍未决的模型调用。重复只读查询不创建任务或补回执。
- 8 项切换核心测试：含新增的无效排空返回拒绝、停止期间新工作出现后保持关闭；保留授权、重复操作、响应不明和失败恢复约束。
- 6 项只读证据测试：12 类阻塞、字段及时间校验、单事务拼装、公开配置白名单、缺失数据库输出拒绝。
- 服务端 TypeScript、变更 TypeScript 的 ESLint、变更 Python 的 Ruff、Git 补丁检查通过。

Node 回归配置 `tests/fixtures/review-policy-preflight.config.ts`。设置 `DESIGNER_TEST_DATABASE_URL=postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app` 后执行该配置；测试对该 URL 有硬性保护，并创建独立临时数据库。只使用已有 PostgreSQL 16 镜像、合成数据和本机回环端口。本轮容器 ID `e4e9202d7643c879add0326a30c6490bd9d030eba0865e2e76fcee67770b8e51`，测试完成后按准确 ID 清理容器及其匿名卷。

Python 分别执行 `unittest discover -s ops/review-policy -p test_switch.py -v` 和 `-p test_drain.py -v`，`PYTHONPATH` 指向 `ido-ai-engine/backend`。不要直接运行整个 `test_*.py` 通配符：旧 `test_transition.py` 要求其专属隔离容器和数据库。本地未安装 mypy，未声称 Python 静态类型检查通过；未新增项目依赖。

## 现场状态与下一步

本轮沿用用户已批准的同一服务器只读范围，实际执行固定主机 SSH 连通检查（BatchMode、已知主机严格校验、单次尝试、8 秒超时）。连接约 8.22 秒后超时，exit 1；没有执行远端命令或取得新配置/数据库证据。不能据此认定服务宕机，也不能把本地计数当作现网状态。

下一阶段继续实际 host adapter 的控制接入和可审阅切换/回退材料；现场可读后补齐清单、镜像、策略、账本与全部排空计数。具体部署获准并完成后，再按独立许可执行同山形、同模特创作→保存→展示复测。UI 接入或布局/组件修改仍先说明具体方案并获得用户同意，新安装包另行获准。

## 源码回退

本轮没有 schema 迁移。必要时审查后 revert 本阶段提交；不得将移除排空检查当成解除实际任务阻塞的方案。源码回退不会取消真实任务、退款、恢复线上配置或替代已提交的 v4 反向迁移。原有未跟踪缓存保留。


后续进展：[数据库适配与维护阶段](review-policy-database-adapter-v4.md)已完成本地实现及 40 项定向回归；实际生产 host 生命周期仍未完整装配，不能将旧的“停机后直接查 app-db”作为有效接入。
