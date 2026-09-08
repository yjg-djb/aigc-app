# D：双渠道支付退款统一候选交付

2026-09-08。分支 `codex/parallel-d-20260908`，工作区 `c255/app-ui-opt`，基线 `7a21b06e24d26fb61262aaaec666c3410d1ad8fa`。两项有界开发已完成；仅本地候选验证，不开放真实交易。

## 提交顺序

1. `8347c692d5f341f6e14e2673b0a816eb83afedea`：统一装配、支付/参数/退款路由和原单预约仓储，10项隔离PG/回环HTTP合同。
2. `a8f96d9e5de6a6584b559ca97c5204e67d3d3323`：公平调度、start/stop/abort生命周期、原商户查单领取及重启恢复；修正第一提交的 `app.user_id` 为现有 `app.account_id`，移除反向类型依赖，增加同事务绑定断言。**两个代码提交必须顺序集成，不能只部署第一提交。**
3. 本文交付记录提交，随后总控审查集成。

## 文件清单

- `server/orchestration/physical-commerce-candidate.ts`
- `server/orchestration/physical-commerce-candidate-scheduler.ts`
- `server/api/routes/physical-commerce-candidate-routes.ts`
- `server/storage/postgres/physical-commerce-candidate-payment-repository.ts`
- `server/storage/postgres/physical-commerce-candidate-query-repository.ts`
- `server/storage/postgres/physical-commerce-candidate-repository.ts`
- `tests/fixtures/physical-commerce-candidate.ts`
- `tests/integration/physical-commerce-candidate-postgres.test.ts`
- `tests/unit/physical-commerce-candidate-scheduler.test.ts`
- 本文。

未修改公共 payment-service/payment-query-scheduler、主bootstrap/worker/API总表、数据库主迁移、依赖/lock/config、mobile/native 或其他线代码。已有50项WIP在启动、各阶段提交前后按路径/未暂存状态/字节数/SHA256核对保持一致，未进入提交。依赖通过本工作区node_modules junction只读复用本机已安装锁定版本；未安装升级、复制环境文件或凭据。

## 行为与接口

`createPhysicalCommerceCandidate(repositories, options, maintenance?)` 只有 `enabled === true` 才装配，否则返回null；不读环境、不启动定时器。每渠道共用一份显式商户/签名/HTTP范围；微信收款notifyUrl与refundNotifyUrl独立。必须提供 `reserveOriginalIntent` 和 `claimOriginalQueryJob`，缺失失败关闭。专属PG工厂和完整装配范例在上述仓储文件与测试fixture中。

统一routes只注册一次，替代两套候选payment router直接串接。支付创建按明确provider选择服务，查单从数据库原支付取provider/reference/amount/currency；参数与恢复按账号、订单和原幂等键分派。SDK返回不写付款事实，收款仅来自原验签通知或签名查单。未知渠道、错渠道参数读取拒绝，无fallback。两套付款通知维持明确独立路径；支付宝仅持久处理后返回plain `success`。微信退款通知沿用其独立入口和验签服务。

新增候选路径（待总控决定主路由/契约登记，当前未接主环境）：

- `GET /api/orders/:id/payment-intents/by-idempotency/:key/app-action`：按原意图渠道读取；现有wechatpay-app-action/alipay-app-action保留且校验原渠道。
- `POST /api/admin/after-sales/:id/physical-refund`：服务端查原收款后进入原渠道授权。
- `GET /api/admin/physical-refunds/:id`、`POST /api/admin/physical-refunds/:id/recheck`：服务端查原退款渠道；现有分渠道管理路径保留，错渠道仍拒绝。

退款路由读取先验证AAL2管理员与当前数据库active角色，选择只作路由提示；最终渠道仓储再次在事务中校验原收款、商户、金额、原键与权限，无跨渠道试读。主API契约未改，不包含新的通用退款列表；既有分渠道列表继续可用。

公共预约原先允许同订单不同provider/key各建一笔，已由真实双渠道HTTP/PG合同暴露。专属预约按原user/key advisory→owned order FOR UPDATE顺序加锁，先设置 `app.account_id`，所有历史payment只允许同一原provider/key，然后通过同一个executor复用原reserveIntent，无独立嵌套事务。两个空白订单请求同时选择不同渠道仅一笔201、另一笔409；已付款同原key重放200并读到paid。

