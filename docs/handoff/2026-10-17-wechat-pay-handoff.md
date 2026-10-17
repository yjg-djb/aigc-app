# 微信支付接入：交接给 Codex（2026-10-17）

本文件是接手微信支付（APP 支付，iOS + 安卓）的唯一起点。先读完本文件和 `AGENTS.md`，再动手。

## 0. 代码位置

- Git 仓库：`C:/Users/pp/Documents/Codex/2026-07-08/new-chat/work/app-ui-opt/.git`（Claude 的工作区 `C:/Users/pp/Documents/Codex/ido-claude-full-20261013` 是它的一个 worktree）。
- 分支：`claude/mainline-unification`，交接时 HEAD 为 `9bd476cb4`（本文件提交在其后）。分支未推送远端，同一仓库内可直接检出或基于它新建分支。
- 回滚点：tag `checkpoint/wechat-before-20261017-d4c9b866f`（微信工作开始前）。
- 线上服务端已经全部来自这条主线（见 §6）。不要再按旧的 `physical-commerce-candidate` 架构另起服务。

## 1. 目标与边界

目标：订单详情页的"微信支付"在 iOS 和安卓测试环境（staging）内测包上可以调起微信付款，付款结果以服务端验签回调和主动查单为准。

已有的界面不改：`apps/mobile/src/features/commerce/OrderPaymentStatusCard.tsx` 已经有微信支付按钮。渠道不可用时显示"渠道不可用"并禁用，接通后由 `payment.wechatpayAvailable` 自动启用。任何 APP 界面、布局、组件改动都必须先取得用户批准（AGENTS.md）。

不在本次范围：微信登录、微信分享、生产环境、正式上架。

## 2. 当前进度

| 部分 | 状态 | 位置 |
| --- | --- | --- |
| 服务端：APP 下单签名、预支付持久回执、APP 调起参数签名、回调验签解密、主动查单与持久查单任务、原路退款与退款回调 | 2026-09-06 完成，隔离 PG 合同测试通过（6.3-BC…BU 批次）。**从未装配进主线 `server/bootstrap.mjs`**，主网关对微信关闭 | `server/integrations/wechatpay-*.ts`、`server/context/wechatpay-*.ts`、`server/orchestration/wechatpay-*.ts`、`server/api/routes/wechatpay-*.ts`；设计记录 `docs/design/*6.3-B*微信*` |
| APP JS：调起参数解码（绑定 appId/商户号/订单/尝试，RSA 签名格式）、读取调起参数的仓库、支付确认控制器、订单页按钮 | 已有 | `apps/mobile/src/shared/payments/wechatpayAction*.ts`、`paymentRuntime.ts`、`paymentConfirmationController.ts`、`apps/mobile/src/platform/payments/wechatpayAppAction.ts` |
| APP 原生模块（iOS Swift + 安卓 Kotlin）、配置插件、JS 适配层 | 2026-10-17 写在**隔离 spike**，测试 8/8；原生代码**未编译**（本机无安卓工具链/Xcode）；所有候选常量为 `ADMISSION_PENDING`，模块恒不可用 | `apps/mobile/spikes/wechat-open-sdk/`（见该目录 README），提交 `fa6ebcf0a` |
| SDK 固定 | 安卓 `com.tencent.mm.opensdk:wechat-sdk-android:6.8.40`，172005 字节，SHA-256 `c3c3215f2bc7f6aad0454541f9bdd91878cdb15b64d35e194a6c9240000c5d48`（与 Maven Central 公布值一致）；iOS `WechatOpenSDK-XCFramework` 2.0.9，源 `https://dldir1.qq.com/WechatWebDev/opensdk/XCFramework/OpenSDK2.0.9.zip`，4988012 字节，`ebbdd935f840bedabe1c39ad6149356b37764645ff939ce0160a438520545697`，包内 17 个文件逐一锁定 | spike 的 `modules/wechat/{android,ios}-sdk-lock.json`。用户已同意下载这两个 SDK；SDK 本体不提交 |
| SDK 登记表 | `wechat-open-sdk` 为 `spike-required`，`ownedModulePath: modules/wechat` | `config/mobile-sdk-registry.json` |
| 微信开放平台 | 用户的移动应用**今天审核通过**；平台信息（Bundle ID / Universal Links / 安卓包名签名）**尚未填写**；AppID 尚未提供给开发方 | — |
| 微信支付商户 | 用户称已开通（原有商户号曾因长期未用被限制收款，用户自行决定恢复或新申请）；APP 支付开通与 AppID 关联状态未确认 | — |
| Universal Link 文件 | 未部署。`https://staging.fcztcx.com/.well-known/apple-app-site-association` 当前 404；根域名由 nginx 转发到网站应用（`/wechat-link/` 会 308 到无斜杠） | 只读检查命令已备好：`deliverables/wechat-pay-20261017/01只读查看nginx站点.txt`（未执行） |

