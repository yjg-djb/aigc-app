# 6.3-AI 身份展示字段解析验证

日期：2026-09-06（北京时间）。接续 AH `fed5ec3`；08:50 收尾前启动的最后一项代码修复。

收尾检查发现：已经通过签名校验的令牌若 email 为数字/对象，旧解析会调用不存在的 split；展示名称对象还可能在 String 转换中抛出 TypeError。新增 19 项实际本机签名令牌用例先复现，修复前 11 失败 / 8 通过，日志 `.tmp/verification-6.3-AI/profile-before.log` 保留。

身份展示字段现在只选择非空文本值，保持原有顺序、长度上限与可缺省语义。可选邮箱不是文本则为 null；名称继续按 display_name、full_name、name、preferred_username、有效邮箱前缀选择，全部缺少有效文本才使用既有“用户”；头像按有效 metadata / picture 文本选择或为 null。没有把对象隐式转成 `[object Object]`，也没有捕获并掩盖认证错误。签名、issuer/audience、时间、账号 ID、角色及认证强度校验均不改变。

19 项包括 7 类异常邮箱、5 类异常名称/图片、5 类 metadata 容器，以及合法优先级/长度和跳过异常高优先级可选字段。它们全部通过；现有认证拒绝负例同时在完整根运行中回归。

最终索引 `.tmp/verification-6.3-AI/results.json`：13 项检查全部 exit 0。根 Vitest 215 文件 / 1,829 项通过，常规运行跳过固定 PG 16 文件 / 208 项；移动合同 669 项、API 4 项、架构 131 模块、runtime lock 40 包、根/移动类型、mobile guardrails/config、构建和资源预算均通过。lint 0 错误、46 条既有警告。

固定独占 PG 16 套 / 208 项实际执行全部通过，0 跳过、无错误、源码指纹无漂移。报告 `.tmp/postgres-verification/a1b91110-1da6-4d4b-81bf-d36deae39b8f/report.json`。容器 `707d13f0c9c068105808601f027946c388f5f34efe466c4f619d50333770c276` 已删除且 verifiedAbsent=true；deploymentReady=false。

全部测试使用本机合成签名/响应和独占数据库，没有访问真实 IdP、修改 SDK/依赖/原生配置、开放真实服务或变更原始 CB03 WIP。此后只收尾记录并于 09:00 汇总，等待下一步。
