# Agent host 版本检查统一与启动阻断

以下为接线阶段历史记录。后续独立 worker 的显式受控启用和实际验证见 [0138 独立 Agent worker 本地验收](designer-order-worker-host.md)，统一 API 与 Agent host 的组合入口仍待验收。

本轮将 `startAgentAppHost` 的启动、每轮 poll 和 readiness 三处账本检查集中到同一个 verifySchema 函数。后续候选模式使用既有共享 verifier；默认模式仍调用原 verifyAgentAppSchema。价格检查和数据库健康检查同时绑定到工厂最初返回的 database，与实际 runtime 使用同一个对象。

启动时捕获 environment 快照并校验显式 profile，随后仍执行未修改的旧 host 配置加载器。原配置加载器继续拒绝 0138，因此本轮新增的候选检查分支尚不可通过公开启动入口进入。完整候选选择和错误 profile 都在资源打开前拒绝。不能把这次代码接线称为“0138 host 已可运行”。

保留启动阻断的原因：现有 host 启动即自动启动 scheduler，其中包含私有资源清理。0138 履约副本保留合同与整个 companion 配套尚未验收；不能仅修改版本加载器就顺带运行这些任务。当前 API companion、bootstrap 选择清单和路由均未修改。

snapshot 的目标版本来源与选择器一致，旧模式的 feature 布尔值捕获后不再随外部资源容器属性变动。数据库引用也在资源返回后固定；外部替换 resources.database 不会令轮询、readiness 和业务切换到另一连接。原数据库内部仍可以发生账本漂移，既有逐次检查继续对此失败。资源关闭仍归原工厂合同所有，检查不是跨业务迁移锁或深度冻结。

## 验证

单元测试验证完整 0138 profile 仍被旧配置加载器拒绝、错误 profile 提前拒绝，且资源工厂零调用。旧 management、host 和 profile 配置测试共 68 项通过。

真实隔离 PostgreSQL + loopback HTTP 的旧 host 测试 14 项通过，覆盖原有创作/确认/展示、认证、模式失败、任务轮询、健康检查、停机、恢复、清理和运行时账本漂移。新增场景在启动后替换外部数据库属性并修改原环境，后续轮询、readiness 和实际创作任务仍使用原连接；替代连接零调用、关闭仅一次。这里使用合成 AI/身份/存储，不是实际外部服务，也不是 0138 已启动的证据。

严格类型检查还补齐该旧集成测试文件的三处 JSON 响应类型/断言，未改业务协议。服务端和相关测试 TypeScript、ESLint、457 模块架构及差异检查通过。本轮共 82 个不同用例，未重跑全部业务套件；本机临时 Vitest 配置仅沿用已安装嵌套 xml-builder 映射。

下一步先验证 scheduler 清理与履约副本保留边界，再继续 API/host profile 的受控启用和完整隔离验收。没有修改真实环境、开启 0138 host、生产注册、迁移、部署、UI 或安装包构建。
