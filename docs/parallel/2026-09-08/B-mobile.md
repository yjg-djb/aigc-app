# B：主 App 导航与会话

2026-09-08。本线两个有界代码阶段已完成，等待总控集成；本记录不是原生、发布或真实业务验收。

## 分支与提交顺序

- 基线：`7a21b06e24d26fb61262aaaec666c3410d1ad8fa`。
- 分支：`codex/parallel-b-20260908`；工作区：`C:/Users/pp/.codex/worktrees/09f8/app-ui-opt`。
- 先合并 `587d895` — `fix(mobile): isolate root navigation by session ownership`。
- 再合并 `ce0b0a3` — `fix(mobile): suspend hidden screen reads and fence continuation races`。包含总控第一轮审查的两项深链竞态修复，应按完整 bundle 审查。
- 最后合并本交付记录提交。没有自行合并其他线，也没有修改总控工作区。

## 第一阶段：账号所有权

实际缺口仍在：根 `routeStack`、`selectedOrderId`、局部草稿与详情选择原先没有统一账号清理。现由集中会话下的 `ConsumerSessionNavigation` 按 session binding 与退出开始重建导航子树，一次提交清除旧账号路由、选择、子组件和读取作用域；普通同会话刷新不清空导航。

登录前受保护深链继续使用现有 SecureStore 编解码、会话匹配、有效期和权威查询语义。新增串行存储队列跨导航子树重建保留，避免迟到写入与消费相互覆盖。旧组件异步结果不得导航新账号。冷启动 URL 只允许当前 App 实例领取一次，不再依赖仅 1500ms 的暖链去重窗口；匿名冷启动通过安全续接存储完成登录续接。消费 effect 不再被同账号 refresh/update-profile 中断，并在失效时释放 in-flight 标志。

## 第二阶段：页面焦点

主页面仍挂载以保留原操作意图，但详情覆盖时获得明确失焦，且退出可访问性树。`ScreenFocus` 同时考虑导航焦点与 AppState 前台状态。请求 gate 传递 AbortSignal，在发出请求及接受响应时验证可见页面作用域，取消/拒绝迟到读取，不实现重试或写入调度。

- AI 任务停止轮询、取消在途读取；返回等待旧操作释放忙碌状态，再 GET 恢复。
- AI 草稿保留未确认命令、内容、版本及原幂等键；返回仅 GET 当前草稿或 by-idempotency 查询，绝不自动 POST。显式重试继续原键。
- AI 列表停止读取，返回按权威状态重读。私有图片失焦/后台清除预览并取消读取；回来仍需显式重新加载，不自动撤权。
- 内容流、市场、个人作品、通知关闭隐藏读取，丢弃旧页响应，返回重读。通知偏好未确认命令保留原键并呈现待核对状态，不在返回时自动写入。

## 文件范围与接口影响

- `apps/mobile/App.tsx`。
- 新增 `apps/mobile/src/platform/navigation/{protectedLinkOperations.ts,screenRequestGate.ts,ScreenFocus.tsx}`。
- 相关 hooks：`features/create/{useAiTaskRecovery,useAiDesignDraft,useAiDesignList,useAiPrivateResult}.ts`、`features/content/usePublicContentFeed.ts`、`features/market/useMarketCatalog.ts`、`features/publication/useOwnedContentPublications.ts`、`features/profile/useNotificationCenter.ts`（均位于 `apps/mobile/src/`）。
- 总控明确批准 `apps/mobile/src/shared/messages/zh-CN.ts` 仅新增 `screenFocus` 两条集中消息。
- `apps/mobile/scripts/mobile-contracts.test.mjs` 仅更新受影响装配源码断言，没有注册新根套件或弱化语义。
- 新增 `apps/mobile/tests/{navigation-lifecycle.config.ts,native-test-boundary.tsx,navigation-session.test.tsx,screen-focus.test.tsx}`。
- 本记录。无 server/API/schema/payment adapter/native/config/package/lock 变更。

没有新增公共服务端接口。总控已决定合并后统一将本专用测试配置接入根 test:unit，并从普通 jsdom 发现中排除该目录；本线未改根 package/vitest。

## 验证与准确边界

