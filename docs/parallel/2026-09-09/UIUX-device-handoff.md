# UI/UX 真机优化续作交接

用户于 2026-09-09 要求新开干净任务，专门优化真机 UI/UX；旧任务上下文过长。范围包括五个主入口、全部子页面/浮层和登录，不能只处理五张首页。用户最新反馈是真机整体显示仍有问题，尚未给出第5版的具体问题截图，不应把更早 APK 的截图当作当前缺陷证据。

## 基线与现有交付

- 旧 UI 任务：`01a0724e-5f13-7d10-a67a-c720d6fb54fa`，只读参考目录 `C:/Users/pp/.codex/worktrees/1ba3/app-ui-opt`。
- 本交接前最新提交：`a5b6220f17eaa031126ba048d43806ad8045e8d2`。手机源码基准：`3a30f22513bf31e6958ecf0a86c030a498a39190`；后续提交主要为登录主题修复和交付记录。新任务在自己的独立 worktree 承接最新交接提交，检查工作目录干净后再切换基线，不修改其它 worktree。
- 旧目录另有50项受保护未提交工作，清单在旧目录 `.tmp/parallel-20260908/manifest.json`，以及其它未跟踪文件；不得复制、提交、清除这些内容。固定旧分支 `codex/mobile-p0-p1-hardening-20260826` 的引用不移动。
- 当前 APK 仅 Android：`com.fcztcx.mobile`，`0.1.0`，versionCode **5**。EAS build `b882f456-91e4-48ac-b15c-17a98ea9ec6f`。下载：https://expo.dev/artifacts/eas/aWLyg9TmYzwzkrqfcFV0fHgo6NWWJgd-eV7EutCiXwU.apk 。SHA256 `2e4ed0a4c6cef71b0e8852459b10a02949ede6ff0c00c9f76dc585c41a4d8f59`。构建/签名/绑定校验已通过；真机布局及完整账号登录返回尚未验收。没有交付 iOS 安装包。
- 登录主题 V2 已在服务器启用。13:04 公网验证新 `ido-consumer` 表单、CSS、PNG 与封存字节匹配，健康、内容流、市场及衣橱素材均200；13:08继承的 PatternFly CSS 浏览器 gzip 请求200。账号、realm、数据库和 Nginx 保留。**不要重复旧版安装、凭据初始化或恢复命令。**
- 详细事实以 `docs/parallel/2026-09-09/B10-device-delivery.md` 和 `ops/mobile-login-theme/CANDIDATE-UPDATE.md` 为准。

## 设计与体验要求

- Figma 文件 `bpoJi41zjHK1yU0kFtkpKI`，页面 `193:162`：**10 · Full Consumer Prototype**。
  https://www.figma.com/design/bpoJi41zjHK1yU0kFtkpKI?node-id=193-162
- 逐项映射在 `docs/design/2026-09-09-consumer-figma-coverage.md`；69个frame含组合状态，不是69个独立页面，也没有69/69验收结论。
- 登录原图在 `assets/login-design-reference.png`。共享品牌/字号/间距遵循已有 tokens；不要重新发明一套外观。服装素材和公司内部账号已准备，保留它们及原业务状态，产品界面减少开发术语和冗长说明。
- 未登录访问受保护功能应自动跳转登录，成功返回原目标，取消可返回和重试。保留真实 OIDC 会话与 API，不为了视觉预览伪造登录、支付或 AI 成功。
- 现有35项浏览器预览在旧目录启动的 `http://127.0.0.1:4319/acceptance.html`；仅参考，不能当作真机证据。不要占用或停止旧预览端口，新预览选择空闲端口。

## 第一阶段直接开展

1. 核验新 worktree 路径、HEAD 和干净状态，读取仓库 AGENTS.md 及移动架构四份必读文件。使用 Figma design-to-code 与合适 UI/UX skill；先读取对应 SKILL.md，不重读旧长对话。
2. 阅读覆盖表、真实 RN 页面入口、共享布局/导航；对照 Figma 检查全部页面共性问题：状态栏/安全区、系统字号、键盘、底栏、图片比例、滚动与浮层、点击区、返回行为。形成短清单，区分已复现问题与待真机确认项。
3. 在新任务接收用户的最新真机截图/录屏、设备/系统字号信息；无需重新解释项目或让用户重做服务器安装。缺少新截图时继续基于 Figma 与代码做独立审查，但不要猜测具体真机错位。
4. 分批修复，每批保留单一职责与可回退提交；先公共布局，再主入口，随后逐条子页和登录路径。用同页前后截图、实际路径说明交付。
5. 按变更跑 mobile-guardrails、相关类型和交互/布局检查，真正影响流程时覆盖登录返回、路由参数、购物车/结算数据的关键回归。最终新 APK 的真机验收与本地/网页检查分别记录。

