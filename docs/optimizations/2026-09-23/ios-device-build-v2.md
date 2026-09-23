# 两处交互修复后的 iPhone 体验包

当前交付状态：**0.1.0 (13) 已构建完成、下载及静态核验通过，等待原登记 iPhone 实测**。下方准备与审批记录按发生顺序保留。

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

## 上传审批状态

准备提交 `383dc1347`。自动审批在启动固定执行器前拒绝：认可用户已授权本次重新构建 iOS 包，但要求明确确认本次新源码载荷与具体 Expo/EAS 目的地的出站。attempt/receipt 均不存在，尚未上传或创建云任务；没有更换工具、绕过检查或重试。具体源码和清单均已准备完毕，等待本次精确上传许可后沿同一入口继续。

## 已取得许可并创建唯一云任务

用户随后明确回复“允许上传”，覆盖上述本次载荷及目的地。固定启动器执行一次，源码上传成功，回执如下：

- ID `3f22bab6-28b9-436d-ad60-a46526e278c3`，创建时间 `2026-09-23T08:09:01.720Z`。
- 版本 `0.1.0 (13)`，iOS / `internal-release` / `INTERNAL`；首次权威查询 `IN_PROGRESS`。
- 原 AD_HOC 签名元数据匹配，登记设备数 1；未登录 Apple 门户、注册新设备或替换签名。
- 可选 fingerprint 附件被现有上传范围守卫拒绝；源码上传和建单已成功，没有放宽守卫或重试建单。
- attempt/receipt 持久化并复制至本目录；[构建页](https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/3f22bab6-28b9-436d-ad60-a46526e278c3)。产物完成与核验结果待补。

## 完成交付

- 同一任务最终 `FINISHED`，完成时间 `2026-09-23T08:12:48.061Z`；没有重试或创建第二个任务。
- [安装页](https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/3f22bab6-28b9-436d-ad60-a46526e278c3)；[IPA](https://expo.dev/artifacts/eas/NZ0SZ5E9PWwMWITHDvYXcYhLkWcq8tFprserP41NoRs.ipa)。原登记 iPhone 使用 Safari 打开安装页。
- IPA 16,756,089 字节，SHA256 `b401e3cc245d5c2e2f1384320c9f76679928a4f131ecfe035c2b796f20ab5ae1`。本地保留于 `.tmp/ios-device-build-20260923-v2/ido-0.1.0-13.ipa`。
- 精确构建源码仍为 `c74834ce23f16979ac1628f09bb794bf55018a5d`；后续提交仅包含准备和交付记录。旧 build 12 产物保留，源码回退使用修复提交的 reviewed revert；重新打回退包须另获该次构建许可。
- `ios-device-build-v2-result.json`、`ios-device-build-v2-download.json`、`ios-device-build-v2-static-review.json` 保存任务、下载和核验依据。
- 静态检查确认版本、包标识、Hermes、候选 API/OIDC 地址、回调 scheme、图标及与前包完全一致的单设备 AD_HOC 描述文件；最低 iOS 16.4。描述文件 CMS 数学签名通过。
- Windows 检查不等同 macOS 完整代码签名、Apple 信任链/吊销验证或真机安装运行。实际轻点输入弹键盘、多行增高、键盘收起及关联商品栏收起末段流畅度仍须用户在 build 13 复验。未声称支付、AI 或整体业务闭环通过。
