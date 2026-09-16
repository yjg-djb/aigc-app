# B41 iOS 图片修复测试包准备

2026-09-16，用户在一次审核验收与一次 iOS 测试包提问后答复：“允许并行构建测试包”。本记录仅负责一个 iOS `internal-release` / `INTERNAL` / `AD_HOC` 候选；不授权重试创建第二个任务、Android、OTA 或 App Store 发布。

## 当前结果

本地封包与检查完成。用户在明确告知下列具体 payload 和 Expo/EAS 目的地后补充“允许上传”，唯一 iOS 云任务已 **FINISHED**，IPA 已下载并通过下述 Windows 静态检查。

- build ID：`1a3d0e2f-c4e0-4280-ba89-722a713c9fa7`。
- 创建时间：`2026-09-16T07:32:35.890Z`。
- 版本：`0.1.0 (10)`。
- 完成时间：`2026-09-16T07:36:42.564Z`。
- 构建页：https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/1a3d0e2f-c4e0-4280-ba89-722a713c9fa7
- IPA：https://expo.dev/artifacts/eas/QUJgV2JjOjV6a_hWsI1_AFP4eTQt40rRT_N7JUvYJ8E.ipa
- 本地 IPA：`.tmp/b41/ido-main-0.1.0-10.ipa`，16,952,903 字节。
- IPA SHA256：`912cb0096c543827f86d805366d90da948e6b4d3ff16c2b15a0c98bf190580e2`。
- 本次 attempt/receipt 已持久保存；只跟进这一个任务，没有重试或第二任务。本次构建授权已使用。

执行新启动器时，自动审批在命令执行前拒绝：它判定该操作会把私有应用源码发送到默认不受信任的 EAS 第三方，现有用户答复虽允许测试包构建，但没有明确授权具体源码 payload 和上传目的地。没有换工具或间接执行绕过拒绝。

拒绝后只读核查 `.tmp/b41/build-attempt.json`、`build-receipt.json`、`build-launch.log` 均不存在；EAS 最新任务仍为旧版 9 的 `b11a29af-a8bb-4d48-8bb0-1ae337246b4b`，没有本次任务。

随后向用户说明并取得明确上传授权：上传以下已审查封包到其现有 Expo/EAS 项目 `ido_pp/ai-personalization-mobile`（项目 ID `e7b675bc-a14b-4ff1-9f91-4cfaf08562d3`），创建 1 次 iOS 内部测试构建。使用原 B41 单次保护，没有重复构建。与 B38 相同，主源码上传成功后可选 fingerprint 附加上传被既有范围保护拒绝；主任务正常创建，未放宽保护或重传源码。

## 固定源码与上传范围

- 源码提交：`7949f7bf271d8be5ae58c0474616ba3c439e3fa2`，B39/B40 图片与界面修复。
- 独立封存目录：`.tmp/device-ui-build-b41/source`，不吸收封存后的其它任务改动。
- 707 个手机源码、依赖清单、应用资源及确定性重定位的纯 TypeScript 手机号共享模块；源文件总计 11,981,239 字节。
- 源码 ZIP：`.tmp/device-ui-build-b41/source.zip`，9,869,269 字节。
- ZIP SHA256：`e0565817ad143c79c520862928752f2d343260f76367ebd0ebd848abdd135da8`。
- 上传清单：`B41-mobile-upload-manifest.json`；SHA256 `1d351ec57b7f0fbe3f7fff283476795d6ab093fe7973e5eb1d80ae4fb1c9634d`。
- 排除服务端、环境文件、凭据、私钥、签名材料、缓存、商品素材目录及其它工作区。原图商品通过远端读取。
- 新启动器 `scripts/eas-ios-main-candidate-b41.cjs` 绑定以上清单、目录、已有签名与本次独立 attempt/receipt；拒绝其它创建/重试路径。

## 已完成检查

- 从同一个 Git 提交打包并重新校验源文件，EAS 离线浅拷贝与清单逐文件一致。
- 沿用既有 EAS CLI 21.5.0、Node 24.19.0、固定 Expo/RN 依赖；不升级工具与 SDK。
- 已有 EAS 登记设备只读确认：1 台、有效；设备标识未写入公共记录。
- 候选配置验证通过，8 种错误配置拒绝检查通过。
- 两次 Expo iOS 原生配置 introspection 一致，Info.plist 摘要 SHA256 `7fee191b25fe50ff9643af7d6f0decae7bbae12a964676728ecb37bdbcb02c12`。
- 封存源码 iOS Metro/Hermes 导出成功，输出 `.tmp/b41/ios-export`；导出后仅产生 `.expo` 日志缓存，核对绝对路径后移除，再次校验 707 文件无漂移。
- B39/B40 的类型、组件、协议、数据库检查见对应记录；本次没有重复宣称真机检查通过。
- ADR-0005 原内部候选范围、签名和 SDK 未变，截止仍为 `2026-09-19T00:00:00.000Z`；不扩大生产准入，未改变有效期。

## IPA 静态结果与真机验收边界

具体上传授权后仅执行一次 `node .tmp/b41/run-clean.cjs --execute`，已记录返回的唯一 build ID，后续只读轮询该 ID。远端版本从 9 自动递增为 10。

已下载唯一任务的 IPA，检查前后散列相同；版本 10、Bundle ID `com.fcztcx.mobile`、最低 iOS 16.4、登录与支付宝回调、Hermes、staging API/OIDC、0123 兼容、手机号注册路径、设计师路径及支付宝内部候选均匹配。新增公共图片诊断和派生图选择字节标识存在于 Hermes 包；该检查不证明控制流或实际图片渲染。

描述文件 CMS 数学签名验证通过，原 Apple 团队、证书序列号、已登记 1 台设备集合一致且未过期；未访问 Apple 门户修改签名，没有读取私钥。Windows 静态检查不等于 macOS 完整 codesign 验证，未验证 Apple 信任链/吊销、真机安装或运行。

首页图片、连续滑动、弱网、创作和试穿仍需 iPhone 实际验收。服务端与新审核验收由主任务独立推进，安装包成功也不代表服务端已发布。使用原登记 iPhone 打开以上构建页安装，保留数据正常升级；不需卸载清空账号。尚未以实机操作确认具体安装结果。

证据：`B41-build-attempt.json`、`B41-build-receipt.json`、`B41-build-result.json`、`B41-mobile-upload-manifest.json`、`B41-expo-introspection.json`、`B41-download-receipt.json`、`B41-ipa-static-review.json`。构建与验包辅助脚本仅针对本次固定源码/版本，不可作为后续新包授权。
