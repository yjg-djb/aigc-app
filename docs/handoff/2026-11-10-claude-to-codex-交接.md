# Claude → Codex 交接（2026-11-10）

> **2026-11-11 状态更新：** 本文的旧时间表和待办状态已由[上线现状与下一步推进](../../deliverables/launch-plan-20261111/上线现状与下一步推进.md)接续。网站/APP 备案及商店账号已完成；软著已提交；服务与安装包更新至 iOS 35 / 安卓 27。请先读新台账，以下保留作历史追溯。


用户决定：后续工作先由 Codex 做，遇到困难再找 Claude。本文件取代 2026-11-04 的交接文件中的“现在的状态”和任务列表；工作方式沿用。

## 开工前必须读完

1. `AGENTS.md`（与本文件冲突时以它为准）。
2. 本文件。
3. `docs/handoff/经验教训与规则.md`。规则 R1–R15 违反即停；第二节是发布前的强制检查清单。
4. 用户的步骤表：主仓库 `deliverables/launch-plan-20261110/2026-11-10-你的工作与上线步骤.md`（在 `C:/Users/pp/Documents/Codex/ido-claude-full-20261013` 下）。
5. 真机验收清单：主仓库 `deliverables/mobile-build-20261110-v1/真机验收清单-iOS34-安卓26.md`。

## 一、工作方式（每个任务都适用）

1. **一次只做一个任务**，按第四节的顺序。做完交付，等用户说“继续”再做下一个。
2. **分支**：从 `claude/unified-mainline` 最新提交新建 `codex/<任务号>-<简名>`。工作区 `C:/Users/pp/Documents/Codex/ido-account-deletion` 是统一主线；不要再在主仓库工作区（`ido-claude-full-20261013`，旧分支 `claude/mainline-unification`，里面有未提交的微信支付改动）开发。交付文件放主仓库的 `deliverables/`，用户的文件面板在那里。
3. **只改任务允许的范围**。要改别的文件，先停下问用户。
4. **不能做的事**：
   - 未经用户对这一次构建明确批准就构建安装包。批准用过即失效，重试也要重新批准。
   - 未经预览批准改 APP 界面布局或组件。
   - 自己连服务器。服务器命令一律由用户执行，你只准备经过检查的命令和预期结果。
   - 推送 GitHub。
   - 输出或提交密钥。
   - 使用 `reset --hard`、`clean`、`checkout -- .`、`add -A`。
5. **卡住就停**：同一问题试 2 次不行，停下报告并附报错原文。不准绕开测试或门禁，不准用假成功、静默回退、`any`、关闭检查。
6. **回复用户用中文**：先说结论，再说用户要做什么。文件用可点击链接，不用代码样式写文件名。
7. **交接时**：在 `docs/handoff/经验教训与规则.md` 追加新教训。

## 二、现在的状态（2026-11-10，已核对）

### 代码

- **统一主线**：`claude/unified-mainline`，工作区 `C:/Users/pp/Documents/Codex/ido-account-deletion`。
- 构建 v14 的源码是 `2147930e1`；之后只有构建记录类提交。
- 检查点标签：`checkpoint/build-v14-before-20261110-2147930e1`、`checkpoint/retained-tabs-before-20261109-c6810f415`。
- **测试**：APP 测试 1604/1604 全部通过。运行命令：
  ```
  node node_modules/vitest/vitest.mjs run --config apps/mobile/tests/navigation-lifecycle.config.ts
  ```
  另外：类型检查 `cd apps/mobile && node node_modules/typescript/bin/tsc --noEmit`；门禁 `node scripts/check-mobile-guardrails.mjs`（Git Bash 下用 `env -u NODE_USE_SYSTEM_CA`）。
- **Node**：必须用 `C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe`（v24.22.1），并把它的目录放进 PATH。
- **Python**：用同一目录下的 `dependencies/python/python.exe`，加 `-I -B` 运行。
- **已知、早于本轮的 lint 错误**：StoreEntityDetail 41 处、OrderCenter 6 处、usePublicEntity 1 处、Crowdfunding 1 处。不要顺手改。