## 3. 用户侧待办（交给用户逐步执行，结果回传）

1. **开放平台填写平台信息**：iOS Bundle ID `com.fcztcx.mobile`，Universal Links `https://staging.fcztcx.com/wechat-link/`（建议值，可改，但 APP 与 AASA 必须完全一致）；安卓包名 `com.fcztcx.mobile`，应用签名 `b901cf5f631dfe2c1b8b8c34a5046273`。该签名已从 EAS 安卓 APK v15 实测（证书 SHA-256 `53d355c6…`，与 EAS 固定 keystore 一致，也与支付宝开放平台登记一致，见 `docs/optimizations/2026-10-15/dual-mobile-build-v1/android-apk-verification.json`）。回传：AppID（`wx` + 16 位十六进制）、"微信支付"能力状态。
2. **商户平台**：确认 APP 支付已开通；在"AppID 账号管理"关联上述 AppID，并到开放平台确认。回传：商户号、状态截图。
3. **服务器只读命令**：执行 `01只读查看nginx站点.txt`，回传输出，用于设计 AASA 与 nginx 规则。
4. **商户密钥**：APIv3 密钥、API 证书私钥 `apiclient_key.pem`、证书序列号、微信支付公钥 `pub_key.pem` 与公钥 ID（`PUB_KEY_ID_…`）。**只有证书序列号和公钥 ID 可以出现在聊天里**；APIv3 密钥和两个 pem 文件绝不进入聊天、仓库、镜像或 APP。由开发方准备服务器命令，用户上传文件后在服务器上隐藏输入 APIv3 密钥，命令写入 root 专属目录（0700/0600）并删除上传副本，全程不回显。

## 4. 剩余工程任务（建议顺序）

1. **服务端主线装配**（不需要 AppID 即可开始）
   - 参照支付宝隔离签名的已上线做法：`git show 3f561c99f`（`ops/staging/app-gateway/install-isolated-alipay-signer.py` 等）。商户私钥只由无网络、只读挂载、非 root 的独立签名容器持有；API 只通过 Unix 套接字请求签名，不能读到私钥。不要采用"把私钥投影给 API"的方案，ADR-0004 已否决。
   - 候选工厂需要：商户号、AppID、`notifyUrl`（`https://staging.fcztcx.com/mobile-candidate/app-api/api/payments/provider-events/wechatpay`，须与现有路由一致）、商户证书序列号、签名能力（下单签名与 APP 调起签名）、受信微信支付公钥（含 ID）、APIv3 密钥（解密回调）、HTTP 传输与超时、订单描述策略。见 `server/orchestration/wechatpay-payment-candidate.ts` 的 options。
   - 在 `server/bootstrap.mjs` 按配置装配（缺任何配置即保持关闭、健康检查明确报告），回调路由、查单 worker、APP 调起参数读取路由接入主网关；补齐主线测试。
   - 发布：按现有封存切换流程（参考 `ops/mainline-release-20261014/`：镜像构建 + 派生运行目录 + 预检 + 切换 + 失败自动恢复），每次服务器操作由用户执行，切换需要用户明确说"执行切换"。
2. **Universal Link**：拿到 nginx 输出后，为 `staging.fcztcx.com` 增加只返回 `/.well-known/apple-app-site-association`（`application/json`，无重定向）的规则；内容 `applinks.details[].appIDs: ["MGYGWUY59K.com.fcztcx.mobile"]`，`components` 只覆盖 `/wechat-link/*`。nginx 改动由用户执行，先 `nginx -t`。
3. **APP 准入**（需要 AppID、商户号、Universal Link 已定）
   - 新写准入 ADR（编号接 ADR-0011 之后），固定候选 ID 与 7 天窗口（规约第 259 行要求到期复审；见 ADR-0010/0011 的写法）。
   - 把 spike 的 `modules/wechat` 搬到 `apps/mobile/modules/wechat`，把 `ADMISSION_PENDING` 常量换成真实值；新增 `apps/mobile/config/wechat-candidate.{json,cjs}`（可从 spike 的 `config/` 改造）、配置插件接入 `app.config.mjs`、`createWechatpayCandidateAdapter` 搬到 `src/platform/payments/` 并在运行时按平台装配；`paymentRuntime` 需要一个同时提供微信与支付宝的组合（现有 `createPhysicalCommercePaymentRuntime` 绑定旧候选路由，需评审后再用或另写）。
   - 门禁：在 `scripts/` 新增微信准入检查（照 `scripts/mobile-alipay-candidate-admission.mjs` 的安卓版写法：ADR 原话、清单、文件列表、LF 摘要、SDK 锁、原生常量），接入 `scripts/check-mobile-guardrails.mjs`；`modules/` 下未登记目录会被门禁直接拒绝。
   - 同步：`config/mobile-sdk-registry.json`、`scripts/mobile-build-input.py` 与其测试、`apps/mobile/scripts/check-config.mjs`、`eas.json` 两个内测 profile 的环境变量、构建启动脚本（参考 `scripts/eas-dual-mobile-build-20261015-v1.cjs`）。
   - iOS 需要 Associated Domains 能力（`applinks:staging.fcztcx.com`）；确认 EAS 远程凭据能同步该能力，现有 iOS 凭据守卫使用 `--freeze-credentials`，可能需要单独处理。
