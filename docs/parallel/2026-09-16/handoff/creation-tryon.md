# 创作、草稿、试穿交付冻结清单

核对日期：2026-09-16。仅只读汇总；唯一后续 iOS 构建由 24d1 负责。此次未变更服务、数据库、额度、签名或任何源码，也未创建/上传构建。

## 精确交付与集成基线

| 交付 | 本地目录 | 冻结 HEAD | 应选择的提交 |
| --- | --- | --- | --- |
| 手机作品读取、创作结果和草稿 | `C:/Users/pp/.codex/worktrees/f45d/app-ui-opt/.tmp/mobile-content-drafts` | `e9de9b9e627250d1845f263412339b2c00e5a3b3` | 单提交 `e9de9b9e627250d1845f263412339b2c00e5a3b3`，父提交/B37基线 `d383b16bf895709f1413b39fbfcd75eeb3286ed0` |
| 草稿服务 | `C:/Users/pp/.codex/worktrees/f45d/app-ui-opt/.tmp/designer-drafts-server` | `c7cb0512973411da4f8d3c9fc0f0a5e8de688468` | 实现 `743766d7785a6a5c8c3853d6ef62a18704f54bbf`，交付补充文档 `c7cb0512973411da4f8d3c9fc0f0a5e8de688468`；二者从管理基线 `52d3ca128` 追加 |
| 试穿用户确认门槛 | `C:/Users/pp/.codex/worktrees/f45d/app-ui-opt` | `15175e74cc78b308bd32a0461df3b972df843a8c` | 仅提交 `15175e74cc78b308bd32a0461df3b972df843a8c`；父提交 `6d16b6771` |

三个目录本次 `git status --short` 均为空，没有未提交源码补丁。此文件只是被忽略的交付附件。依赖 junction、`.tmp` 中测试配置/合成结果/历史交付包不属于待集成源码。

不要直接 merge f45d 整分支或应用 `52d3ca128..15175e74c` 整段：两支提交历史不同，且存在管理/账号/商品等反向差异。新确认门槛提交可单独选择。手机补丁基于实际 B37，须保留 B37 已有基础和 24d1/cf6a 后续批准的登录、交易修改，不能用旧手机目录整体覆盖最新实现。

## 手机单提交文件范围

下列路径均相对手机交付目录：

- `apps/mobile/src/features/agents/useAgentWorkspace.ts`
- `apps/mobile/src/features/create/CreateConversation.tsx`
- `apps/mobile/src/features/create/CreateDraftsPanel.tsx`
- `apps/mobile/src/features/create/CreateScreen.tsx`
- `apps/mobile/src/features/create/designerAutosave.ts`
- `apps/mobile/src/features/create/designerSessionController.ts`
- `apps/mobile/src/features/create/useDesignerSession.ts`
- `apps/mobile/src/shared/ai/agentClient/types.ts`
- `apps/mobile/src/shared/ai/designerClient/{drafts,index,types}.ts`
- `apps/mobile/src/shared/api/runtimeCompatibility.ts`
- `apps/mobile/src/shared/messages/designerDrafts.zh-CN.ts`
- `apps/mobile/tests/ai-canvas-generation.test.tsx`
- `apps/mobile/tests/create-canvas.test.tsx`
- `apps/mobile/tests/designer-client.test.tsx`
- `apps/mobile/tests/designer-controller.test.tsx`
- `apps/mobile/tests/designer-drafts.test.tsx`
- `apps/mobile/tests/native-test-boundary.tsx`
- `tests/unit/mobile-runtime-compatibility.test.ts`
- `docs/optimizations/2026-09-14/mobile-content-drafts.md`

行为：接受已审查 0123 服务，修正登录与作品读取无关的版本拦截；新登录/重新打开不自动恢复历史交流；保存后的空闲会话 30 分钟后通过草稿恢复；AI 额度旁有草稿；500ms 云端自动保存、有版本/幂等/冲突处理；画布只读当前任务；读取草稿和图片不触发生成；准备后未生成的草稿需显式点击并显示积分。