### 线上预发布环境

地址 `https://staging.fcztcx.com/mobile-candidate`，服务器 `ido-staging-app-01`。

| 项目 | 当前值 |
|---|---|
| 版本 | creation-review33 方案 B（2026-11-09 上线） |
| 运行目录 | `/srv/ido-mobile-candidate-v1/creation-review33-20261108-v7`，清单 `0ff16fc3…`，模板 `5b88dbe9…` |
| API 镜像 | `sha256:17a8c19a338584a7e7d0694ca4ca29dcd0f658bd30f032a1a1c5e5d0c0b589e5` |
| Agent 镜像 | `sha256:d614d73b4d8583c44e2340c1d62c8d854bf06af6f51116be73f0fe21550e79f1` |
| Agent 策略 / 额度 | 策略 6；额度 `ai-staging-20261108-v6-34bcd682`，30 天，到 2026-12-10 |
| 数据库版本 | `0148_display_payload_erasure_candidate` |
| 容器名前缀 | `ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-`（`-api`、`-app-db` 等） |
| 备份 | 每天 03:40 加密备份并做还原演练（`ops/database-backup-20261109`），已安装且验证通过 |

证据见 `ops/plan-b-ark-policy-v6-20261108/observed-plan-b-live.json`。

还没做的事：
- AI 体验额度（每人每天 30 次）**未启用**；
- 平台“AI 运营设置”的月度上限（生图 500、视觉 2000、提醒 80%）用户还没设；
- 付费调用 0 次。

### APP 安装包

- **最新：iOS 34 / 安卓 26**，源码 `2147930e1`，上传清单 `9293f8e2…`（986 个文件）。
- 构建器 `scripts/eas-dual-mobile-build-20261110-v1.cjs`，运行目录 `.tmp/dual-mobile-build-20261110-v1/`。
- 安装包和摘要见主仓库 `deliverables/mobile-build-20261110-v1/` 和 `docs/optimizations/2026-11-10/dual-mobile-build-v14-result.json`。
- **下次构建是 iOS 35 / 安卓 27。**
- 内部候选（支付宝、短视频、素材、语音）有效期到 **2026-11-16 03:00 UTC（北京时间 11:00）**，依据 ADR-0015。过期后安装包里的支付宝不能再拉起；要继续构建，就要续期或正式准入（写新的 ADR）。
- APP 支持的数据库版本白名单在 `apps/mobile/src/shared/api/runtimeCompatibility.ts`，最后一项是 0148。**服务器升到新的数据库版本前，APP 必须先支持它**，否则已装的 APP 全部连不上（11-07 事故）。

### 最近 2 天的改动（都在 iOS 34 / 安卓 26 里，均未真机验证）

| 提交 | 内容 |
|---|---|
| 2a01b287e、c7e0e957a | Fabric 视图压平导致的键盘、闪屏问题（`collapsable={false}`）。jsdom 测不出这类问题。 |
| 009479f3f、d129c94a4、ec7b44226 | 加载方案 B：骨架屏、返回保留内容、商品详情秒开、图片淡入 |
| c080f3499 | 首页、市场、我的三个标签保留不销毁（App.tsx 已改；ADR-0015 补充了摘要重新登记）；隐藏页不响应安卓返回键；缓存图片 120 毫秒内加载完就直接显示 |
| 4c001f170 | 创作页触发限流（429）的修复：30 秒只读缓存（只缓存会话、规则、能力、车型、模型，**确认和来源列表永不缓存**）、购买商品摘要缓存；读请求遇 429 按 Retry-After 重试一次，写请求不重试 |
| 98b7bf911 | AI 回复从第一行显示；AI 思考时上方产品区不显示进度条，真正开始生成才显示（快照字段 `startingGeneration`） |
| 8c976d18f | 展示页“我的作品”图片显示“重新加载图片”的根因：子组件在 layout effect 里读图，早于父组件打开请求闸门，被 SCREEN_NOT_ACTIVE 拒绝后当成了失败。改为提交后再读，闸门拒绝时静默重试 |

