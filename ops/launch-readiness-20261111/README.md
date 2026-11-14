# 每日 30 次：审核计划与原子发布工具（尚未在线执行）

本工具只配置既有“创作与展示规则”：每个账号创作、展示合计每日 30 次，按 Asia/Shanghai 零点恢复。不生成图片，不充值付费积分，不调用 AI、支付或云构建，不部署服务、不迁移数据库。

**执行顺序必须是：**用户获批的新 iOS／安卓二进制已加入 0149 支持并完成安装验证 → 服务完成精确 0149 迁移、体验 runtime 已安装 → 真实宿主启动和健康检查通过 → 用本工具生成审核计划 → 审核计划后执行 apply → 独立执行 verify 回读当前政策。2026-11-13 已有 iOS 36／安卓 28 构建回执，支持 0148/0149；用户反馈属于部分检查，完整真机业务验收仍须单独记录，不在这里要求重复构建。服务器命令仍由用户执行。

## 固定范围

- 唯一数据库：`ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867`。不会推断或选择其他数据库；如需独立正式库，必须另行审核目标绑定。
- 精确账本：`designerOrderLedger("0149_ai_experience_admission")`，逐项匹配完整 ID/校验和，不接受只有尾版本相同。
- 复核体验政策 schema、runtime 校验和、实际 `enforce_platform_ai_admission()` 函数及 0149 ledger。旧库、漏装 runtime 或函数变化均拒绝。
- actor 必须是实际存在、active 的 platform 管理账号，关联 profile 也必须 active。调用已有 `createPostgresPlatformGovernanceRepository(...).access()`，必须同时具备 `platform.ai.policy.edit` 和 `platform.ai.policy.publish`。普通用户和仅有编辑权的 AI 运营岗位不能执行；工具不创建账号或分配权限。
- 当前有政策：保留所有 protection、purchase 参数，只将 daily.total 改为 30、reset 改为零点 Asia/Shanghai。没有生效政策：并发 1、每分钟 6、冷却 0、购买赠送关闭；关闭状态的金额/有效期字段只是满足现有政策结构，不授予奖励。
- 发现任何现有草稿或定时发布即拒绝，不覆盖、不取消、不提前发布。已有用户计次周期沿用既有 runtime 语义，不清空当日用量、不中途重置周期、不改付费余额。

## 参数与可复制命令

需要 Node 24、项目依赖及本次匹配源码，在受保护环境中提供既有 `DATABASE_URL`。不要把数据库密码写进命令、计划文件或聊天。下面占位符必须替换成真实管理账号 UUID；操作 UUID 每次新计划生成一次并保留，不能把本地测试 actor 当成线上管理人。本目录没有预置线上 actor 或假回执。

```bash
node ops/launch-readiness-20261111/daily30-cli.ts plan --actor '<真实平台管理账号UUID>' --operation '<本次唯一UUID>' --reason '上线启用创作与展示共用每日30次' --out /var/tmp/ido-daily30-reviewed-plan.json
```

plan 事务只读。输出可审核 JSON 包括 actor/实际权限、数据库与完整 ledger 摘要、旧 revision、当前政策及摘要、拟发布政策、操作 UUID 和 planSha256。文件以 0600、仅新建写出；已有同名文件会拒绝，不覆盖之前计划。

确认计划与安装/健康证据后，执行同一文件：

```bash
node ops/launch-readiness-20261111/daily30-cli.ts apply --plan /var/tmp/ido-daily30-reviewed-plan.json
```

apply 会重新校验计划结构与摘要、数据库、真实账号和权限、旧 revision 和当前政策摘要。保存草稿、发布及回执在**同一个数据库事务**中，复用原 `save_draft` / `publish`、原请求幂等表和原审计。计划变陈旧就拒绝，重新 plan 前先核对其他管理员的修改，不强行覆盖。

首次发布成功输出 `daily30-policy-published`、`replayed:false` 和正式数据库回执。保留原计划和输出。命令响应中断时，不换 UUID、不手动清草稿；先核对日志与真实数据库，再由发布控制器决定是否用原计划/原 key 核对重放：若上次已提交，返回 `daily30-historical-receipt-replayed`、`replayed:true` 和原始回执；若未提交，事务不会留下半个草稿。同操作 UUID 更换 actor 或计划内容会拒绝。若此后又有新政策/草稿/定时发布，重放只回显历史回执，**不会重新启用 30 次或覆盖后来配置**。

两种成功输出均明确 `currentPolicyVerified:false`：发布回执只证明该操作在对应时间已提交；控制器开放入口前必须重新读取当前生效政策和 revision，核对它仍是预期配置。历史回执不能作为当前政策仍有效的证据。

