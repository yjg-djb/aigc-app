# IDO 4.2：第十一批——售后资格客户端与申请控制

日期：2026-10-04。继续 F07，将第八批的服务端资格／剩余金额接口接入共享 typed 客户端和申请控制器。Web 既有售后 hook 已使用该控制器；React Native 客户端适配已就绪，尚未接入原生售后页面。没有修改 APP 或 Web 组件的 JSX、布局、样式和控件；没有构建安装包、发布 OTA、部署、线上写入或真实退款。

## 基线与提交

- 活动工作树：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；分支：`codex/mobile-ux-3-20260919`。
- 修改前基线：`0f953b8a1a36b33cecb47a0533c6351daeb68bb4`。
- 检查点：`checkpoint/uiux-42-phase11-20261004`。
- 逻辑与测试提交：`bfa3c2dee3d9d178f915e06b4ef72c7daf238ed5`。
- 无新依赖、原生 SDK、Expo 配置、schema、渠道配置或岗位权限变更。原有三个 `__pycache__` 目录保留。

## 行为与边界

1. `clients/after-sales/` 提供共用的资格和申请合同、严格解码与控制器。资格回执必须绑定当前订单和店铺履约单；金额必须为有限、非负、最多两位小数的数字，未知保持 `null`，不会把缺失或错误数据转成零。客户端只保留公开字段。
2. 首次取消退款、仅退款、退货退款申请先 GET 最新资格，再显式 POST。未确认收款、已有活动申请、额度耗尽或资金记录待核对时停止提交并反馈原因。换货／补发不被财务余额预检误拦，仍由服务端校验自身业务条件。
3. POST 只包含履约单、类型、原因、原因代码、空凭证对象及幂等标识，不发送客户端金额或币种。服务端提交时重新计算金额；查询后余额变化也不沿用旧报价。
4. 同时点击只建立一笔意图；网络结果不明时保存本控制器内的原请求内容和幂等键。显式重试沿用原请求，不再被首次写入形成的“已有活动售后”预检阻止；服务端决定幂等回放。未知结果期间修改内容会被明确阻止，不能悄悄换键发起另一申请。
5. 写入须有匹配的幂等回执，再 GET 同一申请核对订单、履约单、类型、原因、金额和版本后才报告成功。成功写入后的详情读取失败仍属结果待确认，包括 GET 返回 404／409 的情况。纯读取、刷新和认证恢复都不会自动重复写入。
6. Web 消费者售后 hook 在换账号／换订单时立即隔离旧记录，阻止 A→B→A 后的旧回调和已卸载页面发请求。提交会使旧列表结果失效；刷新期间旧分页回调不能抢占结果。撤回／平台复核的既有调用也传入当前页面的请求作用域。
7. 移动端 `afterSalesRepository.ts` 复用唯一 `MobileApiClient`，强制认证、预期会话绑定和 `replayPolicy: never`，新增既有幂等工具的 `after-sale-create` 操作名。构造不发请求。未来页面接入时，`currentBinding` 必须同时受页面存活与当前会话约束，页面退出后返回 `null`；不能只传永远不变的绑定值。

本批不会发起退款资金指令，也不代表平台审核通过、支付渠道已开放或款项已退。未决意图仅保留在当前控制器内；跨进程持久恢复、上传凭证、多履约单选择及原生售后列表仍是后续范围。

## 验证