- `node node_modules/vitest/vitest.mjs run --config apps/mobile/tests/navigation-lifecycle.config.ts`：**21/21**。10 项实际 App TSX 装配，11 项实际 hooks/controller/repository 装配。包含 A→退出开始→登出→B、直接换号、迟到安全存储消费、匿名冷/暖登录深链、超过 1501ms 且中间处理另一 URL 后不重放初始 URL、消费中刷新/资料更新、详情覆盖/返回、立即往返、私有图片后台迟到、停止轮询、草稿与通知原键恢复。
- `node --test apps/mobile/scripts/mobile-contracts.test.mjs`：**890/890**。
- `node node_modules/typescript/bin/tsc --noEmit -p apps/mobile/tsconfig.json`：通过。
- `node scripts/check-mobile-guardrails.mjs`：通过。
- 本线源码与新增 TSX 测试 targeted ESLint：**0 errors / 14 warnings**，未禁用规则。警告包含现有/沿用的 effect 内状态更新模式及测试边界导出提示；不是零警告声明。
- 本线差异 `git diff --check`：通过。
- 仅复用本机现有固定依赖，以工作区 junction 引用；Node 24.19.0、TypeScript 6.0.3、Vitest 4.1.10。专用测试通过根 React 18.3.1 DOM renderer 执行真实 hooks/TSX，并在 RN/会话/安全存储/HTTP边界使用明确合成实现；**不是 React Native 0.86.2 / React 19.2.3 真机运行证明**。移动主工程类型检查使用其现有固定类型依赖。未安装或升级依赖，未访问真实凭据。
- 初次 bootstrap 因 Git 元数据写权限失败，自动审批后切到指定分支；第二次因 Windows CRLF 与 blob 原字节比较断言失败。总控修正 bootstrap 后原命令幂等续接成功，没有 reset、清理或更改 Git 配置。
- 冻结上下文为 **18 modified + 32 untracked**。初始化及提交前核对全部 50 项 SHA256、字节数和 Git 状态，保持原身份；`bootstrap.mjs`、`database.ts`、`scripts/rehearsal/image-tar.ts`、`apps/mobile/README.md` 等保护文件未编辑、暂存或提交。最终测试环境含这些历史 WIP，不能声称干净发布来源。

## 未验与交接

本线未执行根全量回归，由总控合并后统一进行。当前主 App 本次 Android/iOS Development/Release Build ID、签名安装包、设备型号/系统及本版本设备回归记录均未提供；没有新的主 App 设备验收证据。原生 SDK 准入、SafeArea 专项、原生返回手势与真实 VoiceOver/TalkBack 焦点、签名构建分发、商店/备案、真实 AI/付款/退款均未验且未操作。没有将旧 Spike、Expo Go、DOM renderer 或合成 HTTP 结果作为这些项目的通过证据。

通过 `send_message_to_thread` 向总控任务 `01a0724e-5f13-7d10-a67a-c720d6fb54fa` 直接交付分支、提交顺序和验证范围，后续集成与真实设备/Build ID 缺口由总控汇总。

## 追加复审修复：草稿子视图的任务可见性

总控完整复审发现 `ConnectedCreateScreen` 条件显示草稿工作区后，任务 hook 仍挂载；仅手动 pause 不足以阻止 AppState 回前台后的自动恢复。专门的实际 ConnectedCreateScreen 装配测试在旧实现下复现：草稿仍打开时，前台回归后旧任务请求由 1 次增至 8 次（含轮询）。

本追加提交仅扩展 `ConnectedCreateScreen.tsx`（总控明确授权）、`useAiTaskRecovery.ts`、`ScreenFocus.tsx` 的可见性边界：草稿打开状态作为 `visible=false` 传入任务 request gate，与根导航焦点和 AppState 相与。保留原任务引用与状态，打开草稿关闭读取作用域；后台再前台不重开。关闭草稿时才等待旧操作释放并 GET 恢复，没有 POST、创建任务或付款动作。

新增 `apps/mobile/tests/connected-create-focus.test.tsx`，使用真实 ConnectedCreateScreen、任务 hook/controller/repository，仅替换子工作区展示和平台/HTTP边界；覆盖已有任务轮询、初始读取未返回两种情形。已更新专属 native fixture 以驱动组件的真实输入和按钮回调。

追加后专用装配 **23/23**（此前 21 项全部保留，加 2 项 ConnectedCreateScreen 装配）；移动契约 **890/890**、移动严格类型、guardrail 与差异检查通过。追加文件 targeted ESLint **0 errors / 8 warnings**。本提交在 `bdd1e64` 之后合并，准确 hash 通过总控交付消息提供。上文 DOM renderer/合成边界、真实设备与 Build ID 未验范围均保持。
