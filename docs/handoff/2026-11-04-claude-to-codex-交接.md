# Claude → Codex 交接（2026-11-04）

从这份文件起，由 Codex 接手 IDO 的全部后续工作。请按本文件执行，**不要扩展范围**。本文件与 `AGENTS.md` 冲突时，以 `AGENTS.md` 为准。

开工前必须读完：`AGENTS.md`、本文件、`docs/handoff/2026-11-04-上线推进计划.md`。

---

## 一、工作方式（最重要，每个任务都适用）

1. **一次只做一个任务**，按第四节的顺序来。做完一个，向用户交付，等用户说"继续"再做下一个。
2. **一个任务一个分支**：从 `claude/unified-mainline` 的最新提交新建 `codex/<任务号>-<简名>`，放在自己的独立工作区里。
3. **只改任务里"允许改动"列出的范围**。如果必须改别的文件，先停下，向用户说明要改哪个文件、为什么，得到同意后再改。
4. **不扩展**：
   - 不顺手重构；
   - 不新增依赖（任务里写明的除外）；
   - 不"顺便优化"别的东西；
   - 发现了别的问题，只记进交付说明的"发现但未处理"一栏，不要动手修。
5. **完成即停**：达到"完成标准"就提交，并写交付说明，**不超过 10 行**：
   - 改了什么；
   - 测试结果（命令和通过数）；
   - 还有什么没做；
   - 发现但未处理的问题。
6. **卡住就停**：同一个问题尝试 2 次仍不行，就停下报告，并附上报错原文。不准绕开测试或门禁，不准用假成功、静默回退、`any`、关闭检查之类的办法。
7. **不能做的事**：
   - 构建安装包，除非用户对这一次构建明确批准；
   - 改 APP 界面，除非用户批准了预览；
   - 推送 GitHub；
   - 自己连接服务器（服务器上的命令一律由用户执行）；
   - 读取、输出或提交任何密钥；
   - 使用 `git reset --hard`、`git clean`、`git checkout -- .`、`git add -A` 这类破坏性操作，或者丢弃别人的改动。
8. **回复用户使用中文**，说结论和要用户做的事，不堆技术细节。

## 二、现在的状态（事实，已核对）

### 代码

- **统一主线**：分支 `claude/unified-mainline`，工作区 `C:/Users/pp/Documents/Codex/ido-account-deletion`。服务端、后台网页、APP、运维工具都在这一条线上。
- **主仓库工作区** `C:/Users/pp/Documents/Codex/ido-claude-full-20261013`：停在旧分支 `claude/mainline-unification`，里面有你之前未提交的微信支付改动。这些改动已原样存档到分支 `codex/wechatpay-wip-20261104`（e5c2661c7）。**不要再在这个工作区开发**；它的 `deliverables/` 目录仍然是交付给用户的文件存放处。
- **GitHub**：远端 `main` 还停在 8 月，统一主线还没推送。推送需要用户同意。
- **依赖**：这两个工作区的 `node_modules` 都是链接到旧 Codex 工作区的。你的新工作区要用 `pnpm install --frozen-lockfile` 独立安装，**不要改动这两个工作区里的链接**。

### 线上（预发布：staging.fcztcx.com/mobile-candidate，服务器 ido-staging-app-01）

| 项目 | 当前值 |
| --- | --- |
| 当前版本 | creation-review31（2026-11-04） |
| 运行目录 | `/srv/ido-mobile-candidate-v1/creation-review31-20261104-v1`，清单 `172e56a4…`，模板 `1b19819f…` |
| API 镜像 | `sha256:447b1357990a2bcc63c86f461fda55bc09a9ee214d9a4cd8093a778198894d14`（压平后 2 层；内容等于 review28 的 a1109e6f，源码 d01921cbe） |
| AI 引擎镜像 | `sha256:78161170d217f959d7918144e1c190fe2654361a3c93f7d309080ecada944d23`（未变） |
| 后台网页 | 清单 `348fd267…`（源码 a13efee62，首屏样式 60 KB） |
| 开关 | `CROWDFUNDING_ENABLED=true`；众筹 5 张附表已安装；AI 对真实用户关闭（`aiRealUserTrafficAllowed=false`）；告警投递未配置 |
| 线上运行目录的本地副本 | `ido-account-deletion/.tmp/live-runtime/live-review31`（已核对等于 172e56a4），以及 `live-review30` |

### APP

