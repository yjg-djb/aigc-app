# 6.3-AN 创作 Agent 持久观察与租约约束

2026-09-06，北京时间。接续 AM `d0f422f`，按用户“继续下一步”指示完成本地阶段；自动化保持暂停。

## 交付及迁移边界

在现有提交服务增加 `observeAttempt(fence)`：捕获本地 generation / owner / attempt / worker，读取本人已绑定的原 taskId；取得外部观察后，再在数据库核对当前租约并保存状态。未绑定提交返回 recorded=null，不创建任务，也不写观察记录。查询或持久化失败向调用方报错，不改写原提交的未知状态。

新增独立 `0095_creative_agent_observation_candidate` 和 PostgreSQL 观察 repository。它只由固定 AI 隔离测试在 0094 候选之后显式应用；**主清单仍为 0093 / 93 项，0094 的 SQL 与校验和不变**。本批没有将任何候选迁移加入主运行时。正式接入仍需独立迁移提升、升级/回滚与兼容验收。

AM 的 `observe` 继续只读；本阶段显式调用 `observeAttempt` 才持久保存观察。主 worker、bootstrap 和客户端 API 均未接入这两个方法。

## 持久状态与写入约束

每个本地 GenerationJob 只保存一份最新外部状态，字段为 owner、generationId、scope、原 taskId、规范化状态、写入 attempt / worker、单调版本和数据库时间。**不保存 result/error、图片 URL、媒体字节或原始响应。** 这份记录表示读到了什么，不是本地成功、失败、计费或媒体归属的权威回执。

| 场景 | 行为 |
| --- | --- |
| 首次观察 | 验证已绑定原任务及当前 processing / attempt / worker / 未过期租约，插入版本 1 |
| 同一代次重复同一状态 | 重新核对当前租约后返回原记录，不增加版本或改时间 |
| 同一原任务推进 | queued→processing→completed/failed，或直接读到终态；合法变更增加版本 |
| 新的有效代次继续观察 | 保留原 taskId 和既有状态进度，更新写入 attempt / worker 与版本；不新建外部任务 |
| 状态倒退或矛盾终态 | processing→queued、completed→failed、终态→运行态等均拒绝，保留旧记录 |
| 旧 worker / 错误 attempt / 租约过期 | 拒绝记录，包括重复同一状态；查询结束前租约失效也不能补写 |
| 错误账号、scope 或 taskId | 读取隐藏他人记录，写入拒绝与持久绑定不一致的身份 |
| 事务失败 | 整次观察写入回滚；不返回伪造的已保存记录 |

Repository 先锁本地任务，再检查数据库当前时间与租约，以本地任务行锁串行化同一任务的观察。数据库触发器独立锁任务，并在取得锁后检查租约、绑定关系、不可变身份、版本和合法状态推进，避免将锁等待前的时间判断当成写入时依据。直接 SQL 同样不能回退状态、换任务、跳版本或删除证据。

输入 fence、scope、taskId 与规范化 status 在事务等待前捕获；持久化代码不读取 opaque result/error。返回的持久记录被冻结。版本代表这份观察记录的变化，不能作为 GenerationJob、额度或内容审核版本使用。

## 验证

新增 13 项编排单元测试，与既有观察/提交的 48 项组成定向 61 项通过。覆盖捕获原 fence、未绑定不记录、不创建、查询/保存失败、错误 taskId 和无效 attempt。

新增 12 项实际 PostgreSQL 合同，追加在固定 AI 套件末尾。覆盖新连接读取、只存状态、不完成本地任务、同状态重放、8 个并发写入不重复增版、状态推进/倒退/矛盾终态、过期/错误租约、新代次接续、跨账号/任务/scope、未绑定、直接 SQL 保护、事务回滚、输入变更及查询后租约失效。AI 套件从 46 项增至 58 项，固定 16 套总数从 234 增至 246，清单和 runner 计数合同同步更新。

完整 `.tmp/verification-6.3-AN/results.json` 的 13 项检查全部 exit 0：根测试 220 文件 / 1,982 项通过，常规运行按规则跳过 PG 16 文件 / 246 项；移动合同 669、API 合同 4、架构 141 模块、runtime lock 40 包，以及类型/移动规约/config/构建/资源预算通过。lint 0 错误、46 条既有警告。

完整检查结束后冻结源码，串行运行固定独占 PostgreSQL 16 套 / 246 项，全部通过、0 跳过、errors 为空。报告 `.tmp/postgres-verification/426f8e23-04e2-441a-b51f-0ebcae4033a6/report.json`；容器 `3629bcbaec910ad28554292e3ed3f464b1f7479fa4d80d65c659054551a1ca2d` 已删除且 verifiedAbsent=true，deploymentReady=false。没有减少清单、调整测试超时或使用远程数据库。

## 未完成与交接

候选服务可以从数据库读回最后记录的外部状态，但本批不自动安排后续轮询、不续租或领取主 worker 任务，也不将外部 completed/failed 写成 GenerationJob 终态。旧 worker 可能已经完成只读 GET，最终数据库租约检查仍会拒绝其写入；不能把拒绝写入解释成停止上游生成。

丢失 taskId 仍需上游原幂等键查询合同；私有结果来源/归属、对象生命周期、审核、完成与额度结算接入仍未完成。候选证据表的不可删除约束需要在正式启用前纳入受控账号删除/保留方案，不能代替完整隐私生命周期。

原始 50 个 WIP 在源目录和本目录保留字节及未提交身份，固定引用不变。依赖、Expo、原生 SDK、现有环境与部署未变更；`AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED=false`，真实 AI、支付/退款、上传/分享/报告/推送和 Internal Release 继续关闭。CB-03 恢复验收缺口没有放行。提交后审计 `.tmp/verification-6.3-AN/audit.json` 核对源码指纹与最终 PostgreSQL 报告一致。
