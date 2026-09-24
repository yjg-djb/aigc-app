# 最新安卓体验测试包

用户明确授权：“必须测最新代码，允许构建一次新安卓测试包并安装”。本次只创建一次 Android internal-release APK 云任务并安装到现有雷电模拟器，不包括 iOS、新的重试任务或商店发布。

- 源码：`71af6fded1b8a2730b8c331beb3dd941480b2d77`，分支 `codex/mobile-ux-3-20260919`。
- 检查点：`checkpoint/android-experience-before-20260924-71af6fded`。
- 保留已有两个未跟踪 `__pycache__` 目录；未更改业务源码、依赖或原生配置。
- 隔离上传目录：`.tmp/android-experience-20260924/source`，728 文件、12,498,535 字节。内容逐 Git blob 提取，仅重定位现有三个文件的共享注册客户端导入。
- 清单：`android-experience-upload-manifest.json`，SHA256 `5f54adde32b74a844944a27220da4d3e2d319329a4046f9d2639e4e464a2f2d2`。已验证 EAS 实际复制文件一致，不上传后端、环境文件、凭据或独立 spike。
- 固定启动器：`scripts/eas-android-experience-20260924.cjs`。限制 Android、现有签名、指定 staging 服务；创建请求前落盘 attempt，成功后落盘 receipt，不因响应不明自动重建。
- 已通过：移动端架构守卫、staging binding、TypeScript、Expo introspection/autolinking、上传树检查、Android Metro/Hermes 导出。保留已有 OIDC adapter 526 行职责审查提醒。
- 本机 pnpm 入口版本与仓库要求不一致，未改动依赖或放宽 engine 检查；直接使用现有 Node 执行同一守卫及 TypeScript 程序完成预检。
- 测试设备：雷电模拟器 9.1.50，Android 9，ABI 包含 x86_64/arm64。模拟器不代替要求的 Android 10+ 真机/iPhone 验收；安装后先核验实际包兼容性。启动时出现过 SystemUI 无响应，现已恢复桌面，此故障单独记录，不归入业务耗时。

构建回退保留既有包；Git 不恢复远端服务、数据库或 App 本地数据。完整生成测试尚未开始。

## 构建与安装结果

- 唯一任务 `c285251c-242b-4c0b-8e66-342cc7f527f2`，`FINISHED`；2026-09-24 02:10:11.629Z 创建，02:16:18.731Z 完成，约 367.1 秒。
- 安卓 `0.1.0 (11)`，包名 `com.fcztcx.mobile`，`INTERNAL / internal-release`。
- 下载 APK 76,815,223 字节，SHA256 `6ad5fe062600e7a6c70767150a42cb2ca4430b0923fe04087b7319caeeedaacd`。
- 官方 apksigner 验证通过，证书 SHA256 `53d355c6a907865fd6bffec1a8ac18d8c192f1cd90329a1e09cb4fc0bc9d42ba`，与原签名一致。Hermes 98，候选 API/OIDC 绑定正确，OTA disabled，无 DevLauncherActivity。
- 10:20:24（北京时间）首次安装成功，ADB 回读 versionCode=11、versionName=0.1.0、minSdk=24、targetSdk=36。
- 原生 App 已通过 UI 图标启动，首页商品图片和创作页商品预览可见；新安装无登录会话，已停在“登录 IDO”入口等待用户自行登录。
- 模拟器调整为手机 1080×1920、DPI 480（360×640 dp），保留 4 GB 内存。启动时 SystemUI 对话框选择等待后恢复；不是 IDO 崩溃，不计入生成失败。
- 首次启动器检查在本地导出新增 `.expo/dev/logs/export.log` 时拒绝，发生在上传/建单前，未生成 attempt/receipt。将该日志缓存移出上传树后原清单核验通过，随后只创建上述一个云任务。
- 可选 fingerprint 附件被原上传类型守卫拒绝；源码上传和实际云构建均成功，未更改守卫或创建重试任务。

构建页：https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/c285251c-242b-4c0b-8e66-342cc7f527f2

APK：https://expo.dev/artifacts/eas/Ud29I2GIlRgArR98--BfIf_HI8qnKK3kbsMQZsnooEg.apk
