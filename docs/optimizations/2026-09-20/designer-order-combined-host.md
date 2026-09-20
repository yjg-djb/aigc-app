# 0138 统一 API 与 Agent host 组合

后续首次身份同步并发问题及三域资料保护的修复见 [首次身份同步并发与账号域保护](identity-profile-concurrent-sync.md)。下文保留本阶段当时的验收和待办记录。

本轮允许完整 0138 订单 companion 接入已明确开启的 Agent host。同一个 API 可以提供账户、订单和生成路由；现有 experience 入口把同一环境快照交给两个组件。订单 API 与 worker 的两个 local-acceptance-only 开关仍分别必需，未修改默认启动模式。

## 资源目标与运行状态

Agent host 新增 `assertCompanionEnvironment`，只在闭包内比较启动时捕获的配置，不返回连接字符串或凭据。组合前必须满足同一个完整 profile 和 worker 配置，数据库 URL、消费者 OIDC issuer/audience/JWKS 必须明确且相同，双方全部 `AGENT_APP_*` 字段也必须相同。profile 与原有资源启动检查保证私有存储身份匹配。experience 入口只改写 host 的内部 listener 地址/端口，这两个字段不参与资源目标比较。已停止的 host 不允许挂接。

API 的导入环境与启动环境比较新增 worker 开关、Agent 启用开关以及所有 `AGENT_APP_*` 字段，防止导入后切换资源。资源工厂仍是受信任适配器；这里校验的是捕获的部署配置，不是独立探测底层网络目标，也不能证明任意注入的自定义工厂诚实。正式配置工厂沿用同一快照创建数据库、身份和存储适配器。

host 导出的 readiness 复用原本 loopback 健康检查的逻辑：实际数据库健康、exact 账本、价格以及 worker 状态，并计入 host 的在途操作。统一 API 把这次实际检查纳入总体可用性，保留原 `agentApp.schema/worker` 响应字段。worker 降级或它的连接不可用时，即使订单组件正常，统一 readiness 也返回 503。错误响应继续走现有脱敏协议，不向客户端暴露内部失败详情。

## 所有权与停机

API 接受结构有效的 host 后拥有其关闭职责。候选挂接校验或后续 API 启动失败，会关闭已接收的 host；experience 外层仍保留启动失败兜底关闭，host 的幂等 shutdown 保证工厂只关闭一次。

组合 API shutdown 同时启动订单取消、host shutdown 和 HTTP 停止接收/排空，不等 socket 排空后才通知后台停止。订单 runtime 等自己的业务操作结束，host 等自己的 scheduler 和已跟踪路由/readiness 结束；API 的关闭回调等待两者后才关闭普通数据库池。重复调用返回同一个关闭 Promise，全部关闭分支都等待完成后再汇报失败。

## 本轮证据

临时、仅绑定 loopback 的独有 PostgreSQL 16；测试数据库随机命名，外部 AI、OIDC 和对象存储均合成：

- 同一 API 自动完成创作生成，并准备和提交设计订单。
- 注入 scheduler 失败、恢复，以及单独的 worker 数据库健康失败，验证总体 readiness 同步改变。
- 数据库、OIDC issuer、audience、JWKS 四种目标不一致均拒绝组合并关闭 host；私有存储身份不一致被比较器拒绝。
- API 启动发现缺少账本头部时关闭 host，不补迁移。
- 同时挂起订单对象读取和后台清理：shutdown 立即中止订单读取，但清理未释放前不会完成关闭；最终无订单、快照或库存扣减落库。
- 调用实际 `startAgentAppExperience` → `startAppApi` → bootstrap 链路，验证 ready 和共同关闭。该场景注入已启动的真实测试 host 及订单合成传输，不代表真实配置工厂的外部服务验收。

单元 4 文件 84 项、旧 host PostgreSQL 14 项、旧 management 组合 PostgreSQL 7 项，以及订单文件定向 14 项通过，共 119 个不同用例。订单文件最终共 172 项，定向跳过 158 项；不声称整个业务套件通过。服务端/相关测试 TypeScript、ESLint、458 模块架构和差异检查通过。

最初一条 readiness 断言误以为 503 会保留内部状态，已按现有脱敏协议修正后通过，未更改生产错误格式。旧 management 测试最初因本机缺少 Expo 基础 tsconfig 无法转译，后使用忽略目录下的临时内联转译配置，并在其要求的专用临时数据库运行通过；不改移动端、依赖或项目 tsconfig。这是运行期回归证据，不是移动端类型/构建验收。其余测试沿用临时 Vitest xml-builder 映射。失败、跳过及重跑不重复计数。

首次 `profiles_identity_subject_idx` 并发同步缺陷仍未修复，消费者/管理域投影隔离的独立复现与修复仍待后续处理。本轮没有真实环境访问、迁移、部署、重启、UI 或安装包变更，也未完成真实资源工厂、个人照片/试衣全部路径或商家私有交付读取的验收。

## 管理复核后的类型夹具修正

管理任务扩大严格类型检查后发现 `agent-app-experience.test.ts` 的旧 mock 不满足完整 host/API 类型：缺少 address、readiness、目标比较方法、完整 snapshot 和 API lifecycle/start；无参数 `vi.fn` 的调用记录也不能按带 options 参数读取。上一阶段本机临时测试类型清单未包含这个文件，因此当时的通过记录不能视为相关测试全部静态通过。

后续小修复用实际函数签名约束 `vi.fn`，通过 `satisfies` 检查完整夹具；API 夹具使用未监听的真实 HTTP Server 和 lifecycle，失败路径也复用完整 host 夹具。没有使用 any、双重断言或关闭检查，未改生产代码。四文件 84 项单元测试再次通过，ESLint 和差异检查通过，未重复 PostgreSQL 验证。

复核指定的五文件严格 tsc 在本机直接执行时，仅剩共享依赖缺少顶层 `@aws-sdk/xml-builder` 解析错误。随后使用忽略目录临时配置保留相同 ES2023/Bundler/allowJs/isolatedModules/strict/noUncheckedIndexedAccess/noUncheckedSideEffectImports 等选项和同一五文件清单，只加入已安装嵌套 xml-builder 的路径映射，检查通过；没有设置 skipLibCheck，也未修改依赖或项目类型配置。日常本机检查清单同时补入 experience 测试，避免再次漏检。上述重跑不增加 119 个不同用例的计数。