- **12 个测试文件，120 项通过**，无失败或跳过：11 个相关单元／组件文件 85 项，加隔离 PostgreSQL 文件 35 项；重复运行不累计。
- 新客户端覆盖错误金额、错订单／履约单、缺失或不一致的回执、并发点击、断网、明确冲突、写后读取失败、换号、等待 token 时退出、401 不自动重发、纯读取不重放、换货／补发规则。
- hook 覆盖原有分页和错误重试，以及旧列表覆盖新申请、A→B→A、换号、卸载和刷新／分页竞争。检查中复现了刷新期间旧分页抢占的问题，修复后该场景通过；没有关闭 React hook 检查。
- 新增 5 项集成场景经过真实本机 HTTP 路由、服务和隔离 PostgreSQL，覆盖剩余额度 15 元申请、落库后丢回执同键重试、预检后额度从 50 元变为 5 元、活动售后阻止新写入和跨账号 404。认证主体为合成数据，退款网关关闭并在调用时抛错，不代表真实 OIDC、交易或设备验收。
- 临时数据库仅允许 loopback 地址，测试后确认清理；本地测试容器恢复为测试前的停止状态。
- 移动端完整 TypeScript 检查通过。本批源文件及测试的严格定向 TypeScript 检查通过，ESLint 0 错误、0 警告。
- 移动端架构、staging binding 和服务端分层检查通过（512 个服务端模块）。沿用已知 pnpm wrapper 与仓库固定版本不匹配限制，执行 `check:mobile-guardrails` 的两个原始 Node 脚本；未安装或升级依赖，不声称 pnpm 包装命令通过。
- 门禁保留已有文件规模提示：`mobileOidcAdapter.ts` 526 行、`App.tsx` 513 行，两文件未改。已有 `ConsumerAfterSaleMessages` 测试仍输出 `act(...)` 警告，该文件和消息 hook 未改，测试通过。
- **全量 Web TypeScript 未通过**：53 条诊断。使用同一编译配置，以 Git 基线源内容替换本批改动、排除新增文件的只读编译宿主进行前后对照，结果基线 53、当前 53，新增 0、消失 0。包括两个 designer 路由的 timer `unref` 类型、部分既有 fetch 测试替身、退款 fixture 和缺少声明等；不以定向检查替代全量发布门禁。
- `git diff --check` 通过；生产 TSX 改动为零。未执行安装包、Release 或 Web 发布构建。

主要命令：

```powershell
node node_modules/vitest/vitest.mjs run tests/unit/after-sale-application-client.test.ts tests/unit/after-sale-platform-clients.test.ts tests/unit/useConsumerAfterSales.test.tsx tests/unit/after-sales-web-api.test.ts tests/unit/httpClientSessionRecovery.test.ts tests/unit/ConsumerAfterSalesSections.test.tsx tests/unit/ConsumerAfterSaleMessages.test.tsx tests/unit/useConsumerAfterSaleMessages.test.tsx tests/unit/after-sale-refund-eligibility.test.ts tests/unit/after-sales-consumer-authority.test.ts tests/unit/after-sales-message-authority.test.ts --reporter=dot
# 由本机 runner 设置 loopback 测试连接；不在命令或文档中展开凭据。
node node_modules/vitest/vitest.mjs run --project ordinary tests/integration/after-sale-refund-eligibility-postgres.test.ts --reporter=verbose
node node_modules/typescript/bin/tsc --noEmit -p apps/mobile/tsconfig.json
node scripts/check-mobile-guardrails.mjs
node scripts/check-mobile-staging-build-binding.mjs
node scripts/check-architecture.mjs
git diff --check
```

## 原生页面接入方案与后续

`apps/mobile/src/features/afterSales/AfterSalesScreen.tsx` 本批未改，仍是尚未接通提交的页面，不能宣称手机端已可提交售后。后续具体 UI 方案：保留现有页头、类型和原因区域；明确当前订单及店铺履约单；在已有金额区域展示服务端剩余额度或不可申请原因；按资格控制原提交按钮；提交成功后提供可回读的申请状态入口。订单列表的无订单入口、多店铺选择和售后列表需要一并明确。此方案是待审范围，没有执行页面改动。

该审批边界来自 [AGENTS.md](../../../AGENTS.md)："Before modifying UI layouts or components, describe the concrete proposed changes and obtain the user's explicit approval for them." 用户 2026-10-04 的澄清允许本批非可视控制器和 hook，不允许据此改变原生页面呈现。本批已完成授权内工作，继续优化代码不必等待页面方案批准。

下一批优先继续 F07 商品／履约混合退款的可审计金额分配与店铺履约支持；仍不改变消费者 APP UI。F03 创作购买链的第五批代码、F09 私有作品公开发布桥及 F04/F05 真机样本验证各自保留原状态。全量 Web 类型债务、渠道准入、部署、匹配安装包和真实限额交易验收均未关闭。

回退使用审查后的 `git revert bfa3c2dee3d9d178f915e06b4ef72c7daf238ed5`，检查点保留修改前基线；不重置其他批次或无关缓存。无数据库结构或远程状态需要撤销，Git 回退不会回滚部署或已安装客户端。
