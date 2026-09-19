# 设计订单专用配置候选

## 大白话

订单入口现在可以从一份明确传入的服务端配置创建资源。不再需要调用方手工拼接数据库、认证和存储对象，也不会拿其他服务的通用配置来凑数。默认关闭仍不解析资源配置、不打开连接。

签名密钥地址必须和身份服务属于同一个 HTTPS 来源（协议、主机、端口一致）。这能挡住一部分地址配错，但不能证明这个身份服务本身可信，也不能证明它只用于消费者。部署方仍须核对消费者专用 issuer、audience 和密钥发布权限。

## 入口与参数

`createDesignerOrderRuntimeFromEnvironment({ environment, transports? })` 捕获同一份 environment 供既有门禁与新解析器使用。它不读取 process.env、本地 env 文件或网络配置，不注册正式 host/listener/worker，不迁移数据库。transports 仍仅用于本地测试。

部署前可使用 [离线配置检查工具](designer-order-offline-check.md) 输出不含凭据的配置诊断；离线通过不代表真实服务验收通过。

既有门禁保持不变：`CANDIDATE_DESIGNER_ORDERS_ENABLED=local-acceptance-only`、`APP_RUNTIME_MODE=staging`、`SKIP_LOCAL_ENV_FILE=true`、`AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED=false`、`APP_SCHEMA_VERSION=0138_designer_order_intents`。

以下字段均加 `DESIGNER_ORDERS_` 前缀：

| 字段 | 要求 |
| --- | --- |
| DATABASE_URL | 明确 PostgreSQL 地址、用户名、密码、数据库名；不回退到通用 DATABASE_URL |
| IDENTITY_DOMAIN | 必须为 consumer；这是配置声明，不是身份可信证明 |
| OIDC_ISSUER_URL / OIDC_AUDIENCE / OIDC_JWKS_URL | 必填；不回退到通用 OIDC 配置 |
| STORAGE_PROVIDER | 明确 s3 或 aliyun-oss，无默认值 |
| STORAGE_IDENTITY | 与完整存储位置计算所得标识一致 |
| S3_ENDPOINT / S3_REGION / S3_BUCKET / S3_EXPECTED_OWNER | 选择 S3 时必填，沿用既有目的地身份约束 |
| S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY / S3_TIMEOUT_MS | 选择 S3 时必填；超时为 1–30000 的十进制整数毫秒 |
| OSS_REGION / OSS_BUCKET / OSS_EXPECTED_OWNER / OSS_INTERNAL | 选择 OSS 时必填；沿用 cn-shenzhen 约束；internal 只接受 true/false |
| OSS_ACCESS_KEY_ID / OSS_SECRET_ACCESS_KEY / OSS_TIMEOUT_MS | 选择 OSS 时必填；超时约束同上 |
| S3_SESSION_TOKEN 或 OSS_SESSION_TOKEN | 可省略；显式空值拒绝 |

两种存储的专用字段不能混用，即使另一提供方字段是空字符串也拒绝。所有必填值拒绝空值与首尾空白。错误只给通用消息和 503 业务码，不输出配置值、凭据或底层解析异常。

身份 URL 只接受无内嵌凭据、查询或片段的 HTTPS 地址；保留 issuer 原始路径和尾斜杠以供既有验签器处理。同源约束同时加到显式 configuration 工厂，因此不能绕过环境解析器传入跨域 JWKS。当前候选不支持跨域密钥托管；如需支持，应另行定义明确的可信地址绑定规则。

配置对象与嵌套身份/存储/凭据冻结。既有运行入口继续检查 exact0138 完整账本、动态存储身份和只读策略；实际提交仍核对私有副本。未改变数据库事务、订单金额、库存或图片可见权限。

## 验证与限制

纯配置测试覆盖 S3/OSS、冻结快照、通用配置不兜底、跨域/不同端口/HTTP密钥地址、URL凭据/查询、错误身份域、空值、存储混用/标识不符、非法超时与 session token。资源工厂测试覆盖默认关闭不打开资源、启用缺配置提前拒绝，以及显式工厂同源约束。

真实临时 PostgreSQL + loopback HTTP 对显式配置入口和环境入口执行同样的本地签名 JWT、prepare/commit、身份拒绝、公开策略拒绝流程。数据库连接来自实际工厂；JWT 是本地签名，存储传输是合成响应，没有访问真实身份服务或云存储。

真实配置值、可信身份服务的管理授权、云 ACL 外部验收及部署仍未完成。UI、移动端和安装包未变更。

本轮结果：配置与资源工厂单元测试 29 项通过，运行入口定向 PostgreSQL 测试 13 项通过，共 42 项；128 项筛选跳过不计通过，未宣称全套回归。使用 `.tmp/custom-purchase/vitest.config.ts` 指定 Node 环境并映射本机已安装的嵌套 xml-builder；测试文件自身也声明 Node 环境。服务端及相关测试 TypeScript、ESLint、453 模块架构、差异检查通过。临时路径映射未修改生产依赖声明。
