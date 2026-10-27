# iOS build 26 / 安卓 versionCode 18：build 25/17 真机问题修复包（已封存，待批准）

状态：源码已封存、离线检查通过；**尚未获得构建批准，未上传、未构建**。每个平台需用户单独批准，每个平台一个云任务，失败不自动重试。版本号由 EAS 远端自增（预计 iOS 26、安卓 18）。候选沿用 ADR-0012（截止 2026-11-02T11:00:00Z）。

## 封存输入
- 源码提交 c1fca4fdb95e7dd845610ed2ad01772dfb453284，861 个文件，13536408 字节；input.zip sha256 417a5d92df062e1b368df89f30b9ee9bc9fd2fa18efaf0de4775754f60bc7cfa（Git blob 已复核）。
- 上传清单 dual-mobile-build-v4-upload-manifest.json，sha256 99b117379a0525e2f84bd8e7c7db1c00bc9ae0875c5ac1a50664f703e1c82ab2；EAS NoVcs 副本逐字节一致。
- 启动器 scripts/eas-dual-mobile-build-20261027-v1.cjs（由 10-26 启动器派生），回归 5/5；两端 --check 为 offline-source-verified。
- 与 build 25/17（8a902b31e）相比无原生依赖或配置变化（package.json、app.config、plugins、modules 字节一致）；新增 1 个图片资源。

## 修复内容（用户 2026-10-27 真机反馈）
1. 默认模特“数字人模特 · 灰衣正面”卡片一直转圈：改为与其他模特一样使用随包缩略图（320×480，4.9 KB，来自同一原图）。
2. 展示场景被拉成长条：按测得的行宽给卡片和图片明确的正方形尺寸（10-19 批准的“一排方形卡片”）。
3. 创作页上传图片报“undefined is not a function”：React Native 的 AbortSignal 没有 throwIfAborted，5 处改用 assertNotAborted；同时修复“上传本人”照片。新增测试禁止再次使用。
4. 图片附件进入输入框上方（用户批准“按建议改”）：缩略图 + × + 进度，和文字作为同一条消息发送，服务端接收后清空。

## 已通过的检查（2026-10-27）
check-mobile-guardrails、staging build binding、移动端 typecheck、APP 测试全部通过、APP 脚本测试（提交树）1838/1838、素材准入与门禁 46/46、launcher 回归 5/5。
