# B1 支付宝 Android 独立验证工程

状态：`spike-required`，`productionEligible=false`。这是首批 Android 自有 Expo Module，iOS 后续单独实现。主 App 的支付适配器继续禁用；本工程不作为真实付款、退款或 Release 真机验收证据。

## SDK 卡片（2026-09-09）

- 需求：已有实物订单在手机调起支付宝，返回后复用服务端查单；不处理 AI 数字权益。
- 维护方：支付宝官方 SDK；本仓库维护 Expo Module、CNG plugin 与 typed adapter，不依赖社区支付 wrapper。
- 官方 [下载页](https://opendocs.alipay.com/common/02km9l) 当前列出 15.8.42，页面更新时间 2026-05-20。页面建议的动态版本在本工程改为固定 Maven 坐标 `com.alipay.sdk:alipaysdk-android:15.8.42`。
- 已核对官方发布的 AAR 与 POM；AAR SHA-256：`a6c301708b59a3a7cda843cf02e7b3b0b44afd96819f0a18890322e9868abf28`。POM 指向上述官方页，许可证名称为 Alipay Sdk，不视为开源许可批准。
- 官方示例压缩包 `AlipaySDK-standard-15.8.42.1.zip` SHA-256：`92789f819b7e136a39755c5736c09c170fedd8e3626baa4b4e378e539ff21339`。只读核对 `PayTask.payV2` 调用，不复制示例中的客户端签名、密钥或旧构建配置。
- AAR 声明最低 Android 21；最终 App 沿用 Expo 57.0.10 / RN 0.86.2 的更高基线。AAR 没有 `jni/` 库。New Architecture / Release / R8 原生构建已通过，最终包 minSdk 24、targetSdk 36；设备兼容性仍待实测。
- AAR 自带 INTERNET、ACCESS_NETWORK_STATE、ACCESS_WIFI_STATE、钱包包可见性与支付 Activity；保留官方 Manifest 合并，不手写生成工程、不增加读取电话/存储权限、不关闭 TLS。
- 依据官方 [隐私说明](https://opendocs.alipay.com/common/02kiq3) 完成逐字段披露与初始化前采集实测后才能准入。当前封装不在启动、查询可用性或隐私同意前创建 PayTask；隐私完整审查及抓包证据尚缺，不能据此声称 SDK 内部无采集。
- 构建隔离：只允许包含 `.spike.` 的 Android 包名，禁用 OTA、禁止 production profile。主 App 的依赖、配置与 registry 准入状态不改变。
- 回调：只输出有限状态码和返回观察；9000 不转成已付款；所有返回均交给原支付控制器读取服务端。JS 等待超时不会释放仍在运行的原生支付锁。杀进程后回到订单重新查单，不重放 SDK。
- 升级/替换：单独升级固定坐标与校验和，重跑契约、CNG、Development/Release、真实设备矩阵；失败回滚整个独立包和适配器，主 App 不受影响。

## 使用边界

`src/platform/payments/createAlipaySpikeAdapter.ts` 实现现有 `PhysicalPaymentAdapter`，仅由独立工程装配。生产文件不得导入本目录。调用方继续用现有 `createPaymentConfirmationController`，由原 action repository 从认证 API 读取并校验订单串。封装拒绝仅凭订单引用调起、过期数据、不同订单/账号及没有隐私同意的调用；不接收用户粘贴的支付串。

本工程使用 `/api/orders/:orderId/payment-intents/by-idempotency/:key/alipay-app-action` 读取签名调起参数，可以连接现有单支付宝候选服务；该别名也由双渠道候选支持，无需为支付宝测试补造微信商户配置。新增装配回归直接连接实际候选路由、实际签名器和手机 action repository，检查认证、会话绑定及隐私开关；测试替换了原生桥，不调用钱包或真实支付服务。

后续设备工程需要：专用包名和签名、已登记的独立 OIDC 回调、已授权测试商户公开 AppID/卖家 ID/通知 URL、配套支付候选 API，以及具体可履约订单和金额。商户私钥只进入服务端密钥环境。当前没有商户资料、真机验收及实际付款授权，不能自动提交真实资金动作。

## 独立 App 装配（2026-09-09）

已提供 Expo App 入口、冻结依赖锁、Metro 配置、独立回调、登录/账号验证、服务端订单列表与详情、隐私同意和付款确认页面。复用主工程的 OIDC PKCE/安全凭据记录、typed API、账号/订单 repository、支付控制器、页面状态模型及主题 Token。主 App 的固定 OIDC 注册保持原样。

| 用途 | Android applicationId | OIDC client（待登记） | 精确回调（登录与退出） |
|---|---|---|---|
| Development | `com.fcztcx.spike.alipay` | `ido-alipay-spike` | `ido-alipay-spike://oauth/callback` |
| Release 验收 | `com.fcztcx.spike.alipay.release` | `ido-alipay-spike-release` | `ido-alipay-spike-release://oauth/callback` |

这两个包和主 App `com.fcztcx.mobile` 使用不同标识；未声称上述 OIDC client 已在服务端登记。两种 profile 的 Expo development scheme 也不重叠。独立安全存储的记录绑定包名、API、Issuer、client 和回调，换环境重建后清理不匹配凭据。

`spike.public.json` 是唯一公开配置输入，当前 API/Issuer/商户均为空，注册核验标志为 false。可先构建查看准备状态；配置缺失时登录/付款不开放。禁止增加私钥、secret 或任意附加字段。

填写顺序：

1. 选择 `environment`：只允许 `development` / `release-evidence`；包名/回调由固定映射生成。
2. 填写已授权的 HTTPS `apiBaseUrl`、`oidcIssuer`。身份服务需登记本 profile 的 public client、授权码/PKCE S256、精确登录和退出回调、原账号映射与 `ido-app-api` audience；实际核对后才设 `oidcRegistrationVerified=true`。
3. `alipay` 必须是 null 或仅含 `appId`、`sellerId`、`notifyUrl`、`testPaymentAuthorized` 的对象。通知 URL 指向候选 `/api/payments/provider-events/alipay`（允许现有公共代理前缀）。商户私钥及签名在服务端；授权须落到具体订单、金额和退款范围，不能凭配置布尔值自行发起资金动作。
4. 在独立二进制中登录，选择服务端已有实物订单，阅读隐私说明，再明确点击金额确认/付款按钮。进入页面、同意说明、恢复前台、换号和重新安装均不自动发起付款。

页面离开后只在账号范围内保留支付引用和幂等键；不保留签名参数或到账事实。杀进程后重新登录/选择原订单，由服务端查单恢复；本批没有新增跨进程支付引用持久化。开发包仍禁止明文 HTTP，Metro 联机调试须使用受信任 HTTPS 入口，不能为连接方便关闭 TLS。

## 构建与验证

在仓库根目录执行：

```powershell
pnpm --dir apps/mobile/spikes/alipay-app-sdk install --frozen-lockfile
pnpm --dir apps/mobile/spikes/alipay-app-sdk prebuild
pnpm --dir apps/mobile/spikes/alipay-app-sdk export:android
node apps/mobile/spikes/alipay-app-sdk/scripts/verify-android-assembly.mjs
```

装配验证脚本临时生成 Development / Release 配置，检查 CNG、包名/回调、权限、R8 配置和实际 Expo autolinking，随后恢复原公开配置并重新生成其 Android 工程。执行 `--clean` 前校验目标路径必须是本 Spike 内的真实生成目录；发现 junction/symlink 即拒绝。生成目录忽略且不可手改。Release R8 和资源裁剪现已通过实际 native build。

Windows 本地工具链由 `scripts/android-toolchain.json` 记录：Temurin 17.0.20.1+1、Gradle 9.3.1、Google command-line tools 19.0、Android API 36、Build Tools 36.0.0 / 35.0.0、NDK 27.1.12297006、CMake 3.22.1。Java/Gradle/命令行工具均校验下载归档 SHA-256，Android 包由官方 SDK Manager 验证。Java 17 和 NDK 版本与 [Expo SDK 57 构建环境](https://docs.expo.dev/build-reference/infrastructure/) 对照；命令行工具采用 [SDK Manager 文档](https://developer.android.com/tools/sdkmanager) 建议的明确版本。额外 Build Tools 35 是现有原生依赖在真实构建中请求的工具，不改变主 App 的 SDK 基线。

```powershell
# 仓库根目录；归档、SDK 和缓存均位于被忽略的 .tmp/alipay-native
# 如有尚未接受的 Android SDK 许可，安装器会显示原文并等待操作，不自动批量接受。
& ./apps/mobile/spikes/alipay-app-sdk/scripts/install-android-toolchain.ps1
& ./apps/mobile/spikes/alipay-app-sdk/scripts/invoke-android-build.ps1 -Target module-release
# 保持 development 公开配置并完成 CNG 后：
& ./apps/mobile/spikes/alipay-app-sdk/scripts/invoke-android-build.ps1 -Target app-debug
# 改为 release-evidence 公开配置并重新完成 CNG 后：
& ./apps/mobile/spikes/alipay-app-sdk/scripts/invoke-android-build.ps1 -Target app-release
```

构建器拒绝配置与生成包名不一致、Gradle 版本漂移或关闭 New Architecture/Hermes/R8/资源裁剪；只运行三种固定构建任务，当前 ABI 为 arm64-v8a。显式设置构建的 NODE_ENV 并关闭 .env 自动加载，仍只使用公开 JSON。仅改变当前进程的工具环境，不改系统 PATH，不执行安装、上传或付款。签名与商户登记仍需核对；CNG 默认测试签名不是已验收商户签名。本批没有配置或复用主 App 的 EAS 项目，没有云端构建/上传。

Windows 的 pnpm 实际路径使 Expo CMake 测试目录达到 263 字符，首次 APK 构建因此失败。`windows-build-paths.init.gradle` 仅针对本独立 Android 工程，将 Android 模块构建产物放入 `.tmp/alipay-native/build/<module>`，将 [CMake staging](https://developer.android.com/reference/tools/gradle-api/8.3/null/com/android/build/api/dsl/Cmake) 放入独立的 `.tmp/alipay-native/cxx/<module>`；不改生成工程或依赖源码，不调整系统长路径策略。对应 APK 输出位于 `.tmp/alipay-native/build/app/outputs/apk/`。

- 本 Spike 53 项契约通过：原生适配器、配置/锁文件、实际 Expo OIDC 协议（专用回调）、安全凭据隔离、账号切换/迟到响应/订单恢复、CNG，以及支付宝专用接口装配。
- 主 App 898 项契约、50 项页面生命周期回归通过；严格类型、相关 ESLint、移动端架构门禁和 staging 绑定检查通过。
- Android Hermes JS 导出通过。Development / Release CNG 重复生成和 autolinking 通过，确认支付宝仅出现在独立工程，主 App 不包含该模块。相关验证是配置/JS 证据，不是 Kotlin/Gradle 编译或 APK 安装证据。
- 已通过真实 `compileReleaseKotlin`（含 SDK 校验）和 `assembleRelease`，后者 528 个任务，R8、资源裁剪、Release lint 均通过。修复了自有模块版本声明和 Windows CMake 路径过长两个真实构建问题。详细记录见 [原生构建验证](../../../../docs/parallel/2026-09-08/functional-next/B1-Android原生构建验证.json)。
- 本地 APK：`.tmp/alipay-native/artifacts/ido-alipay-spike-release-0.1.0-2-arm64.apk`，21,464,205 字节，SHA-256 `e684b3affcc64d814b6669678d6e3c3953f4879c0e7dfa89664155cc7eb86375`。包名 `com.fcztcx.spike.alipay.release`，0.1.0 (2)，仅 arm64。APK 内确认支付宝/安全存储/网页登录模块和 Hermes；无 DevLauncherActivity、调试标志、明文 HTTP 或应用备份，OTA 关闭。
- APK v2 签名验证通过，但使用 CNG Android Debug 测试证书，尚未登记商户。按 [Android 官方方法](https://developer.android.com/guide/practices/page-sizes) 核对 ZIP 16 KB 对齐，14 个 arm64 ELF 的 LOAD 对齐均为 16 KB 且有 RELRO；这些静态检查不能替代设备验收。公开 API/身份/商户配置仍为空，构建后已恢复默认 development JSON 与生成工程。
- 待完成：Development APK、独立签名和 OIDC/商户登记、SDK 完整隐私/许可核对、Development / Release 真机安装、钱包已安装/未安装、取消/失败/成功、冷启动/杀进程、重复点击、弱网/超时、换号和前后台恢复、无敏感日志、服务端到账/退款，随后 iOS 同等证据与 SDK 准入。
