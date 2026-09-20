# API 候选配置与普通启动入口保护

后续进展：完整共享 profile 加独立 API 显式开关的组合已接通，见 [普通 API 与设计订单组合](designer-order-api-companion.md)。本文记录此前阻断实现；未带新增开关的旧候选配置仍保持阻断。

0138 host profile 的共享校验此前只在 Agent host 路径使用。API companion 校验及直接 bootstrap 路径没有识别该字段；例如旧账本配置带误写 profile 时，该意图可能被静默忽略。普通 bootstrap 还保留自动初始化迁移路径，因此在完成新 companion 的路由和资源归属之前，必须先明确拒绝不支持的候选 profile。

本轮新增 `assertAgentAppApiProfileSupported`，复用共享 profile 选择器。格式错误或依赖不完整的 profile 直接失败；完整的 `designer-orders-0138` 返回 `DESIGNER_ORDER_API_INTEGRATION_REQUIRED`。未设置或显式 disabled 沿用旧入口规则。不是把旧 0123 配置改名成新版本，也没有开放 0138 API。

入口位置：

- companion 验证在 loadRuntime 之前调用，错误仍按原合同折叠为不含配置值的 `AGENT_APP_API_CONFIGURATION_INVALID`。
- bootstrap 在加载环境文件前、加载后各检查一次，均早于数据库配置和资源创建。前一次防止候选配置被环境文件补成另一种意图，后一次覆盖来自文件的 profile。
- startServer 再检查当前 profile，避免模块导入后切换环境绕过入口检查。
- companion 捕获一致性清单加入 profile、订单 runtime 开关、订单存储身份及 Agent 存储身份，任一捕获后变化都拒绝。

## 验证

四文件共 68 个不同单元用例通过，包括完整/错误 profile 在 companion 零加载、直接 bootstrap 在数据库配置前失败、默认/disabled 仍进入旧数据库配置路径、四项捕获配置双向漂移。直接 bootstrap 测试模拟数据库工厂；不是 PostgreSQL、HTTP 或完整普通启动验收。没有重跑上轮数据库套件，也不沿用其数量作为本轮结果。

服务端 TypeScript、相关测试严格 TypeScript（allowJs 用于解析既有 mjs 入口）、受影响 JS/TS 的 ESLint、457 模块架构和 diff 检查通过。声明文件由 TypeScript 检查，ESLint 当前不匹配 d.mts。补齐新导出声明，并将旧配置测试返回的字符串替换为真实但不监听的 HTTP server，以符合入口返回类型。临时 Vitest 配置继续沿用已有嵌套 xml-builder 映射，没有改依赖/锁文件。

下一步仍需完成 companion 的 exact0138 只读账本选择、路由挂载和关闭归属，再用隔离 PostgreSQL/HTTP 验收后移除此显式阻断。普通订单、支付后商家读取和云端副本生命周期各自需要验收，不能凭本轮入口保护宣称已上线。

没有修改真实环境、运行迁移/部署、启用 0138 host、修改 UI 或构建安装包。
