# 支付宝主包绑定与接入交接

2026-09-12 20:01 更新。实现基线 6a4d2d9cc9acb46e217ff7ed02f3d6ebbfb6a7ae；共享 runtime 提交 `f0ea071fe1931461b57fe5bdcddc7a3b6d318b46` 和前期交接 `eef2afea2a118a55080d37821c0b6ef707c92be7` 已由真机优化窗口接收。ADR-0005 的单次主 App iPhone 内部候选例外已由用户明确接受；主包接入源码现已实现，验证见文末。本任务不启动构建。

## 配置差异

| 项目 | 已验证独立包 | 主包已有或拟议值 |
|---|---|---|
| Bundle ID | com.fcztcx.spike.alipay.release | com.fcztcx.mobile（已有） |
| Team | MGYGWUY59K | MGYGWUY59K（既有主包签名；新包需再次匹配） |
| EAS project | 2e54de31-0c1b-4e76-ac1d-a10085bd8ac2 | e7b675bc-a14b-4ff1-9f91-4cfaf08562d3（app.config.mjs） |
| 登录 client | ido-alipay-spike-release | ido-mobile（已有） |
| 登录 callback | ido-alipay-spike-release://oauth/callback | fcztcx://oauth/callback（已有） |
| 支付 scheme | ido-alipay-spike-release-pay | fcztcx-alipay-pay（已由候选 config/plugin 配置，待新包） |
| 原生 SDK | AlipaySDK-iOS 15.8.30 | 同一固定版本与 ios-sdk-lock 哈希（源码已锁定，待 Archive） |

19:25:20 CST 对指定 staging realm 的只读 SQL 验证：两个登录 client 均 enabled/publicClient/standardFlowEnabled=true，directAccessGrantsEnabled=false，redirectUris 各仅包含表中精确地址。没有读取 client secret、用户、手机号或令牌，也没有修改服务器。这证明公开客户端和回调存在；新包完整登录生命周期仍须验收。

共同 API：`https://staging.fcztcx.com/mobile-candidate/app-api`。
共同 issuer：`https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867`。
公开商户：appId `2021006197615874`，sellerId `2088451735216282`，notifyUrl `https://staging.fcztcx.com/mobile-candidate/app-api/api/payments/provider-events/alipay`。10:04 UTC 的服务器公开材料核对与 19:16 真机商户收银台证据见相关交接。回调含 gateway 前缀；不能替换成域名根路径。

Apple 门户主 App ID 与已安装主包不证明支付宝商户门户的主 Bundle ID 绑定已验证；目前没有该门户的主包绑定证据。独立包唤起不能替代主包绑定验收。

## 已完成的接入

1. registry 保持 spike-required，附上已接受 ADR-0005 和精确候选清单。候选 ID 为 alipay-ios-internal-20260912-v1，2026-09-19T00:00:00.000Z 到期；源码路径/哈希、配置、Podspec、原生和 runtime 各自校验范围。单次云构建由 owner 的外部守卫约束。
2. `apps/mobile/modules/alipay` 为独立、仅 Apple 平台的 owned module，固定 SDK 15.8.30。没有导入 spike、升级依赖或修改生成工程。原生仅认主 Bundle、精确回跳 scheme、候选 ID、staging 与期限；保留前台/隐私/单 pending、重复回跳去重以及只返回观察结果的行为。
3. 候选 app.config 的 scheme 精确为 `["fcztcx", "fcztcx-alipay-pay"]`，以保留 Expo Scheme mod 输出的两个地址。plugin 设置 Info.plist 和严格 ATS；仅原生 subscriber 处理支付回跳，消费者路由不将它误判为非法商品链接。
4. platform 中的 typed adapter 使用同一个 authenticated client、会话绑定和 PaymentSessionProvider；同意状态只在当前账号内存中保存，账号替换清空。构造 runtime 不发网络请求、不初始化支付宝 SDK。缺少 native candidate、环境不匹配或期限到达均不可发起支付。
5. 现有订单详情按钮连接真实 begin，隐私说明和同意勾选放在原支付卡片；不新增页面。Checkout 保持原流程，只在候选环境使用正确的提交确认文案。微信仍关闭。钱包返回后重新读取服务端，6001/9000 都不会被当成已到账。
6. 最终真实 Expo prebuild/Archive、Hermes 和新主包真机验收由统一窗口执行，源码测试不能替代它们。

## 验证与构建交付

本次实现已通过：候选配置和 adapter Node 30 项；完整 mobile-contracts；全部页面 TSX 26 文件 210 项；mobile guardrail 单测 40 项；主包 TypeScript；默认 public config；staging build binding。lint 无本次新增错误，App.tsx 原有登录导航 effect warning 保留。UI 测试替换原生和网络边界，使用合成签名材料，没有触发网络付款。

新增 package 验证命令 `pnpm --dir apps/mobile test:alipay-main-candidate` 已接入该包 verify。源码审核清单对 UTF-8 文本规范化 LF 后计算 SHA-256；SDK 二进制继续使用原始字节哈希。负向测试证明改动 Swift 源或添加 Android 实现后不能获得准入。

独立包订单与收银台证据见 alipay-unpaid-device-acceptance.json。没有新 IPA、没有真实付款，主包实际收银台和到账状态尚未验收。既有 ¥1400 订单已超过其 19:39 到期时间，不能拿旧签名重复唤起；新包验收时先读取服务端状态，再由用户按原购物流程选择可支付订单。

主包构建 owner：真机优化窗口 01a0849e-ddb6-7fa0-8456-6a6ae156bfc5。候选和单次构建已获明确授权，无需重复确认；本任务交付精确源码提交，owner 在最终合并提交上封存并执行。三键、配置与二进制核验约定见 Alipay-main-build-owner-contract.md。
