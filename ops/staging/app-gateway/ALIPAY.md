# 支付宝服务端部署配置

这是显式启用支付宝的附加配置。标准 `compose.staging.yml` 不挂载密钥，也不自动打开支付。此目录的 JSON 使用合成商户号且回调为 null，不能直接用于启用服务。

## 部署前核对

- 目标为 APP 权威数据库及 OIDC 身份服务；不能使用创作 Agent 的数据库。先核对当前网关、外部网络、反向代理路径、发布版本及 schema，不直接照抄历史 staging 地址。
- 核对目标 AppID 的当前公钥登记、企业 PID 绑定和 APP支付权限。本机公私钥匹配只能证明文件配对，不能证明平台绑定。
- 确认服务端 HTTPS 通知 URL 对应下面的原始表单路由。不能把网页授权回调或平台消息网关当作支付通知地址。
- 准备签名私钥、应用公钥和支付宝公钥。均在代码仓库、镜像、发布归档外保存，并授予容器运行用户读取权限；不放进环境变量正文或 APP 配置。

## 装配方式

1. 在服务器外部专用目录准备上述三份材料及 `merchant.json`。按 `alipay-merchant.example.json` 的七个字段填入已核对的公开标识、通知 URL 和容器内路径。通知 URL 必须是完整 HTTPS 地址，不能含查询串或片段，末尾为 `/api/payments/provider-events/alipay`。支持原工具导出的完整 Base64 DER 私钥/公钥及 PEM。
2. 以通过验证的发布源码构建新镜像，保留原镜像和数据库备份。这个部署目录的基础 Compose 仍固定历史 schema；附加配置要求通过 `APP_SCHEMA_VERSION` 显式使用本次发布记录的 schema，不能把旧值当作已核对结果。
3. 在明确目标服务后同时使用 `compose.staging.yml` 和 `compose.alipay.yml`，设置 `ALIPAY_SERVER_MATERIAL_DIRECTORY` 指向第 1 步目录，设置准确的 `APP_RELEASE_SHA`、`APP_GATEWAY_IMAGE`、`APP_SCHEMA_VERSION`、已核对的网络及环境文件。附加配置只读挂载材料目录；源目录不存在时直接失败，不自动创建。
4. 进程读取 `ALIPAY_SERVER_CONFIG_PATH` 才会启用支付宝；未设置保持关闭，设置为空、密钥不配对、通知无效、无数据库/OIDC 或存在另一套 Stripe 退款配置均拒绝启动。现有网关可能使用其他部署入口，应把相同显式路径/只读挂载迁入其实际配置，不能直接覆盖当前正在运行的服务。

没有新增依赖、迁移文件或主 APP SDK 配置。服务端使用已有 Node fetch、标准 TLS 和固定支付宝正式网关，单次请求限时 5 秒。配置不会自动验证平台公钥来源或发起试付。

## 接口与健康检查

| 用途 | 接口 | 身份/结果 |
| --- | --- | --- |
| 创建支付意图 | POST `/api/orders/:orderId/payment-intents` | 本人订单 + 原幂等键；金额来自数据库 |
| 读取 SDK 参数 | GET `/api/orders/:orderId/payment-intents/by-idempotency/:key/alipay-app-action` | 本人认证；仅签名参数，不代表付款成功 |
| 付款后查询 | POST `/api/orders/:orderId/payment/refresh` | 本人订单；以服务端权威结果为准 |
| 支付通知 | POST `/api/payments/provider-events/alipay` | 保留原始表单；验签、商户及金额验证并持久化后返回纯文本 `success` |
| 准备退款 | POST `/api/admin/after-sales/:id/alipay-refund` | 管理员双重验证、数据库当前权限、已批准售后及原收款证据；空 JSON + 幂等键 |
| 查询/复核退款 | GET `/api/admin/alipay-refunds/:id`；POST 同路径 `/recheck` | 管理员双重验证；复核需要说明和幂等键 |

通用旧版售后 `prepare_refund/retry_refund` 路径仍关闭，不转交给 Stripe。使用以上支付宝专用退款接口。APP 的支付组件继续走现有适配器与原生准入流程。

先在容器回环地址核对 `/api/health` 的 `paymentConfigured`、`refundConfigured` 以及 `alipay.contract=alipay-server-v1`；`/api/health/ready` 还要求支付宝后台任务已成功完成一轮且未过期。后台不可用时拒绝新支付意图与退款任务，仍允许读取、查单与验签通知。再验证外部 HTTPS 路由、匿名越权拒绝和无签名通知被拒绝。这些检查均不证明已完成真实付款。

最终使用明确的测试订单完成手机调用、通知/主动查单、后台金额核对和原路退款；未验收前不将主 APP SDK 登记改为 approved。

## 停机与回退

服务停止时，先中止/等待当前后台请求，再等待尚未完成的接口数据库操作，最后才由宿主关闭 PostgreSQL；后续启动继续原任务，不重新发送不确定的退款请求。

尚未产生真实支付时，可撤除附加配置、移除 `ALIPAY_SERVER_CONFIG_PATH` 并恢复保留的旧镜像；不删除商户材料、数据库、支付任务或原记录。如果已经有在途支付/退款，先保留能处理该商户通知和任务的服务版本进行核对，不能直接换回完全不支持支付宝的版本。
