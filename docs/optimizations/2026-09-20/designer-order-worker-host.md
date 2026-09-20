# 0138 独立 Agent worker 本地验收

后续统一 API 与 host 组合入口的接通、共同健康检查和停机证据见 [0138 统一 API 与 Agent host 组合](designer-order-combined-host.md)。以下为独立 worker 阶段记录。

本轮使独立 `startAgentAppHost` 可以在明确开启 `CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED=local-acceptance-only` 后使用完整 `designer-orders-0138` profile。仅选择 profile 或开启订单 API 不会启动 worker；缺少 profile、部分功能、错误版本、非本地验收模式、不同私有存储身份仍会在打开资源前拒绝。默认旧入口规则不变。

候选 host 沿用同一数据库引用，在 startup、每轮 poll 和 readiness 读取完整 exact0138 账本；不自动迁移或修复。价格、功能资源、存储身份与 preflight 校验保持有效。候选模式拒绝附加 generic worker 工厂，避免这次开关顺带启动未经本轮验证的其他 worker。

## 验证结果

本轮独有、仅绑定 loopback 的临时 PostgreSQL 16，随机测试数据库，合成 AI、身份和对象存储：

- 0138 host 自动完成 creative 任务。加入未知迁移后 readiness 返回 503，后续轮询降级、创作提交被拒绝；移除测试故障后恢复，host 不修复账本。
- 缺少 0138 头部时启动失败，preflight 和生成任务均不执行，资源关闭一次。
- 注入 generic worker 时拒绝启动，工厂零调用、资源关闭一次。
- scheduler 中的清理调用尚未返回时，shutdown 保持等待；释放后关闭一次，重复 shutdown 返回同一 Promise。
- 撤销原图并等待实际 60 秒保护期后，由 0138 host 自动轮询清理原图；履约副本摘要与订单快照不变，直接走通用删除接口仍被拒绝。

配置单元测试 69 项、旧 host PostgreSQL 回归 14 项、新版定向 PostgreSQL 测试 5 项通过，共 88 个不同用例。新版文件共有 164 项，本轮定向跳过 159 项，没有重跑整个订单套件。服务端及相关测试 TypeScript、ESLint、458 模块架构和差异检查通过。本机临时 Vitest 配置沿用已安装的嵌套 xml-builder 映射，未修改依赖。

新版夹具使用真实 PostgreSQL 仓储、scheduler、原图清理和个人照片清理服务；本轮没有个人照片清理样本，也没有调用试衣媒体下载、试衣来源授权或个人照片审核端口，这些端口在夹具中拒绝调用。以上证据不是所有试衣路径、全部清理适配器或实际外部服务的联合验收。

## 剩余边界

本轮启用的是独立 worker host。统一 API bootstrap 仍拒绝在 0138 companion 中传入 Agent host；同一个入口的生成/订单组合、统一 readiness 与共同停机仍待下一步实现和验收。尚未运行真实资源工厂的整套外部服务流程，没有修改真实数据库、部署、重启、UI 或构建安装包。

首次同步同一管理员资料的并发问题仍未修复：`commerce ensureActor` 对 profiles 的 id 冲突处理不能覆盖 `profiles_identity_subject_idx` 冲突。既有取消测试预先创建管理员资料只是在准备前置条件，不是修复证据。发布前仍需独立复现并验证消费者/管理域投影隔离；不能移除唯一约束或用无限重试绕过。
