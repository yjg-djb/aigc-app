# 独立订单 API 的本机验收入口

后续普通 API 的显式组合见 [统一 API 配套](designer-order-api-companion.md)。本文的独立入口及其验证结果保留，不能与后续组合验收重复计数。

新增 `startDesignerOrderApiHost` 及专用配置包装器 `startConfiguredDesignerOrderApiHost`。它们把已有 exact0138 runtime、订单意向路由和通用 HTTP server 组成一个可启动、可停止的本机服务。没有引用旧 bootstrap、注册 CLI、安装迁移或启动 scheduler；普通 API companion 与 Agent host 的 0138 阻断保持不变。

这一步完成独立订单接口的网络和资源生命周期验收，不是完整普通 API companion 集成。账户、支付、商家管理、设计生成等路由仍归原服务；访问本入口的 `/api/account` 返回 404。

## 启动与路由

入口捕获环境快照，要求共享的显式 `designer-orders-0138` profile；没有 profile 或 disabled 时返回 null，资源解析和监听均不发生。只允许 127.0.0.1 或 ::1，端口范围 0–65535，关闭超时 1–30000 毫秒；port 0 用于操作系统分配临时测试端口。

专用包装器仅解析 DESIGNER_ORDERS 配置，通过既有资源工厂创建连接、consumer 验签器和私有对象读取器。runtime 在监听之前检查完整账本和资源准入。缺迁移、checksum 不符或额外迁移一律失败，不写库修复。业务和 readiness 沿用 runtime 的逐次检查。

只挂载 `/api/ai/designer/order-intents` 路由族及健康接口。readiness 返回实际目标 schema 和 `privateObjectRead: not_probed`，不能把策略准入检查误称为已实际读取对象或生产可用。请求仍执行既有 consumer 身份、owner、库存、幂等和副本校验。

## 停机与失败

shutdown 同时停止 HTTP 接收并触发 runtime 取消。runtime 等待在途调用结束后才释放资源，不以 socket 已关闭替代数据库操作完成的证据。重复 shutdown 共享同一个 Promise；资源关闭失败返回 `DESIGNER_ORDER_API_HOST_CLOSE_FAILED`。端口占用等监听失败也执行清理。启动前资源检查失败由 runtime 按原所有权合同回收。

没有添加进程 signal handler；最终组合入口负责调用 shutdown。这避免了测试或未来 companion 重复注册全局处理器。

## 验证结果

本轮真实临时 PostgreSQL + loopback HTTP 定向执行 7 个场景：完整0138启动/建单/readiness/身份失败/环境快照；端口占用回收；缺步骤、checksum变化、额外版本三种只读拒绝；在途 commit 停机后事务回滚且资源等调用结束才释放；专用资源工厂和签名 consumer JWT 建单。签名身份和 S3 为合成传输，没有真实云、AI、支付调用。临时 PostgreSQL 按唯一标签、ID、tmpfs、无挂载及剩余数据库清单核对后清理。

6 个相关单元测试文件共 89 项通过，覆盖新入口默认关闭、端口/超时/本机限制、旧 companion 阻断与资源工厂。合计 96 个不同用例；定向数据库运行中跳过的 143 项没有计入，也没有宣称重跑完整订单套件。服务端与相关测试 TypeScript、ESLint、458 模块架构及 diff 检查通过。本机临时测试配置继续使用既有嵌套 xml-builder 映射，没有改依赖或锁文件。

## 仍待完成

普通 API companion 的 exact0138 清单选择、同一入口路由分发与资源归属尚未接通。本入口没有普通业务回归、设计副本自动调度、支付后商家读取或真实云生命周期验收。后续应在保持旧入口阻断的前提下完成组合，再开展全套隔离联调；不能把本机订单 API 成功误称为完整服务已兼容。

没有真实环境变更、迁移、部署、UI 修改或安装包构建。
