# App 双 Agent 任务客户端

这是新 `/api/ai/agent-tasks` 合同的纯 TypeScript 客户端。创作与展示各有创建入口、价格和任务归属；不使用旧 `design/sessions`、`display/sessions` 或 `agentContractDecoder`。它可注入现有 `MobileApiClient`，没有 fetch、原生依赖、凭据读取、轮询器或全局状态。

## 接入顺序

实现现位于 `apps/mobile/src/shared/ai/agentClient/`，本目录保留兼容重导出。手机 `useAgentWorkspace` 通过既有 typed network 与页面活动门禁调用，不新增 npm 包、原生依赖或 Metro 配置。两端本地 Metro 导出已验证包含新客户端。

```ts
import {
  createAgentAppClient, prepareCreative, commandReference,
  restoreCreateCommand, decodeReference, prepareConfirmation, prepareDisplay,
} from "./index.ts";

const agents = createAgentAppClient({
  accountId,
  transport: existingMobileApiClient,
  assertSessionBinding, // 现有会话的生命周期检查；退出/换号/重登或销毁后抛错
});

const policies = await agents.policies(signal);
const command = prepareCreative(accountId, creationKey, policies.creative, {
  projectId, requestText, productType: "ski_jacket", constraints: ["保留口袋"],
});
const reference = commandReference(command);
// 必须先通过现有按账号分区的草稿 repository 原子保存 command + reference。
// 保存失败不提交；原键由现有 UUID 边界提供，SDK 不生成或替换它。
await persistPreparedCommand(command, reference);
const receipt = await agents.create(command, signal);

// 超时/回执丢失/退出重进：还原已保存引用，只查询原任务。
const restored = decodeReference(storedReference);
const task = await agents.get(restored, signal);
// 如需用户明确重放同一创建请求，使用原命令；禁止改价格、参数或换新键。
const originalCommand = restoreCreateCommand(storedCommand);

// 仅服务端 completed 且返回设计版本时可准备确认。
const confirmationCommand = prepareConfirmation(accountId, confirmationKey, task);
await persistConfirmationCommand(confirmationCommand);
const confirmed = await agents.confirm(confirmationCommand, signal);
await persistConfirmedDesign(confirmed);

const models = await agents.models(undefined, signal);
const display = prepareDisplay(displayKey, policies.display, confirmed, {
  modelId: selectedModelId, outputs: ["model_display", "scene"], scene: selectedScene,
});
await persistPreparedCommand(display, commandReference(display));
await agents.create(display, signal);
```

上述 `persist*` 是调用方已有 repository 的接入位置，不是本 SDK 提供或已接好的存储实现。命令包含用户创作文字，须遵守现有账号分区、退出清理和脱敏规则；不能写入日志、分析事件或路由参数。参考编号只恢复服务器任务，不能恢复本地“已完成”业务状态。

`confirmed.design.taskId` 是原 Python 创作任务号，可能不同于 App `source.id`。`prepareDisplay` 保留它及版本/摘要，服务端再次校验确认记录、账号、项目和模特权限。`model_display` 必须选目录 UUID；只选 scene/poster 时 `modelId` 必须为 null。当前合同没有多轮对话或三视图保证。

## 查询、取消与显示

- `get(reference)` 验证任务号、项目、Agent 类型；原 `list(projectId)` 继续返回最近最多 50 条。新增 `history()` 返回本账号跨项目历史，`history({ projectId })` 限定项目，每页最多 50 条及 `nextAfter`。有下一页时显式调用 `history({ projectId, after: page.nextAfter })`，没有项目筛选则省略 projectId；返回 null 时结束。服务端按不可修改的入队顺序分页，不能用 updatedAt 重新排序后生成游标。
- 历史条目可用 `taskReference(accountId, item)` 构造引用，再调用 `get` 恢复最新状态。账号/项目变化时重置现有 Query 的分页状态；新建任务从第一页刷新。404 游标错误保留给现有错误处理，不自动换游标、回到第一页或创建任务。历史接口不替代草稿保存，也不会恢复未提交到服务器的本地输入。
- `models(after?)` 返回最多 100 条及 `nextAfter`；有游标时显式请求下一页，不自动拉全库。
- `cancel(reference, key)` 只接受用户明确操作。先在现有 repository 保存取消键，响应丢失时查询原任务；服务端 `canCancel` 是提示，最终以取消回执和已释放积分状态为准。不能把网络失败当取消成功。
- 所有写入采用 `replayPolicy: "never"`，不在 401 或弱网时自动重发。安全 GET 可使用现有认证刷新。404、价格变化、未知结果保持原错误，不换键再创建。
- SDK 不轮询、不缓存服务器任务。调用方在页面可见/恢复时查询，并使用既有请求取消和请求序号规则丢弃同会话内较旧响应；退出或换号需使 `assertSessionBinding` 失效，传入 AbortSignal 取消未完请求。同一账号重新登录也必须有新的会话绑定。
- 传输层 `MobileApiError` 原样抛出；合同/归属错误为 `AgentAppClientError`（`kind=protocol`、固定 code、`retryable=false`），由现有错误映射边界处理。
- `assets` 只包含已验证的任务私有路径。展示前调用 `visibleTaskAssets(task, Date.now())` 过滤到期素材，并在媒体 404/失效后重查任务；不得把历史预览当作任务仍可用的依据。

