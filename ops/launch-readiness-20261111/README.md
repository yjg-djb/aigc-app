# 每日 30 次：审核计划与原子发布工具（尚未在线执行）

本工具只配置既有“创作与展示规则”：每个账号创作、展示合计每日 30 次，按 Asia/Shanghai 零点恢复。不生成图片，不充值付费积分，不调用 AI、支付或云构建，不部署服务、不迁移数据库。

**执行顺序必须是：**用户获批的新 iOS／安卓二进制已加入 0149 支持并完成安装验证 → 服务完成精确 0149 迁移、体验 runtime 已安装 → 真实宿主启动和健康检查通过 → 用本工具生成审核计划 → 审核计划后执行 apply。当前已交付的 iOS 35／安卓 27 不是本次 0149 安装验证证据；本目录不声称用户已经安装新兼容包。服务器命令仍由用户执行。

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

成功输出 `daily30-policy-published`、`replayed:false` 和正式数据库回执。保留原计划和输出。命令响应中断时，不换 UUID、不手动清草稿，重试原 apply：若上次已提交，返回 `replayed:true` 和原始回执；若未提交，事务不会留下半个草稿。同操作 UUID 更换 actor 或计划内容会拒绝。若此后又有新政策/草稿/定时发布，重放只回显历史回执，**不会重新启用 30 次或覆盖后来配置**。因此历史回执不代表当前仍为该政策。

计划文件需要保持机器生成格式；手工改字、重复 JSON 字段或重新排版会拒绝。日志只输出固定错误码和非密钥计划/回执，不输出连接串或数据库错误原文。

## 验证

独立结构测试：

```bash
node node_modules/vitest/vitest.mjs run tests/unit/daily30-plan.test.ts
```

真实 PostgreSQL 测试使用独占的本地 127.0.0.1:56449、合成管理账号、真实完整 0149 迁移与现有政策/runtime；不得将测试环境变量指向任何远程或已有业务库。用例验证权限与过期岗位、旧政策参数保持、同操作并发、错误计划/旧版本/草稿/定时发布拒绝、数据库/ledger/guard/runtime 错配、发布中途失败整体回滚，以及实际 Node CLI 的计划与发布。不可变审计记录保持原样，测试不禁用或删除审计守卫。

```powershell
$env:DAILY30_TOOL_TEST_DATABASE_URL='postgresql://daily30_test:synthetic_only@127.0.0.1:56449/daily30_test'
node node_modules/vitest/vitest.mjs run tests/integration/daily30-tool-postgres.test.ts --reporter=verbose
```

这些是本地合成数据库证据，不能当作服务器已启用 30 次或新 APP 真机已通过。遵循 [经验教训与规则](../../docs/handoff/经验教训与规则.md)，特别是 R3 服务器由用户执行、R6 不重跑历史部署、R9 不把构建/本地测试当作上线。
