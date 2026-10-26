# Claude → Codex 交接文档（2026-10-20）

适用仓库：`C:\Users\pp\Documents\Codex\ido-claude-full-20261013`，分支 `claude/mainline-unification`，交接时 HEAD 之后见本文末尾提交。
先读 [AGENTS.md](../../AGENTS.md)（必须遵守），再读本文。服务器命令一律由用户执行，我们只准备包和命令。

---

## 0. 2026-10-26 现状更新（Claude 接回后核查）

- **线上仍是第 10 轮**，2026-10-26 已恢复对外服务（入口开放、每日清理恢复、数据库未改动）。经过见 [observed-reopen.json](../../ops/creation-review10-reopen-20261022/observed-reopen.json)。
- Codex 在 10-21～10-22 做了 74 次提交：多品类第 2 阶段（引擎工艺区域、设计质量诊断、商家后台区域编辑器预设）和一套全新的第 11 轮发布工具。第 11 轮切换在"关入口、停服务"后因工具读错启动脚本路径失败，自动恢复没有重启旧服务；随后的"旧版恢复"包在两个数据库卷上留下了运行 3 天的临时维护数据库。都已处理：两个临时库正常关闭并移除（数据卷保留），第 10 轮重新开放。
- Codex 修好了一个真问题：第 10 轮每日清理的临时目录指向只读位置（10-21 凌晨失败），已替换 `maintenance.py` 并人工验收。
- 代码核查：服务端/APP 类型检查通过；APP 测试 1381/1381；引擎测试有 4 项被 Codex 的改动弄坏（测试替身没跟上新参数），已修（`ec9651a1e`），现在只剩交接前就有的 2 项夹具失败；服务端单元测试失败项与交接时相同（另有 `eas-android` 依赖目录指向已删除的 Codex 临时目录、`eslint-coverage` 全量跑时偶发超时，单独跑通过）。APP 架构检查因 10-22 内测准入到期而报错，属预期（见第 6 节）。
- **多品类第 2 阶段没有上线**。建议用第 10 轮已验证的发布模板（第 7 节）重新做第 11 轮（API + 引擎），不再使用 `ops/creation-review11-release-20261021` 那套新控制器；那批目录保留作记录。
- 服务器上残留但无害：第 11 轮已放置的运行目录、一个只创建未启动的引擎容器（`gracious_carson`）、一个已结束的失败镜像任务。下次发布时一并清理。

## 1. 一句话现状

- 服务端：**第 10 轮（creation-review-10）已上线**（2026-10-20），包含"笼统需求先给风格方向（B）"和"账号观看历史（C）"的服务端；AI 引擎是第 9 轮的（文字排版）。
- 手机端：B、C、D（店铺页双列网格 + 进店逛逛）和 10-19 的创作改动**都已写好、测过、提交**，但**还没有出安装包**；用户要求暂缓构建。
- 支付：支付宝支付额度为 0（资料未提交），真机支付验收**暂缓**；微信支付要等 APP 备案通过才能接入，**暂缓**；E（取消待付款订单）依赖微信支付，**暂缓**。

---

## 2. 用户的硬性规则（摘自 AGENTS.md 和用户原话，必须遵守）

1. **安装包**："以后构建安装包必须经过我的允许，没有我的允许不要擅自构建。" 每次 IPA/APK/EAS（含重试）都要用户对**该次、该平台**单独批准。当前用户态度：暂不构建。
2. **APP 界面**："没有我的允许，不要擅自动我的 UI 布局和组件。" 改 APP 界面前必须先写清楚改什么、征得同意。已批准项见第 5 节；**A、F、G 未批准**。
3. **Git**：每次大改前确认分支/HEAD/工作区；分阶段提交；**不准** reset/clean/restore/`git add -A`；不改写共享历史，用 revert。
4. **工作区共用**：Codex 自己的微信支付改动还未提交（`server/bootstrap.mjs`、`server/api/contracts.ts`、微信支付相关文件、`scripts/postgres-verification-policy.ts` 等）。Claude 提交这些文件时，用的是"HEAD 内容 + 本次改动"生成 blob（`git hash-object -w` + `git update-index --cacheinfo`），没有把 Codex 未提交的内容带进提交。Codex 接手后可以照常提交自己的文件，但请注意 HEAD 里这两个文件已有 Claude 的改动（见第 8 节）。
5. **秘密**：密钥、凭据不进聊天、不进仓库。`.claude-tmp/live-runtime*` 含身份域配置，**只在本地用，禁止提交/外传**（已被 git 忽略）。
6. **服务端变更**要用户同意，由用户在 `ido-staging-app-01` 上执行；付费调用、下载文件都要用户逐次同意（说明文件名、来源、大小）。
7. 交付给用户的文件用**可点击的 Markdown 链接**，不要用代码格式的路径。
8. "没有要求填写你就不要给我增加工作"：不要给用户布置不必要的操作。
9. 回复用户用中文。

