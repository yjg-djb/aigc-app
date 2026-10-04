# IDO 4.2：第十四批——店铺履约操作的权威确认

日期：2026-10-04。继续 F07，修复商家开始生产、发货、完成操作后，旧详情也可能被当作成功确认的问题。商家／平台功能与 UI 在用户既有授权范围内；消费者 APP 布局、组件展示和原生页面未改。未构建安装包、部署、发布 OTA 或操作真实订单。

## 基线与提交

- 工作树：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；分支：`codex/mobile-ux-3-20260919`。
- 修改前基线：`60162bcd69025c6a1c3405a3cefd688b4785710e`。
- 检查点：`checkpoint/uiux-42-phase14-20261004`，指向上述基线。
- 源码与测试提交：`2fff4ada02735fc918d5f55cb2ca6fa5acc5ff42`。
- 无依赖、原生 SDK、Expo 配置、服务端实现或 schema 变更。三个原有 `__pycache__` 目录保留。

## 完成内容

1. 商家订单使用绑定当前会话与店铺的 typed 客户端，通过既有单一 HTTP 客户端请求。队列先核对当前有效店铺；详情核对店铺、订单、履约单、商品归属、金额合计与状态。客户端适配真实服务端详情格式，不再假设商家详情含买家账号字段。
2. 同步操作锁阻止快速重复点击。每次新操作固定原状态、规范化内容与 UUID，请求头和正文使用同一幂等编号。核对 HTTP 状态、回执元数据、目标状态、操作时间、备注及物流信息；不能只凭 HTTP 200 或页面回调显示成功。
3. 写入回执之后重新 GET 指定履约单，核对同一订单／店铺、版本时间与本次状态变更的时间证据；发货还必须匹配物流公司和运单号。旧详情不能确认本次操作。允许服务端已继续推进到后续状态，但必须保留本次变更证据。
4. 断网、超时或回执不明时保留原编号和内容，锁定表单与本页切换，操作者明确选择同键重试。已有有效回执时，恢复按钮只 GET，不再 PATCH。首次明确拒绝才释放该意图；曾结果不明的操作不会因后续拒绝而被宣称从未执行。
5. 已验证的详情直接交给队列展示，后台列表刷新失败也不会抹掉它；旧详情与旧分页响应失效。增加“刷新当前履约详情”，并在从售后返回时重新读取订单。售后队列自身的审核／处理操作留给下一批。
6. 退出、换号、身份更新、店铺变化后的旧请求不能写回当前页面。每个连接保留自己的凭据和控制器，401 不自动恢复并重放写入。未决意图仅存在本页内存；离开或身份更新后重新进入，须先读取原订单，不会自动恢复写入。

沿用既有商家页面风格，补充状态反馈、恢复按钮、表单长度约束和输入可访问名称。未引入第二套全局状态或新 UI 依赖。管理端的“确认完成”仍是既有履约状态操作，不等于物流轨迹或收件人签收证明。

## 验证结果

**14 个测试文件，118 项通过，无失败或跳过，重复运行不累计。**

| 范围 | 文件 / 测试数 | 主要覆盖 |
|---|---|---|
| 客户端、控制器、实际商家页面与队列 | 7 / 60 | 数据归属、回执不匹配、同步重复点击、未知结果同键重试、旧 GET 拒绝、只读恢复、列表失败保留详情、退出换号、售后返回、平台既有写入回归 |
| 既有订单后端与读取回归 | 6 / 44 | commerce 服务／路由／内存、分页、读取权威、既有 action intent |
| PostgreSQL 集成 | 1 / 14 | 原有 13 项及新增商家完整生产→发货→完成；新解码器匹配真实回执和详情，同键回放、不符内容 409、外店拒绝、精确 3 条幂等记录 |

