# 主包构建 owner 接线（源码和回归完成）

已收到 2026-09-12 真机优化窗口转交的用户明确回复：“同意，仅用于这次内部体验包”。不再重复确认。

- 唯一启用键：`IDO_ALIPAY_MAIN_CANDIDATE=alipay-ios-internal-20260912-v1`。
- 同时要求 `EAS_BUILD_PROFILE=internal-release`、`EAS_BUILD_PLATFORM=ios`、`MOBILE_ENV=staging`、`MOBILE_DEVELOPMENT_CLIENT=false`、现有主 Bundle ID / scheme / API / issuer 精确匹配。
- 回复 3 键归属：请由构建 owner 将上述 IDO_ALIPAY_MAIN_CANDIDATE、EAS_BUILD_PROFILE、EAS_BUILD_PLATFORM 三键一起写入既有 internal-release.env，并让 B35 外部环境校验逐值匹配；不创建第二个 profile，不修改签名。其他已有 env 原样保留。本任务不编辑 eas.json，避免冲突。
- 公开 manifest：`apps/mobile/config/alipay-main-candidate.json`。纯配置门禁：同目录 `alipay-main-candidate.cjs`；main app.config.mjs 读取它。全部在 mobileRoot 内。
- module：`apps/mobile/modules/alipay`，仅 apple 平台，无 Android 实现。package expo.autolinking.nativeModulesDir 设 `./modules`，无新增 npm 依赖。Podspec 在没有精确候选环境时拒绝 CocoaPods 安装，因此同源码不能被误当成普通 production iOS 包。Android 不链接该模块且 adapter 不可用。
- plugin：`apps/mobile/plugins/withAlipayMainCandidate.cjs`，仅精确候选 iOS 配置加载，支付 scheme `fcztcx-alipay-pay`，保留登录 scheme `fcztcx`。
- Expo resolved scheme 必须精确为 `["fcztcx", "fcztcx-alipay-pay"]`。实际 Expo Scheme mod 会覆盖单独写入的 CFBundleURLTypes，因此不能将根 scheme 改回单字符串。已用真实 Expo mod compiler 连续生成两次验证相同结果。
- EAS env 及外部封存由 owner 修改：本任务不会编辑 eas.json 或 scripts/mobile-build-input.py。在 external config/prebuild/Archive 所有阶段保留上述固定 env；默认 profile 不得通过静默删键构建一个没有付款能力的替代包。
- 当 native 源目录存在时，主 guardrail 只允许有 Accepted ADR 和公开候选记录的精确模块路径与哈希。registry 保持 spike-required，例外附在候选记录中。最终固定提交和模块清单哈希由本任务交付。
- 单次 cloud job 的授权消耗由你的外部构建守卫绑定到最后提交和 manifest 哈希；候选 ID 不是可无限重试的构建授权。

过期时间 `2026-09-19T00:00:00.000Z`；runtime 和原生都会在到期后拒绝新唤起。真实到账、Android、生产上线均未获本例外准入。

## 20:00 检查进度

代码已实现：现有订单详情的支付宝按钮、同卡片隐私说明/勾选、会话隔离、真实 typed adapter、仅 iOS 模块及 config plugin。没有新增页面；微信仍不可用。Checkout 仅在候选环境改用准确的确认文案。默认 iOS 构建会被 Podspec 拒绝，默认 JS/runtime 不启用支付。

已通过：候选/adapter Node 30 项、完整主包 contracts、全部页面 TSX 26 文件 210 项、guardrail 单测 40 项、main TypeScript、默认 public config、staging binding。lint 已修正本次新增错误；App.tsx 原有 login-navigation effect 留有一个既存 warning。源码和最终回归完成，正在提交。

原生源审核清单 `apps/mobile/config/alipay-main-native-files.json` 使用 `sha256-utf8-lf`（文本换行规范化），避免 Windows CRLF 与 Linux checkout 改变审核结果；SDK 二进制仍按原锁文件逐字节哈希。没有创建新 IPA、执行云构建或真实付款。Swift/Archive、新主包的实际登录与收银台仍需你的唯一构建和真机验收。
