# 0138 共享候选版本选择器

## 实现范围

新增 `selectDesignerOrderHostProfile` 和 `createDesignerOrderHostSchemaVerifier`，为后续 API/host 配套提供同一份版本选择与只读账本检查。目前没有接入任何正式或候选 host 启动点，没有注册路由或 worker；旧入口继续保持 0123 规则。

选择器不打开资源，版本检查器不迁移数据库、不读取对象或验证 JWT，也不代表整个 host 已兼容。

## 明确选择，不根据版本猜测

`CANDIDATE_DESIGNER_ORDER_HOST_PROFILE` 缺省或精确为 `disabled` 时返回 null，由调用方继续使用旧入口原有规则。即使 APP_SCHEMA_VERSION 写成 0138 或单独启用了设计订单，也不能隐式选中新 profile；旧入口仍会执行自身配置校验。

唯一候选值为 `designer-orders-0138`。选中时必须同时满足：

- 既有订单入口启用合同：local-acceptance-only、staging、跳过本地 env、禁止真实流量、exact0138，以及明确合法的订单私有存储标识。
- management 监督和账户开关均 true，Designer、Try-on、held adjudication、Try-on V2 均 true。
- AI_ENGINE_ENABLED、AI_INLINE_WORKER、OBSERVABILITY_INLINE_WORKER、PAYMENT_QUERY_INLINE_WORKER、REFUND_COMMAND_INLINE_WORKER 均 false。
- AGENT_APP_STORAGE_IDENTITY 与 DESIGNER_ORDERS_STORAGE_IDENTITY 相同。本候选不支持生成来源与订单副本间的隐式跨存储回退。

返回冻结的 id、schema、storageIdentity，不包含凭据、原始环境或迁移安装方法。未知值、空白、部分开启、旧版本/更新版本以及身份冲突统一拒绝，异常不回显输入值。

这是共享 profile 的前置条件，不替代 API/host 自己的启动开关、认证、绑定地址、worker 时限、价格规则或资源验证。它也不证明真实运行时已经关闭所有其他进程；部署进程清单仍需独立确认。

## 共享只读检查

`createDesignerOrderHostSchemaVerifier({environment,database})` 调用同一选择器，缺省 profile 返回 null且不读数据库。候选模式捕获 profile 和 QueryExecutor 引用，返回 profile、read、verify。

read 和 verify 每次读取当前完整账本，对照 `designerOrderIntentsMigrations` 的确切清单；0123、缺头、校验和变化、历史分叉或额外更新步骤都不会被接受。verify 失败抛出脱敏的 `DESIGNER_ORDER_HOST_SCHEMA_REQUIRED`。不暴露自动安装入口，也不进行账本修复。

捕获后外部替换 environment 属性或 options.database 不会切换检查目标。真实数据库内部的账本变化仍会被后续检查观察到。检查不持有跨业务迁移锁，不管理连接关闭；调用方必须保证实际业务、三个生命周期检查点和清理都使用同一资源。

## 本地验证与后续

单元测试覆盖默认不选、显式禁用、冻结输出、逐个缺少必需字段、非法候选值、错误 schema/运行模式/功能/存储身份，并回归旧 management 入口。

真实隔离 PostgreSQL 验证：0123 被候选 verifier 拒绝；0138 连续检查成功且账本不变；外部对象属性替换不会切换目标；检查器创建后再改变 checksum、移除头部或追加新版本会失败，且不会修复账本。故障注入在测试事务里回滚。

本轮单元测试 36 项（profile 29、旧 management 7）、迁移 PostgreSQL 测试 29 项通过，共 65 项，无筛选跳过；未重跑全业务套件。服务端/相关测试 TypeScript、ESLint、457 模块架构及差异检查通过。使用本机临时 Vitest 配置与既有嵌套 xml-builder 映射，未改生产依赖。

下一步仍需把这一选择器接入 API 配置、bootstrap 只读分支，以及 host 的 startup/poll/readiness/snapshot；本次没有修改这些路径。scheduler 清理/履约副本保留、普通订单回归和完整隔离环境验收也仍是独立前置条件。没有真实服务访问、迁移、部署、UI 或安装包变更。

后续 host 三处检查的统一与仍保留的 0138 启动阻断见 [Agent host 版本检查统一](designer-order-host-gate-wiring.md)；这不代表完整候选 host 已经启用。
