# 两处交互修复后的 iPhone 体验包

用户在两处修复完成后明确要求“现在重新构建个苹果安装包给我”。本次授权一份新的 iOS internal/ad-hoc 真机包；不含 Android、自动重试或商店提交。保留此前 0.1.0(12) 的所有产物和回执。

## 固定输入

- 源码 `c74834ce23f16979ac1628f09bb794bf55018a5d`，起始工作区干净；标签 `checkpoint/ios-device-build-v2-before-20260923-c74834ce2`。
- 独立目录 `.tmp/ios-device-build-20260923-v2`；归档 `source.zip`，9,905,223 字节，SHA256 `bbc2ab2fc33beccac0bae8ccd540aee50d837f0b2e9631dd5a718a818e8b5c58`。
- 718 文件，12,097,148 源码字节；逐 Git blob 验证、EAS 实际复制目录对照通过。
- 清单 `ios-device-build-v2-upload-manifest.json`，SHA256 `e028f9999ef2cdac3bfadd19a0a9c26434917299b6b1229bf0039225b6e0f0e9`。
- 固定启动器 `scripts/eas-ios-device-build-20260923-v2.cjs`：仅一次 iOS 构建，原项目 `ido_pp/ai-personalization-mobile`、ID `e7b675bc-a14b-4ff1-9f91-4cfaf08562d3`，沿用已登记 iPhone 的签名，不替换凭据或新增设备。

## 校验与范围

修复范围和此前通过的 6 文件 42 项回归、类型/守卫/lint 见 `ios12-keyboard-and-collapse-fixes.md`。本轮源码未再改变，不重复跑无变化的业务测试；重新完成固定源码离线 iOS Metro/Hermes 导出、原生配置/autolinking、精确文件清单验证。未添加依赖或改变布局、服务端及认证入口。

离线导出成功（3.1 MB Hermes）；生成的 `.expo` 日志移至源码目录之外保留。源码上传不包含服务端、环境文件、凭据、签名私钥或独立 Spike。

当前只有离线准备结果，尚无本次云任务或 IPA。获得实际回执及产物后在此补录。实际键盘出现、长文本输入和商品栏收起流畅度必须在新包上复验；不以测试或构建成功代替真机体验。
