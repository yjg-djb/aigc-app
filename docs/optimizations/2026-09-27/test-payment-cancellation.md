# 用户确认的唯一待支付测试记录

**2026-09-27 已执行成功。** 用户回传终端截图 `codex-clipboard-a59a1e8b-537f-46a9-82d9-f1b1089e70ce.png` 确认 `user-confirmed-test-payment-voided`、`auditSaved=true`、`remainingPending=0`，关联订单为 `cancelled/unpaid`。订单原本已取消；本次审计作废的是残留测试支付，`orderWrites=0`、`inventoryWrites=0`、`providerCalls=0`。随后原切换成功，返回 `creation-display-live`。不再重复取消或切换。详见 [上线证据](creation-display-live-acceptance.md)。以下保留准备、验证和交付过程。

用户返回的只读诊断确认：`pendingPayments=1`；jobs、agent、text、personal、queries、refunds、refundCommands 均为 0。失败位置为 `Database.verify_idle` 的非空闲断言，数据库绑定和账本检查此前已通过。用户随后明确授权：“这笔待支付是我测试的，不是规则设定超过30分钟未支付就自动取消吗？给我取消了”。本次不再要求重复授权。

30 分钟规则处理未付款订单的关闭和库存释放；它不能把未取得渠道结论的支付记录自动认定为失败。该分离逻辑已有 2026-09-21 上线验收记录。执行前不能仅凭数量推断订单状态；本次服务器回执已验证关联订单确实已关闭且未付款，但不证明具体取消发生时刻。

## 已准备的操作

`ops/creation-display-repair/cancel-test-payment.py` 从已上传的固定 SHA 切换脚本及已安装的固定维护工具组合现有运行时、数据库身份与租约校验。只接纳当前唯一待支付记录，要求订单已关闭、未付款且已到期，无支付异常、无渠道事件、无退款，查单任务仅允许无租约的死信。订单未关闭时明确拒绝，保留数据用于排查自动取消规则；本工具不绕过正常订单/库存生命周期。

只读快照固定目标摘要及支付、订单、查单内容指纹。在一次写事务中锁定并重新比对；记录变化直接回滚。仅将该付款尝试本地状态改为 `failed / USER_CONFIRMED_TEST_VOID`，审计明确 `providerOutcome=not_asserted`。不声称渠道返回失败，不调用渠道，不删除支付/查单/订单，不改库存，不修改发布空闲检查。

操作审计键为 `user_test_void_20260927_v1`，保存被修改字段的原值及原 metadata 摘要。宿主机另保存独立 `creation-display-test-void-20260927-v1` intent/complete 记录。每次只允许一次写事务派发；重复或结果不明时先检查审计，不盲目重试。

## 验证与回退

修改前检查点 `checkpoint/test-payment-cancel-before-20260927-b6e33e828`。隔离的 PostgreSQL 16 容器使用 tmpfs、禁用网络和端口暴露，执行 7 项测试通过，其中并发变化测试包含 10 个拒绝场景；验证成功作废、完整原值恢复、重复拒绝、目标不唯一、订单未关闭、摘要输入无效，以及付款/退款/渠道事件/查单租约/时间和 metadata 变化拒绝。测试容器已停止并自动清理。测试为合成数据，不是线上执行证据。

回退必须核对目标仍是本操作产生的失败状态，审计 recordedAt 等于 completed_at/updated_at，除审计键外 metadata 的摘要与原值匹配，关联订单、查单和渠道事件没有后续变化。经审查后持锁从审计 before 恢复四个字段并去除本次审计键。若存在后续可信支付事实，停止人工回退，不能覆盖。Git 只能恢复工具源码，不能恢复数据库。

取消成功且剩余待支付为 0 后，继续执行原脚本 `check` 和原范围摘要的 `apply`。新目录已暂存，不再次 `stage`，不重建镜像。服务端成功仍需后续 App 流程验收。

执行方式：2026-09-27 再试已固定主机的 SSH（BatchMode、StrictHostKeyChecking、8 秒连接限制）仍超时。最终由用户通过阿里云终端执行交付命令并回传成功输出。

## 固定交付

- 工具源码：`7997084b47865c87541a95e2974a7761dca04dd0`。
- 单文件：`.tmp/test-payment-cancel-7997084b4786/cancel-test-payment-20260927.py`，10988 字节，直接由固定 Git 对象导出。
- SHA-256：`bd29a790b1e447bcfaba05bb0980203d35b50ce899e37ee73c2f7ee8bf8faf1b`。
- [取消后继续切换命令](creation-display-cancel-and-switch.txt)：先校验新取消文件和原切换脚本，取消成功后才接续原 `check/apply`。任一步失败立即退出，不重复 `stage`。
- 原业务源码、镜像、切换范围摘要均保持不变，未构建新的手机包或服务器镜像。

取消成功标记 `user-confirmed-test-payment-voided`，回执包含 `auditSaved=true`、订单 `cancelled/unpaid`、`remainingPending=0`；仍不能声称渠道报告了失败。之后 `creation-display-live` 表示修复服务上线。命令已通过 `bash -n`，工具通过 Ruff；线上成功回执已于本日收到。
