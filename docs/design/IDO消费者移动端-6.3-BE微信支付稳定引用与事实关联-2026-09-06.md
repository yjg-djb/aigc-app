# 6.3-BE 微信支付稳定引用与事实关联

2026-09-06，北京时间。接续BD `3defb63f`，按用户“继续”及持续推进至17:30的授权执行。

## 引用策略

候选策略 `wechatpay-local-payment-v1` 以每次本地支付意图的payment UUID为基础，去掉连字符得到32位小写十六进制out_trade_no。相同支付意图恢复时引用不变；同一业务订单的不同支付尝试具有不同商户订单号。

持久providerPaymentId使用 `商户号:out_trade_no`，避免不同商户作用域碰撞。生成与解析入口严格要求规范UUID版本/variant和商户号，不接受空白、隐式转换、另一商户前缀、非规范大小写或其他引用格式。返回冻结的merchantId、localPaymentId、outTradeNo和providerPaymentId。

prepay_id是调起支付的预支付会话，放在后续客户端调起参数中；transaction_id是微信交易证据，不能覆盖已经绑定的持久引用。现有支付仓库按(provider,providerPaymentId)关联，候选策略利用已有字段而不新增迁移。主gateway仍unconfigured，当前没有真实意图使用该策略。

2026-09-06核对[官方APP下单](https://pay.wechatpay.cn/doc/v3/merchant/4013070347)、[商户订单号查单](https://pay.wechatpay.cn/doc/v3/merchant/4013070356)及[退款申请](https://pay.wechatpay.cn/doc/v3/merchant/4013071036)：下单接受商户订单号并返回prepay_id，查单可使用out_trade_no，普通退款可在transaction_id与out_trade_no之间选择一种。由此设计的32位UUID映射和商户前缀属于本地关联策略，并非微信返回的官方流水格式。

当前退款gateway仅实现Stripe，直接将其providerPaymentId用作Stripe payment_intent，不能接收本阶段微信引用。后续微信退款适配器必须核对商户并解析out_trade_no，独立实现认证及结果处理，不能转交Stripe或默认已支持国内原路退款。

## 原始通知到支付事实

新增候选 `createWechatpayPaymentFactVerifier.verifyWebhook`，入口始终调用BC/BD真实验签和AES-GCM认证解密。只有认证成功且out_trade_no符合本地UUID策略，才映射为既有VerifiedPaymentFact。通知事件ID也带商户作用域，防止跨商户去重碰撞。

事实金额保留通知amount.total，不用payer_total或本地期望金额替换。元数据仅包含引用策略、商户/AppID、本地支付ID、商户订单号、真实transaction_id、原通知ID/创建时间、实付额和验签公钥ID；保留原始加密报文摘要，事实及元数据均冻结。

映射层不宣称订单已支付；既有repository在事务中查找真实绑定，决定重放、未知关联、金额异常、重复成功及实际状态推进。未经绑定的认证通知进入orphaned证据，不自动创建本地支付。生产bootstrap/API/gateway不接入此候选，真实能力继续关闭。

## 验证

新增23项根测试：引用往返与原意图恢复、尝试和商户隔离、UUID/商户/格式负例、实际合成签名解密后事实规范化、金额保留、跨商户事件ID、签名/商户/外部订单策略拒绝及运行时类型边界。

固定支付PG套件由13项增加到18项，新增5项真实合成通知→既有支付仓库合同：成功及重放不增订单版本、原键读取保留引用；金额9999对本地10000记录异常且不付款履约；未知引用保留orphaned且不创造支付；外商户认证拒绝且数据库无事件；同一订单两个真实不同交易的成功只履约一次并记录duplicate_succeeded。两个尝试使用不同transaction_id，未用同一平台交易伪装两笔收款。

PG固定16套总数308→313，清单与runner测试计数同步更新。最终13项检查全部通过：根230个文件/2324项、移动669项、API4项、架构146个模块、运行时锁40个包；类型、guardrails、配置、构建和两个预算通过。lint为0错误/46项既有警告。日志位于 `.tmp/verification-6.3-BE/`。

固定16套PG共313项全部通过，无失败或跳过。报告 `.tmp/postgres-verification/9def265a-8f02-4ea5-a44a-f1cd1c7889e0/report.json`；容器 `18f721ced7dc24a3c2d6b9f51372d5fa46a6ce323b9b473e46158d3f143c1d4f` 已移除并确认不存在。PG运行期间冻结源码，提交后审计核对最终指纹、原始WIP及固定引用。deploymentReady=false。

## 未完成与后续

下单命令/请求签名、主动查单响应认证、未知下单结果恢复、完整生产gateway装配、回调接收持久化与应答、微信退款、SDK及真实商户/真机验收仍待推进。候选事实映射只适用于本App新引用策略；不静默迁移历史其他格式引用。原始50WIP、固定分支、0093主迁移及0094/0095候选迁移不变。
