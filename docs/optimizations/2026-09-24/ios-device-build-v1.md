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

当前：源码已准备并校验。执行上传/建单命令前被自动审批拒绝，进程未启动，未上传源码、未创建云任务。拒绝理由：用户要求构建苹果安装包，但尚未明确授权将内部源码发往 Expo/EAS。已向用户说明并请求补充这一具体上传授权。授权后继续同一份准备，无需新建或重试另一云任务。真机验收仍需用户在原登记 iPhone 上进行。
