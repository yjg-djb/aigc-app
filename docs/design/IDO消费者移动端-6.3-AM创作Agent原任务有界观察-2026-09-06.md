# 6.3-AM 创作 Agent 原任务有界观察

2026-09-06，北京时间。接续 AL `29b4d50`，按用户“继续”指示完成当前本地阶段；自动化保持暂停。

## 本阶段交付

在 AK 的提交服务上增加 `observe(userId, generationId, options)`，复用持久关联的只读恢复。每次恢复先读取本人原 GenerationJob 对应的提交记录，再按已绑定的原 taskId 查询 Agent；观察器本身不调用创建、派发领取、绑定、记录未知、取消或额度写入。

默认最多 10 次恢复读取、间隔 1 秒、整个观察窗口 15 秒。配置分别限制为 1–30 次、1–10,000 毫秒和 1–60,000 毫秒，并在首次 await 前捕获。整体截止时间覆盖数据库、manifest、原任务 GET 与读取间隔；AL 的每次 HTTP 请求边界继续独立生效。

| 返回 reason | 含义 |
| --- | --- |
| terminal_observed | 本次读到外部 completed 或 failed，停止观察；不表示本地任务已经完成或失败 |
| not_dispatched | 持久状态为 prepared，没有外部任务 ID；不自动领取发送权 |
| submission_unknown | dispatching / outcome_unknown 尚未绑定 taskId；不查询任意 ID，也不重发 POST |
| read_limit | 达到恢复读取次数，保留最后接受的 queued / processing 观察 |
| deadline | 观察窗口已结束，返回最后接受的观察；若尚未读到有效状态则 observation=null |
| aborted | 调用方停止本次观察，返回最后接受的观察或 null；不等于取消上游任务 |

`readCount` 统计已开始的 repository 恢复调用，不是 HTTP 次数：未绑定记录没有 HTTP；首次已绑定恢复可能包含 manifest＋GET。查询或关联校验失败直接报错，不自动重试，不将读取失败写成提交未知，更不伪造成功或失败终态。

## 身份、异步与状态保护

每次上游查询前，核对记录 owner / generationId；同一个观察窗口还核对原 projectId、scope、幂等键、精确命令、摘要、发送标识、taskId 与创建时间。关联变化在新的 GET 前拒绝。停止信号分别在数据库读取前后、manifest 前后和任务响应返回后检查。

数据库读取在观察结束后才返回时，不再发起上游请求；共享 manifest 在观察结束后才完成时，不再发起 task GET。已经发出的 HTTP 读取可能继续至 AL 的请求边界，但迟到任务结果不会发布给已结束的观察。停止一个观察不会中断其他调用共享的 manifest 验证，也不影响其他观察器。

单个窗口内串行读取，允许 queued→processing→completed/failed 及直接读到终态；拒绝 processing→queued 等倒退。观察到终态即结束。该状态检查只覆盖本次观察窗口，没有新增跨重启的进度数据库或全局缓存，不能冒充持久化的终态权威。

返回的结果、关联快照和任务外层被冻结；opaque result/error 的内容仍未经过私有对象、来源、归属或安全验证，不作为可导入媒体或计费回执。此服务是内部合同，尚未新增面向客户端的 API。

## 验证

新增 38 项单元测试，连同 AJ/AK/AL 的 102 项，Agent 定向合计 140 项通过。覆盖外部终态、未知/未派发、次数和时间上限、停止信号、迟到数据库/GET/manifest、身份变化在 GET 前拒绝、状态倒退、错误透传、配置捕获和两个观察器互不干扰。

新增 4 项实际 PostgreSQL 合同追加到现有固定 AI 套件：新连接观察原绑定任务；未知提交只读；跨账号拒绝；原任务反复读取达到上限。核对提交记录、GenerationJob、额度账户/预留和成本事件在观察前后不变。AI 套件由 42 项增至 46 项，固定 16 套总数由 230 增至 234；清单与 runner 计数合同同步更新，没有新增测试入口或缩减验证范围。

完整 `.tmp/verification-6.3-AM/results.json` 的 13 项检查全部 exit 0：根测试 219 文件 / 1,969 项通过，常规运行按规则跳过 PG 16 文件 / 234 项；移动合同 669、API 合同 4、架构 139 模块、runtime lock 40 包，以及类型/移动规约/config/构建/资源预算通过。

首轮完整检查后补充 manifest 停止边界并再次运行完整检查。随后将测试中的未使用 URL 参数改为实际路径断言，定向 38 项再次通过（`observation-final.log`），重新运行 lint 后为 0 错误、46 条既有警告。首轮索引 `results-before-manifest-boundary.json` 和清理前 lint 日志保留；没有压制规则。

以上检查结束后冻结源码，串行运行固定独占 PostgreSQL 16 套 / 234 项：全部通过，0 跳过，errors 为空。报告 `.tmp/postgres-verification/a01bca3f-d426-40d1-a2eb-52712d67316e/report.json`；容器 `3d4c9f2ec9c03692ee661c727246c1366ba379905ea17ceb2edde8ed5ef40a3c` 已删除且 verifiedAbsent=true，deploymentReady=false。

## 接入边界与交接

本阶段没有接入主 worker、bootstrap 或 API 路由，没有将外部 completed 转换为本地完成、扣费或媒体导入。丢失 taskId 仍缺上游原幂等键查询合同；本地观察不能弥补这一接口缺口。后续仍需外部结果合同、私有对象生命周期及与本地 attempt/lease/结算的一致性接入。

主迁移清单保持 0093 / 93 项，既有独立 0094 候选 SQL 与校验和不变，仍只在隔离 AI 测试应用。本批没有新增迁移、依赖、Expo 或原生 SDK 变更，也没有真机、部署或真实服务调用。真实 AI、支付/退款、上传/分享/报告/推送、Internal Release 继续关闭；CB-03 恢复验收缺口没有被放行。

原始 50 个 WIP 在源目录和本目录保留字节及未提交身份，固定引用不变。提交后审计 `.tmp/verification-6.3-AM/audit.json` 核对最终源码指纹与 PostgreSQL 报告一致。
