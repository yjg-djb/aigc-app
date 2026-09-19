# 设计订单运行入口候选

## 大白话

给独立订单接口加一道开门检查：默认不开门；明确用于本地验收、数据库版本完整匹配、认证和私有存储检查通过，才允许处理请求。运行中条件变化会重新检查，不能靠启动时检查过一次就一直放行。

这一步只组合内部接口，没有接入正式服务器、启动监听端口、修改 App 或构建安装包。

## 启用合同

`createDesignerOrderRuntimeCandidate` 接收显式 environment 和资源工厂。启用值缺省或 `false` 返回 null，资源工厂不执行；其他非预期值直接拒绝。

本地验收必须同时满足：

- `CANDIDATE_DESIGNER_ORDERS_ENABLED=local-acceptance-only`
- `APP_RUNTIME_MODE=staging`
- `SKIP_LOCAL_ENV_FILE=true`
- `AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED=false`
- `APP_SCHEMA_VERSION=0138_designer_order_intents`
- `DESIGNER_ORDERS_STORAGE_IDENTITY` 为明确的合法私有存储标识，且与 reader 一致。

这些是调用者传入的门禁配置，不是外部流量隔离或生产鉴权的证明。工厂不读取 env 文件，不初始化或自动迁移数据库，不注册 host、worker 或生产路由。

启动、readiness 和每次业务准入均通过 `readPostgresSchemaGate` 读取完整迁移账本，对照审阅过的 0138 manifest 核对顺序和校验和。缺版本、校验和变化、额外新版本或数据库不可读均拒绝。检查不写库，也不修复账本。该读操作是当时的观察，不持有跨业务操作的迁移锁；部署方仍须在迁移期间停止入口。

## 认证、存储与关闭

资源工厂负责提供 database、明确身份的 reader、authenticate、只读 preflight 和 close。真实部署需复用可信认证能力，验证 issuer、audience 和 consumer 域；注入任意函数不算完成真实 JWT 验签验收。既有接口和业务服务继续校验消费者身份与有效账户。

入口在资源工厂返回后立即固定 database 和 reader 对象引用，启动检查、后续准入和实际业务均使用这两个对象。外部替换资源容器的同名属性不会切换运行中的连接；原 reader 的 storageIdentity 仍逐次读取并核对，身份漂移会拒绝准入。这不是深度冻结，也不能约束适配器内部自行切换连接；工厂的 preflight 和 close 仍必须绑定并检查、释放同一套实际资源。更换资源应关闭旧入口并创建新入口。

preflight 由部署方实现真实认证配置与存储策略检查，必须遵守 AbortSignal。readiness 成功只报告 `admission_checks_passed`，同时明确 `privateObjectRead=not_probed`：未读取任意私有图片，也未写入探测对象，不能据此断言每个图片都可读。具体副本仍在真实提交时验证内容长度、哈希和归属，不允许公有 URL 或其他存储位置兜底。

检查失败返回脱敏的 503 `AI_DESIGNER_ORDER_RUNTIME_UNAVAILABLE`，不泄露底层异常。检查提供 10 秒协作式取消信号，不保证强制终止不响应取消的数据库或外部回调。

close 可重复调用，只关闭一次：先拒绝新业务并触发取消，再等待已跟踪调用结束，最后释放工厂资源。忽略取消的操作可能延迟关闭。资源工厂若在返回前失败，必须自行清理已经打开的部分资源；返回后的启动检查失败由组合入口调用 close。

## 验证范围

测试使用真实临时 PostgreSQL 和独立 loopback HTTP，覆盖默认关闭、严格配置、账本缺失/校验和错误/额外版本、身份不符、检查失败、HTTP 准入及重复关闭。额外验证启动后账本和存储身份漂移会使 readiness 失败。账本故障测试核对检查前后内容一致，不产生迁移修复。

测试认证器、preflight 和数据库不可用错误是合成实现，不是生产 JWT、云存储 ACL 或真实数据库宕机验收；测试 close 计数验证清理调用合同，共享测试连接池由测试套件统一释放。

验证结果：完整回归 188 项通过（来源/订单/HTTP PG 136、迁移 PG 25、定价单元 27），随后新增的运行后漂移定向测试 1 项通过，共 189 个不同用例；定向运行跳过的 136 项不重复计数。服务端及相关测试 TypeScript、变更 ESLint、451 模块架构检查通过。临时类型检查沿用已安装嵌套 xml-builder 的映射，生产依赖配置未改变。

资源工厂的后续本地组合实现与证据见 [设计订单资源工厂候选](designer-order-resources.md)。真实部署配置、外部认证/存储验收、客户端调用及恢复提示仍待后续完成。UI 变化须按既有要求另行审核。

后续资源一致性修正新增 2 个真实 PostgreSQL + loopback HTTP 场景：在启动 preflight 中或启动完成后替换外部 database/reader 属性，原句柄依然完成 prepare 和 commit；替代句柄调用数为零，原 reader 身份漂移仍使 readiness 失败。该修正不代表已完成真实资源工厂。

本轮运行入口定向回归 11 项通过（包含上述 2 项），128 项因筛选跳过，不计为本轮通过；未声称重跑全套。服务端/相关测试 TypeScript、ESLint、451 模块架构和差异检查通过。
