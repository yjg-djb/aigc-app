# build 23（iOS）+ 首个安卓支付宝内测包：准备记录

状态：用户 2026-10-15 批准构建（"你直接帮我构建吧"），两个云构建均已完成（FINISHED，2026-10-15 UTC 04:30 / 04:35）；尚未下载核对、未装机验收；每个平台只此一个任务，失败不自动重试。

| 平台 | EAS 构建 ID | 版本 | 创建时间（UTC） | 结果 | 产物 |
| --- | --- | --- | --- | --- | --- |
| iOS | ccebf44a-4cc9-4b28-ad78-e8d1e41104e6 | buildNumber 23 | 2026-10-15T04:26:07Z | FINISHED | IPA 18977665 字节 |
| 安卓 | 467a3356-b91b-45f2-9a33-4a68cf4b0b6a | versionCode 15 | 2026-10-15T04:26:54Z | FINISHED | APK 82385174 字节 |

首次执行在创建任务前失败：执行环境的 PATH 中没有 node，EAS 调用 `expo config` 退出 1；没有尝试记录、没有创建任务。把固定的 Node 24.19.0 放进 PATH 后执行成功。两端的"Failed to upload fingerprint … EAS_CANDIDATE_UPLOAD_TYPE_DENIED"是上传保护按设计拒绝了可选的指纹附件，源码包已上传，与以往安卓构建相同。

## 内容

- APP：订单详情"确认收货"（c930ab952）。
- 支付宝：iOS 沿用 ADR-0010 候选 alipay-ios-internal-20261014-v1（截止 2026-10-21T14:46:12Z）；安卓新候选 alipay-android-internal-20261015-v1（ADR-0011，截止 2026-10-22T03:21:08Z），SDK 15.8.42，摘要 a6c30170…。
- 素材 creation-materials-internal-20261015-v1、视频 feed-video-internal-20261015-v1，双端，截止 2026-10-22T03:21:08Z。
- 服务端：确认收货接口已随 mainline v2 上线；支付下单与平台无关。

## 封存输入

- 源码提交 b2303281c9904881d8c385ea0dc2093cfc4351a7，843 个文件，13485465 字节。
- mobile-build-input 压缩包 sha256 47e0454fa6663508bf8c5628d04c541bf7c37b390b1efd501e489693794adae6，已按 Git blob 复核。
- 上传清单 dual-mobile-build-v1-upload-manifest.json，sha256 660118745bde45fcdcedc850ebaa0d75f62285d50baf13f845214f5a2c28464d；EAS CLI 21.5.0 NoVcs 副本与清单逐字节一致。
- iOS：internal-release，沿用现有 iOS 凭证；安卓：internal-video-android（APK），沿用 EAS 上已固定指纹的安卓签名。

## 已通过的检查（2026-10-15）

check-mobile-guardrails（仅警告）、check-config、APP 脚本测试 980/980、准入与门禁 54/54、build input 15/15、staging build binding、build profiles、安卓配置内省（4 个准入标记；相机/录音标记移除）、自动链接（安卓只链接 alipay-android，iOS 只链接 alipay）、移动端 typecheck、双端 launcher 回归 5/5、两端 launcher --check、公开只读 check-mobile-checkout-readiness（commerce-checkout-v2，passed）。

## 未验证（需构建和真机）

- 安卓 Kotlin/Gradle 编译与 SDK 摘要校验在云端首次执行（本机无安卓工具链；同结构的 spike 曾通过 compileReleaseKotlin/assembleRelease）。
- 支付宝开放平台是否已登记 Android 包名 com.fcztcx.mobile 与应用签名：用户待核对；未登记时支付宝会拒绝调起，这属于配置问题，不是代码问题。

## 截止时间

- 必须在 **2026-10-21T14:46:12Z（北京时间 10-21 22:46）** 前启动 iOS 构建，在 **2026-10-22T03:21:08Z（北京时间 10-22 11:21）** 前启动安卓构建；之后 launcher 拒绝执行。
- 已安装的包在各自截止时间后停止新的支付宝唤起。真机验收应在此之前完成，之后再按"分范围批准"去掉期限。

## 获批后执行（每个平台一次）

在干净环境中运行（launcher 拒绝 NODE_/EXPO_/EAS_ 等覆盖变量，包括本机的 NODE_USE_SYSTEM_CA；PATH 必须首先包含固定的 Node 目录，EAS 通过 PATH 中的 node 运行 expo config）：

    env -i SystemRoot="$SYSTEMROOT" WINDIR="$WINDIR" PATH="/c/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin:$PATH" USERPROFILE="$USERPROFILE" APPDATA="$APPDATA" LOCALAPPDATA="$LOCALAPPDATA" HOME="$HOME" TEMP="$TEMP" TMP="$TMP" C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe scripts/eas-dual-mobile-build-20261015-v1.cjs --execute ios
    env -i ...（同上）... scripts/eas-dual-mobile-build-20261015-v1.cjs --execute android

回执写入 .tmp/dual-mobile-build-20261015-v1/<platform>-receipt.json。
