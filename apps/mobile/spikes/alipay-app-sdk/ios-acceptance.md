# 支付宝 iOS 隔离接入卡片与验收计划

2026-09-11：首期只要求支付宝。微信和其他支付方式不作为本次支付宝验收阻塞项。状态仍为 `spike-required`，不得直接装入消费者主包。

## 固定输入与实现边界

- 使用自有 Expo Module + AppDelegate subscriber + CNG config plugin，沿用 Expo 57.0.10 / RN 0.86.2 和既有 typed payment adapter。参考 [Expo 生命周期文档](https://docs.expo.dev/modules/appdelegate-subscribers/)，不手改生成的 AppDelegate。
- 本批验证候选固定为 `AlipaySDK-iOS 15.8.30`，不是最新版声明。[上游 podspec](https://github.com/CocoaPods/Specs/blob/master/Specs/7/c/2/AlipaySDK-iOS/15.8.30/AlipaySDK-iOS.podspec.json) 作者为 Ant Group 域名，下载源为支付宝 CDN。
- 只读下载的[官方归档](https://mdn.alipayobjects.com/mobilecashier_res/afts/file/lEoLQ64WOGAAAAAAAAAAAAAADnW6AQBr) SHA256 为 `9391ce3555c86321d19a67eaf6b8a04702582476a90e19e3b75e141a33d98e70`；归档头文件确认 `payOrder:fromScheme:callback:`、`processOrderWithPaymentResult:standbyCallback:`。使用固定依赖及关键文件哈希检查，不导入社区支付 wrapper。
- SDK 包含 iOS arm64 真机和 simulator xcframework 切片，上游声明最低 iOS 12；本工程保持 Expo 的更高系统基线，不降低部署目标。本机 Windows 无 Xcode，Swift/Archive/设备兼容性须由后续获准的 macOS 构建验证。
- Development / Release Bundle ID 分别为 `com.fcztcx.spike.alipay` / `com.fcztcx.spike.alipay.release`；支付 scheme 分别为 `ido-alipay-spike-pay` / `ido-alipay-spike-release-pay`，与现有 OIDC 回调分离。不是主 App 的已登记身份。
- 不新增相机/电话/定位权限、不放宽 ATS、不启用 OTA、不接入数字权益支付。包名/回调/商户登记及实际登录仍待核验，公开配置默认关闭。
- 模块登记、可用性检查、没有待处理支付的冷启动回跳不初始化支付宝 SDK。仅在前台、隐私确认、会话及订单参数已验证后创建 SDK 服务；不读取交易 token、不记录 SDK 原始返回。
- 只向 JS 返回有限状态码与返回观察。9000 不判为已付，所有业务结果由原控制器重新查询服务端。重复 SDK 回调只能完成原等待一次；JS 超时/卸载不释放未结束的原生支付锁。
- 被杀进程后的回跳不恢复或重放签名订单串；用户登录并打开原订单，由服务端状态恢复。当前不声称跨进程自动导航已验收。
- 上游包的许可文本及完整隐私/采集行为仍须审查；发现归档中没有独立 `PrivacyInfo.xcprivacy`，不能以此判断无采集。准入前需核对[官方隐私说明](https://opendocs.alipay.com/common/02kiq3)、实际包清单及初始化前/后的设备网络观察。

## 后续验收（当前均未完成）

1. 固定配置、依赖哈希、Expo autolinking/subscriber、Development/Release Archive、签名、实际 IPA 内容。
2. 真实 iPhone 钱包安装/未安装、明确用户点击付款、正常返回/取消/失败、弱网/超时、重复点击/回调、冷热启动/杀进程、账号切换、退出登录。
3. 明确获准的实物订单和金额：支付会话 → SDK → 返回 → 服务端验签通知/主动查询 → 同一订单唯一推进。客户端回调不能改订单状态。
4. 无签名参数、token 或密钥日志；完整 SDK 披露/许可/采集确认；再按仓库规则办理 SDK 准入和主包装配。

每一次 IPA/APK 新构建或重试都需用户对该次构建明确许可。此卡片不授予构建、云端上传、支付、退款或服务器修改权限。

## 本轮已执行的本机验证

- 隔离工程全部 72 项 JS/协议/CNG/SDK 哈希检查契约通过；测试原生桥为合成替代，不调用钱包。
- `node scripts/verify-ios-assembly.mjs`：Development 与 Release-evidence 两个配置、实际 Expo 自动链接与 subscriber 识别通过；主 App 自动链接不含隔离支付宝模块。只做配置内省，未运行 prebuild/pod install。
- 官方 SDK 归档安全解出后，实际 48 个框架二进制、头文件、模块映射、资源及许可文件的哈希验证通过。Xcode 构建时还需再检查 CocoaPods 实际解析的文件。
- 隔离工程 TypeScript 严格检查、相关 ESLint、仓库移动端架构门禁和 staging 绑定检查通过。
- 全局 pnpm wrapper 为 11.19.0，仓库要求 11.9.0，原 `pnpm check:mobile-guardrails` 在 runner 版本检查处停止；改用该 package script 中两个原始 Node 检查入口完整执行通过。没有关闭版本/依赖检查，也没有修改 lockfile 或全局工具。
- 发现 Expo iOS 内省模板默认允许 HTTP 和 localhost 例外；本插件现强制生成完整 HTTPS ATS 配置，Development 也需要可信 HTTPS Metro。该配置仍须在真实 Archive 中核对。
- Windows 本机没有 Xcode/Swift/iPhone SDK，因此 Swift 编译、CocoaPods 构建脚本执行、IPA 签名和真机返回尚未执行。上述通过项不能替代这些检查。

下一次二进制准备还需确认隔离 Bundle ID 的 Apple 签名及两个隔离 OIDC public client 的注册；当前 `spike.public.json` 的未核验状态保持原样，不把公开探针成功当作登录/商户登记完成。

## 2026-09-11 签名与登录交接结果

- 源码候选提交 `819d2a66`；UI/UX 任务的只读签名交接提交 `3241e03d`（`docs/parallel/2026-09-11/B33-Alipay-isolated-ios-signing-handoff.md`）。既有团队下已登记并启用目标 iPhone；既有描述文件精确绑定主包 `com.fcztcx.mobile`，不能用于 `com.fcztcx.spike.alipay.release`。隔离 Apple App ID、AD_HOC 描述文件及 EAS 项目绑定没有已核验记录，这不代表门户中一定不存在。
- 服务器任务确认没有两个隔离登录客户端的登记成功回执；冻结部署模板只有 `ido-mobile`。未查询实际管理接口，不能据此断言当前服务器未动态注册。还需核验实际客户端与精确回调，沿用既有用户 subject 映射。
- 下一次单包目标先固定为 Release 验证包 `com.fcztcx.spike.alipay.release`，只覆盖支付宝。独立签名与登录登记准备齐备后，再提交包含精确源码、公开配置、上传范围及目标设备的一次构建申请；不复用主包专用签名守卫，也不把本次代码交接当作构建许可。

回滚：撤回本次隔离工程 iOS 文件和插件配置；主 App 的原生依赖、SDK registry、支付门禁及 UI 基线不变。升级时一次只改 SDK 版本与哈希，并重跑上述矩阵。
