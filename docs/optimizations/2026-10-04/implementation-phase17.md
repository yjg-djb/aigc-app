# IDO 4.2：第十七批——清理既有 Web 类型债务

日期：2026-10-04。本批推进 B04，将上一批仍保留的 **52 项 Web 类型诊断降至 0**，同时修复受影响测试的旧夹具问题。消费者 APP 和管理界面的布局、组件呈现均未改；未升级依赖、调整 SDK、构建安装包、部署或执行真实交易。

## 基线与提交

- 工作树：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；分支：`codex/mobile-ux-3-20260919`。
- 修改前基线：`2a96014d230869c36392091d30e673dcab79d082`。
- 检查点：`checkpoint/uiux-42-phase17-20261004`，指向上述基线。
- 源码及测试提交：`35b3fec16a552c03894c82eee69a5d0022671742`，33 个文件。
- 保留三个原有 `__pycache__` 目录。无 schema、依赖、编译配置、lint 配置或消费者页面改动。

## 已完成

1. 为测试提供完整的单签名 `TestFetch`，包含字符串、Request 与 URL 输入。原 `vi.fn<typeof fetch>` 在同时加载浏览器／Node／React Native 声明时只保留最后一个重载，导致 URL 丢失；现在修正测试替身本身，保留请求追踪和全部断言，不修改业务网络客户端或第三方类型。
2. 创作购买、订单提交两个服务端路由显式使用 Node 定时器，并用准确的 `NodeJS.Timeout` 函数签名保留 `unref` 和取消能力。仅导入 `node:timers` 仍会受到其全局类型别名的影响，因此还明确了调度函数类型；未更改截止时长、AbortSignal 或响应规则。
3. 根据真实导出为 6 个 `.mjs` 模块补全相邻 `.d.mts`：Agent API 启动器、两套升级参数校验、API 错误、管理静态资源与公开身份配置。没有空模块声明或 `any` 兜底。启动器默认返回 `Server`，只有提供 runtime 回调时才由回调推导结果，防止调用者用任意泛型伪造默认返回类型。原 `.mjs` 实现均未改。
4. 修正测试夹具中的可选本地签名 key、环境字段、存储路由配置以及试戴服务形状。试戴服务使用完整类型和明确拒绝意外调用的方法；商家入驻和试戴 HTTP 夹具使用真实 Node 请求／响应对象，移除原双重强转。
5. 修复升级参数测试的 `it.each` 行展开问题，确保 4 个无效命令测试传入完整参数数组，而非只检查第一个字符串；公开身份配置测试显式确认 audience mapper 存在。
6. 受影响回归发现 `agentAppResources` 的两个旧测试没有提供后来新增的受管资产 schema 查询结果。先以基线测试复现 **35 通过、2 失败**，再仅补本地只读数据库替身，保留真实 `verifyManagedCompanyAssets` 检查并断言两条查询确实执行。补充数据库不可用、namespace 查询无结果、版本缺失及 checksum 不匹配 4 项拒绝回归；该套件现为 **41 项通过**，生产预检未放宽。

## 验证

**27 个测试文件、535 项相关测试通过，无失败或跳过，重复运行不累计。**

- ordinary 项目：25 个文件、467 项，涵盖创作／展示、购买、试戴、资源预检、签名、身份、升级参数和管理入口。见[测试输出](phase17-evidence/unit-tests.txt)。
- agent-app-client 项目：2 个文件、68 项，使用真实纯 TypeScript 移动网络层与合成传输。见[客户端输出](phase17-evidence/agent-client-tests.txt)。
- 新增 3 项本机 HTTP 截止行为测试：超时返回未确认结果并中止服务请求、正常完成后取消定时器、客户端断开传递取消信号。未连接真实订单、支付或上传服务。
- 完整 `node node_modules/typescript/bin/tsc -b --pretty false` 通过，覆盖原项目的 app／node／server 三个配置；三个配置均为 `noEmit`，没有生成 APP 安装包。Web 首轮 52 项诊断、最终 0 项，Node 和 Server 独立检查也通过。见[类型结果](phase17-evidence/typecheck-results.json)和[原始诊断](phase17-evidence/typecheck-before.txt)。
- 6 份新增声明独立 strict／`noUncheckedIndexedAccess` 检查通过；临时仅编译夹具验证启动器默认返回和注入推导，并定向验证 3 种不合法泛型调用被拒绝。该夹具未执行，不会启动服务。
- 33 个修改／新增源码与测试文件 ESLint 为 0 错误、0 警告。现有配置未匹配 `.mts`，本次仅在临时验证脚本中为其使用相同 TS 规则，未修改或弱化仓库配置。见[lint 结果](phase17-evidence/lint-results.json)。
- `tsconfig`、package、lockfile 与 ESLint 配置经逐项对照保持不变，见[配置核对](phase17-evidence/quality-policy-unchanged.json)。未通过排除测试、删除检查或改编译强度清除诊断。
- 架构检查 522 个服务端模块通过；移动端 guardrails、staging binding 与 `git diff --check` 通过。既有 526／513 行职责提示保留。本轮不涉及数据库业务实现或 UI，因此没有重做 PostgreSQL、浏览器或真机验收。

旧预检失败记录见[基线测试](phase17-evidence/agentAppResources-baseline.txt)。证据文件摘要见 [SHA256 清单](phase17-evidence/SHA256SUMS.txt)。

## 后续与回退

本批关闭 B04 的这 52 项 Web 类型债务，**不等于 B04 或完整发布门禁全部通过**。原生 Doctor／工具兼容性、其他存量静态检查和实际设备验收仍分别保留；本轮未重跑 Doctor，也未升级任何 SDK。下一批继续核对 B04 剩余静态检查与工具兼容问题，优先完成可在现有依赖下进行的修复。

F07 的真实支付退款、部署与原生入口，以及 F04/F05 真实作品样本验收仍按计划及原授权边界推进。消费者 APP UI 和每次安装包构建继续需要原有具体允许，不能以类型检查通过代替授权。

源码回退使用审查后的 `git revert 35b3fec16a552c03894c82eee69a5d0022671742`。本批没有新增数据库结构或线上状态需要回滚。