- 最新安装包：iOS 30（e421f747）、Android 22（84ec5ef1，安卓版本号 21 已被失败的那次构建用掉）。源码 4b4e38afb，封存清单 01a15c6c。
- 安装包文件在主仓库 `deliverables/mobile-build-20261104-v2/`，记录在 `docs/optimizations/2026-11-04/dual-mobile-build-v10-result.json`。
- 下次构建是 **iOS 31 / Android 23**。
- 内部候选（支付宝、短视频、素材、语音）的有效期都到 **2026-11-10T03:00:00Z**，即北京时间 11 月 10 日 11:00。到期后，不续期或不批准就不能再构建包含它们的包。
- 真机验收：用户正在测 iOS 30 / Android 22，结果还没出来。

### 工具路径（Windows）

- Python：`C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe`
- Node：`C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe`（v24.19.0）
- Git Bash 里先执行 `export PATH=/mingw64/bin:$PATH`。
- ffmpeg：`C:/Users/pp/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-8.1.2-full_build/bin/`
- 测试命令：
  - APP：`node node_modules/vitest/vitest.mjs run --config apps/mobile/tests/navigation-lifecycle.config.ts`，当前 1490 项；
  - 根目录单测：`node node_modules/vitest/vitest.mjs run <文件>`；
  - 门禁：`node scripts/check-mobile-guardrails.mjs`；
  - APP 类型检查：在 `apps/mobile` 下运行 `node ../../node_modules/typescript/bin/tsc --noEmit -p tsconfig.json`。
- 集成测试用的 PostgreSQL：容器 `ido-deletion-pg`，地址 `127.0.0.1:56438`，用户 agent_app_test。测试通过环境变量 `AGENT_APP_TEST_DATABASE_URL` 使用。端口 `56437` 的容器属于别人，**不要碰**。
- 一些测试一直就是失败的，不用管：
  - `eas-android-candidate-build` 的 3 项：缺少旧 Codex 工作区路径；
  - `legal-release` 的 4 项：缺 `marked` 依赖，由任务 T1 修复。

## 三、固定规则（违反任何一条就停下）

- **构建安装包**：每次都需要用户对这一次明确批准。批准用过一次就作废，失败后重试也要重新批准。构建前必须先跑两项检查，且都要通过：
  - `node scripts/check-mobile-checkout-readiness.mjs`
  - `node scripts/experience-catalog/verify-display-images.mjs`
- **APP 界面**：改布局或组件前，先做一份 HTML 预览，放到主仓库的 `deliverables/<名称>-preview-<日期>/`，用户同意后才能改。修 bug 时如果外观会变，也要先给预览。
- **店铺后台和平台后台的界面**：可以按需要改，但不能连带改动 APP。
- **原生 SDK**：遵守 `AGENTS.md` 的移动端规则，以及 `config/mobile-sdk-registry.json`。没有真机证据，不能把任何能力改成"已批准"。
- **内部候选续期**：只能在用户同意后进行，并且要写明理由（ADR-0010 的要求）。参考 ADR-0013 的续期提交 ed9fc37db。
- **服务器发布**：
  - 你只负责准备发布包；服务器上的命令由用户执行，执行后用户把截图发回来。
  - 截图里抄下来的镜像号、哈希只能作为参考，以服务器预检比对完整回执的结果为准。
  - 运行目录的哈希，以导出脚本输出的 `switch-handoff.json` 为准。
- **数据库**：
  - 不覆盖线上数据库；
  - 新表只能用"附表"方式（参考 review28 的众筹表）：切换时安装，先在隔离容器里演练，再按确切的表结构目录核对；
  - 不改迁移记录。
- **Git**：大改动前打检查点标签；分阶段提交，提交说明里写验证结果；不改写共享历史。

## 四、任务清单（按顺序，一次一个）

### T0 独立工作区（0.5 天）

- **做什么**：新建工作区，切到分支 `codex/t0-workspace`（从 `claude/unified-mainline` 建）；在根目录和 `apps/mobile` 执行 `pnpm install --frozen-lockfile`。
- **允许改动**：不改任何受 Git 管理的文件。
- **完成标准**：
  - APP 测试 1490 项全过；
  - 门禁通过；
  - APP 类型检查通过；
  - `scripts/eas-dual-mobile-build-20261104-v3.regression.cjs` 7/7 通过。

### T1 法律发布工具缺依赖（0.5 天）

- **做什么**：在 `package.json` 里加上 `marked`，固定一个确切版本，并同步更新锁文件，让 `tests/unit/legal-release.test.mjs` 7/7 通过。
- **允许改动**：`package.json`、`pnpm-lock.yaml`、`ops/legal-release-20261102/`、`tests/unit/legal-release.test.mjs`。
- **禁止**：改 `docs/legal/` 里的条款文字。

### T2 协议发布前的两份手册（1 天）

