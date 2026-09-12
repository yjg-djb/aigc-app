# B36 主 APP iPhone 体验包准备

用户已明确回复“允许构建这一次 B36 主 APP 体验包”，授权固定源码上传至既有项目并创建 1 个新云端任务。已启动受单次守卫限制的上传/构建流程；完成状态以 B36 云端回执为准。B35 构建授权已由失败任务 `630d019e-e792-4b0d-9ba4-2a96fb7cbff7` 使用，B36 许可不覆盖后续重试。

- 固定源码：`969940dc36619981a0667faf7371e6f882ff65f8`。
- 原项目：`ido_pp/ai-personalization-mobile`，project ID `e7b675bc-a14b-4ff1-9f91-4cfaf08562d3`。
- iOS 内部 profile：`internal-release`，沿用已有签名及登记 iPhone。
- 清单：`B36-mobile-upload-manifest.json`，SHA-256 `195a7913be6e6aeaec319aa74cb171fbe8d12b4070272d166e4ebfba83605dfa`。
- 683 个移动端文件，11873163 字节；压缩归档 9827575 字节，SHA-256 `ecda18015c5ac2318aecd00a6d6cac42c19681ee0c4cdfe02c8f8d4f8e37f2df`。
- 与 B35 相比，仅修改移动端支付宝 config plugin 和对应测试；没有修改 UI、页面、依赖版本或原生 SDK 版本。

## 修复及验证

B35 的完整 Expo prebuild 把自动生成的根 scheme 条目误判成外部冲突。修复只识别精确的 Expo 匿名条目，将支付回调移入唯一专用条目；其他名称、额外 scheme、错误 Bundle 仍拒绝。

- 候选回归 9/9 通过，包含真实 Expo CLI introspection 连续两次。
- 移动端架构门禁通过；已有 auth 文件规模告警与支付宝仅内部候选例外仍如实保留。
- 固定归档逐文件 Git blob 校验和实际 EAS NoVcs 副本一致性通过。
- 实际 EAS profile/schema、原 Bundle/签名约束与 8 项拒绝条件通过。
- 对固定上传副本再次执行真实 Expo CLI introspection 两次，输出一致，副本未变化；Info.plist 结果 SHA-256 `7fee191b25fe50ff9643af7d6f0decae7bbae12a964676728ecb37bdbcb02c12`。
- 完整 Linux clean prebuild 连续两次退出 0，Info.plist 全内容一致。证据为同目录 `alipay-main-clean-prebuild-receipt.json`、两次 `.txt` 日志和 `verify-alipay-main-clean-prebuild.mjs`。本任务另逐文件核对测试目录与 B36 的 plugin、candidate 配置及 JSON、app.config.mjs 和 pnpm-lock.yaml（规范 LF）完全一致。没有编译 IPA 或安装 Pods。

## 服务端及许可状态

Docker 已由用户启动，本机真实 PostgreSQL 延期测试 3 项通过。用户另明确允许将核验后的约 18 KB 延期脚本上传、安装并执行至 9 月 14 日 20:00 的延期；AI 任务负责原测试服务器的执行与回执。用户还要求增加额度，具体增加次数正在确认；不预先增加或清零。

这些服务端许可与 B36 构建许可分开记录。没有真实到账验收或主 APP Release 真机验收证据，不作为正式上线版本。
