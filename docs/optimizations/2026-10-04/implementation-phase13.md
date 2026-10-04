# IDO 4.2：第十三批——平台金额分配操作入口

日期：2026-10-04。继续 F07，将第十二批的混合退款分配服务接入平台售后。完成查询、逐项输入、提交、独立复核及回读确认的本地代码。商家／平台 UI 属于用户既有明确授权范围；消费者 APP 的布局、组件展示和原生页面未改。未构建安装包、发布 OTA、部署、安装线上 schema 或执行真实退款。

## 基线与提交

- 工作树：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；分支：`codex/mobile-ux-3-20260919`。
- 修改前基线：`049c9039f5ca9a1a90012c0239711ee1c86ffa2b`。
- 检查点：`checkpoint/uiux-42-phase13-20261004`。
- 源码与测试提交：`b61d660a78ebe5c67fc2641e24b7214a938e3561`。
- 没有依赖、原生 SDK、Expo 配置、服务端接口或数据库结构变更。三个原有 `__pycache__` 目录保留。

## 已完成的操作流程

入口为“平台售后 → 金额分配”；库存对账内已成功退款的详情也可直接带退款编号进入。商家售后不显示金额分配入口。当前没有全量分配待办目录，支持按退款编号或方案编号精确查询。

1. 读取当前平台财务权限，再查询服务端退款原始快照、订单／履约信息和已有方案。退款读取要求原始证据有效；方案编号支持单独读取历史审计记录。服务未启用、无权限、查无记录和请求失败有明确反馈，不转换为空数据或成功。
2. 逐项填写金额，未分配项必须明确填 0。输入采用整数分转换，拒绝空值、负数、科学记数、第三位小数和不安全数值；展示已填合计与应分配总额。提交前校验全部订单项、单项原金额与总额；累计退款剩余额度仍由服务端提交／审核时重新检查。
3. 提交需保留说明与内部证据引用，不上传或抓取引用内容。查询展示方案编号、逐项金额、提交人、证据、复核人、结论及时间。待审／通过方案阻止新建；拒绝后可重新提交，遵守后端 20 次限制。
4. 管理员双重验证之外，每次查询与写入前均读取当前财务权限。审计账号只读；提交人不能批准或拒绝自己的方案。独立复核表单说明审核后不可修改以及额度依据的用途。前端限制不能替代第十二批服务端的逐请求授权、自审与并发保护。
5. 同步锁阻止快速重复点击。写入要求请求头与正文使用同一 UUID 幂等编号，核对返回状态、幂等头、操作人、原退款快照及完整金额。取得回执后，还需准确回读该方案才显示成功；提交成功与“审核通过”分别展示。
6. 网络异常、超时或回执不匹配时，保留原内容和编号，锁定表单与查询切换，由操作者明确重试。已有有效回执但回读失败时，仅重新 GET；不会重复 POST。曾经结果不明的写入，即使后来被拒绝，也不能据此宣称最初未写入。首次写入明确被服务端拒绝时才释放该意图。
7. 旧查询不会覆盖新查询；退出、换号、A→B→A 和旧页面回调受到会话隔离。请求使用当前页面绑定的凭据，通过既有单一 HTTP 客户端发送；401 不自动恢复并重放写入。未决意图仅保存在本页内存，离开或身份更新后必须先查原记录，不能自动恢复写入。

按 UI/UX Pro Max 的表单反馈／错误恢复指导及 React best-practices 清单检查：字段有可见标签、键盘焦点、状态文本和错误聚焦；按钮至少 44px；长编号可换行。沿用现有平台后台风格，不新增全局状态系统或 UI 依赖。

## 验证结果

**7 个测试文件，107 项通过，无失败或跳过。** 包含新客户端／控制器、表单与会话隔离、平台／商家入口，以及既有分配后端单元、财务权限、售后 Web API 和跨客户端传输回归。重复运行不累计计数；本批没有重新运行 PostgreSQL 集成测试，服务端未改，第十二批 PostgreSQL 证据仍单独保留。

