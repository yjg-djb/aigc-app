# 修复后安卓原生流程复测构建

用户明确授权“允许构建并安装一次安卓测试包”，对应已修复源码 d4b3d789、本轮服务上线后的 5–10 轮创作与展示测试。本次仅一个 Android internal-release 云任务和现有雷电模拟器覆盖安装，不包括 iOS、商店发布或自动新建失败重试任务。

- App 源码：`d4b3d7894265847908ea3d6ac66152987d7fbc51`。
- 构建准备基线：`08812d8be`；检查点 `checkpoint/android-flow-retest-before-20260924-08812d8be`。
- 独立构建目录：`.tmp/android-flow-retest-20260924-v1`，不复用旧 attempt/receipt。
- 上传清单：`android-flow-retest-v1-upload-manifest.json`，SHA256 `cad3dae1f7baef340ff3df9db56f3a3c053cb242a53105f5d4ade1174034ff74`，729 文件、12,522,734 字节。
- 精确提取 Git 文件，只重定位已有共享注册客户端导入；不上传后端、环境文件、凭据、独立 spike、隔离支付宝模块或编译日志。
- 已通过架构守卫、staging 绑定、移动端 TypeScript、Expo 配置 introspection、autolinking、Android Metro/Hermes 导出和实际 EAS 复制树校验。保留 OIDC adapter 526 行的既有职责审查提醒。
- 已上线服务状态为 `designer-flow-live`，服务源码同 d4b3d789；本地编译和服务健康不作为原生流程完成证据。
- 使用既有远端签名；创建前记录 attempt，返回后记录 receipt。结果不明时只查原任务，不重复建单。
- 保留旧 APK 与原 App 数据，优先覆盖安装；Git 回退不恢复服务端数据库或 App 本地数据。
- 雷电 Android 9 的测试结果不代替 Android 10+ 真机或 iPhone 验收。

构建、安装和逐轮测试结果将在实际执行后补充。