首轮**只支持原意图恢复，不支持权威终止后的新意图或渠道切换**。pending/未知结果的新key返回 `PHYSICAL_COMMERCE_ORIGINAL_INTENT_REQUIRED`；本地failed历史尝试的新key返回 `PHYSICAL_COMMERCE_NEW_INTENT_POLICY_REQUIRED`，原key失败仍由既有 `PAYMENT_INTENT_TERMINAL` 拒绝，不假装支持业务重试。已读移动 `paymentConfirmationController`：已有reference时start被阻止，retryUnconfirmed沿原reference，重启/前台恢复为原键读取。后续新意图政策需要单独证明原渠道终止、审查状态迁移；本批不推断local failed等于资金绝不可能到账。

调度工厂 `createPhysicalCommerceCandidateScheduler(candidate, { workerId, leaseSeconds?, pollMs? })` 默认仅构造。`runOnce()`每轮并发最多四条（两渠道收款/两渠道退款），逐条显式结果，异常不吞成成功也不外泄诊断；每条最多领取一个业务任务，清理过期/终结支付任务每类最多50项。收款领取精确绑定原merchant/app/seller与paymentId编码引用，其他商户/畸形引用不碰。`start(signal?)` 返回持续运行完成Promise，调用方保存此Promise并在退出时await `stop()`或`abort()`；预取消、并发start/runOnce拒绝。stop中止退款传输并等待已发出的有上限支付HTTP/数据库工作退出，未退出前保持busy；不丢弃活跃Promise来假装已停。支付HTTP沿现有最多5秒超时，数据库等待仍由部署数据库策略管理，stop不保证绕过不可响应的数据库立即返回。跨进程重启依赖原持久租约/派发标记，不依赖内存缓存。

## 验证

最终代码 `a8f96d9`：Node 24.19.0，TypeScript 6.0.3，Vitest 4.1.10，已有lock依赖。2026-09-08 10:49:56北京时间，6个专项文件 **91项通过，0失败/跳过**：13项新隔离PG/真实回环HTTP、4项新调度单元合同、74项既有直接相关双渠道付款/退款候选单元。非根全量回归。

新PG合同覆盖：同一HTTP入口两provider；错渠道/错账号/未知provider；不同key/provider竞争；原key重放已付款；通知原字节验签与重复通知一次outbox；未知微信发送重建后不再POST；统一退款与管理员撤权；同渠道其他商户任务不领取；单渠道claim异常不饿死其他工作；过期原租约重建后恢复；两渠道未知退款发送后仅原单query、库存各恢复一次、两笔结算分录各一次；`app.account_id`在owned row前设置且恰一个transaction executor。合成退款库存断言首轮误用了refund_only，修正fixture为实际允许退库存的cancel_refund，未更改业务库存政策。

严格专项tsc通过；上述9个代码/测试文件lint 0错误0警告；架构门禁检查244个服务端模块通过。第一轮架构检查发现跨层type import，已以routes局部接口及context PaymentRepository类型修正，没有放宽门禁。

结果文件（本地证据，未提交）：`C:/Users/pp/.codex/worktrees/c255/app-ui-opt/.tmp/physical-commerce-d-verification.json`，SHA256 `058a0143a4c2cd1c4aeea1afcf5f9c36724e5420d55ad34c59ac8fa2f96ba8c5`。

PG资源：`ido-parallel-d-c255-pg`，ID `a1ffc38c40d7470970a8c077ae968189cc34b24bc3b3253358841a80c54bdf1d`，现有postgres:16-alpine，本任务唯一库physical_d，`127.0.0.1:56439`；验证后核对ID/label/端口并仅移除该容器及其匿名卷。HTTP服务器只监听127.0.0.1随机端口，测试后关闭。无真实商户/真实AI/真实支付退款出网。

## 未验与集成下一步

主bootstrap/worker/API manifest与通用移动adapter未接入，新候选仍默认关闭；总控合并后统一执行根PG登记与全量回归。PG使用专属合成实例owner账号，本批同事务account设置有显式断言，但**不是部署受限角色/RLS验收**。真实商户合同与密钥、官方SDK准入、iOS/Android签名Release与回跳真机、真实收款退款、实际候选环境开关/退出信号、数据库部署超时仍待单独验收。未升级native、不索要私钥、不动旧staging、无商店/备案操作。`deploymentReady=false`。
