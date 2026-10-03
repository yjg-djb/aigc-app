# 2026-10-04 最新苹果真机测试包 v1

## 授权与源码

- 用户明确要求“构建苹果安装包”，授权本次一个 iOS internal-release 云构建，沿用已有 Expo 项目和 AD_HOC 签名。无 Android、上架、服务器部署或自动重试。
- 精确客户端源码：`6b39014f7d6c07ac14fedb78013c75e6aae6101f`。检查点：`checkpoint/ios-device-before-20261004-v1`（`5ac4d6db06f181328610d83ee1051b95912aba1b`）。本轮只更新三条陈旧测试断言，无产品、原生配置或依赖变更。
- 包含此前创作界面反馈、IDO 加载标识、确认保存交互、商家基础属性，以及收藏数量、创作者/商家主页真实数量和列表跳转接入。出图修复的服务端生效情况另见 `creation-repair-live-observation.json`；构建本身不证明真实出图成功。
- Expo：`ido_pp/ai-personalization-mobile`，项目 ID `e7b675bc-a14b-4ff1-9f91-4cfaf08562d3`，Bundle ID `com.fcztcx.mobile`。沿用既有 1 台已登记 iPhone 的描述文件。
- 源码目录 `.tmp/ios-device-build-20261004-v1/source`；Git blobs 打包及反向核验通过，763 文件、13320389 字节。上传 manifest SHA256：`66a6546f58125ad0abffa9fd39c54b25e3f1c4d430fa8c4460464a6e2fb5d290`。
- 源码 ZIP SHA256：`905a26a9de119d8e56a8eaf53f288ebdc5c1a0f0307b7c90396f4f9e0d40f933`，10960543 字节。共享客户端仅既有确定性路径重定位；无环境私密文件、密钥、服务器源码、实验工程或过期支付宝原生模块。
- 提取目录与已验证 ZIP 逐文件字节相同，EAS 实际 NoVcs 复制树一致；Expo 本地缓存移到上传树外后再次核对。固定启动器 `scripts/eas-ios-device-build-20261004-v1.cjs` 沿用 CLI 校验、冻结凭据、上传范围和唯一任务守卫。

## 构建前检查

- Node 24.19.0、EAS CLI 21.5.0，未安装或升级依赖。
- 移动架构 guardrails、候选环境 binding、公开配置、TypeScript 通过。既有 OIDC 文件 526 行职责审查警告保留。
- 完整移动端契约 921/921、Alipay 隔离/适配器 25/25、社区数据回归 42/42、页面/生命周期 53 文件 487/487 通过。
- 三条旧测试已更新为真实 saves:null 结构和不依赖 JSX 属性顺序的组件/ID/回调 AST 断言；不放宽生产检查。
- Expo introspection、Apple/Android autolinking 通过；过期支付宝模块未链接。iOS Metro/Hermes 离线导出通过。
- ESLint 仍有 2 个既有 errors、50 warnings。两条 react-hooks/refs 错误位于 usePrivatePreview.ts，相关源码相对上一包未修改；未禁用规则或隐藏错误。
- 上一包 Expo Doctor 16/21 的本机 npm 可用性和补丁版本提示仍是已知限制；本轮依赖与原生配置未改变，未重复在线 Doctor 或升级依赖，不把该项记为通过。
- 本轮可核验日志位于 `.tmp/ios-20261004-v1-checks`；源码/本地导出证据位于 `.tmp/ios-device-build-20261004-v1`。内部测试包不宣称全量生产发布门禁通过。

## 构建状态

唯一云任务 `ac71feb0-1c58-4b55-b4b9-3f84bb1b5134` 已创建，时间 `2026-10-03T18:17:37.656Z`；远端版本 `0.1.0（18）`，internal-release / INTERNAL，已于 `2026-10-03T18:21:35.614Z` 完成，状态 `FINISHED`。源码已上传，沿用既有 AD_HOC 签名；未另建或重试任务。

可选 fingerprint 附件被既有上传类型守卫拒绝，EAS 已正常创建并运行任务；未放宽上传范围。

## 最终产物

- 版本 `0.1.0（18）`，仅一个云任务，IPA 已下载并静态核验通过。
- [iPhone 安装入口](https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/ac71feb0-1c58-4b55-b4b9-3f84bb1b5134)；[IPA 下载](https://expo.dev/artifacts/eas/NHUzfWt0UFkpJvuANT-Ceq_FyxRm9l2Uu3OFGYd78IA.ipa)。
- 本地文件 `.tmp/ios-device-build-20261004-v1/ido-0.1.0-18.ipa`，17761097 字节。
- IPA SHA256：`d035af80749c73c7529a621924a3e8bb3c22bcc3157317db936e448af4f2007e`。
- 已核对 Bundle ID、版本、图标、回调、staging API/OIDC、Hermes 与最低 iOS 16.4；过期支付宝原生模块未包含。
- 内嵌描述文件与上一包完全相同，覆盖 1 台登记设备；CMS 数学签名、既有证书及有效期检查通过。未读取私钥，未更换签名。
- 静态核验报告 SHA256：`6501ba745929d2f2de775310dee0183690705b6e6b7729d634fb0936e7712870`。未宣称完整 Apple 签名信任链或真机运行验收；原有 lint/Doctor 限制不因云构建成功而改记通过。

## 真机验收与回退

安装后核对创作、模板切换、确认保存、收藏数量、主页作品/粉丝/商品数量及列表跳转；真实出图质量和业务数据仍以真机与服务端结果验收。本轮不代用户发起付费生成或删除作品。

旧 build 17 安装包保留作客户端回退。Windows 静态 IPA 检查不能代替 macOS 完整签名信任链或真机安装验收。Git 检查点不回退服务器、用户数据或签名。