## 三、已知问题与决定事项

1. **“账号生成积分已到期”**：每个账号的 AI 额度有效期默认是建号后 30 天（`ai_credit_accounts.cycle_ends_at`）。体验额度没启用时，到期就拒绝生成。
   - 现在的处理：平台后台 → 用户管理 → 该账号 → “AI 次数与积分” → 延长有效期。用户自己操作。
   - 上线前必须改：数据库触发器 `enforce_platform_ai_admission`（`server/storage/postgres/platform-supervision-migration.ts`）对体验额度资助的任务**也**检查有效期和每日 20 次，和“每天 30 次”冲突。要改它需要新迁移 0149，并且顺序必须是：APP 先支持 0149 并发包、用户装好，再发布服务器。
2. **服务器限流**：读请求上限是 `API_RATE_LIMIT_MAX`（默认 180 次/分钟），写请求是 `API_WRITE_RATE_LIMIT_MAX`（默认 60）。计划在 review34 把读请求改为 600，写请求保持 60。这只是运行环境变量的改动，不改镜像。
3. **语音 S02**：现在和微信一样，移出后提示“松开取消”，松手才取消。用户要不要“移出立即取消”还没回复，属于界面行为改动。
4. **用户的 4 个决定**（11-12 前）：素材是否用于训练、协议日期、AI 合规方式、正式环境放在哪里。见上线执行计划第四节，答案以用户回复为准。

## 四、任务顺序（一次一个）

| # | 任务 | 允许改动 | 完成标准 |
|---|---|---|---|
| T1 | **处理真机验收反馈**（iOS 34 / 安卓 26）。用户按清单测试，把失败项发来。 | `apps/mobile` 中与失败项相关的文件和测试；界面改动先给预览 | 每个问题先找到根因：设备问题用 ffmpeg 逐帧看用户录屏，服务器问题给用户只读日志命令。修复要配复现测试。需要新包时先问用户。 |
| T2 | **候选有效期**：11-14 前，用户决定续期还是正式准入 | 新 ADR 和候选配置，按 ADR-0015 的做法 | 用户同意；门禁通过；不放宽任何门禁 |
| T3 | **review34 服务器发布**：读请求上限 600；众筹“预约用户 48 小时优先购买”在下单时真正执行；AI 对真实用户开放（按决定 3） | 服务端代码、`ops/` 发布工具、运行模板 | 本地用真实启动链（真实 Agent 宿主、服务器的完整环境变量、服务器执行过的 SQL）复现通过；`node scripts/check-release-consistency.mjs <运行目录>` 通过；发布包交给用户执行 |
| T4 | **协议发布**（按决定 2，计划 11-13 公示、11-28 生效） | `ops/legal-release-20261102`（依赖 `marked`，见 lint 记录） | 线上能打开新协议；用户批准 |
| T5 | **AI 合规**：生成图片加标识（界面改动，先出预览）；开启每天 30 次免费额度前，做触发器迁移 0149，并先让 APP 支持 0149 | 服务端迁移、APP 白名单、标识组件 | 迁移在本地 0148 库上演练；APP 先发包、用户装好后再发布服务器 |
| T6 | 测试数据清理清单（先备份再清理，用户确认清单） | 只读查询，加清理工具 | 用户确认清单后执行 |
| T7 | 还原到生产的工具（备份第 3 层，用户决定要不要做） | `ops/` | 本地演练通过，包含“恢复后重新执行已完成的注销” |
| T8 | 正式环境方案（服务器、域名、数据库、告警、成本） | 文档 | 用户批准 |

## 五、怎么构建安装包（只在用户批准这一次构建后）

照 `scripts/eas-dual-mobile-build-20261110-v1.cjs` 派生新版本：
- 改注释、运行目录、清单路径；
- `manifestSha256` 先写成 `MANIFEST_SHA_PENDING`；
- 回归脚本 `.regression.cjs` 同步改名。

