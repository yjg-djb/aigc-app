# 普通 API 与设计订单接口的显式组合

本轮将订单 runtime 接入既有 `startAgentAppApiCompanion` / bootstrap：同一个 HTTP 端口可访问普通账户、订单读取和设计订单意向/提交接口。原独立订单 host 保留；Agent 生成/试穿 worker host 的 0138 配置阻断也保留，没有启动该 worker 或设计副本自动作业。

## 配置边界

必须同时提供完整共享 `designer-orders-0138` profile 和新增 `CANDIDATE_DESIGNER_ORDER_API_ENABLED=local-acceptance-only`。仅带旧 profile 仍报未完成 API 接入的阻断错误，防止之前准备的配置无意间变成可运行入口。默认/disabled 模式维持旧清单。

新模式要求完整专用 DESIGNER_ORDERS 资源配置，且其数据库 URL、消费者 issuer/audience/JWKS 与普通 API 完全一致；不接受连接到另一个库或使用另一套消费者身份。新模式只允许 loopback 监听，端口须为规范数字；禁止携带支付宝/Stripe 服务端配置，防止顺带启动支付作业。既有 staging、关闭真实用户流量、关闭 inline workers 的要求不变。

模块加载环境文件前先验证；加载后、创建数据库资源前验证与最初捕获环境一致。startServer 再校验一次。新增 API 开关、监听地址/端口、支付配置以及全部 DESIGNER_ORDERS 字段均覆盖捕获后漂移检查，不回显秘密值。

## 版本、分发和关闭

新模式只允许 companion 启动选项，直接普通启动报 `DESIGNER_ORDER_API_COMPANION_REQUIRED`；不能落入 initializePostgresSchemaGate。清单固定为完整已审核 0138，启动和 readiness 精确只读检查。缺步骤、checksum 变化和额外版本都失败，不自动补齐或修复。

普通 API 数据库池和订单资源工厂的池分别拥有和关闭，但 URL 必须相同。订单路由在原 AI 门禁之前分发一次；非订单请求继续原有处理。外层身份验证保持不变，订单 runtime 再进行 consumer/owner 及每次业务的账本和资源准入检查。普通业务仍沿用原授权及准入合同，并未给所有普通路由新增逐请求账本锁。

readiness 同时考虑订单资源准入；准入失败时健康 HTTP 返回 503，沿用现有错误脱敏结构，不公开内部诊断。成功状态带 designerOrders 信息，其 `privateObjectRead: not_probed` 含义不变。

关闭包装器立即取消订单 runtime，同时停止 HTTP 接收；订单操作结束后才释放订单池，普通 API 的 closeResources 等订单关闭完成后再关闭自己的池。重复 shutdown 返回同一 Promise，资源部分打开失败、后续启动失败继续走既有清理链。没有注册第二套信号处理器。

## 验证与剩余范围

新增真实临时 PostgreSQL + loopback HTTP 组合场景覆盖：同一端口账户/普通订单读取和设计建单；错误 audience；运行中账本漂移及存储策略失败引起 readiness/订单准入失败；误走普通启动拒绝；缺步骤、checksum 和额外版本的启动拒绝且账本/对象 IO 不变；在途提交取消回滚及幂等关闭。签名 JWT 和 S3 传输均为合成实现，外部网络除本机 HTTP 和临时数据库之外被测试替身接管。

本轮验证不代表支付、普通订单完整新建流程、商家履约读取或全部管理后台在 0138 上完成端到端验收。下一步应扩大普通交易写入兼容验证，再处理 Agent host/scheduler 的显式组合；不能把 API 能下单等同于整套产品已上线。

最终完整订单源 PostgreSQL 套件 156 项通过，六个配置/启动/资源单元文件 90 项通过，共 246 个不同用例。早期定向运行中的跳过用例、首次 readiness 错误结构断言失败及后续重复运行均未重复计数：测试修正为沿用既有 HTTP 503 脱敏结构，没有改错误协议。服务端和相关测试 TypeScript、ESLint、458 模块架构及 diff 检查通过。本机使用既有临时 xml-builder 映射及 allowJs 解析 mjs 的测试类型配置；没有改依赖或锁文件。唯一标记的临时 PostgreSQL 在检查 ID、标签、tmpfs、无绑定卷及剩余数据库后清理。

没有修改真实环境、运行真实迁移/部署、改 UI 或构建安装包。
