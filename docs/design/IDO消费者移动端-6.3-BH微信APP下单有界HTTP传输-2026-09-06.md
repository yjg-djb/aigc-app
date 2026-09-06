# 6.3-BH 微信APP下单有界HTTP传输

2026-09-06，北京时间。接续BG `6e3f7258`，用户手动指示“继续”。本阶段完成后交付并停止，自动化保持删除。

## 实现

新增候选 `createWechatpayAppOrderHttpTransport`，通过显式注入可信服务端fetch实现连接BG下单操作。固定POST `https://api.mch.weixin.qq.com/v3/pay/transactions/app`，无调用方origin、路径或备用域名选项，不读环境配置、不注册主gateway。本阶段所有测试都注入本地合成响应，没有调用真实微信渠道。

在调用fetch前捕获原body和Authorization，仅转发三个批准的请求头。校验固定方法/路径、请求SHA256、UTF-8往返一致、请求体不超过64 KiB、Authorization无换行、签名准备时间不超过30秒及剩余支付时间至少65秒。拒绝无效命令或预先取消，明确返回尚未发送。

fetch指定redirect=error、credentials=omit、cache=no-store；收到响应后再次拒绝重定向标记或与固定URL不一致的最终地址。无POST循环重试或自动切换域名。真实启用时必须使用可信服务端fetch，TLS与连接校验由该运行时负责；不能用任意自定义fetch宣称获得网络层真实性。

## 时间、内存和取消

超时配置仅接纳10–5000整数毫秒，为本地候选策略。整个请求从发送到响应体读取共用一次计时器与performance.now单调截止时间，响应头或每个流块到来都不重置预算。上限5秒与发送前65秒剩余窗口配合，但不代表拥有远端时钟或网络交付保证。

流式读取保留原始字节供BG验签，不先解析JSON。检查Content-Length语法与上限，同时按实际读取累计限制1 MiB及4096个块（包括空块），拒绝无body/空body。每个块单独复制，跨运行环境的Uint8Array使用Node内置类型检查。响应仅保留验签所需的五个微信headers，不带出Cookie或其他内部元数据。

请求期间超时或调用方取消都会终止本地等待、发出abort并尝试取消响应流。使用Promise竞争保证忽略abort的fetch、卡住的reader或永不完成的cancel不会拖延调用结果。迟到响应会被拒绝并尝试取消，不生成预支付回执；所有异步失败都有接收方。清理流的失败仅作最佳努力，不覆盖主要错误，成功/失败都清理计时器和调用方监听。

调用fetch之后的传输异常、读取异常、超时、取消及边界失败统一映射为脱敏的 `WECHATPAY_APP_ORDER_OUTCOME_UNKNOWN`，retryable=true用于保留未知支付尝试，不授权重发POST。非200报文作为原始证据交给BG统一处理，不将OUT_TRADE_NO_USED等响应直接判定为付款失败。

## 协议与范围

固定地址、POST方法和请求类型已核对[微信APP下单官方文档](https://pay.wechatpay.cn/doc/v3/merchant/4013070347)。上述时间、体积、流块和字符限制是本地策略，不是微信官方验收结论。

传输输出仍为未验签的原始响应，须与BG组合使用；签名真实性由BG验证。BG指出的“响应不回显订单号”限制仍存在，关联依赖可信直接传输。没有新增持久去重、预支付回执存储、主动查单或未知结果恢复；跨handle/进程不提供唯一发送保证。

## 验证

首轮33项定向测试有5项成功路径失败，定位为不同运行环境字节数组的instanceof误拒绝；改为Node内置isUint8Array后33项全部通过。随后补充读取异常脱敏、响应头筛选与成功后监听清理，合计36项，纳入最终完整检查。没有通过替换成功响应或关闭边界检查绕过失败。

首次根类型检查发现fetch多重声明与测试模拟函数不兼容；已收窄为实际使用的字符串URL和RequestInit接口，未用强制类型转换。保留 `root-types-initial-failed.log` 和 `results-initial.json`，最终根类型、改动文件lint及36项定向测试重新通过。

最终13项检查全部通过：根233个文件/2459项、移动669项、API4项、架构149个模块、运行时锁40个包；类型、guardrails、配置、构建及两个预算通过。lint为0错误/46项既有警告，日志位于 `.tmp/verification-6.3-BH/`。

固定16套PG共313项全部通过，无失败或跳过；报告 `.tmp/postgres-verification/91a93764-6c46-44f5-be5a-fef7051e7eac/report.json`。容器 `d0ea49fe3753f4d4a22ea68af754481bb49834bdfa52aab8d9d5d648df389024` 已移除且确认不存在，deploymentReady=false。PG期间冻结源码，提交后审计 `.tmp/verification-6.3-BH/audit.json` 核对最终指纹、原始50WIP、固定引用和60个开发阶段。

## 停止点

本阶段只新增候选传输和本地合同证据。真实支付网关、真实AI等能力、原生SDK、Internal Release和环境准入保持关闭；未安装依赖、修改原生配置或迁移。原始50WIP及固定引用保持不变。后续仍需持久回执、原引用主动查单/未知恢复、APP调起支付签名及真实账号/真机验收。