## 与其它开发的隔离边界

现有功能任务为 **IDO｜后续功能开发**，ID `01a08173-d469-7ee1-aeea-c38cce9dfb4b`，独立目录 `C:/Users/pp/.codex/worktrees/0d1f/app-ui-opt`。新 UI 任务使用自己的 worktree；旧 UI 任务完成交接后不再并行修改 UI。

交接时只读比较：UI HEAD `a5b6220f`、功能 HEAD `1b662bb5`，共同基线 `ef0c18c9`。基线后 UI 244 个文件与功能279个文件的交集为0；双方未提交文件交集为0；旧 UI WIP 与功能已提交文件交集也为0。功能分支未改移动端、packages、config 或根 package/lock/app 配置；当时8项未提交工作集中于服务端 AI 私有结果存储、agent 资源配置/装配及测试。该结论为这一时点的快照，合并前必须重新计算。

实际接口差异：手机 `shared/ai` 仍消费 `/api/ai/design/sessions`、`display/sessions`、`generations`；功能任务新增 `/api/ai/agent-tasks/*`、`confirmationId`/`taskVersion` 和受保护展示素材。合并服务端提交不会自动接通新的创作/展示流程，应由移动端负责人单独对接 typed repository/decoder/controller，保持此次布局修复提交独立。

| 修改范围 | UI 任务处理方式 | 并行影响 |
| --- | --- | --- |
| 页面布局、文字、图标、样式、Safe Area、点击与滚动 | 主要在 `apps/mobile/src/features/**`、`shared/ui`、`shared/layout`、`shared/theme`、对应消息资源与测试分批处理 | 代码目录隔离，通常可与服务端并行；共享组件变化需要多页回归 |
| `apps/mobile/App.tsx`、`shared/navigation`、`platform/navigation`、账号跳转 | 保留 route ID、参数与登录返回约定；修改前检查功能任务是否涉及同一契约 | 即使 Git 无冲突也可能出现流程回归 |
| shared API/commerce/content/account、repository/controller、platform/session | 以现有类型接口消费数据；需要接口变化时独立列出并协调，避免夹在样式提交中 | 字段、状态机、鉴权、幂等变化会影响其它开发 |
| `server/**`、数据库、AI、存储、支付、凭据、部署脚本 | 属于后续功能或服务器工作；本阶段 UI 优化不顺带更改 | 服务端环境共享，worktree 不能隔离远端部署影响 |
| package/lock、Expo、原生依赖、EAS、签名与版本号 | 保持已有配置；确需修改按架构规约单独处理，验收包统一封版构建 | 配置及远端版本号是共享资源，不能多窗口同时发布 |
| 登录服务端视觉文件 `ops/mobile-login-theme/ido-consumer/**` | 可研究与改进视觉，但把主题变更与服务器运行器/发布分开；先校验已部署V2基线 | 主题发布会重启候选服务，属于集成发布步骤 |

合并时以最新双方提交重新检查差异，只合入本任务明确的 UI 提交；禁止整目录覆盖另一个 worktree。接口相关改动先确认兼容，再在集成版本跑受影响的类型/交互检查与真机流程。worktree 隔离文件修改，不自动消除接口冲突或共享服务器/账号/远端构建资源冲突。

## 操作约束与已授权范围

用户要求自主推进 UI/UX 修复与既定开发，不需逐步确认。可直接做本地审查、修复、测试、分批提交。此前具体455文件EAS上传与V2服务器启用已完成，不把一次已完成发布授权自动扩展为任意新服务改动。

不要消耗重置卡、重复建 APK 或改服务器来掩盖真机 UI 问题。服务器 Workbench 自动控制长期超时，用户要求需要远端操作时给完整命令由其执行；当前无需服务器操作。不要读取或展示口令、Token、密钥；现有内部账号继续由用户在手机登录。

旧本地测试计数仅为交接基准：1670移动单元/契约、101组件交互、54布局和34弹层检查，不应在新改动后继续当作最新验证结果。真实视频、AI生成/试穿、短信/社交登录、部分钱包/售后/市场数据能力仍未接通，避免把 UI 改进写成这些业务已完成。