步骤：
1. 建检查点标签。
2. `node scripts/check-mobile-checkout-readiness.mjs`，必须通过（只读）。
3. `node scripts/experience-catalog/verify-display-images.mjs`，必须输出 `display-images-ready`。
4. 打包：
   ```
   python -I -B scripts/mobile-build-input.py pack --repo . --commit <完整SHA> --output .tmp/<目录>/input.zip
   ```
   然后用 `verify --archive … --sha256 … --extract .tmp/<目录>/source --repo .` 解出源码。把 `pack.json` 复制成 `package.json`。
5. 封存：复制上一版的 `seal.cjs`，改路径后运行。它会写入清单，并把 sha 填回构建器。
6. 回归脚本 7/7；`--check ios`、`--check android` 都通过。可选本地打包检查：用 `.tmp/dual-mobile-build-20261110-v1/bundle.cjs`。**之后要删掉源码目录里生成的 `.expo` 文件夹**，否则检查会报 `EAS_CANDIDATE_EXTRA_PATH`。
7. 提交构建器和清单，写 `authorization.json`，再分别执行 `--execute ios` 和 `--execute android`，每个平台只提交一个任务。日志里的 `Failed to upload fingerprint … EAS_CANDIDATE_UPLOAD_TYPE_DENIED` 是预期的。
8. 用 `status.cjs` 查状态。完成后下载安装包，核对 SHA-256，写结果 JSON，更新真机验收清单。

## 六、给用户的服务器命令

- 只读检查用 `sudo -n python3 -I -B - <<'标记' … 标记` 的格式。例子见主仓库 `deliverables/creation-display-20261110/01–03`：日志统计、请求明细、只读事务查询。
- 数据库只读查询必须包在 `begin transaction read only; … rollback;` 里，并且不输出用户身份信息。
- 不重复执行历史部署命令；不在数据库停机时启动临时容器挂载数据卷；不从截图转录摘要值（规则 R6、R7、R8）。

## 七、规则与错误规避（摘要）

全文在 `docs/handoff/经验教训与规则.md`：
- 第一节：规则 R1–R15；
- 第二节：发布前强制检查清单；
- 第三节：教训 E1–E26 和更早的教训，含 11-09、11-10 新增的 4 条。

本节只列最常踩的。**有冲突时以全文为准。**

### 用户的硬性规则（违反即停）

- **R1 界面**：APP 的界面布局和组件改动，先给预览、讲清改什么，用户明确同意后再改。“继续优化”不等于同意改界面。
- **R2 构建**：每次构建（包括重试）都要用户单独批准，批准用过即失效。
- **R3 服务器**：服务器命令一律由用户执行。
- **R4 密钥**：不输出、不提交任何密钥。
- **R5 Git**：大改动和构建前先建检查点；不用破坏性 Git 命令。
- **R6** 不重复执行历史部署命令。
- **R7** 数据库没运行时，不临时启动容器挂载业务数据卷。
- **R8** 不从截图转录校验值。
- **R9** 镜像构建成功不等于上线完成。
- **R10 暂缓项不做**：安卓语音、车窗膜、等级角色权益、退货刷额度。
- **R11 移动端规则**：功能代码不直接引用 SDK、不直接 `fetch`；付款、订单等以服务器重新查询的结果为准。
- **R12** 交付文件写成可点击链接。
- **R13** 用中文交流。
- **R14** `App.tsx` 等文件按哈希锁定。改动要先得到用户同意，并在 ADR 里重新登记摘要。
- **R15** 代码只在统一主线上。

### 发布前必做（每条都对应一次真实事故）

