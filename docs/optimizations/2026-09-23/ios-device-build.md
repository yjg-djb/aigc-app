# iPhone 真机体验包 — 2026-09-23

用户本轮明确要求“现在构建苹果的真机安装包给我”。授权本次一份 iOS internal/ad-hoc 构建；不含 Android、再次新建/重试云任务或商店提交。

## 固定源码与回退点

- 源码：`9dc36b64aac16397d5498e9bfdc8cb21175b2f2c`，开始时工作区干净。
- 基线标签：`checkpoint/ios-device-build-before-20260923-9dc36b64a`。
- 源码归档：`.tmp/ios-device-build-20260923/source.zip`，9,904,032 字节；SHA256 `f8d12d0e9ded2410d20bba3183f95cca2bb90f845507f2681920d304a983f70f`。
- 718 个构建文件，12,092,573 源码字节；从上述提交提取并重新逐 Git blob 核对，EAS NoVcs 实际复制目录逐文件一致。
- 上传清单：`ios-device-build-upload-manifest.json`；SHA256 `e5b7d3ce507ccadb9f885f908c9199b9f069aef54ef694e09caa3bd120995b33`。排除服务端、环境文件、签名材料、凭据、独立 Spike 与缓存。
- 启动器：`scripts/eas-ios-device-build-20260923.cjs`，仅允许 iOS、固定清单与项目、原 AD_HOC 签名；持久化 attempt/receipt 阻止重复建单。原启动器和旧证据保留。

## 构建前检查

- 移动端 TypeScript、架构守卫、staging 绑定检查通过；保留原 OIDC adapter 518 行职责提醒。
- 解包项目的 pinned dependencies、development/internal-release 配置通过；首次漏传检查脚本参数后已按实际解包目录正确执行。
- Expo introspection 和 autolinking 通过，未链接隔离的 Alipay 模块。
- 固定源码 iOS Metro/Hermes export 通过（3.1 MB）；生成的 `.expo` 导出日志已移至归档旁保存，不加入上传源码。
- 当前尚未声明云构建完成、设备已安装或端到端业务通过，结果待下方补录。
- 复用的单次云建单、固定上传/项目和 iOS 原签名守卫：3 文件 30 项测试通过。

## 当前执行状态

本次构建准备已提交为 `70244ef4a`。调用固定启动器前，自动审批拒绝了进程执行：用户明确授权生成 iPhone 安装包，但审批要求针对本次 718 个内部源码文件上传至 Expo/EAS 的具体载荷和目的地取得明确授权。未创建 attempt/receipt，尚未启动云构建，也没有重试或绕过。精确载荷已可供审批；取得授权后沿用同一源码清单和单次启动器继续。

随后用户明确回复“允许”，覆盖上方指定载荷及 Expo/EAS 项目。固定启动器仅执行一次并获得建单回执：

- 构建 ID：`d6133884-c96c-4e24-a53e-3160d9505183`。
- 项目：`ido_pp/ai-personalization-mobile`，ID `e7b675bc-a14b-4ff1-9f91-4cfaf08562d3`。
- 版本：`0.1.0 (12)`，`internal-release` / `INTERNAL` / iOS；创建时间 `2026-09-23T07:15:22.943Z`。
- 源码上传成功，原 AD_HOC 签名元数据核对通过，登记设备数为 1。未登录 Apple 门户、替换签名或注册新设备。
- 首次权威查询为 `IN_PROGRESS`。持久化 attempt/receipt 已保留，禁止重复建单。
- 可选 fingerprint 附件被原上传范围守卫拒绝；源码上传和云建单均成功，未放宽守卫或另起构建。
- [EAS 构建页](https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/d6133884-c96c-4e24-a53e-3160d9505183)。完成及产物验证结果待补。

## 完成及实际产物

- EAS 权威状态 `FINISHED`，完成时间 `2026-09-23T07:19:05.589Z`；本次只有上述一份 iOS 构建。
- [iPhone 安装页](https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/d6133884-c96c-4e24-a53e-3160d9505183)，[IPA](https://expo.dev/artifacts/eas/gm-cAfQiEj7fJf4wp1Hytd7jLlAvXP1sKsWIubuUMj8.ipa)。建议原已登记 iPhone 使用 Safari 打开安装页。
- 已实际下载 `.tmp/ios-device-build-20260923/ido-0.1.0-12.ipa`，16,755,229 字节；SHA256 `6875baef8beef7d780bd55d1f61dd71ca4577ff3ad474b3fd78a0fed2cf91d74`。
- 实际 IPA 的包名 `com.fcztcx.mobile`、版本 `0.1.0 (12)`、最低 iOS 16.4、图标、回调 scheme、Hermes 字节码和固定 staging API/OIDC 地址检查通过；未包含过期 Alipay 原生模块。
- 内嵌 provisioning profile 与原已验证的一台设备配置逐字节一致，未过期；开发证书绑定及有效期通过，profile CMS 数学签名通过。未读取签名私钥或输出设备 UDID。
- Windows 静态检查不代替 macOS 完整代码签名/Apple 信任链检查或实际安装运行。手机安装、视觉及登录回跳待用户体验；完整业务主线仍未验收完成。
- 本目录保留 `ios-device-build-result.json`、`ios-device-build-download.json`、`ios-device-build-static-review.json`、attempt/receipt 和上传清单。

## 体验内容和边界

包含已提交的适度字体调整、多行输入、首页发布入口/店铺标识、右侧操作栏下移、半透明关联商品栏原位上滑、弹层遮罩动画调整，以及删除重复账号输入、登录取消中性提示。

应用内认证网关尚未接通，登录仍使用系统安全登录页；支付、售后、实际 AI 生成及完整业务闭环仍按 `mainline-followup-plan.md` 验收，不能由本次构建证明完成。本次不改服务端、不启用未准入原生 SDK。

回退保留之前 0.1.0(11) 的 IPA 和对应源码记录。Git 仅还原源码；设备覆盖安装的效果须真机验证，不会回滚服务器数据。
