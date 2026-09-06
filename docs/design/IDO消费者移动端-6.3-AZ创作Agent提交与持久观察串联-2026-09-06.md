# 6.3-AZ 创作 Agent 提交与持久观察串联

2026-09-06，北京时间。接续 AY `e75928dc`，按用户“继续”指示推进本地阶段；自动化保持暂停。

## 内部纵向入口

提交服务新增 submitAndWatchAttempt(fence, input, options)，串行调用既有 submit 与 watchAttempt。调用开始时捕获原 fence 和全部观察选项，并在任何提交操作前检查预算参数与已停止信号。原命令由 submit 在首次等待前捕获，后续调用方修改输入、fence 或选项不会改变本次命令与观察。

返回值将 submission / dispatched 和 watch 分开：前者是提交阶段确认的关联快照及本次是否派发，后者是观察阶段确认的进度。两者不能冒充本地 GenerationJob 完成回执。创建返回 queued 后仍须 GET 原任务并持久保存状态，才能返回观察终态。

| 场景 | 行为 |
| --- | --- |
| 原 prepared 命令 | 保持预检、竞争 claim、POST、持久绑定顺序，随后开始观察 |
| 已 bound 原命令重放 | 不重新 POST，只观察绑定的原任务 |
| dispatching / outcome_unknown 且缺少 taskId | 不补发、不猜任务 ID；观察返回 submission_unknown |
| 提交阶段失败 | 保留已有错误和未知结果分类，不开始观察 |
| 绑定成功后观察失败 | 原样抛出观察错误，保留 bound 状态，不写 outcome_unknown、不自动重试 |
| 调用开始前已停止 | 不调用 prepare 或上游接口 |
| 提交开始后停止 | 已开始的提交仍等待实际回执或错误；成功后返回提交回执和 aborted / readCount=0 的观察结果 |

停止信号不取消已开始的提交流程，包括其预检、claim、POST 和回执保存；不把停止当作未派发证明。timeoutMs 只从提交返回后开始计算观察预算，不是整个复合操作的总时限。提交与观察各自保留原有 HTTP 超时和真实数据库结果语义。

观察选项捕获抽成同一 helper，复合入口在提交前验证，watchAttempt 沿用同一默认值与范围，避免命令已派发后才发现参数无效。既有单独 submit / observeAttempt / watchAttempt 仍可使用。

## 验证设计

新增 20 项单元测试，与观察和派发预检合计 78 项定向回归通过。覆盖串行顺序、两类回执、已绑定和未知状态重放、无效预算前置拒绝、提交各阶段失败、观察失败隔离、提交中停止、原输入捕获与观察预算起算时点。

完整类型检查首次发现测试夹具的 workerId 声明为 readonly，却用于模拟外部修改。将夹具改成独立可变副本，不改变生产类型约束；首次日志保留为 `.tmp/verification-6.3-AZ/root-types-before.log`，修正后的类型检查单独复验。

新增 4 项实际 PostgreSQL 合同：从新任务创建到终态保存及新连接重放；丢失 POST 回执后的未知提交重放；绑定已提交后停止而不开始 GET；绑定成功但观察响应错误后仍可恢复原任务。均核对不重复创建；首个合同额外确认本地任务仍 processing / provider_invoked=false。

固定 AI 套件由 103 增至 107 项，16 套合计由 291 增至 295 项，清单与 runner 计数同步更新。

第一轮隔离 PostgreSQL 报告 `.tmp/postgres-verification/7d29d6cb-cbf7-47c5-b9c7-c17e321a33b1/report.json` 的 295 项全部通过，容器 `e98867bf51670c3096a01ef1089d2bca98d7fa7e91590d0c12e06646814bb595` 已删除并验证不存在。该轮后清理测试 mock 的两条未使用参数警告，改用函数类型声明保留签名；业务代码不变。清理前 lint / unit / results 日志保留，最终类型、lint、根测试及独占 PG 对最终源码再次核验。

## 最终验证

最终 `.tmp/verification-6.3-AZ/results.json` 汇总的 13 项检查全部 exit 0。类型使用成功复验的 root-types-fixed.log，首次失败结果保留在 results-before-type-fix.json；清理警告后的 lint 与根测试也已再次通过。根测试 227 文件 / 2,149 项通过，常规运行按规则跳过 PG 16 文件 / 295 项；移动合同 669、API 合同 4、架构 143 模块、runtime lock 40 包，以及移动规约/config/构建/资源预算通过。最终 lint 0 错误、46 条既有警告。

最终源码冻结后的独占 PostgreSQL 16 套 / 295 项全部通过，0 跳过、errors 为空。报告 `.tmp/postgres-verification/213d560f-d77c-4b2d-88c3-1d6dfd184f8b/report.json`；容器 `4dae87c1a0f5ab8f79e53bd694884f931216d56cd80212f9926c802342b2d3f4` 已删除且 verifiedAbsent=true，deploymentReady=false。提交后审计 `.tmp/verification-6.3-AZ/audit.json` 核对最终源码指纹与该报告一致。

## 接入边界

这是候选提交服务内部的完整调用流程；未接入主 worker 的 claimNext / processNext、bootstrap 或 API 路由。上游原键查询和私有结果合同仍待补齐，不据此开放真实服务或宣称完整创作产品已完成。

候选迁移 0094/0095 及主清单 0093 / 93 项不变；原始 50 个 WIP、固定引用、依赖、Expo、原生 SDK 和现有环境保持原样。真实 AI、支付/退款、上传/分享/报告/推送和 Internal Release 继续关闭，CB-03 缺口未放行。