## 服务端文件范围

草稿实现：

- 新增 `server/api/routes/designer-draft-routes.ts`
- 新增 `server/candidates/designer-draft-{configuration.mjs,configuration.d.mts,service.ts,upgrade.ts}`
- 新增 `server/storage/postgres/designer-draft-candidate.ts`
- 局部装配 `server/bootstrap.mjs`、`server/candidates/agent-app-{api-configuration.mjs,configuration.ts,host.ts,migrations.ts,resources.ts,runtime.ts}`
- 相关 PostgreSQL/配置/schema-gate 测试和草稿交付文档一起保留。

确认门槛的单提交共 5 文件：

- `server/storage/postgres/display-try-on-repository.ts`
- `tests/integration/try-on-work-confirmation-postgres.test.ts`
- `tests/integration/display-try-on-postgres.test.ts`
- `tests/integration/display-try-on-v2-postgres.test.ts`
- `docs/optimizations/2026-09-15/try-on-work-user-confirmation.md`

此门槛无迁移：分页前过滤用户确认，精确读取/内容读取/capture/受理和调度前 admitted 都复用同一来源解析；校验 owner/generation/task/version/identity，重复确认不重复作品。保留私有结果撤权、到期、哈希与锁。

## 服务/schema 依赖与阻塞

1. 草稿原候选为 `0124_designer_draft_workspace`，**与 cf6a 的 `0124_cart_design_selection` 冲突**。cf6a 已报告后续占用 0125—0134；不得把原草稿升级脚本直接运行到这些新清单，也不能自行把某个未核对编号当空位。本次只指出冲突，不改号、不改旧账本或 checksum。
2. 草稿原升级计划限定精确 0123→0124，Host/Companion 的草稿开关和 schema 必须一致。统一编号/顺序后需同步升级计划、完整迁移组装、服务 schema 配置/健康门禁、Mobile `runtimeCompatibility.ts` 及其测试。手机白名单目前只到自己的草稿 0124，不能直接连接 0134。
3. 保留管理环境已有 0001—0123 历史与内容数据。按 24d1 本次提供的线上状态，当前服务仍为 0123；此前用户反馈的草稿修复不能靠只构建手机实现，需先接通上述 GET drafts、GET/PUT draft 服务并验证权限与协议。
4. 试穿确认门槛要求相关服务进程均更新；本提交没有修改数据库旧 `try_on_item_authorized` 函数，不能声称数据库直写或未升级服务也具备新门槛。
5. 定制购物车试穿解析曾仍取原商品/规格图，未由本任务修复。cf6a 负责其选择/交付衔接。旧 Web generationId 不能直接当新版确认作品。
6. 本任务的草稿仅保证已成功云端保存的文字/属性/任务关系；未成功保存即杀进程的输入没有离线持久性。图片仍按原保留期/撤权规则处理，没有恢复过期文件。截图中具体图片原因未获线上账号级验证。
7. cf6a 的图案/面积/私有发布链属于其另行交付，本任务未合入 C31—C44。最近所报 `ef2adace1` 仍缺真实商品底图与 Designer 编译器接线；不要仅为手机构建启用 `independent-graphic-v1`。cf6a 负责单独的面积验收额度，本任务不调整或复用。
8. 新服务组合、新安装包尚无本任务真机验收。原真实创作/试穿验收为 2026-09-13 的历史证据，不能代替这次登录、作品、草稿、重启、切号及结果到期验证。

## 不应纳入或覆盖