1. 用服务器模板的**完整环境变量**、**真实启动脚本**、**真实 Agent 宿主**，以及**服务器执行过的那份 SQL**，在本地启动整套服务（E1、E8）。
2. 不把外网检查直接设成通过。用模拟服务代替，请求要经过入口的真实路由规则（E4、E9）。
3. 跨组件一致性：运行 `node scripts/check-release-consistency.mjs <运行目录>`，核对以下几组是否一致（E2、E3、E5、E16）：
   - Agent 策略版本 ↔ 服务器环境变量 ↔ 数据库里额度绑定的策略；
   - API 会请求的 Agent 地址 ↔ 入口放行名单；
   - 部署契约的字节；
   - 数据库守卫的哈希；
   - 服务器数据库版本 ↔ APP 白名单。
4. 可选功能不可用时，只让该功能报“暂不可用”，不能拦住整套服务启动（E5）。
5. 启动失败必须打印具体错误码；容器删除前保存日志（E6）。
6. 演练时文件权限、换行、路径要和服务器一致；Windows 看不出权限，要用带显式权限的 tar 流（E7、E17）。
7. 每个包用唯一文件名和版本号，作废的包要注明（E10）。
8. 失败只停服、关入口、留记录，不自动重试、不自动回退。下一次尝试前，先核对上一次留下的每份记录。
9. 新镜像作为同级构建，不在失败镜像上叠层（层数过多会挂载失败）。
10. 服务器尝试前，在本机把切换工具的全部检查跑通，包括开放入口后的每项 HTTP 检查（E13、E14）。

### APP 开发中踩过的坑

- **jsdom 测不出真机问题**：键盘、触摸、Fabric 视图压平（E24、E26）。
  - 用户报的真机问题，先用 ffmpeg 逐帧看录屏再下结论；
  - 回复时说明“未真机验证”。
  - 视图在“会被压平”和“不会被压平”之间切换时，子组件会被重建（丢焦点、闪屏），要加 `collapsable={false}`。
- **先区分服务器和手机**：用只读日志确认服务器回了什么（状态码、耗时、是否 429），再查客户端（11-09 限流、11-10 图片）。
- **请求闸门的顺序**：子组件的 `useLayoutEffect` 先于父组件运行。使用父组件传下来、受闸门控制的客户端时，读取要放到提交之后（11-10）。
- **数据库版本**：服务器升数据库版本前，APP 必须先支持它并发包（E16）。
- **缓存边界**：确认信息、来源列表、任务状态不缓存；提交前一律重新读确认信息。
- **APP 不能引用 `apps/mobile` 以外的文件**，否则打包会被拒（E25）。
- **Windows 换行**：不要用 `sed` 改 CRLF 文件；处理 Windows 输出要去掉 `\r`（E12）。
- **理解偏差**：先确认用户要的到底是什么，再动手（例如 11-04 第 7 项：只要求输入框不被挡住，没要求移动整个评论区）。

### 不能重跑或不能动的东西

- 历次服务器切换包和恢复工具都只用一次，包括：
  - `deliverables/incident-20261107/*`；
  - `ops/hotfix-0148-20261107/recover.py`；
  - 各 review 的切换包；
  - 方案 B 的 v1–v4 包。
  
  新发布要从当前线上状态派生新包。
- **物理擦除安装**（erasure switch v3）：曾导致 11-02 停服，已搁置，不要安装。
- **Codex 的 `ops/review-policy` 额度切换工具**：只支持 v3→v4，不适用于 review33。
- **不属于我们的本地容器，不要碰**：
  - 56437 端口的 PostgreSQL；
  - `ido-management-24d1-test`；
  - `ido-joint-pg`。
- **AI 体验额度策略**：在兼容的 APP 普及之前不要启用。
- **线上已知、只影响诊断的问题**：`saved-work-purchase-schema.ts` 写死了 0138 迁移清单。不要为它改线上。

### 其他清单在哪里

- **上线阻断项 B1–B8**：`docs/handoff/2026-11-04-上线推进计划.md`。
- **时间表**：`docs/handoff/2026-11-09-上线执行计划.md`，用户步骤表 11-10 版取代其中的“你的任务”。
- **真机问题与验收项**：主仓库 `deliverables/mobile-build-20261110-v1/真机验收清单-iOS34-安卓26.md`。
- **Codex 未合并的分支**：见《经验教训与规则》第五节。
