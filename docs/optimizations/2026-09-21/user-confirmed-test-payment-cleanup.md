# 用户确认的单条支付宝测试记录作废

用户明确说明“那条支付宝记录是我当时测试用的，你先清除掉”。这是对已定位的唯一历史测试付款尝试的授权，不适用于其他交易。

源码基线 `da45c291c859980a9e7299ab0cbc06caee4808af`；操作前标签 `checkpoint/test-payment-before-cleanup-20260921`。执行脚本为 `scripts/void-user-confirmed-test-payment-20260921.sql`。

## 操作语义和保护

只将目标付款尝试的本地 pending 改为 failed，原因码 `USER_CONFIRMED_TEST_VOID`，明确记录 `providerOutcome=not_asserted`。不声称支付宝返回失败，不发渠道请求，不删除付款、查单、渠道事件，也不改订单和库存。订单取消和渠道收款是独立状态；此操作是用户确认测试数据后的人工作废，不是普通订单超时取消的通用处理方式。

按原支付 UUID 的 MD5 摘要、创建时间、更新时间、渠道及到期时间匹配；锁定付款、订单、查单记录，验证已取消/未支付、查单死信 8 次、无渠道事件或退款。任何不匹配直接回滚。重复执行会拒绝。必须通过原验真预检的运行时/数据库容器绑定后才能运行；不修改原预检或放宽空闲门禁。

metadata 的 `user_test_void_20260921_v1` 保存全部被修改字段的 before 值、原 metadata 摘要、操作时间和用户确认原因；原 metadata 其余内容保持完整。这份原值与作废在同一事务持久化，Git 本身不能恢复数据库。

## 验证与恢复

隔离 PostgreSQL 16、合成最小表结构验证 11 项通过：目标作废、拒绝重复执行、完整恢复，以及支付成功、订单已付款、查单运行中、存在渠道事件、存在退款、更新时间变化、metadata 缺失、目标不存在八种拒绝情形。此验证覆盖 SQL 和审计恢复，不替代线上完整业务验收。

恢复必须先核对目标行仍为本操作产生的 failed / USER_CONFIRMED_TEST_VOID，completed_at 和 updated_at 均等于审计 recordedAt；去除审计键后的 metadata 摘要须等于 beforeMetadataMd5，订单仍取消且未付款，查单和渠道事件未变化。若有后续可信渠道事件或其他改动，停止并单独处理，不能覆盖资金事实。

持有相同付款、订单、查单行锁后，从审计 before 恢复 status、failure_code、completed_at、updated_at，移除本操作添加的单个 metadata 键。先在回滚事务核验完整前后状态，再决定是否提交。连接中断或提交结果不明时先只读查询审计，禁止盲目重跑。

## 线上结果

已通过验真的原预检定位运行中数据库，执行已提交的精确事务，返回 `user-confirmed-test-cleanup-committed`：本地状态 failed，原因 USER_CONFIRMED_TEST_VOID，auditSaved=true，pendingPayments=0，订单仍 cancelled / unpaid；providerCalls=0。

随后独立重新运行原固定只读预检成功：`read-only-inspection-complete`，businessIdle=true，admissionOpen=true，selected=before，newReviewPresent=false，maintenanceAuthorized=false，leaseAcquired=false，serviceSwitches=0，moderationPosts=0。原历史支付阻塞已消除，但这不代表新 review 已生成或服务已经切换。runtimeRevision=1805，progressRevision=214。

未构建安装包，未变更移动 SDK，未重启服务。后续主线仍需按既定维护流程生成新 review 并完成迁移/会话策略切换；当前提交只记录这次测试数据处理和只读预检结果。
