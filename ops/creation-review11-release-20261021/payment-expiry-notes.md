# 第11轮：待支付到期条件只读核对

数据库观测 v2 的用户回执中，2026-10-21T07:34:37.125020Z 的 26 项状态计数仅 `pendingPayments=2`，其余为零；身份、127 条迁移记录及推荐/观看历史四张表 catalog 匹配。这是当时的只读快照，不是写入停止或发布许可。

## 来源与范围

`payment-expiry-observation.py` 复用服务器已上传的 v2 文件，执行前要求普通单链接文件、75683 字节及 SHA-256 `09e65ccf5da0494da6fd800d0734ffefda665594ce2ccb4827eabd8c1739062c`。在内存复制 EXPECTED，仅替换 activitySql、activityKeys、activitySqlSha256；原上传文件不改写。

保留 v2 的主机、supervisor 账户、state 文件、manifest/template、Docker 限定字段、数据库绑定、127 项账本、四表 catalog、前后文件身份验证及单次 REPEATABLE READ READ ONLY 事务。SQL 由原 Docker.query 的精确字节检查约束；调用原 main，失败仍非零退出，不自动重试。

新增 SELECT 固定为 payment-expiry.sql（656 字节，SHA-256 `eafc25a7b096a4d3f753f97b6237f09e3f80d471aa7789f933836206ddeaba5b`）。条件来自业务提交 `631f201c90eafcd9560931a756e0b5f4a7f4556c` 的 `ops/creation-review10-release-20261020/switch.py:31-38`：pending payment 关联 cancelled/unpaid order，渠道到期时间和订单期限均非空且严格早于事务时间减一小时，并且没有 scheduled/leased/retry_wait/processing/running 查单任务。只增加 public schema 限定和等价的 current_timestamp 写法。

## 输出与解释

- `paymentCounts.pending`：本次快照的全部 pending 数量，不假定仍等于上一张截图中的 2。
- `paymentCounts.matchesPriorExpiryFilter`：满足上述旧筛选条件的数量；大于 pending 时拒绝。
- `remainingPending`：两者之差。
- `baseActivityCountsRechecked=false`：这次没有重查原来的 26 项活动计数。
- `providerStatusVerified=false`、`automaticReleaseAuthorized=false`、`rolloutReady=false`：没有渠道状态或发布许可结论。

旧筛选不限制支付渠道，也没有涵盖未知/NULL 查单状态的全面门禁，不能静默强化或把匹配数称为“已确认不可支付”。订单取消不等于支付证据应删除；本命令不取消订单、不变更支付、不触发查单/过期处理、不调用业务 API、不输出明细或凭据。即使 remainingPending=0，也不允许直接切换服务。

回执的 sourcePinsSha256 仍属于原 v2 的数据库账本/catalog 来源；新增 sourcePinsScope 与 paymentRuleSource 明确新 SQL 的独立来源，activitySqlSha256 绑定本次查询。该观测不替代 writer 屏障、完整业务 catalog/数据兼容、备份恢复、维护交接或正式预检。

## 本地验证

真实封装 v2 定义上的 10 项离线包装器测试通过：仅三项输入变动、旧输入不变、单次查询/绑定检查保留、SQL 闸门同步、计数类型与子集约束、失败退出及文件校验。另在固定缓存 PostgreSQL 16.15 上 10 项合成测试通过，所有计数断言同时对照固定提交中的原 R10 SQL，覆盖严格一小时、空期限、状态和查单任务边界以及只读拒写。精确时间边界夹具在本地合成事务插入后查询并回滚，其余计数使用 RR READ ONLY；没有连接服务器或支付渠道。两份 local-payment-expiry-*-validation.json 保存准确范围和摘要。
