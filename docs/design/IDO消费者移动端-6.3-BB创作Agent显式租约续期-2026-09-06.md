# 6.3-BB 创作 Agent 显式租约续期

2026-09-06，北京时间。接续 BA `d7307f2b`，按用户“继续”指示推进本地阶段。阶段进行期间用户追加授权连续推进至今日17:30；已恢复同一自动化ido，17:15后收尾，17:30汇总并暂停，阶段之间不再等待确认。

## 当前尝试的续期入口

候选服务增加 renewAttempt(fence, leaseSeconds)，仓库增加带 scopeHash 的同名方法。默认使用现有 AI_GENERATION_DEFAULT_LEASE_SECONDS（300 秒）；显式值必须是 1–900 的安全整数，不接受字符串、布尔值、null 或非有限数字。fence、作用域与时长均在首次数据库等待前捕获。

数据库事务先锁定本人 GenerationJob，再以取得行锁后的真实时间核对 processing 状态、attempt、worker 和未过期租约。任务还必须存在当前 Agent 作用域的持久提交记录；普通无关联任务或其他作用域不能通过这个入口续期。

实际 UPDATE 再次检查状态、attempt、worker 和实时有效期，避免关联读取等中间等待期间过期的任务被续活。新有效期取原有效期与数据库当前时间加请求秒数中的较大值，不缩短仍有效的更长租约。仅更新 lease_until / updated_at，返回冻结的原 fence 与数据库 leaseUntil 回执。

| 场景 | 行为 |
| --- | --- |
| 当前有效尝试且关联匹配 | 原子延长租约，返回真实数据库有效期 |
| 当前租约比请求期限更长 | 保留原有效期，不缩短租约 |
| 租约已过期、attempt / worker 已变化 | 拒绝续期，不恢复旧资格 |
| cancel_requested 或其他非 processing 状态 | 拒绝续期，不撤销取消或改变任务状态 |
| 关联缺失或 scope 不匹配 | 明确拒绝，不创建关联或访问上游 |
| 等待任务行锁期间到期 | 锁拿到后拒绝，保留过期状态 |
| 数据库失败 / 回执丢失 | 原样抛错，不自动重试，不将提交标记成 outcome_unknown |

续期必须显式调用。submit、watchAttempt、submitAndWatchAttempt 和 resumeStoredAttempt 都不自动续期，不新增后台计时器或无限持有机制。续期不创建外部任务、不增加 attempt、不改 provider_invoked、不保存观察、不完成任务、不结算额度，也不调用上游取消或恢复接口。已经开始的续期写入等待真实回执或失败；该入口不提供把本地停止当作事务回滚的语义。

## 验证设计

新增 15 项单元测试，与现有六组编排合同合计 193 项定向回归通过。覆盖默认值、两个合法边界、九类无效值、等待期间 fence 捕获、错误原样传播及既有流程不隐式续期。其余 typed repository 夹具将新方法标为禁止调用，保持各自测试的操作边界。

新增 9 项实际 PostgreSQL 合同：续期回执与数据库一致且业务字段/持久观察不变；不缩短更长租约；已过期与取消中两种状态拒绝；错误 worker 与 attempt 两类拒绝；关联缺失与作用域错误两类拒绝；实际行锁竞争到期后拒绝。测试核对不产生上游请求，续期仅使用已有主表列，无新增迁移。

固定 AI 套件由 111 增至 120 项，16 套合计由 299 增至 308 项，清单与 runner 计数同步更新。

首轮 PG 为 307 通过 / 1 失败，报告 `.tmp/postgres-verification/02e5544f-a895-4189-b394-5f2f1f74a456/report.json` 保留，容器 `df9ffb766bed5dc619f41ce3880ac76ad8b7a5cebcc89310b8906acf2bdd601b` 已清理。失败序号为 AI 套件108，对应取消状态夹具。源码核对发现夹具直接更新 cancel_requested，缺少主库既有取消回执约束要求的同事务回执；修改为准备合成预留记录并调用已有 requestCancellation 仓库入口建立权威取消状态。没有修改续期业务代码、取消约束、候选迁移或降低断言；修正前完整检查保留在 `.tmp/verification-6.3-BB/before-cancel-fixture/`。

## 最终验证

修正夹具后完整13项检查全部通过：根2191项、移动669项；lint为0错误及46项既有警告。最终固定16套PostgreSQL合计308项全部通过，无失败或跳过。报告 `.tmp/postgres-verification/c39fb4e7-146f-4dac-8150-1cd4be2e1da6/report.json`；容器 `fb16d520d93e6e63549f70022a0894324df653b9de55fe65bf24bc822488cbb5` 已移除且确认不存在。完整检查日志位于 `.tmp/verification-6.3-BB/`。仅本地合成验证，deploymentReady=false。

## 接入边界

主 worker、bootstrap 和 API 路由仍未接入候选 Agent 流程；没有给真实任务启用自动续期。Agent 原键查询、私有结果合同、端到端接入及实际准入仍待补齐。

候选迁移 0094/0095 及主清单 0093 / 93 项不变；原始 50 个 WIP、固定引用、依赖、Expo、原生 SDK 和现有环境保持原样。真实 AI、支付/退款、上传/分享/报告/推送和 Internal Release 继续关闭，CB-03 缺口未放行。