- **做什么**：在 `docs/legal/2026-11-03/` 下新增三份文件：
  - `邮件注销办理手册.md`：只能用已经上线的后台能力；
  - `恢复后重放注销手册.md`：在数据库之外留存注销编号清单，恢复备份后逐条重新执行并核对；
  - `占位项清单.md`：每个占位符该填什么、去哪里查，数值留给用户决定。
- **完成标准**：每个步骤都注明对应的代码或接口位置。
- **禁止**：修改 `terms.md`、`app-privacy.md`；替用户决定"素材是否用于训练"。

### T3 商店上架资料草稿（1 天）

- **做什么**：新增 `docs/store-listing/2026-11-04/`，内容包括：
  - 名称、简介、关键词；
  - 隐私标签：每项数据都要对应到代码里的字段或接口，并写明文件位置；
  - 权限用途说明：和 APP 里实际的文案一致；
  - 截图清单；
  - 审核备注。
- **允许改动**：只在 `docs/store-listing/` 下新增文件。
- **禁止**：登录或提交到任何商店。

### T4 真机验收清单与证据记录（用户测试时配合，持续进行）

- **做什么**：
  1. 先写 `docs/optimizations/2026-11-04/真机验收清单-iOS30-安卓22.md`。逐项列出要测什么、怎么测、怎么算通过，每项留出用户填写结果和截图的位置。覆盖范围：
     - 支付宝 1 分钱付款和退款；
     - 首页视频（滑到下一条时先显示封面）、相册上传、长按语音（移出半圆区即取消）；
     - 短信和密码登录、注销；
     - 众筹预约；
     - 评论输入栏位于键盘上方、创作页点击输入框弹出键盘；
     - 浏览记录"管理"、订单搜索栏、规格弹层高度。
  2. 用户给出结果后，把结果整理进同一个文件。
- **允许改动**：只改这一个清单文件。
- **完成标准**：每一项都有"通过 / 未通过 / 未测"和对应的证据。
- **禁止**：凭推测填写结果。

### T5 11 月 10 日到期前的候选处理（11-08 前必须完成，由用户二选一）

- **用户选"转为已批准"**：只有 T4 中对应能力的真机证据齐全才可以做。
  - 为每项能力写一份 ADR，记录证据和回退方式；
  - 再修改 `config/mobile-sdk-registry.json` 中对应的状态；
  - 门禁必须通过。
- **用户选"续期一次"**：照着 ADR-0013 的提交（ed9fc37db）和语音候选的提交（f50df189d）来做：
  - 新写一份 ADR，把各候选的编号和有效期统一延长到新的窗口；
  - 重新固定审计清单里的哈希；
  - 门禁必须通过。
- **两种情况都要遵守**：不构建安装包，除非用户另外批准。

### T6 修复真机反馈（用户每报一个问题，处理一个）

- **步骤**：
  1. 先查清根本原因，并给出证据，例如日志、帧分析或代码位置；
  2. 如果外观会变，先做预览，等用户同意；
  3. 补上测试；
  4. APP 测试、门禁和类型检查全部通过；
  5. 提交。
- **注意**：电脑上的测试覆盖不了真机上的布局和触摸行为。这类问题修完后，要在说明里写"未真机验证"。

### T7 构建安装包（只在用户批准后）

- **流程**：照着 `scripts/eas-dual-mobile-build-20261104-v3.cjs` 和 `.tmp/dual-mobile-build-20261104-v3/` 的做法：
  1. 派生新的启动器 `20261105-v1`，同时派生对应的回归测试；
  2. 提交启动器，这个提交就是构建的源码；
  3. 用 `scripts/mobile-build-input.py pack` 打包；
  4. 用 `verify --repo` 校验并解压；
  5. 运行 `seal.cjs` 封存；
  6. `--check ios` 和 `--check android` 离线检查；
  7. `--execute ios` 和 `--execute android` 创建构建任务，每个平台只建一个。
- **运行方式**：启动命令要这样写：`env -u NODE_USE_SYSTEM_CA node scripts/<启动器>.cjs --execute <平台>`，而且 PATH 里要包含上面那个 Node 的目录。
- **构建失败时**：用 `build:view --json` 取得日志地址，再用 `curl --compressed` 下载日志（日志是压缩传输的）。报告失败原因，**不要自动重试**。
- **构建完成后**：
  1. 下载安装包到主仓库 `deliverables/mobile-build-<日期>-vN/`；
  2. 核对包名、版本号、语音和支付宝模块是否在包里，并计算 SHA-256；
  3. 写入 `docs/optimizations/<日期>/...-result.json`。

### T8 生产环境方案（只写方案，不实施，2 天）

