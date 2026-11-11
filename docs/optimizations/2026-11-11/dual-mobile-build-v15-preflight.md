# v15 双端安装包：本地构建前检查（2026-11-11）

状态：本地预检通过，等待本轮服务端部署后的在线检查。未上传 EAS，未创建云任务，未编译 IPA/APK。

## 授权与固定源码

- 用户本轮原话：“好了，以上的优化改动，现在开始部署以及构建新的安装包”。记录日期为 2026-11-11，时区 Asia/Shanghai，不推定具体分钟。
- 授权 iOS 与 Android 各 1 个任务；不包含失败重试或额外云任务。
- 源提交：`3b34e5c7dfa5665bcf90ba42358bad9dc510f546`。
- Git 检查点：`codex/checkpoint-batch-release-20261111`，已核对指向上述提交。
- 预计 iOS 35 / Android 27；版本由 EAS remote autoIncrement 确定，实际编号以新任务回执为准。未修改 app.config 的占位版本号。

## 已通过的检查

| 检查 | 实际结果 |
| --- | --- |
| 固定提交打包与 Git blobs 复核 | 996 文件；复核通过 |
| 原始 ZIP | 11,829,299 bytes；SHA256 `18c5e642d5a9d11592bd39a4f27f6ec4a7360b1badc6126b02fd4e2ce738e7fc` |
| EAS 上传文件清单 | 996 文件、14,476,647 bytes；SHA256 `a4a176eb0bce7df8271a6769a3c1a87c282e510f7e54cc9d1771d971216bc39e` |
| EAS NoVcs 本地浅复制 | 逐文件尺寸/哈希与封存输入一致；未上传 |
| launcher 回归 | 10/10；包含非零退出、spawn 错误、终止信号不得被当作 JS export 成功 |
| 移动 guardrails / staging build binding | 两项通过 |
| 双端实际 profile 配置 | iOS `internal-release`、Android `internal-video-android`；14 项已安装依赖版本吻合；候选与平台隔离、Hermes/New Architecture、插件、内部发行、remote 版本策略通过 |
| 本地 JavaScript 导出 | iOS 1235 modules / Android 1232 modules，均 exit 0；不是原生编译 |
| 导出后的源文件复核 | 仅清除已核实路径且不含链接的 `source/.expo`；双端 `--check` 再次通过 |

双端导出出现现有 `@noble/hashes` 1.8.0 `./crypto.js` exports 回退解析警告，未阻断导出；本轮未变更依赖。移动门禁保留现有内部候选与职责审查阈值提示，没有把这些提示当作生产准入或真机验收。

## 构建入口与证据

- 新入口：`scripts/eas-dual-mobile-build-20261111-v1.cjs`。
- 回归：`scripts/eas-dual-mobile-build-20261111-v1.regression.cjs`。
- 清单：`docs/optimizations/2026-11-11/dual-mobile-build-v15-upload-manifest.json`。
- 机器可读记录：`docs/optimizations/2026-11-11/dual-mobile-build-v15-preflight.json`。
- 本地源码、授权、封存/配置/导出结果与日志：`.tmp/dual-mobile-build-20261111-v1/`。
- 运行 Node：`C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe`，版本 v24.22.1；EAS CLI 21.5.0。
- `offline-check.cjs` 只运行两端 `--check`；`status.cjs` 仅为后续已有 receipt 的只读状态查询准备，尚未执行。

本轮修正了旧本地导出脚本不会传播子进程失败的问题：新脚本保留两端日志及结果，任一失败立即以非零状态退出，不会记录整项成功。

## 云任务启动前仍需完成

1. 等待本轮服务端上线，重新执行 `scripts/check-mobile-checkout-readiness.mjs` 与 `scripts/experience-catalog/verify-display-images.mjs`，以新记录通过为准；没有复用旧 v14 的通过结果。
2. 核实远端版本状态；35 / 27 为上一轮 34 / 26 后的预期值。
3. 主代理在上述检查后执行本轮已授权的每端一次 `--execute`。若已有 attempt/receipt 或出现结果未知，不删除记录、不自动重试。

内部候选窗口保持 `2026-11-09T03:00:00Z` 至 `2026-11-16T03:00:00Z`，productionEligible=false；SDK、原生配置和截止时间均未修改。旧 v14 构建脚本与资料保留原状。

本记录不表示服务端已部署、原生编译通过、真机验收通过或支付验收通过。