---

## 3. 线上状态（第 10 轮，2026-10-20 上线）

| 项 | 值 |
|---|---|
| API 镜像 | `sha256:f75c1fc8c360a8661b52e093ef82c4edba600a71affecf2d532dab037d2a2f37`（源码 `185e140a5`，586 个服务端文件，源清单 `cdc715458571f0a1…18e4d`） |
| AI 引擎镜像 | `sha256:efc51913a7ef432cbbd7a867d324188237f67cbdd72c58b740b0a08384e67d49`（源码 `72f56d825`，第 9 轮，未变） |
| 运行目录 | `/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1`，清单 `134da01ef409…fa6b0`，模板 `bdef42c9662f…be6e6` |
| 切换控制器 | `6823496e2`，切换记录目录 `creation-review10-switch-20261020-v1` |
| 每日清理 | `ido-creation-review10-retention-34bcd68236c945dcaa6c181b1d505867.timer`：推荐会话 30 天 + 观看历史 90 天 |
| 数据库 | 迁移账本头仍是 `0138_designer_order_intents`；新增旁路表 `viewing_history`（不进账本，回滚时保留，旧 API 不读） |
| 新开关 | API 环境 `VIEWING_HISTORY_ENABLED=true` |
| 结算合同 | `commerce-checkout-v2` |

证据：[observed-image-receipt.json](../../ops/creation-review10-release-20261020/observed-image-receipt.json)、[observed-switch-live.json](../../ops/creation-review10-release-20261020/observed-switch-live.json)。

线上已生效的创作能力（第 7～10 轮累计）：设计风格库（11 种）；放置式设计"有偏差但可生产"照常交付并记录偏差；风格不再裁掉用户要的颜色；纯文字设计（"文字："）由引擎用 OFL 字体排版（Inter/Oswald/Bebas Neue/得意黑）；笼统需求给 2～3 个方向等用户挑（**只对发送 `generation.directions:true` 的新 APP 生效**，旧 APP 照旧直接出图）；账号观看历史接口。

**尚未验证**：B/C/D 在真机上的表现（需新安装包）；登录后观看历史的记录/查看/清空；登录后付款；第一次定时清理（北京时间每天约 04:20）。

---

## 4. 手机安装包

- 最新已构建：**iOS build 24 / 安卓 versionCode 16**（2026-10-18，源码 `bbafb5f57`），见 [dual-mobile-build-v2-prep.md](../optimizations/2026-10-18/dual-mobile-build-v2-prep.md)。更早的 build 23 / APK 15（10-15）见 [dual-mobile-build-v1-prep.md](../optimizations/2026-10-15/dual-mobile-build-v1-prep.md)。
- `bbafb5f57` 之后、等待下一个安装包的 APP 提交：

| 提交 | 内容 |
|---|---|
| `face6d39d` | 展示场景改为一行方形卡片（用户 10-19 批准） |
| `590315ebb` | 画布加载展示图；状态行显示模型步骤和用时 |
| `d0fc48336` | 系统模特卡片加载小图 |
| `7f2def66b` + `02519bc07` | B：在现有方向卡片里挑设计师给的方向；APP 发送 `directions:true` |
| `08949305d` + `9e1fdeac2` | D：店铺页商品改为市场双列网格（去掉重复店铺名）；商品详情加店铺条"进店逛逛" |
| `edbb802c1` | C：观看历史改为账号真实数据（去掉"未看完/已看完"和"创作者"标签，用户批准） |