## 已接入的手机边界

SDK 已提供 `taskImage(reference, assetId, signal?)` 和 `modelImage(catalogModel, signal?)`，仍调用所注入网络客户端的 `responseType: "private-image"`。任务图下载前后都查原任务，只有仍为 completed 且所选素材未过期才返回 `{ dataUri, expiresAt }`；服务端查询失败、删除、取消或会话改变均不返回图片。模特使用目录中的完整条目，不接受任意 URL。所有请求都是有鉴权的 GET，不生成或扣费。

```ts
const preview = await agents.taskImage(reference, selectedAssetId, signal);
const modelPreview = await agents.modelImage(selectedCatalogModel, signal);
```

预览只交给当前页面内存，不能放入任务 JSON、草稿、Query 持久化、全局状态、日志或分享载荷。返回期限取图片响应期限、任务期限和返回时刻后 60 秒的最早值。现有页面/controller 需按 `expiresAt` 清空，离页/后台/换号时取消请求并释放内存；重新查看显式调用读取方法。SDK 不创建定时器或缓存，也不能撤回调用方已保存的字符串；预览不能证明任务仍可用。

手机平台网络边界现已采用 `isAgentPrivateImagePath` 同时支持创作、展示与系统模特三种私有路径，继续使用原响应读取器。页面只保留当前视图内存中的预览，60 秒上限、后台、离页及账号替换均会清理；不存在第二个下载器。

手机页面、在线草稿、Metro 打包与私有预览适配已接入；未引入 SQLite 离线草稿。当前 Android/iOS Development/Release 包仍需真机验收。调用记录中的积分是 App 任务预留/结算，不是模型供应商人民币成本。

## 可重复验证

```sh
node node_modules/typescript/bin/tsc -p tsconfig.agent-app-client.json
node node_modules/typescript/bin/tsc -p tsconfig.agent-app-client-tests.json
node node_modules/vitest/vitest.mjs run tests/unit/agent-app-client.test.ts
node node_modules/vitest/vitest.mjs run tests/unit/agent-app-images.test.ts
```

跨进程套件为 `tests/integration/agent-app-python-e2e-postgres.test.ts`，需专属 loopback PostgreSQL 与原 Python 环境；其启动变量与隔离检查见测试文件及本批交付记录。测试使用实际移动网络客户端、实际 App HTTP、原 Python 两条工作流和 PostgreSQL，但供应商、审核、对象存储仍为合成传输，不是付费模型或真机验收。

## 手机在线草稿流程（2026-09-09）

`connectAgentAppClient` 通过受保护 `/session` 获取真实账号 ID；手机网络的 `expectedSessionBinding` 在读取令牌后核对原会话，防止一系列操作中途换号。

`saveDraft(command)` 保存不可变命令，不预留积分；`drafts(after?)` 在重启后分页发现本账号待生成请求；用户核对费用后调用 `submitDraft(draft)`，服务端只使用已保存的原键与原输入。待生成请求保留 7 天，每账号最多保存 100 份未到期请求，服务端清理到期/已注销账号内容。没有离线存储或 SecureStore 业务数据。

提交回执丢失时保留原请求，刷新先查询已知任务 ID；未确认前不能在当前流程换一份请求。页面恢复不自动提交。确认设计采用源创作任务 ID 作为确认幂等键，重新进入展示页后可重放同一确认。历史和草稿每页 50 条，模特目录每页最多 100 条；手机翻页替换当前页，不无限累积账户数据。

服务器需显式安装完整 `0115_agent_app_draft_candidate` 迁移清单，并把 Agent 路由挂到与账号服务共用的应用 API 入口。本批没有替换既有部署绑定或开放真实付费调用。完整证据见 `docs/parallel/2026-09-08/functional-next/A2-A3-双Agent手机页面接入.md`。