- 严格定向 TypeScript 与本轮全部 TS／TSX 的 ESLint 通过，0 警告。回执比较曾因对象字段排列不同被测试检出，已改成稳定键顺序比较并通过传输回归。
- 最终全量 Web 类型检查仍有 **53 条既有诊断**。用同一编译器按 HEAD 原文与当前文件构建两个只读程序对照：基线 53、当前 53、增加 0、减少 0。本批未关闭 B04，不宣称全量发布门禁通过。
- 架构检查通过：518 个服务端模块。移动端 guardrails、staging binding 和 `git diff --check` 通过。既有 526／513 行职责提示保留，本批未改相关移动文件。
- 本机浏览器使用实际新页面、身份隔离外壳、控制器与 typed HTTP 客户端；OIDC 和接口数据由本地合成测试替身提供。已验证查询、正确金额、丢失 POST 回执、同键重试、自审阻止、另一人通过、只读身份、schema 未启用错误；仅 3 次合成 POST，未访问真实 API。
- 桌面 1280×1000、窄屏 390×844、窄屏 200% 文字放大均无横向溢出；检查截图和交互。已核准只读页面的 axe WCAG 2 A／AA、2.1 AA 检查 0 违规，非全部页面或人工无障碍认证。0 非预期浏览器错误；预期断网错误与 503 测试单列。
- 本机没有 agent-browser，使用现有 Playwright／Chromium，无依赖安装。首次预览被本机代理阻断，直连 loopback 后通过；只在该隔离浏览器禁用代理，没有改变系统代理。测试浏览器关闭，临时预览进程已停止。

浏览器证据：[执行结果](phase13-evidence/browser-results.json)、[桌面](phase13-evidence/allocation-desktop.png)、[窄屏表单](phase13-evidence/allocation-narrow.png)、[独立复核](phase13-evidence/allocation-review.png)、[200% 文字](phase13-evidence/allocation-text200.png)。截图均为合成资料，不是线上或真机验收。

主要检查命令（使用现有直接 Node 入口，未升级 pnpm）：

```powershell
node node_modules/vitest/vitest.mjs run --project ordinary tests/unit/refund-allocation-client.test.ts tests/unit/refund-allocation-page.test.tsx tests/unit/refund-allocation-entry.test.tsx tests/unit/refund-item-allocation.test.ts tests/unit/refund-finance-authorization.test.ts tests/unit/after-sales-web-api.test.ts tests/unit/after-sale-platform-clients.test.ts --reporter=dot
node node_modules/eslint/bin/eslint.js src/app/features/admin/refund-allocation src/app/features/after-sales/AfterSalesOperationsPage.tsx src/app/features/after-sales/AfterSalesOperationsSections.tsx tests/unit/refund-allocation-client.test.ts tests/unit/refund-allocation-page.test.tsx tests/unit/refund-allocation-entry.test.tsx tests/fixtures/refund-allocation.ts
node scripts/check-architecture.mjs
node scripts/check-mobile-guardrails.mjs
node scripts/check-mobile-staging-build-binding.mjs
git diff --check
```

## 剩余与回退

下一批继续 **F07 店铺履约权威状态**：核对商家订单发货、售后处理和详情回读，避免以本地回调或旧列表当作操作完成。本批仅完成平台分配入口，未修改店铺履约逻辑。

第十二批 schema overlay 的受控安装、前后端服务部署、真实管理身份联调、真实限额支付／退款及设备验收分别待完成。本地页面可操作不代表线上已启用。消费者 APP 售后页面、新安装包仍需各自的明确授权；已批准分配的更正、凭证上传和全量待办查询也没有在本批实现。

回退使用审查后的 `git revert b61d660a78ebe5c67fc2641e24b7214a938e3561`，保留其他批次和既有后端审计记录。不删除 schema 或已核准数据；Git 仅恢复客户端源码，不能撤销业务事实、服务部署或设备安装包。本批没有线上状态需要回滚。
