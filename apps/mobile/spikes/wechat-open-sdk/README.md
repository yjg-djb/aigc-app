# 微信支付 OpenSDK 隔离 spike

状态：`spike-required`，`productionEligible=false`。**不进入主 App、不进入任何构建**（`.easignore` 排除 `spikes/`，门禁禁止主 App 引用）。等用户提供开放平台审核通过的 AppID、商户号和 Universal Link 后，按新的准入 ADR 搬入 `apps/mobile/modules/wechat`。

## SDK（用户 2026-10-17 同意下载；只算摘要，不提交 SDK 本身）

| 平台 | 来源 | 版本 | 大小 | SHA-256 |
| --- | --- | --- | --- | --- |
| 安卓 | Maven Central `com.tencent.mm.opensdk:wechat-sdk-android` | 6.8.40（2026-07-16） | 172005 | `c3c3215f2bc7f6aad0454541f9bdd91878cdb15b64d35e194a6c9240000c5d48`（与仓库公布的 .sha256 一致） |
| iOS | CocoaPods `WechatOpenSDK-XCFramework`，源 `dldir1.qq.com/WechatWebDev/opensdk/XCFramework/OpenSDK2.0.9.zip` | 2.0.9（2026-09-28） | 4988012 | `ebbdd935f840bedabe1c39ad6149356b37764645ff939ce0160a438520545697`（腾讯未公布官方摘要；包内 17 个文件逐一锁定） |

- 安卓 AAR 无传递依赖、无 .so、不声明权限；Gradle preBuild 按 `android-sdk-lock.json` 校验实际解析到的 AAR。
- iOS 包含 Apple 隐私清单（UserDefaults，CA92.1）；2.0.7 起有"支付拉起全链路上报"，需写入隐私披露。Pod 构建前按 `ios-sdk-lock.json` 逐文件校验。

## 已实现

- iOS：`IdoWechatHandoff`（主线程单次交接、隐私同意后才 `registerApp`、未安装返回 not-installed、URL 与 Universal Link 回跳、回到前台 2 秒无回调按 unknown 交给服务端查单）、`IdoWechatAppDelegateSubscriber`、podspec（固定 2.0.9 + 字节校验）。
- 安卓：`IdoWechatModule`（同等检查，SDK 在点击支付后才创建）、`WechatPayEntryActivity` 经 `${applicationId}.wxapi.WXPayEntryActivity` 别名接收 PayResp、`<queries>` 只声明 `com.tencent.mm`。
- 配置插件：Info.plist 标记、AppID 回调 scheme、`weixin`/`weixinULAPI`/`weixinURLParamsAPI`、Associated Domains；安卓 5 个 meta-data 标记；冲突即拒绝。
- JS 适配层：校验服务端调起参数与绑定，原生结果必须一致（0→returned，-2→cancelled，其余→unknown），即使 0 也只触发服务端查单。
- 测试：`node --test tests/wechat-candidate.test.mjs`（8 项）。

## 未完成

- 原生代码未编译（本机无 Android 工具链、无 Xcode）；所有候选常量为 `ADMISSION_PENDING`，在此状态下模块恒不可用。
- 需要：AppID（开放平台审核中）、商户号与 APP 支付开通及 AppID 绑定、Universal Link 域名文件（apple-app-site-association）、服务端主线装配与商户密钥隔离、准入 ADR、构建授权、双端真机验收。