- **构建前必须**：用户逐平台批准 → 续期内测准入（见第 6 节第 1 条）→ `node scripts/verify-display-images.mjs` 通过 → `node scripts/check-mobile-checkout-readiness.mjs` 通过并记录 → `pnpm check:mobile-guardrails`、移动端 tsc、APP 测试全过。
- **注意 `App.tsx` 被冻结**：`apps/mobile/App.tsx`、`app.config.mjs`、`eas.json`、`package.json`、`pnpm-lock.yaml` 等文件的哈希被 `apps/mobile/config/video-main-source-audit.json` 锁定（见 `scripts/mobile-video-candidate-admission.mjs` 的 `videoCandidateFiles`）。改动它们会让 guardrail 报 `native-like 依赖未批准: expo-video`。**不要为了通过检查去改哈希**；新页面用 `LoginRedirect`、页面内 `AppModal` 等方式接线（C 的作品详情就是在观看历史页内用浮层打开的）。哈希只在用户批准的下一次构建准备时随续期一起更新。

---

## 5. APP 界面方案批准状态（[方案文档](../optimizations/2026-10-20/app-ui-proposals-batch1.md)）

| 项 | 状态 |
|---|---|
| B 风格方向挑选 | 已批准，已完成（服务端已上线，APP 待构建） |
| C 真实浏览记录 | 已批准，已完成（服务端已上线，APP 待构建）；用户另批：隐藏"未看完/已看完"和"创作者" |
| D 店铺主页 | 审查时写错了现状——店铺页 10-03 起已存在（`PublicEntityDetailScreen`，接口 `GET /api/content/entities/store/:id`）。用户改批：商品改双列网格、店铺卡去掉重复店铺名、商品详情加独立店铺条（"商品信息"和"买家评价"之间）。已完成，待构建 |
| E 取消待付款订单 | 已批准，**暂缓**：要先在支付宝/微信关闭交易再取消，依赖微信支付接入 |
| A 偏差说明、F 隐藏市场标签、G 钱包改积分 | **未批准，不要做** |

---

## 6. 后续计划（按我建议的顺序；括号内为阻塞条件）

1. **内测准入续期 + 下一个安装包**（用户批准构建）。
   - 现状：支付宝 iOS 候选 `alipay-ios-internal-20261014-v1` 到 **2026-10-21T14:46:12Z**，安卓 `alipay-android-internal-20261015-v1`、素材、视频候选到 **2026-10-22T03:21:08Z**。截止时间写在原生代码里（`apps/mobile/modules/alipay/ios/IdoAlipayHandoff.swift`、`modules/alipay-android/.../IdoAlipayModule.kt`），**已安装的 build 24 / APK 16 过期后会停止唤起支付宝，仓库里改日期救不回已安装的包**。
   - 10-22T03:21Z 之后 `pnpm check:mobile-guardrails` 会因准入过期报错，这是预期结果，**不能绕过**。
   - 做法：准备下一次构建时写 ADR-0012 续期（新候选 ID、从当天起的新窗口、所有固定值一起改、源码审计重新计算、过期清单归档到 `apps/mobile/config/history`），参照 `be24c6bb3`（ADR-0010）和 `f27646280`（ADR-0011）。窗口长度和是否带支付宝，由用户在批准构建时决定（用户说支付额度为 0，需先提交支付宝资料）。
2. **真机验收**（新安装包后）：B 方向卡片；C 观看历史的记录/查看/清空/登录提示；D 店铺页网格、店铺条；支付宝付款与退款（额度到位后）。验收通过后才能把相关 SDK 从内测例外改为有范围的 approved（另写 ADR）。
3. **微信支付**（APP 备案通过后）：沿用 Codex 现有工作，见 [2026-10-17 微信支付交接](2026-10-17-wechat-pay-handoff.md)。
4. **E 取消待付款订单**（微信支付合并后）：服务端先关闭支付宝/微信交易 → 取消接口（库存释放、幂等）→ APP"去付款"旁的次要按钮"取消订单"和确认文案（已批准）。可与待处理任务"关闭过期未付的支付宝支付"合并。
5. **多品类第 2 阶段**：工艺扩展（UV 打印、热升华、丝网、烫金、激光雕刻），让手机壳、键帽、耳机壳能配区域；设计质量审核项。计划见 [多品类与设计感方案](../architecture/多品类定制与设计感方案-2026-10-20.md)。第 3 阶段后台管理风格库（后台已授权），第 5 阶段饰品造型试点；渐进式预览；授权 IP 白名单。
6. **店铺上传商品图生成缩略图**（非界面）：OSS 键必须等于内容 sha，需要索引表或存储规则调整；随下一个安装包一起上。
7. **演示代码清理**：真实页面接通后删除演示目录/演示店铺/演示订单和 `CommerceFlowScreen` 等里写死的 "lava"/"snowline"（观看历史的演示数据已删）。
8. **未批准的界面项** A、F、G：只在用户提出时再送审。
9. **已有失败测试**（与本轮无关，未修）：`designer-session-postgres` "qualified mark: true"；引擎 `test_deployed_runtime_factory`、`test_image_api`（夹具问题）；单元测试 `api-contracts`（缺一条 POST 登记，来自 Codex 进行中的改动）、`postgres-verification-runner`（22 文件清单）、`eas-android-candidate-build`、`wechatpay-signing-entrypoint`。
10. **第一次定时清理核对**：上线次日查看 `ido-creation-review10-retention-*.service` 日志，确认 `viewingHistoryPruned` 出现。

