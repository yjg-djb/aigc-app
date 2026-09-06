# 6.3-BA 创作 Agent 持久命令恢复执行

2026-09-06，北京时间。接续 AZ `afaabe2d`，按用户“继续”指示推进本地阶段；自动化保持暂停。

## 从原命令继续执行

内部服务新增 resumeStoredAttempt(fence, options)。当前 worker 只需提供本地任务、账号、attempt 和 worker 身份，无需重新传入创建内容或外部幂等键。该方法先捕获 fence / 观察选项并检查停止信号，验证当前尝试资格，再读取本人持久提交及观察 checkpoint。

restoreAgentSubmissionInput 从已保存的 JSON 恢复请求，最多读取 256 KiB 请求体。恢复后沿用既有命令校验，重新生成规范请求体和 SHA-256 指纹，核对精确字节、原键及项目与持久记录一致。规范化后的 user_id 必须仍与原请求体一致；空/损坏/超预算 JSON、身份或指纹不匹配、非规范空白/重复键/多余字段均明确失败，不修补后派发。

恢复输入交给 AZ 的 submitAndWatchAttempt：数据库 prepare 再次在任务行锁下检查当前 fence 和原命令，随后沿用预检、claim、唯一 POST、绑定及有界持久观察。最初的资格检查不授权后续派发，也不替代观察保存时的租约检查。

| 保存状态 / 场景 | 行为 |
| --- | --- |
| prepared | 按原精确内容和原键竞争派发，再观察原创建回执 |
| bound | 读取原 taskId，不重新创建；新 worker 保存进度仍须当前 fence |
| dispatching / outcome_unknown 且无 taskId | 保留未知提交，不尝试猜测 ID、按新键提交或调用未确认的原键查询端点 |
| 没有持久命令 | 返回 AI_AGENT_SUBMISSION_NOT_FOUND，不自动准备替代命令 |
| 恢复时停止或资格无效 | 不开始提交；最初资格等待后、checkpoint 读取中的停止均阻止后续步骤 |
| 命令读出后租约失效 / 命令冲突 | 由 prepare 再检查并拒绝，不访问上游 |

这里的 resumeStoredAttempt 是本地 worker 继续已保存流程，不调用上游 resume 或取消接口。观察 timeoutMs 在提交返回后起算，不能当作恢复读取和提交阶段的总时限。提交一旦开始，停止仍沿用 AZ 的真实回执语义；没有自动完成本地 GenerationJob、额度结算或媒体导入。

## 验证设计

新增 27 项单元测试（13 项恢复编排、14 项命令还原），与相关既有合同组成 94 项定向回归。覆盖 prepared / bound / 两种未知状态、缺失命令、过期资格、无效预算、三个停止时点、原 fence / 选项捕获、指纹损坏与 prepare 冲突；还原合同覆盖所有可选字段、独立 JSON 对象、损坏/超预算 JSON、身份差异及拥有正确字节指纹的非规范 JSON。

新增 4 项实际 PostgreSQL 合同：prepared 命令由新连接和第二代 worker 派发，POST 体与原命令字节一致；bound 原任务由新连接和第二代 worker 推进持久状态而不重发；POST 回执丢失后新连接保持未知且不访问上游；初次读取后租约到期，在 prepare 阶段阻止派发。bound 恢复合同额外核对本地任务仍 processing / provider_invoked=false。

固定 AI 套件由 107 增至 111 项，16 套合计由 295 增至 299 项，清单与 runner 计数同步更新。

## 最终验证

完整 `.tmp/verification-6.3-BA/results.json` 的 13 项检查全部 exit 0：根测试 227 文件 / 2,176 项通过，常规运行按规则跳过 PG 16 文件 / 299 项；移动合同 669、API 合同 4、架构 143 模块、runtime lock 40 包，以及类型/移动规约/config/构建/资源预算通过。lint 0 错误、46 条既有警告。

源码冻结后的独占 PostgreSQL 16 套 / 299 项全部通过，0 跳过、errors 为空。报告 `.tmp/postgres-verification/2c783b49-0c9a-4ee1-a094-422cde42b853/report.json`；容器 `0f5c82fff6e189713dee85bbd6347c824d1a3324493ca72145cfff27526b60cf` 已删除且 verifiedAbsent=true，deploymentReady=false。提交后审计 `.tmp/verification-6.3-BA/audit.json` 核对最终源码指纹与报告一致。

## 接入边界

主 worker、bootstrap 和 API 路由尚未接入候选流程。Agent 原键查询、私有结果合同和实际端到端接入仍待补齐；当前入口不代表真实服务或完整创作产品已开放。

候选迁移 0094/0095 及主清单 0093 / 93 项不变；原始 50 个 WIP、固定引用、依赖、Expo、原生 SDK 和现有环境保持原样。真实 AI、支付/退款、上传/分享/报告/推送和 Internal Release 继续关闭，CB-03 缺口未放行。
