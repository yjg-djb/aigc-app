# ADR-0010 build 23 支付宝与视频内部候选续期

- 状态：Accepted，仅 build 23 iOS 内部候选续期；不构成正式生产准入，也不授权安装包构建。
- 日期：2026-10-14。
- 基线：c930ab9522（APP 确认收货）；检查点：checkpoint/candidate-renewal-before-20261014-c930ab9。
- 依据：AGENTS.md 安装包单次授权、ADR-0003 SDK 准入、移动端规约第 19 节；承接 ADR-0006（支付宝）和 ADR-0007（视频）。

## 背景

支付宝候选 alipay-ios-internal-20261007-v1 已于 2026-10-13T17:23:15.000Z 到期，视频候选 feed-video-internal-20261007-v1 已于 2026-10-14T11:12:42.000Z 到期。移动端架构门禁因此拒绝 apps/mobile/modules/alipay、src/platform/media/video 和 expo-video；在到期前的时间点复核，两项准入均通过，说明失败只来自期限，而非源码改动。素材候选（ADR-0009）至 2026-10-19T03:56:06.000Z 仍有效，本次不变。

主线 APP 新增“确认收货”（买家确认 + 发货 7 天自动确认），需要 build 23 才能到达手机。已安装的 build 22 支付宝入口已按设计停止新唤起。

## 用户决定

审查报告列出顺序“APP 付款（P0）：准备 build 23（续期支付宝等内测准入 + 加‘确认收货’按钮…构建前单独请你批准）”。用户回复：“继续吧处理吧，按照你的顺序，按钮就按照现在APP里面的组件参考一下就行”。这授权建立新的内部候选并准备源码；build 23 的安装包构建仍需用户对该次构建的单独批准，本 ADR 和清单中的 buildAuthorized=false 不能替代该批准。

## 固定范围

- 支付宝：新候选 alipay-ios-internal-20261014-v1，固定开始 2026-10-14T14:46:12.000Z、截止 2026-10-21T14:46:12.000Z。范围、商户、SDK 15.8.30 及其摘要、Bundle ID、Team、scheme、staging 地址和 issuer 与 ADR-0006 完全相同；只覆盖 iOS internal-release，禁止 Android、production 和 OTA。原生运行时同样在截止后停止新唤起。
- 视频：新候选 feed-video-internal-20261014-v1，固定开始 2026-10-14T14:46:12.000Z、截止 2026-10-21T14:46:12.000Z。expo-video 57.0.2、完整性值、基线版本和禁止后台/画中画/OTA 等限制与 ADR-0007 相同。本次只准备 iOS build 23，不授权任何 Android 构建。
- 两项注册状态维持 spike-required、productionEligible=false。修改日期、ID、ADR、源码或删除摘要条目仍必须被门禁拒绝；不删除、不放宽任何门禁。

这是第二个内部窗口，不是持续延期：ADR-0006 要求的正式准入证据（SDK 隐私采集、许可复核、双平台 Release 真机矩阵、真实付款/退款验收）仍未补齐，不能据此登记 approved。若本窗口内仍未取得这些证据，下一次续期必须重新说明原因并取得用户同意。

## 真实资金边界

续期不授权真实资金操作。付款、退款仍以服务端验签通知和主动查单为准；实际付款前须另行确认测试订单、金额与原路退款范围。

## 证据和回滚

旧清单和摘要保存在 apps/mobile/config/history/alipay-ios-internal-20261007-v1 与 apps/mobile/config/history/feed-video-internal-20261007-v1；ADR-0006、ADR-0007 原文和旧期限不修改。新的 alipay-main-native-files.json 与 video-main-source-audit.json 固定当前文件的 LF 归一化 SHA-256。

回滚采用对本次提交的 reviewed revert；不执行 reset/clean。源码回滚不能远程撤销已安装的原生包，已安装包在截止后自行停止新的支付宝唤起。