4. **构建**：每个平台每次构建都需要用户单独批准（AGENTS.md）。构建前运行 `node scripts/check-mobile-checkout-readiness.mjs`。
5. **真机验收**：已装/未装微信、取消返回、冷启动返回、重复回调、回到前台无回调、账号切换；付款成功路径需要用户另行批准一笔小额真实付款与退款。

## 5. 必须遵守（摘自 AGENTS.md 与本项目约定）

- 不得在聊天、仓库、日志、镜像、APP、OTA 中出现任何商户私钥、APIv3 密钥、证书文件内容；`.claude-tmp/` 下的线上运行目录副本含凭据信息，只在本地使用，不提交、不外传。
- 安装包构建必须逐次取得用户批准；服务器上的每条命令由用户执行，服务器状态变更（含 nginx、切换）都要用户明确同意。
- 原生依赖必须先有登记与准入；功能代码不得直接 import 原生 SDK，只能经 `apps/mobile/src/platform/`；不得手改生成的 `android/`、`ios/`。
- APP 回调永远不是支付事实；不得 mock 成功、静默降级、放宽门禁。
- 大改前打 Git 检查点；不做破坏性 Git 操作。
- APP 界面与组件改动先提方案、获批后再做。

## 6. 相关的线上与在途状态（勿破坏）

- 线上服务端：`mainline-web-20261015-v1` 运行目录，API 镜像 `sha256:8c93ee43…`（源码 `894d2ab5`），管理网页来自 `3299c4329`；回滚目录 `mainline-20261014-v2`。记录见 `ops/mainline-web-20261015/observed-service-live.json`。
- 已构建、待用户真机验收：iOS build 23（`ccebf44a-4cc9-4b28-ad78-e8d1e41104e6`）、安卓 versionCode 15（`467a3356-b91b-45f2-9a33-4a68cf4b0b6a`），包含"确认收货"、支付宝（iOS ADR-0010 至 2026-10-21T14:46:12Z；安卓 ADR-0011 至 2026-10-22T03:21:08Z）、素材与视频候选。用户选择"双端真机验收后分范围批准、取消期限"（方案 C），验收完成后需写批准 ADR。记录见 `docs/optimizations/2026-10-15/dual-mobile-build-v1-prep.md`。
- 待用户同意才执行：`deliverables/mainline-cleanup-20261014/02清理v1遗留.txt`（清理 v1 遗留定时器和运行目录）。
- 已完成未部署：阿里云短信告警通道（`docs/optimizations/2026-10-15/alert-sms-channel.md`）、健康检查 `releaseSha` 修正，计划随下一次服务端镜像一起发布。微信服务端装配也将需要一次镜像发布，可合并为一次。

## 7. 本环境已知坑

- Windows + Git Bash。EAS 构建必须用干净环境（启动脚本拒绝 `NODE_`/`EXPO_`/`EAS_` 等变量，本机有 `NODE_USE_SYSTEM_CA`），且 PATH 首位要有固定 Node 24.19.0：`/c/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin`，否则 EAS 调 `expo config` 退出 1。
- bash heredoc 会吞掉反斜杠；含 `\` 的脚本请用文件写入。工作区文件多为 CRLF，按文本替换前先判断换行。
- 服务器切换工具的 Linux 测试用 `python:3.12-slim-bookworm` 容器，需先 `ln -s /usr/local/bin/python3 /usr/bin/python3`。
- 在 Windows 上直接 `vitest run` 会有一批与本工作无关的既有失败（spikes/tests/ops 的 node:test 文件、jsdom 下读取 `.sql` 的集成测试、`eas-android-candidate-build` 依赖已删除的 Codex 工作区），见 `docs/audits/2026-10-14-three-surface-e2e-review.md` 末尾。
- 安卓 Kotlin 不能使用 `java.time`（minSdk 24 未开启脱糖）；清单 meta-data 的 `"false"` 会被解析为布尔值，要用 `getBoolean` 读取。