- 不整分支覆盖 24d1 账号/注册未提交修改，不回退管理域、店铺商品数据或市场配置 version2。
- 不把 `.tmp` 旧运行切换包、密封凭据、环境文件、生成结果、IPA、依赖 junction 放进 App 归档。
- 不重复套用旧 0121 的部署脚本或旧 30 次验收额度；不因本次构建恢复过期 AI 额度。
- 不把 Python/server 代码打进手机 JS；后端修复另行集成并检查部署版本。
- f45d 旧生成优化 `3ba6da45544bba35aa5abb56a107be21c034c0e4` 与结果适配 `77dca4f0c67999447dea45e1221564e50ef692ce` 在 2026-09-13 曾上线。若重建服务，只核对需要的代码差异并保留 cf6a 局部扩展，不整文件覆盖 ImageAgent/Ark；这两项不是本次新的手机补丁。

## 已执行检查（均为对应冻结版本的历史记录，本次未重跑）

- 手机创作/草稿/画布/生命周期 64 项，运行时兼容 57 项，移动合同 917 项通过；移动 TypeScript、mobile guardrails、staging build binding 通过，新草稿模块 ESLint 通过。
- 草稿服务 PostgreSQL/HTTP/迁移与配置 16 项，既有 API/管理/schema-gate 43 项通过；服务 TypeScript 和新增模块 lint 通过。
- 试穿确认门槛 4 测试文件共 64 项通过，含 8 项新增真实 PostgreSQL/HTTP 检查；服务 TypeScript、修改文件 lint、diff 检查通过。数据库是本机合成隔离库，测试后清除。
- 旧 Agent 优化 222 项 Python、相关严格 mypy/ruff 通过；是真实出图之前的旧版本证据，不覆盖 cf6a 新图案生产能力。
- 新的合并源码必须自行重跑适配后的相关检查；本清单不宣称各自通过等于组合通过。

## 最近可核实的 iOS 基线与签名复用

来源：手机交付目录 `docs/parallel/2026-09-12/B37-main-app-build.md`、`B37-ipa-static-review.json`、`apps/mobile/{app.config.mjs,eas.json}`。

- B37 固定源码 `51fd051e26082201d6fc9ce829488518868426a7`，交付文档提交 `d383b16bf895709f1413b39fbfcd75eeb3286ed0`；版本 `0.1.0 (8)`，最低 iOS 16.4。此为本任务可核实的最近成功基线，不代表查询了 EAS 最新构建号。
- 原 EAS 项目 `ido_pp/ai-personalization-mobile`，projectId `e7b675bc-a14b-4ff1-9f91-4cfaf08562d3`；bundle `com.fcztcx.mobile`。
- 使用 `internal-release`：`distribution=internal`、`developmentClient=false`、remote appVersionSource、autoIncrement。沿用原 AD_HOC 签名、同团队、已有 1 台登记 iPhone，`--freeze-credentials`；不新建应用身份或签名，不在此发送 UDID/证书私钥。
- 原 API `https://staging.fcztcx.com/mobile-candidate/app-api`；OIDC issuer 为同域 `/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867`。普通回调 `fcztcx`，支付宝回调 `fcztcx-alipay-pay`；必须结合新目标环境重新核对，不从旧 manifest 自动继承。
- 仍是 React Native New Architecture/Hermes，OTA disabled；支付宝依据 ADR-0005 限定内部体验候选 `alipay-ios-internal-20260912-v1`，不等于 SDK 已生产准入。
- 可复用核验实现：`scripts/eas-ios-existing-credentials.cjs` 与 `.pins.json`、`scripts/eas-ios-single-build.cjs`、原归档检查。`eas-ios-main-candidate-b37.cjs` 已绑定旧源码/manifest 且旧单次构建许可已使用，**不能直接再次执行该 launcher**；应由 24d1 为本次用户授权的唯一新包生成新的冻结清单/单次回执并保留签名检查。
- 历史构建 ID `17e9fe4a-cdde-4584-b8d2-eb88eddcb2ff` 已 FINISHED；当前签名状态、登记设备和递增 buildNumber 须由唯一构建任务读现有 EAS 状态确认。本任务未查询或修改云签名，也未启动构建。

本轮冻结后 f45d 不再主动修改上述源码，待统一集成审查反馈。文档及提交可直接从共享 Git 对象/上述目录只读取得。