2026-11-14 新增独立当前政策核验：

```bash
node ops/launch-readiness-20261111/daily30-cli.ts verify --plan /var/tmp/ido-daily30-reviewed-plan.json
```

verify 不调用 apply，不重新发布或建草稿。在同一个 REPEATABLE READ READ ONLY 数据库事务中读取原始审计回执，核对操作、actor、计划摘要、回执摘要及两项子命令键；再次校验精确0149账本/runtime，要求当前 revision、政策 version、完整政策 JSON 摘要和生效时间仍与该回执完全一致，且没有草稿或定时发布。

成功返回 `daily30-current-policy-verified`、`currentPolicyVerified:true`、`databaseWrites:0`，并含 `checkedAt`、版本、revision、planSha256、receiptSha256。未发布、后续政策变化（即使再次发布同样的30次）、新增草稿/定时发布、审计绑定不符均拒绝，返回 `currentPolicyVerified:false`。回读属于数据库诊断，不重新授予发布权限。

发布控制器必须同时要求退出码0和成功状态，绑定同一原计划/操作，并在开放前后重新执行。证明范围严格为 `read-only-database-snapshot`：它不证明之后没有发生变更，不代替停写、实际 API/Agent 或真机业务验收。

CLI 只输出一条最终 JSON，不因资源清理失败再输出相反的拒绝结果。结果与退出码的含义为：

- 返回码 0：计划创建成功、首次发布提交成功、仅历史回执重放或 verify 当前政策核验成功；须按 status 区分，只有 verify 的成功输出声明 currentPolicyVerified:true。
- 返回码 1、`daily30-refused`：参数/计划错误，或工具自己明确校验拒绝。业务拒绝按私有错误类型识别，不依赖错误文字或 code 字符串。
- 返回码 1、`daily30-outcome-unknown`：apply 开始后遇到不能证明未提交的连接、COMMIT 确认或事务资源交接异常。保留 operationId / actorId / planSha256，不能据此声称政策未发布，也不能自动换 key 重发。
- 返回码 2、附 `cleanup.status=daily30-cleanup-failed`：数据库池清理失败。已经确认的发布/历史回执状态保持；原先不确定的结果也保持不确定。暂停后续步骤并保留证据。

最终发布控制器仍须负责新包实际安装证据、真实主机绑定、备份/迁移/启动健康、上述结果分类、当前政策再核对及开放入口；本工具不是完整上线控制器。不得把任意非零退出都解释为“数据库没有改变”，或据此自动恢复数据库。

计划文件需要保持机器生成格式；手工改字、重复 JSON 字段或重新排版会拒绝。日志只输出固定错误码和非密钥计划/回执，不输出连接串或数据库错误原文。

## 验证

独立结构测试：

```bash
node node_modules/vitest/vitest.mjs run tests/unit/daily30-plan.test.ts
```

真实 PostgreSQL 测试使用独占的本地 127.0.0.1:56449、合成管理账号、真实完整 0149 迁移与现有政策/runtime；不得将测试环境变量指向任何远程或已有业务库。用例验证权限与过期岗位、旧政策参数保持、同操作并发、错误计划/旧版本/草稿/定时发布拒绝、数据库/ledger/guard/runtime 错配、发布中途失败整体回滚，以及实际 Node CLI 的计划与发布。追加实际 COMMIT 后注入回执丢失、成功后 close 失败、两者同时失败、普通错误伪造业务 code、明确拒绝、后续政策改变后的历史回执重放；均核对真实政策/请求/不可变审计状态和唯一输出。不可变审计记录保持原样，测试不禁用或删除审计守卫。

```powershell
$env:DAILY30_TOOL_TEST_DATABASE_URL='postgresql://daily30_test:synthetic_only@127.0.0.1:56449/daily30_test'
node node_modules/vitest/vitest.mjs run tests/integration/daily30-tool-postgres.test.ts --reporter=verbose
node node_modules/typescript/bin/tsc -p ops/launch-readiness-20261111/daily30-test-tsconfig.json
```

这些是本地合成数据库证据，不能当作服务器已启用 30 次或新 APP 真机已通过。遵循 [经验教训与规则](../../docs/handoff/经验教训与规则.md)，特别是 R3 服务器由用户执行、R6 不重跑历史部署、R9 不把构建/本地测试当作上线。

2026-11-14 回读增量验证：既有及新增 PostgreSQL/结构测试 33/33 通过，含真实 CLI 回读、无发布回执拒绝、政策/版本/摘要/生效时间/草稿/定时发布变化拒绝及读前读后计数不变。使用本地独立临时数据库，线上政策未改变；原 validation.json 保留历史时点，不覆盖。
