# 支付宝主包绑定与接入交接

2026-09-12 19:25。实现基线 6a4d2d9cc9acb46e217ff7ed02f3d6ebbfb6a7ae；可精确 cherry-pick 的代码提交为 `f0ea071fe1931461b57fe5bdcddc7a3b6d318b46`（五个代码/测试文件）。共享 Alipay-only runtime 工厂已经实现，主包原生候选尚未实现和启用。本次不启动构建。

## 配置差异

| 项目 | 已验证独立包 | 主包已有或拟议值 |
|---|---|---|
| Bundle ID | com.fcztcx.spike.alipay.release | com.fcztcx.mobile（已有） |
| Team | MGYGWUY59K | MGYGWUY59K（既有主包签名；新包需再次匹配） |
| EAS project | 2e54de31-0c1b-4e76-ac1d-a10085bd8ac2 | e7b675bc-a14b-4ff1-9f91-4cfaf08562d3（app.config.mjs） |
| 登录 client | ido-alipay-spike-release | ido-mobile（已有） |
| 登录 callback | ido-alipay-spike-release://oauth/callback | fcztcx://oauth/callback（已有） |
| 支付 scheme | ido-alipay-spike-release-pay | fcztcx-alipay-pay（拟议、未登记入主包） |
| 原生 SDK | AlipaySDK-iOS 15.8.30 | 同一固定版本与 ios-sdk-lock 哈希（拟议） |

19:25:20 CST 对指定 staging realm 的只读 SQL 验证：两个登录 client 均 enabled/publicClient/standardFlowEnabled=true，directAccessGrantsEnabled=false，redirectUris 各仅包含表中精确地址。没有读取 client secret、用户、手机号或令牌，也没有修改服务器。这证明公开客户端和回调存在；新包完整登录生命周期仍须验收。

共同 API：`https://staging.fcztcx.com/mobile-candidate/app-api`。
共同 issuer：`https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867`。
公开商户：appId `2021006197615874`，sellerId `2088451735216282`，notifyUrl `https://staging.fcztcx.com/mobile-candidate/app-api/api/payments/provider-events/alipay`。10:04 UTC 的服务器公开材料核对与 19:16 真机商户收银台证据见相关交接。回调含 gateway 前缀；不能替换成域名根路径。

Apple 门户主 App ID 与已安装主包不证明支付宝商户门户的主 Bundle ID 绑定已验证；目前没有该门户的主包绑定证据。独立包唤起不能替代主包绑定验收。

## 代码边界与实施顺序

1. 先审核 ADR-0005 的受限候选提案。当前 registry 的 alipay-app-sdk 为 spike-required；未经接受不能安装主包原生模块。提案不是 approved 的替代填写。
2. 批准后由接入 owner 为精确候选范围实现门禁。原生源以独立包 `modules/alipay/ios` 三个 Swift 文件、podspec、verify-sdk.mjs、ios-sdk-lock.json 为基础，但不得直接引用整个 spike。当前 Swift `scheme` switch 和 `plugins/spikePolicy.cjs` 显式拒绝 com.fcztcx.mobile，必须用独立、受审查的主候选配置替换；不得把所有 Bundle ID 放行。SDK/Expo/RN 版本不升级。
3. 主模块生命周期由 Expo AppDelegate subscriber 表达。通过 config plugin 输出独立 payment CFBundleURLTypes / IdoAlipayCallbackScheme、alipay/alipays 查询 scheme；不改生成的 ios/Android 工程。保留登录 scheme 与已有安全配置。
4. `src/platform/payments` 承接 typed native bridge 与会话/隐私门槛；可复用独立包 createAlipaySpikeAdapter 的校验语义，但主包不能 import spikes。默认物理支付 adapter 继续不可用，只有匹配的 iOS 内部配置装配真实 adapter。
5. 将 `createAlipayPaymentRuntime` 注入现有订单详情与 payment recovery owner。使用统一 authenticated client、相同 sessionBinding，不创建第二套账号/订单状态。原订单详情中的支付宝按钮接入真实 begin；微信不启用。隐私说明/同意沿用订单页区块或现有隐私机制，不新增测试子页。
6. 配置失败应阻断候选构建或明确 unavailable；不能点击后才发现误绑定。候选负向测试至少覆盖 production/Android/过期/错误 Bundle ID/错误 scheme/错误商户回调/隐私拒绝/账号切换。最终 clean prebuild、Archive 与真机安装由统一窗口执行并审查。

## 现有改动及验证

新增 `createAlipayPaymentRuntime` 仅提供单支付宝装配、精确 API callback 绑定、冻结公开商户配置。关闭时不访问依赖；没有原生准入、没有主 App 启用、没有网络请求或付款副作用。独立包 runtime 改为复用该装配。

文件：apps/mobile/src/shared/payments/paymentRuntime.ts；apps/mobile/scripts/alipay-runtime.test.mjs；apps/mobile/scripts/mobile-contracts.test.mjs；apps/mobile/spikes/alipay-app-sdk/src/platform/payments/spikePaymentRuntime.ts；apps/mobile/spikes/alipay-app-sdk/tests/runtime-assembly.test.mjs。

已验证：相关 Node 217 项，服务端/runtime Vitest 合计 323 项，主包和 spike TypeScript，mobile guardrails、staging build binding、改动文件 lint；19:23 完整 mobile-contracts.test.mjs 再通过。没有新 IPA，没有把合成 native 测试当成实机。订单与收银台证据见 alipay-unpaid-device-acceptance.json。

主包构建 owner：真机优化窗口。本任务只交付精确代码提交、证据及提案。用户新提出的一次统一构建不由本任务消耗；如提案所需范围接受未被会话授权覆盖，应由 owner 就 ADR-0005 的具体范围一次说明并确认，不重复索取已给出的构建授权。