- **做什么**：写 `docs/architecture/生产环境方案-2026-11.md`，包括：
  - 正式域名；
  - 数据库，以及和测试数据的隔离、清理；
  - 备份与恢复演练；
  - 告警投递配置；
  - 密钥存放；
  - 从预发布环境切到正式环境的步骤，以及回退办法；
  - 需要用户决定的事项：用现有服务器升级，还是新开一台；
  - 费用估计。
- **允许改动**：只新增这一个文件。
- **禁止**：碰服务器或配置。

### T9 众筹"预约用户 48 小时优先购买"在下单时生效（排在 T0 到 T6 之后，用户同意后再做）

- **服务端**：在下单检查中执行这条规则：众筹定价后的 48 小时内，只有预约过的用户能买关联的商品，或者只有他们享受优先。具体是"限制购买"还是"只优先"，先问用户。时长读取平台设置里的 `priorityHours`。补上集成测试，使用 `ido-deletion-pg`。
- **发布**：做成 review32，发布方式是"在当前线上镜像 447b1357 上叠加一层新的 API 镜像"：
  - **镜像包**：照 `ops/creation-review28-release-20261104/derivation/make_review28.py` 的做法。父镜像改成 447b1357，父源码是 d01921cbe。叠加内容必须只占**一个 COPY 层**。
  - **运行时推导**：用 `ops/release-kit/make_derive.py`，配合一份 `release-spec.json` 生成（参考 `ops/release-kit/reproductions/`）。
  - **切换工具**：从 review31 派生，但镜像回执要换回 review28 那种"叠加构建回执"。参考 `make_review28.py` 和 `make_review31.py`。
  - **测试**：在断网容器里跑 `test_switch`，使用本地副本 `.tmp/live-runtime/live-review31`，命令形式参考 `ops/creation-review31-release-20261104/` 的测试。
  - **交付流程**：
    1. 把镜像包放到主仓库 `deliverables/`；
    2. 用户在服务器上构建镜像，发回截图；
    3. 你记录回执，并把新镜像号固定到工具里；
    4. 生成切换包；
    5. 用户执行预检和切换；
    6. 你记录上线结果。
- **允许改动**：`server/` 下与众筹、下单相关的文件，对应的测试，以及新的 `ops/creation-review32-*` 目录。
- **禁止**：修改已有的 `ops/creation-review*` 目录；修改数据库迁移。

### T10 微信支付接续（等用户拿到 APP 备案号并创建好微信移动应用之后才开始）

- **做什么**：把存档分支 `codex/wechatpay-wip-20261104` 合到基于统一主线的新分支上，跑通离线测试。默认关闭：只有配置了 `WECHATPAY_SERVER_CONFIG_PATH` 才会启用。
- **禁止**：配置商户密钥；发起真实支付。

### T11 推送 GitHub（用户明确同意后）

- **做什么**：把统一主线推送到远端的一个新分支，不要强推 `main`。是否合入 `main`，由用户决定。

## 五、用户要办的事（你只需要提醒，不要代办）

> 2026-11-04 用户告知：APP 备案、阿里云短信签名实名都**已完成**。拿到备案号后，APP 内要展示备案号，这属于界面改动，先出预览、经用户同意再改。短信是否恢复，以用户用之前收不到短信的号码实测为准。

- APP 备案（工信部，含域名 ICP）：越早越好，安卓商店、苹果中国区和微信支付都要求有备案号。
- 阿里云短信签名实名：现在部分号码收不到短信，阿里云记录 IB:0310。
- 支付宝额度资料：目前额度为 0。
- 软件著作权、苹果和安卓商店账号。
- 需要用户做的决定：
  - 11-08 前：候选能力转为已批准，还是续期；
  - 11-12 前：素材是否用于训练，以及协议的公示日期和生效日期；
  - AI 合规路径；
  - 正式服务器怎么安排。

## 六、参考位置

- **上线计划**：`docs/handoff/2026-11-04-上线推进计划.md`
- **已上线版本的记录**：`ops/creation-review2*-release-*/observed-switch-live.json`、`ops/creation-review31-release-20261104/observed-switch-live.json`
- **压平工具与回执**：`ops/flatten-api-20261104/`
- **发布工具包**：`ops/release-kit/README.md`
- **统一主线的合并说明**：提交 58a511288 的说明
- **构建记录**：`docs/optimizations/2026-11-04/`
- **众筹**：
  - 服务端提交：8a7efc4b7、7e2f5e107
  - 后台网页：cd1ed6648
  - APP：6f9ea4503
  - 平台设置的默认值：`server/context/community-settings.ts`
