# 首页播放器主 APP 内部候选接入

用户批准 ADR-0007：“同意内测候选接入，暂不构建”。基线 `50d1dc3b8e63dcaa27e0e18e624df49b1f9df415`，检查点 `checkpoint/video-player-before-20261007-50d1dc3b8`。

## 本轮结果

- 官方 `expo-video@57.0.2` 已安装并接入 `App → MainVideoProvider → StoryMedia → ExpoFeedVideo`，不是只保留在 spikes。iOS/Android 走同一 typed adapter。
- 当前可见项播放；最多保留当前及前后两项；首帧前封面、失败重试、20 秒加载/缓冲上限、离屏/弹层/页面离开/前后台控制沿用现有交互。原生 useVideoPlayer 管理释放。未修改消费者页面布局或视觉控件。
- 新 `internal-video-android` 本地配置不启用 iOS 支付候选；原 iOS 内部配置保留支付和登录。后台音频、PiP、全屏及 OTA 关闭。
- 源码与依赖固定摘要；源码准入仅针对该版本和 ADR-0007。注册表仍是 spike-required，正式生产配置拒绝启用。新候选构建截至 2026-10-14T11:12:42.000Z，不自动续期。
- 原生权限增量检查：iOS 无音频后台模式及新增麦克风/相册用途；Android 播放器插件无新增权限或后台播放服务。Expo 现有 Android 模板包含遗留存储权限，本轮未擅自改动；模块内全屏 Activity 本身声明 PiP，实际 feed 禁止全屏和 PiP，最终合并 manifest 与真机行为仍需构建后检查。

## 依赖来源与安装观察

已锁 Expo 57.0.10 的 bundledNativeModules 包含 expo-video ~57.0.2。固定安装 57.0.2，MIT，Expo 官方发布于 2026-07-22T16:20:14.794Z，满足现有七天规则。包不新增 npm 运行依赖，原生 Android 使用 Media3 1.9.0 / Fragment 1.8.9，iOS AVPlayer、最低 iOS 16.4、Swift 5.9。包没有单独 PrivacyInfo.xcprivacy；正式隐私评审及合并产物审查尚未完成，不宣称已验收。

包完整性：`sha512-s8KDRpGNWOE7Vx7+1o89hGeXZ3evx00SrQ2+5odYcmvUikNvF59/VuFkg55+YIS981wVQz/07csK6hLAK/w4bQ==`。

Expo install 内的 pnpm 安装成功，随后其旧 require 路径在重新链接后导致自动插件添加步骤失败。依赖和锁文件完整，插件已显式配置并用真实包验证。当前工具使用 pnpm 11.19.0，项目仍声明 11.9.0；锁文件 packages 段对比只有新增 expo-video@57.0.2，其他版本与包完整性无修改，peer snapshot 重解析造成较大文本差异。

## 本地检查

- 主 APP TypeScript 使用实际 expo-video 类型通过。
- 定向 lint 无错误，App 原有 setState-in-effect 警告保留。
- 主播放器/媒体/首页回归：5 文件、63 项通过（受控 native mock，不是真机）。
- 架构门禁与源码准入负向回归：2 文件、44 项通过。
- 原有移动端契约：941 项通过。
- 视频/支付宝配置回归：7 项通过；真实播放器插件内存 introspection：2 项通过。
- 移动端 guardrails 通过，明确输出内部候选警告，不授予 approved。

最初直接从 monorepo mobile 目录导出 JS 时，Metro 无法跨该包边界找到既有 clients/phone-registration。该仓库原有正式流程使用 `scripts/mobile-build-input.py` 将同一源码的共享 clients 纳入独立输入，本轮不为这一问题改动登录或扩大 Metro 文件读取范围。后续离线打包验证沿用该既有输入流程，结果另记。

## 待真机与回滚

没有 IPA/APK/EAS 构建、上传源码或 OTA，没有修改服务器、支付和用户数据。未证实 Xcode/Gradle 编译、设备播放、音频焦点、锁屏、真实弱网、连续滑动内存/发热/流量。后续统一构建前需重新核对截止时间、源码摘要和候选配置，再由用户完成双端设备验收。

撤回本轮分阶段提交，移除视频 provider、依赖与插件，恢复封面行为；保持上线视频/商品数据。原生包只能通过已交付包或新二进制回退。
