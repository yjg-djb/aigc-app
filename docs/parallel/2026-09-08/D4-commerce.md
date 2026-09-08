# D4：实际付款卡片与同会话跨页面恢复

基线：`456b878a3f924ed148e0527ecf7537b43efbb750`。分支：`codex/parallel-d-round3-20260908`。
代码提交：`b75c1a81a9d06949e382c2175997b6774aca39b4`。

## 行为与归属

`OrderPaymentStatusCard` 通过 `usePaymentSession` 消费显式注入的统一双渠道 runtime。主默认值仍是不可用的 platform adapter，没有环境自动开关、原生 SDK、新依赖或真实付款。

`PaymentSessionProvider` 应挂在账号归属的导航子树之上、页面之下的共同父级。Provider 导出接口为 `{ binding: string | null; runtime?: PaymentRuntime; children: ReactNode }`。总控已确认负责 `App.tsx` 的两个 import 与 `ConsumerSessionNavigation` wrapper；本提交不包含该共享文件接线。调用示意：

```tsx
<PaymentSessionProvider key={owner ?? "anonymous"} binding={paymentRecoveryBinding(session)}>
  <ConsumerApp {...existingProps} />
</PaymentSessionProvider>
```

会话 owner 是局部内存 Map，按 orderId 保存白名单复制的 `PaymentRecoveryReference`：sessionBinding、intent.orderId/provider/idempotencyKey、creationUnconfirmed。它不保留 token、原生参数、签名、付款事实，也不使用凭据存储 key；读取也返回副本。无跨进程持久化。

Hook 在 controller 状态发布时和卸载前写回原引用。离开页面同步 dispose controller、取消观察并移除 AppState 监听；同会话回来 restore 原引用，只执行原意图和订单 GET，不创建或拉起支付。订单切换保留各自引用，旧订单 controller 已失效。账号/binding/runtime 变化真正提交时，在 layout effect 内同步清空并永久关闭旧 owner；旧异步请求既不能 handoff，也不能把引用填回旧 owner。未提交的渲染不销毁当前 owner。

Provider 真正卸载时在下一微任务清空引用；子 controller 已同步释放。该微任务使用 generation 防止 React StrictMode 的 effect replay 错误清除同会话引用。验证包含 StrictMode 的真实卡片挂载、卸载和返回。

## 验证

- 根登记入口 `tests/integration/physical-commerce-mobile-postgres.test.ts`：**25/25**，包括原 D3 14 项和新增 D4 11 项。实际 React 卡片点击，经 typed client、真实回环 HTTP、统一路由、隔离 PostgreSQL；仅身份令牌、外部渠道和原生交接合成。
- 新增卡片场景：双渠道点击后服务端确认才显示已收款；双渠道离开再返回保持原渠道/key且只有 GET；双渠道丢失创建回包后返回恢复；延迟 action 遇账号/runtime/订单/卸载失效；另一个订单返回原订单恢复；默认 adapter 双按钮 disabled。
- `tests/unit/physical-commerce-payment-recovery-owner.test.ts`：**2/2**，验证字段白名单、无可变引用泄露、跨账号/订单拒绝、dispose 后延迟写入拒绝。
- 既有 `physical-commerce-mobile-runtime.test.ts`：**6/6**。上述三套合计 **33/33**。
- 既有移动支付 Node 契约/控制器/呈现/双渠道 action/handoff：**281/281**。
- `apps/mobile/tests/navigation-lifecycle.config.ts`：**23/23**。
- 移动端 `tsc --noEmit -p apps/mobile/tsconfig.json`、定向 ESLint（零告警）、mobile guardrails、architecture gate（246 服务端模块）、提交 diff whitespace 检查均通过。
- 额外独立测试文件 tsc 检查未全绿：只报告现有共享 `scripts/postgres-verification-policy.ts:43` 的 TS2741，`Object.fromEntries` 返回值缺少 `ProcessEnv.NODE_ENV`。D4 文件无剩余类型报错；已报总控，未修改共享脚本。

复跑定向集成测试需要独立合成数据库，通过原 `PHYSICAL_D3_DATABASE_URL` 专用变量，或已有隔离 runner 的验证环境；没有读取 ambient DATABASE_URL。命令：

```text
node node_modules/vitest/vitest.mjs run tests/integration/physical-commerce-mobile-postgres.test.ts tests/unit/physical-commerce-payment-recovery-owner.test.ts tests/unit/physical-commerce-mobile-runtime.test.ts
```

本轮自有容器 `ido-parallel-d4-c255-pg`，ID `2bbe70dbb80b04597f51919040d3dfdc174afcf9dd36494b246585af77e5fbdd`，标签 `codex.owner=d4-c255`，仅 `127.0.0.1:56440`。测试后核对 ID/标签/端口，再删除该容器及匿名卷，确认不存在。

## 范围与集成注意

沿用现有 tokens、中文文案、按钮禁用语义、响应式样式；未改视觉设计。这是 DOM native boundary 下的交互/协议证据，不构成真机布局、动态字号/读屏矩阵、原生 SDK、二进制或真实支付验收。

总控还需合入 App 根 Provider 接线，候选 runtime 则仅在其明确 composition 中注入。恢复仅限同会话跨页，不提供跨进程恢复。共享 bootstrap/worker/API/迁移/根配置/锁文件未修改。50 个冻结历史 WIP 的路径、字节、SHA256 和未暂存状态检查通过。

## 独立审查修复：中断的并发渲染

B 的独立审查发现原实现 render 内 dispose 旧 scope：A→startTransition B 且 B 子树 Suspense 未提交时，会提前破坏仍显示的 A。修复将旧 scope 的永久失效移入 layout effect，以 committed ref 跟踪实际已提交的 owner；StrictMode generation 清理保护保留。

新增两项真实卡片→HTTP/PG 回归都先在旧实现上失败，再于修复后通过：B 挂起期间 A 引用完整且可用；取消 B 回 A 后，原生返回仍完成服务端查单并显示已确认支付；提交 B 后，A owner 立即关闭，迟到原生返回不能查单或重新付款。既有账号/runtime/订单/卸载失效覆盖保持通过。

最终定向结果：PG **27/27**、owner **2/2**、runtime **6/6**，合计 **35/35**；mobile tsc、定向 ESLint 零警告、mobile guardrails、冻结 WIP 检查通过。仅本次修复相关测试重跑。

## 独立边界修复：临时禁读保留同会话引用

新增 `paymentRecoveryBinding(session)` 仅决定引用生命周期：authenticated、有效稳定 binding、保留的非终态账号且 operation 非 sign-in/sign-out 时保留。临时 accountRead loading 或 update-profile/update-preferences/refresh 不清引用。身份失效、退出、缺失 binding/account、账号 deleted/deletion_executing 返回 null；换 binding 仍由 Provider 隔离。

`paymentReadBinding` 完全不变，实际卡片继续据此暂停 controller 和全部付款/读取操作。总控负责 App Provider 改用 `paymentRecoveryBinding`（此提交仍不改 App）。实际卡片测试将三个临时操作逐一切换：禁读期间保留原引用且没有请求，ready 后按原 key 只发 GET、无重复创建/交接。

验证：PG **28/28** + owner **2/2** + runtime **6/6** = **36/36**；Node policy/presentation **37/37**（新增两项生命周期边界）；mobile tsc、定向 ESLint 零警告、mobile guardrails、冻结 WIP 均通过。
