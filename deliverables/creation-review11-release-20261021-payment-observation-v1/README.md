# 第11轮待支付记录只读核对

数据库观测 v2 已通过，上一张截图中仅 pendingPayments=2，其他25项状态计数为0。下一步核对待支付记录是否满足第10轮已有的到期筛选条件；不据此提前允许发布。

## 直接执行

无需上传新文件。在当前服务器 ido-staging-app-01 的 Bash 终端，完整复制 `01只读核对待支付记录.txt` 执行。命令复用 `/home/ecs-user/creation-review11-database-observation-v2.py`，先校验75683字节及固定SHA，再在内存执行此次只读查询。不要在Windows PowerShell执行。

成功时 status 为 `creation-review11-payment-expiry-observed`。请返回完整输出，重点为：

- paymentCounts.pending：本次快照待支付总数。
- paymentCounts.matchesPriorExpiryFilter：满足旧到期筛选条件的数量。
- remainingPending：两者之差。

rolloutReady=false、automaticReleaseAuthorized=false 均为预期。即使 remainingPending=0，也不是渠道状态已确认或发布许可。命令不改数据库、不改服务、不取消订单或调用支付渠道，不重复构建镜像。

## 固定来源与验证

工具提交 `57c70f329221efcc7c28dc31dd2dff5ea8afc113`。SQL来源为业务提交631f201c90eafcd9560931a756e0b5f4a7f4556c中的R10 switch.py:31-38。两个期限须非空且严格早于事务当前时间减一小时，订单须cancelled/unpaid且无旧规则定义的活动查单任务；旧规则不限制渠道且不涵盖所有未知任务状态。

复用v2的身份/文件/Docker绑定、127条迁移、四张表catalog、单次RR READ ONLY事务和失败退出。原26项活动计数本次不复查；没有写屏障、备份恢复或正式切换证明。详细边界见 `../../ops/creation-review11-release-20261021/payment-expiry-notes.md`。

10项包装器测试和10项实际PostgreSQL16.15合成测试通过，后者逐项对照原R10筛选。测试均在本地、没有连接服务器；报告准确区分测试字节与随后仅字符串分行的最终格式字节。交付命令来源、摘要和Bash语法检查另见两个JSON。
