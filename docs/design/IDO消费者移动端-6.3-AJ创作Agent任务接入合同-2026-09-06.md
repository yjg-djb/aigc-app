# 6.3-AJ 创作 Agent 任务接入合同

2026-09-06，北京时间。用户在 09:00 汇总后指示“继续下一步”，本批从早间代码 `059554a` / 文档 `597b090` 继续。既有自动化保持暂停，本批在当前任务内执行。

## 路线核对

现有主 worker 的 `ai-generation-service.processNext` 领取本地 GenerationJob 后调用 `AiProviderEngine.generate`，等待一个 AiProviderResult，再按当前 attempt/lease fence 完成或失败并结算。它是一项同步结果合同。

现有 Creative Agent adapter 是异步任务合同：POST `/production/tasks` 创建任务、GET `/tasks/:id` 读取任务；启动时的 `/mobile-contract/manifest` 验证并不将其接入 worker。Agent 仍为 `pre_integration_only`，cancel/resume 不支持。不能将 queued 响应强转成图片结果，也不能在本地超时后直接生成新的外部任务。

| 衔接点 | 现有权威 | 接入 worker 前仍需实现 |
| --- | --- | --- |
| 用户、项目及准入 | 本地认证账号、设计会话、额度和 GenerationJob | 从已授权本地任务生成 Agent 创建命令，明确项目必填映射；不能信任客户端传入他人 user_id |
| 外部创建 | Agent POST＋原幂等键 | 持久保存原账号/本地任务/外部键/精确命令与外部 taskId 关联；跨 attempt 保留未知提交身份，验证 Agent 原键恢复语义 |
| 异步读取 | Agent GET 返回外部任务观察 | 当前 attempt/lease fence 下核对绑定 ID、记录观察、安排后续读取；不能将轮询次数当成多次创建或多次计费 |
| 成功结果 | 本地最终状态与结算 | 解码并校验本人私有结果、来源/保留/访问权后才调用本地完成；本批 result/output 仍为 unknown，不是已批准的图片地址 |
| 失败、超时与取消 | 本地失败/未知结果、成本和取消状态 | 明确提交结果未知、任务失败、观察失败的差异；上游不支持取消时不能宣称已停算或已退费；租约过期不能擅自重建任务 |

## 本批代码

新增 `server/integrations/creative-agent-task.ts`，供既有 staging adapter 使用，没有替换既定 Agent 路线或接通真实 worker：

- 创建调用在第一个 await 前捕获原始 JSON 请求体和幂等键。manifest 等待期间外部修改项目、键、深层创意内容、图片字段或 skip_presentation，均不改变待发送命令。
- 校验字符串 UUID、一致项目别名、非空创意对象、可选对象和严格布尔值。纯 JSON 校验拒绝循环、非有限数字、undefined/BigInt、Date、稀疏数组、访问器和 toJSON 钩子；不会通过对象强转或 Boolean("false") 改写语义。
- 创建请求限定 32 层、20,000 节点和 256 KiB UTF-8 请求体。这里只是当前预接入文本/JSON命令预算，不是批准真实上传、媒体入库或素材大小策略。
- 返回明确的 CreativeAgentTask，保留既有 8 种上游状态别名，拒绝对象/数组状态及 constructor 等原型属性；task/taskId/id 别名必须一致，错误上游 ID/时间/信封映射到 502。
- 查询在任何网络请求前固定原 taskId，响应必须属于该 ID。创建响应目前不能证明账号所有权，仍需上述持久绑定；不因其他任务的 completed 响应推进本地状态。
- 不自动重发结果丢失的 POST；cancel/resume 保持明确不可用。任务结果与错误内容继续作为待验证的 opaque 值，不能作为服务端完成/计费事实。

## 验证与边界

新增 46 项本地合同已通过，包含真实 adapter 的延迟 manifest / 输入修改、调用次数及请求体断言、错误查询 ID，以及解析负例。全部为注入合成响应，无真实网络调用。

首次根类型检查发现闭包内 source 的类型收窄未保留；修正为显式 unknown 参数的时间解码，避免该闭包的 non-null assertion 和隐式 any。初次类型日志与检查索引保留为 `root-types-initial.log` / `results-initial.json`。

最终 `.tmp/verification-6.3-AJ/results.json` 的 13 项检查全部 exit 0：根 Vitest 216 文件 / 1,875 项通过，常规运行跳过固定 PG 16 文件 / 208 项；移动合同 669 项、API 合同 4 项、架构 132 模块、runtime lock 40 包、根/移动类型、mobile guardrails/config、构建及预算均通过。lint 0 错误、46 条既有警告。

首次独占 PG 与根全量测试并行时，`ai-generation-postgres` 的第 12 项“批量过期租约恢复”和第 15 项“展示任务原子绑定”失败，合计 206 通过 / 2 失败。失败报告 `.tmp/postgres-verification/a3879edb-ab40-48c7-921d-22dc65b798f6/report.json` 和 `postgres-run-initial.log` 保留，容器已清理。原流程只持久化失败序号，不保留可能包含 SQL/凭据的错误正文，因此不能据此宣称已确认超时或并行负载就是根因。

保持源码、测试、超时和固定清单不变，根全量结束后单独重跑全部 16 套 PG，208 项全部通过，0 跳过、无错误。最终报告 `.tmp/postgres-verification/395274d3-bfcb-4942-8183-b8f89a2aaf1d/report.json`；容器 `27b595c99086e1154bcba57c599591f6e436eb35c9a92dcb57f5e0a3a7703bff` 已删除并核验不存在，deploymentReady=false。后续 PG 验收优先与根全量串行；若同样失败复现，继续定位而不放宽门槛。

下一阶段是外部提交关联及未知结果恢复的持久化合同；还需单独补 Agent 请求的完整时间/响应大小预算和 manifest 严格解码。当前这份映射不是完整 worker 集成或真实能力准入证据。原始 50 个 CB03 WIP、固定引用、依赖/原生配置、API b80 / schema 0093 及真实能力关闭状态均保持不变。