完整审查清单和原始计划：[2026-10-20 APP 审查与计划](../audits/2026-10-20-app-review-and-plan.md)。

---

## 7. 服务端发布流程（每一轮怎么做）

每轮一个目录 `ops/creation-reviewN-release-<日期>/`，分两步，用户执行：

**第一步：构建镜像**
1. 工具：`prepare-images.py`、`build-images.py`、`launch-template.py`、`verify-api-image.mjs`（引擎有改动时再加 `verify-agent-overlay.py`）、`test_images.py`。只改 API 时用第 7/10 轮的形状（引擎不变）；改引擎时参照第 9 轮。
2. 提交工具后：`python -B ops/<轮>/prepare-images.py <提交> deliverables/<轮>-images-v1` 导出包；`python -B -m unittest test_images`；在本地仿线上副本上跑镜像内自检（第 10 轮见 `derivation/rehearse_review10_api.py`，基于 `.claude-tmp/review9-v1-rehearsal`）。
3. 用户上传 tar.gz、执行 `01构建镜像.txt`、发回 `02查看镜像结果.txt` 截图 → 写 `observed-image-receipt.json`。

**第二步：切换**
1. 工具：`derive-runtime.py`（只改镜像和必要开关）、`switch.py`、`database.py`、`retention.py`、`run-template.py`、`prepare-switch.py`、`test_switch.py`。
2. 本地生成父运行目录副本：`.claude-tmp/live-runtime-reviewN`（由上一轮 `derive-runtime.py` 作用在更早的副本上得到，指纹必须等于 `observed-switch-live.json`；第 10 轮副本已生成）。**敏感，不提交**。
3. 切换测试要在 Linux 容器里跑（需要 root 和 `pwd`）：
   `docker run --rm --network none -v "$(pwd -W):/src:ro" python:3.12-slim sh -c "ln -sf /usr/local/bin/python3 /usr/bin/python3 && mkdir -p /tmp/b/.claude-tmp /tmp/b/server/storage/postgres && cp -r /src/ops /tmp/b/ && cp -r /src/.claude-tmp/live-runtime-<父轮> /src/.claude-tmp/live-runtime-<祖父轮> /tmp/b/.claude-tmp/ && cp /src/server/storage/postgres/viewing-history-schema.ts /tmp/b/server/storage/postgres/ && cd /tmp/b/ops/<轮> && python3 -B -m unittest test_switch"`
   （容器脚本里不要用 `rm`，安全检查会拦截。）
4. 提交后 `python -B ops/<轮>/prepare-switch.py <提交> .claude-tmp/live-runtime-<父轮> deliverables/<轮>-switch-v1` 导出；在容器里跑打包演练（第 10 轮见 `derivation/rehearse_review10_switch.py`）。
5. 用户执行 `01预检切换条件.txt`（只读）→ 截图 → 用户执行 `03执行切换.txt` → `04` 截图 → 写 `observed-switch-live.json`。

**第 11 轮的父值（直接用）**

| 项 | 值 |
|---|---|
| API_PARENT | `sha256:f75c1fc8c360a8661b52e093ef82c4edba600a71affecf2d532dab037d2a2f37`，源码 `185e140a586dbfd07561ea8b4ee8efc74b1aa9fb`，源清单 `cdc715458571f0a1a03abed4b987bb6bcfdef95794ba20618e76a168f9b18e4d`，586 个文件，自检 `/app/verify-review10-release-image.mjs`，证明 = 第 10 轮 `observed-image-receipt.json` 的 `apiProof` |
| AGENT_PARENT | `sha256:efc51913…`，源码 `72f56d825`，自检 `/app/verify-creation-review9-agent.py successor`，证明 = 第 9 轮 receipt 的 `agentProof` |
| 运行目录 | `/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1`，清单 `134da01e…`，模板 `bdef42c9…` |
| PREVIOUS | `creation-review10-switch-20261020-v1`，PREVIOUS_COMPLETE = 第 10 轮 `switch.py` 的 `complete_record('after')` |
| 清理交接 | 上一个定时器 `ido-creation-review10-retention-<ID>`；新一轮的 `database.py` 要保留观看历史清理，并且 `check()` 要求 `viewing_history` **已存在且结构一致**（不要再执行建表） |

