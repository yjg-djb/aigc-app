# B36 图片读取取消信号兼容修复

## 已定位的客户端缺陷

手机基线由 UI 任务核对为 B36 / iOS 0.1.0(7)，源码 `969940dc36619981a0667faf7371e6f882ff65f8`。
本修复从服务端交接基线 `6ccc6598a` 开发，合并时只取本提交的差异，不能覆盖 B36 文件。

React Native 0.86.2 的 `Libraries/Core/setUpXHR.js` 使用 `abort-controller`。
用 B36 实际安装依赖运行，其 signal 的 `aborted=false`、`typeof throwIfAborted=undefined`、`typeof reason=undefined`。
Expo 57.0.10 `src/winter/AbortSignal.ts` 只补静态 `timeout/any`，没有补 `throwIfAborted`。

`agentClient/images.ts` 在模特图片请求之前直接调用此缺失方法；`privateImageResponse.ts` 在流读取前和每个块后也调用它。
因此即使模特目录正常，图片调用仍在客户端失败。独立 API 日志摘要显示 22:00–22:13 CST 目录请求均 200，没有相应 content 请求。
这不是完整公网图片响应验收；手机修复后仍需检查 content 200、原 PNG 哈希和 RN Image 实际显示。

新增 `platform/network/assertNotAborted.ts`，依据原生已有的 `aborted` 检查取消状态。
现代 signal 保留原始 `reason`；RN 缺少 reason 时抛出 `MobileApiError(kind=cancelled, code=REQUEST_CANCELLED)`。
只替换上述三处调用，不修改 UI、字体、位置、尺寸、文案、Expo/原生依赖、B36 无 btoa 编码或图片错误回调。
鉴权、会话隔离、Content-Length、私有缓存策略、到期、8 MiB、字节签名与流分块限制均保留。

## 验证

- `node --test apps/mobile/scripts/native-private-image-abort.test.mjs apps/mobile/scripts/ai-private-result.test.mjs`：51/51。
- 新回归覆盖 RN 缺方法下读取、请求前取消、流中取消并释放 reader、下载后取消不发布图片、现代 reason 保留。
- `node scripts/check-mobile-guardrails.mjs` 与 `node scripts/check-mobile-staging-build-binding.mjs`：通过。
- `tsc --noEmit -p apps/mobile/tsconfig.json`：通过。
- 新工作树无依赖，bundled pnpm 为 11.19.0，不符合仓库 11.9.0；未安装或升级。以上验证复用 f53f 已安装的固定 TypeScript 与同版本移动端依赖（本地临时 resolver/junction）。
- 未构建、未发布、未真机验收。交由「IDO｜UI/UX 真机优化」在 B36+键盘提交 `a1c8369f` 上统一合入与验证。

## 服务端现状与剩余任务

只读检查仍为 revision161，文字已用4/30，出图与视觉各已用2/30。本诊断付费调用0、数据库修改0、服务修改0。

- 默认模特 `d8f91716-536a-5625-abbc-cb78a64c033c` 的原素材 available，1,839,859 bytes，到期 2026-09-14 20:00 CST。
- 两张 completed 作品存在 confirmed design，但私图分别在 9/11 20:04:26 和 22:04:36 CST 到期。不能把状态字段 active 误当仍可用，也不能将旧图片改到期冒充正式恢复。
- 创作 `3a3a5e0d-d525-5435-88d0-3b7737f6cc79` 与展示 `15a20538-4a28-5eb2-8365-837f8b4a4b8d` 仍 processing / reserved / upstream_failed；未清理、退款或重试。
- 创作 Agent `0141d7bc-5fcc-469f-8815-22b55071d484` 失败于 image 校验；已有视觉回执有 missing requirements，后续回执 hard_constraints_satisfied=false。保持真实质量门槛。工作流当前遗漏校验失败的 node_failed 细节，需要另行修复诊断。
- 单件/上衣裤子同模特试穿、本人上传、需求到同页实际生图仍需真实完整验收，不能以本图片兼容修复替代。

相关只读摘要：`AI-creation-showcase-jobs-readonly.json`、`AI-creation-showcase-tasks-readonly.json`、`AI-creation-vision-flags-readonly.json`、`AI-model-image-ingress-readonly.json`。仅选取状态/分数/节点，不含凭证、原始提供商日志或图片字节。
