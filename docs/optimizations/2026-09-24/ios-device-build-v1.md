# 最新源码 iPhone 内部体验包

用户于 2026-09-24 明确要求“按照最新的构建苹果安装包”，授权一次 iOS internal-release 构建及必要源码上传。无自动重试建单、Android 构建或商店提交。

- 源码提交 `5b767abc0c19fc71531e8aa183c0351fa83dc31e`，移动端及共享客户端与已测试的 `d4b3d789` 无差异。
- 构建前检查点 `checkpoint/ios-device-before-20260924-5b767abc0`。保留两处无关 Python 缓存，不进入构建。
- 源码隔离目录 `.tmp/ios-device-build-20260924-v1/source`；上传清单 `ios-device-build-v1-upload-manifest.json`，729 文件、12,522,734 字节，SHA256 `ff98174c017f94b5367e6d47755a1ee7edff42610cd42a847735b1dbb6dc1d31`。
- Git blob 提取、共享导入重定位、实际 EAS 复制目录逐文件校验通过。使用既有签名和登记设备，不新增设备或替换凭据。
- 移动端守卫、staging 配置绑定、TypeScript、Expo introspection/autolinking、iOS Metro/Hermes 导出通过。保留 OIDC adapter 526 行的既有职责审查提醒。
- 本地导出生成的 `.expo` 缓存已移出上传树，上传守卫不放宽。
- 本次只封装现有源码；原生测试报告中的新作品展示失败、旧作品修改失败等问题未因打包而解决。参见 `native-flow-retest-v1-report.md`。
- 保留旧 IPA。源码回退应审阅 revert；构建回退包需要新的构建授权。Git 不恢复数据库、服务器状态或设备数据。

用户补充明确回复“允许”上传到现有 Expo/EAS 项目后，已继续同一份准备并成功创建唯一任务。首次命令曾在进程启动前被自动审批拒绝，当时未上传或建单；补充授权后执行不属于第二个云构建。

## 云任务

- ID `00041150-0d9d-46dc-8715-800000676b9e`，创建 `2026-09-24T08:46:09.359Z`。
- 版本 `0.1.0 (15)`，IOS / INTERNAL / internal-release；首次查询 IN_PROGRESS。
- 源码上传成功，既有 AD_HOC 签名元数据匹配，覆盖原登记的 1 台 iPhone。
- 可选 fingerprint 附件被既有上传类型守卫拒绝；未放宽守卫或新建任务，权威查询确认构建进行中。
- [构建与安装页](https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/00041150-0d9d-46dc-8715-800000676b9e)。

## 完成交付

- 同一任务 FINISHED，完成 `2026-09-24T08:49:32.717Z`，创建至完成 203.358 秒；未创建第二个任务。
- IPA `0.1.0 (15)`，16,786,867 字节，SHA256 `fac4dc43b3b8340a68ea5c32b3185f7b3c6429cd995f4c7295bae30de3f00b56`。
- [IPA 下载](https://expo.dev/artifacts/eas/6OliJ7C_5dIN9iwKWXxyaP7Fx2hbTHGv2UcXE2gEI0U.ipa)，本地 `.tmp/ios-device-build-20260924-v1/ido-0.1.0-15.ipa`。
- 静态检查通过：版本、包标识、图标、回调、候选 API/OIDC、Hermes、原单设备 AD_HOC 描述文件及其 CMS 数学签名；原描述文件字节一致，隔离支付宝模块未进入包。
- 回执 `ios-device-build-v1-static-review.json`，SHA256 `5caefef65c463186f4cdf70953d3b53f0173f6adc73ce1a6c3f93865f61c5cd6`。构建、下载、attempt/receipt 同目录留存。
- Windows 静态检查不替代完整 macOS 代码签名、Apple 信任链或真机运行验收。请用原登记 iPhone 的 Safari 打开上面的构建与安装页。
- 原生流程测试中尚未解决的问题仍以 `native-flow-retest-v1-report.md` 为准，本次构建不声称这些问题已修复。