- 本机 PostgreSQL 使用独立随机测试库及合成订单。最初测试夹具缺少价格版本和身份唯一字段，被现有约束检出；修正夹具后全套 14 项通过，没有降低生产校验。测试库已删除，原来停止的容器恢复停止，没有操作业务库。见[集成测试输出](phase14-evidence/commerce-postgres.log)。
- 新客户端／连接与契约测试的严格定向 TypeScript 通过；本轮全部源码、单元及集成测试 ESLint 通过，0 警告。
- 全量 Web TypeScript 仍为 **53 条既有诊断**。同一编译器分别使用本批修改前 HEAD 文件和当前文件比较：基线 53、当前 53、增加 0、减少 0。见[基线对比](phase14-evidence/typecheck-baseline-comparison.json)。B04 未关闭，不宣称全量发布门禁通过。
- 架构检查 518 个服务端模块通过；移动端 guardrails、staging binding 和 `git diff --check` 通过。已有移动文件 526／513 行职责提示保留。
- 本机浏览器使用实际商家组件、控制器和 typed HTTP 客户端，身份与 API 使用合成测试替身。桌面 1280×950、窄屏 390×844 已检查展示和交互：输入发货信息、丢失写入回执、锁定原内容、同键重试、拒绝旧详情、GET 恢复和手动刷新。仅两次合成 PATCH，内容和编号一致；其后恢复只 GET，0 非预期浏览器错误。未访问真实 API，本批未做 axe 或 200% 字体专项验收。
- 本机没有 agent-browser，复用现有 Playwright／Chromium，没有安装依赖。隔离浏览器直连 loopback，未改系统代理。浏览器已关闭，临时预览进程已停止。

浏览器证据：[执行结果](phase14-evidence/browser-results.json)、[桌面](phase14-evidence/merchant-desktop.png)、[窄屏未决恢复](phase14-evidence/merchant-retry.png)、[已确认详情](phase14-evidence/merchant-confirmed.png)。文件摘要见 [SHA256 清单](phase14-evidence/SHA256SUMS.txt)。截图均为本机合成资料，不是线上或真机验收。

主要检查命令（复用已安装工具，没有升级 pnpm）：

```powershell
node node_modules/vitest/vitest.mjs run --project ordinary tests/unit/merchant-fulfillment-authority.test.ts tests/unit/merchant-fulfillment-page.test.tsx tests/unit/useOrderQueue.test.tsx tests/unit/useOrderQueue-lifecycle.test.tsx tests/unit/ManagementOrderWriteLifecycle.test.tsx tests/unit/MerchantOrderDesignEntry.test.tsx tests/unit/orderOperationsApi.test.ts --reporter=dot
node node_modules/vitest/vitest.mjs run --project ordinary tests/unit/commerce.test.ts tests/unit/commerce-routes.test.ts tests/unit/commerce-memory.test.ts tests/unit/commerce-pagination.test.ts tests/unit/order-operations-read-authority.test.ts tests/unit/useOrderActionIntent.test.tsx --reporter=dot
# TEST_DATABASE_URL 仅在本机临时进程中绑定独立随机测试库；运行后清理并恢复容器状态。
node node_modules/vitest/vitest.mjs run --project ordinary tests/integration/commerce-postgres.test.ts --hookTimeout=90000 --reporter=dot
node scripts/check-architecture.mjs
node scripts/check-mobile-guardrails.mjs
node scripts/check-mobile-staging-build-binding.mjs
git diff --check
```

## 剩余与回退

下一批继续 **F07 商家／平台售后队列的操作确认与账号隔离**：检查审核、处理和详情回读是否也会接受旧状态，补齐未决操作的同键恢复。本批仅在售后返回订单时刷新，不宣称已优化售后全部操作。

前后端受控部署、真实管理身份联调、渠道限额支付／退款、真实物流和设备验收仍待完成。第十二批分配 schema 的受控安装也保留原边界。没有改消费者 APP UI，也没有构建安装包；本地功能完成不代表线上已生效。

回退使用审查后的 `git revert 2fff4ada02735fc918d5f55cb2ca6fa5acc5ff42`，保留其他批次。不回退数据库、不删除业务或审计数据；Git 仅恢复源码。本批没有线上状态需要回滚。
