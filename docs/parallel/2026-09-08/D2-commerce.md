# D 第二轮：D3 移动付款统一候选纵向合同

2026-09-08。基线 `95c62c1227bc3ae1a92344e6472f736068531cce`，分支 `codex/parallel-d-round2-20260908`，工作区 `c255/app-ui-opt`。旧D分支/提交保留。切换前确认index为空、工作树恰原50项冻结WIP；切换后及提交前后逐项字节/SHA256/Git状态不变。四份移动治理文件完整重读。

代码提交：`8c4673b`（`feat(mobile): inject unified physical payment candidate runtime`），随后提交本文。仅一项有界D3交付，没有启用主App真实付款、修改SDK/依赖/lock、bootstrap/worker/API总表或迁移。

## 文件

- `apps/mobile/src/shared/payments/paymentRuntime.ts`
- `apps/mobile/src/shared/payments/alipayActionRepository.ts`
- `apps/mobile/src/shared/payments/paymentConfirmationController.ts`
- `apps/mobile/src/features/commerce/useOrderPaymentStatus.ts`
- `apps/mobile/tests/physical-commerce-mobile-postgres.test.tsx`
- `tests/fixtures/physical-commerce-mobile.ts`
- `tests/fixtures/physical-commerce-mobile.config.ts`
- `tests/unit/physical-commerce-mobile-runtime.test.ts`
- 本文。

## 交付行为

`createPhysicalCommercePaymentRuntime(configuration?, {client, adapter}?)` 是显式依赖注入工厂，只有 `enabled:true` 进入候选配置；缺省/disabled仍返回主App原关闭runtime，且不访问注入依赖。enabled不授予native准入、不伪造availability。client是既有typed client；adapter是既有platform接口，没有新SDK、环境读取或第二套网络实现。

配置冻结每渠道公开商户身份，支付宝通知路径必须是HTTPS固定 `/api/payments/provider-events/alipay`，不接收任意action URL。支付宝reader新增两值枚举 `actionRoute`：默认 `alipay-candidate` 沿用旧 `/alipay-app-action`，统一工厂固定 `physical-commerce-candidate` 使用 `/app-action`。微信已有统一路径沿用。身份/原单/原键/金额/通知地址解码和交接前后复核保留；混用商户配置在native交接前拒绝。

实际hook新签名：`useOrderPaymentStatus(orderId, binding, runtime = paymentRuntime, recovery?)`。前两个参数原调用兼容；主付款卡片仍用默认关闭runtime，没有改卡片。第三参数注入候选runtime/client；第四参数只接收controller已有的 `PaymentRecoveryReference`。返回新增 `getRecoveryReference()` 供现有存储所有者取纯引用，不含预支付参数/签名原串。创建runtime和recovery对象的调用方应保持引用稳定，避免每次render重建。runtime或恢复目标更换与换号/换订单一样清空旧controller，并在当前目标比较中隔离迟到状态。mount/restore只读取，用户明确begin才创建和交接。

hook没有增加存储系统；未知创建回执重建时沿原账号/订单/provider/key恢复读取，不重新创建或调起SDK。native returned仅是观察，必须经过现有refresh的服务端查单及随后GET权威状态；查询仍未收款时页面维持unpaid。换号后的迟到action被丢弃，服务端撤销会话后的最终权威复查失败也阻止交接。同一账号换runtime时旧商户参数不能进入新实例。

## 验证结果

使用已安装Node 24.19.0、TypeScript 6.0.3、Vitest 4.1.10。根与移动node_modules仅通过本工作区junction复用总控已有锁定依赖；没有安装/升级或复制环境文件。移动类型检查及跨端fixture/tests专项严格tsc通过；8个修改代码/测试文件lint 0错误0警告；mobile guardrails通过；架构246服务端模块通过。

- **14项真实回环HTTP/隔离PG纵向合同通过**：实际React hook、现有controller、typed client、统一routes、原单仓储、实际签名/验签执行。两渠道显式begin/原参数读取；SDK returned不能单独付款；已写入创建回执丢失后重建hook保持原provider/key且只有GET；两渠道换号迟到action；两渠道服务器session撤销迟到action；两渠道配置商户错误；同账号替换runtime丢弃旧参数；启用候选但默认adapter仍不可用。
- **6项runtime单元合同通过**：default/disabled、依赖显式、冻结商户范围、保留native关闭状态、通知路径拒绝、任意actionRoute拒绝。
- **281项现有付款相关Node合同通过**：payment-confirmation、payment-contracts、payment-presentation、wechatpay-action、wechatpay-handoff、alipay-action、alipay-handoff七文件。旧支付宝单渠道合同保持通过。
- **23项既有移动React生命周期合同通过**。未设置D3专属PG变量的普通移动配置明确skip 14项PG合同；它们另用专属配置全部真实运行通过，不能把skip计为通过。未跑根全量回归。

专属命令：`node node_modules/vitest/vitest.mjs run --config tests/fixtures/physical-commerce-mobile.config.ts`，显式提供本任务 `PHYSICAL_D3_DATABASE_URL`。配置只将RN映射到仓库现有native-test-boundary，React映射到现有DOM测试renderer；实际hook和业务代码未替换。此为JS/HTTP/PG合同，不是RN设备渲染或真实SDK验收。初版套件放根integration时普通根配置无法解析RN Flow，已迁至mobile/tests且使用专属配置，没有改根/shared门禁来跳过错误。

最终PG报告：`C:/Users/pp/.codex/worktrees/c255/app-ui-opt/.tmp/d3-mobile-pg.json`，2026-09-08北京时间12:04:09运行，SHA256 `4ac3d3373ecc886b5051ef03b91a6362dd1f2ade7f46acf206af75207f138054`。runtime报告 `.tmp/d3-runtime-unit.json`，SHA256 `a8d8e34cf980638815a0f30c4f322cd7281b16cd5303780122ee1351ed43d46f`。报告本地保留、未提交。

唯一合成PG资源 `ido-parallel-d3-c255-pg`，ID `b1437c0f3db01cde355b6098ccd5cde15c439aeff5beb022ecee2139df9692c7`，已有postgres:16-alpine，数据库physical_d3，仅监听127.0.0.1:56440。每个fixture启动真实127.0.0.1随机HTTP端口，afterEach关闭连接/server/database。支付外部fetch与native return、身份token是明确合成边界，不访问真实商户资金。结束后已核对容器ID/标签/回环端口，只移除此容器及匿名卷。

## 总控接口与未验

根共享PG inventory/runner本线未改。新增suite是 `apps/mobile/tests/physical-commerce-mobile-postgres.test.tsx`，需指定 `tests/fixtures/physical-commerce-mobile.config.ts`；当前只认专属 `PHYSICAL_D3_DATABASE_URL`，未读取ambient DATABASE_URL或TEST_DATABASE_URL。总控可按现有runner严格空库URL和逐suite策略接入、登记14项精确inventory，保留独立命令。普通mobile lifecycle配置会发现此suite，无专属PG变量时明确skip。

候选runtime目前是显式装配能力，实际主App默认仍关闭，卡片没有自动注入真实adapter。后续启用必须由总控在已批准环境注入已准入platform实现、当前客户端和对应商户公开scope。真实商户收款退款、iOS/Android native准入、签名Release、设备回跳、生产会话系统/受限数据库RLS仍未验；没有EAS/真实资金/旧staging/商店操作。`deploymentReady=false`。