第 10 轮生成器和演练脚本在 [ops/creation-review10-release-20261020/derivation](../../ops/creation-review10-release-20261020/derivation)（路径写死为本机，作参考用）。

**旁路表模式**（新增表不进迁移账本时用）：建表 SQL + 结构查询 + 期望结构 JSON（用本地 `postgres:16`、超级用户 `postgres` 实测得到）；切换时先在隔离恢复容器试建并比对结构，再在正式库执行；回滚只切服务、表保留。范例：第 10 轮 `viewing-history-*.sql/json` 和 `database.py install()`；更早的范例 `ops/feed-recommendations/`。改动迁移账本会破坏回滚（API 启动时账本必须完全一致），需要专门的迁移轮和备份恢复方案。

---

## 8. 本期主要提交（服务端，均已上线）

- `844d3355b`、`02519bc07`：B 服务端（笼统需求给方向并等待挑选；只对 `directions:true` 的 APP 生效）。
- `040fb7a7a`：C 服务端（`server/context/viewing-history.ts`、`server/storage/postgres/viewing-history-{schema,repository}.ts`、`server/orchestration/viewing-history-service.ts`、`server/api/routes/viewing-history-routes.ts`、`scripts/viewing-history-schema.mjs`；`bootstrap.mjs` 加开关接线，`contracts.ts` 加三条登记）。
- `fc108cd3a` → `05121a4f6`：误加的店铺接口已 revert（店铺页早已存在）。
- 第 7～10 轮的发布工具和交付包：`ops/creation-review{7,8,9,10}-release-2026102x/`、`deliverables/creation-review{7,8,9,10}-*`。

接口：`PUT /api/me/viewing-history/:type/:id`（记录，商品/作品必须公开可见）、`GET /api/me/viewing-history?type&cursor&limit`（倒序，90 天，账号绑定游标）、`DELETE /api/me/viewing-history`（清空）；每账号最多 200 条。

---

## 9. 环境与常用命令

- Git：命令前加 `PATH=/mingw64/bin:$PATH`。
- Python：`C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe`；Node：`…/dependencies/node/bin/node`。
- 服务端类型检查：`node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`；单元测试：`node node_modules/vitest/vitest.mjs run tests/unit`。
- 移动端：`node node_modules/typescript/bin/tsc -p apps/mobile/tsconfig.json --noEmit`；`node scripts/check-mobile-guardrails.mjs`；`node node_modules/vitest/vitest.mjs run --config apps/mobile/tests/navigation-lifecycle.config.ts`（交接时 111 个文件 / 1381 个测试全过）。
- PostgreSQL 集成测试：容器 `ido-designer-test-pg-20261020`（127.0.0.1:25437，测试专用账号见该容器的环境变量）；每次先建一个新库再跑，例如 `TEST_DATABASE_URL=postgres://<用户>:<密码>@127.0.0.1:25437/<新库> node node_modules/vitest/vitest.mjs run tests/integration/viewing-history-postgres.test.ts`（套件不能在旧库上重跑）。端口 56437 属于别的容器，别动。
- 引擎测试：docker 镜像 `ido-engine-test-tools:local`（`--entrypoint sh`，把源码拷到 `/tmp/b` 再跑）。
- 很多文件是 CRLF 行尾，编辑时保持原行尾。

---

## 10. 已知风险

- 支付宝内测窗口即将过期（第 6 节第 1 条）：已安装的包过期后不能再唤起支付宝；仓库检查过期后报错，直到续期。
- 观看历史：APP 端在线上服务器开关打开前会显示"暂时无法读取"——现在开关已开，无此问题；但如果以后回滚到第 9 轮，新 APP 的观看历史页会读取失败（不影响其他功能）。
- B 的等待挑选只对新 APP 生效；如果新 APP 上线后回滚服务端到第 9 轮，方向卡片不会出现（照旧直接出图）。
- 店铺页、观看历史的作品详情都在页面内浮层打开，这是 `App.tsx` 冻结下的做法；下一次构建续期时可评估改回路由（属于界面变化，需用户批准）。
