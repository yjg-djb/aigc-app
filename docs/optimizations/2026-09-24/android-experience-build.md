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
