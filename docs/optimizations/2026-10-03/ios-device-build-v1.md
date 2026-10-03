# 2026-10-03 最新苹果真机测试包 v1

## 授权与源码

- 用户本轮明确要求“现在构建最新苹果安装包”，授权本次一个 iOS internal-release 云构建，沿用既有 Expo 项目和 AD_HOC 签名；不含 Android、上架、服务器部署或自动重试。
- 精确客户端源码：`65b5d7f62c0bd8de71bedb37ad38425cdacd2569`。检查点：`checkpoint/ios-device-before-20261003-65b5d7f62`。
- 包含此前草稿恢复、作品确认与长期保存接入、长按删除、画布图片边界和全页面文案精简。服务端能力仍以实际部署及真机结果为准。
- 复用 `ido_pp/ai-personalization-mobile`，项目 ID `e7b675bc-a14b-4ff1-9f91-4cfaf08562d3`，Bundle ID `com.fcztcx.mobile`。既有签名限定原来登记的 1 台 iPhone。
- 源码目录 `.tmp/ios-device-build-20261003-v1/source`，由 Git blobs 提取并核对；上传清单包含 750 文件、12,312,705 字节，SHA256 `32de6820facaa9afb0a474b39cdba189eccbed5288e7ae13a48167d4806cbd57`。
- 源码压缩包 SHA256 `faaae9ef23c41ea7e82dd9f3e54c472d9e497e29d46dd5d43c1bebde431372f1`。共享注册客户端只作既有确定性路径重定位；环境文件、密钥、服务器源码、实验工程和过期支付宝原生模块不进入上传树。
- EAS 实际复制树已逐文件核对一致；本地 Expo 编译缓存移到上传树外。固定启动器 `scripts/eas-ios-device-build-20261003-v1.cjs` 使用既有版本、凭据冻结和单次任务守卫。

## 构建前检查

- 同一源码上一轮已通过移动端 TypeScript、921 项业务/静态契约、463 个不同 UI 用例（459 首轮通过，相关 14 项复测覆盖 4 个旧文案失败用例）。没有新增产品源码修改。
- 本轮移动架构门禁、固定候选环境绑定及公开配置检查通过；保留既有 OIDC 文件 526 行的职责审查警告。
- 本轮支付宝模块隔离及适配器契约 25/25 通过，不调用支付服务。
- Expo introspection 和 Apple / Android autolinking 通过；过期支付宝原生模块未链接。
- iOS Metro/Hermes 离线编译通过，代码和资源已导出；这不代替 macOS Archive、签名和真机检查。
- 全客户端 ESLint 仍有 2 errors、50 warnings；2 条错误在既有 `usePrivatePreview.ts` 渲染期间访问 ref，该文件与上一包源码完全一致。本轮未禁用规则或隐藏错误。
- Expo Doctor 1.20.2 在线诊断 16/21：4 项受本机缺少 npm 影响，另 1 项提示 6 个原生基线包有更新补丁，与上一包的诊断相同。本轮未安装、升级或排除依赖。
- 沿用已批准的依赖构建内部验证包；不把完整 lint、在线诊断或生产发布门禁标记通过。

## 构建状态

已创建唯一任务 9d636869-3557-4e89-9f51-6a9773b99fe3，创建时间 2026-10-03T02:33:53.353Z；iOS 0.1.0（17），internal-release / INTERNAL。云构建已完成，IPA 已下载并通过下述静态核验，待用户真机安装。

- 已核验既有 AD_HOC 凭据与 1 台登记设备；未登录 Apple 门户修改凭据。
- 上传范围与封存清单一致。可选 fingerprint 附件被既有上传类型守卫拒绝，EAS 已正常创建任务；没有放宽守卫或另建任务。

## 最终产物

- 构建完成时间：2026-10-03T02:37:58.834Z。版本 0.1.0（17），只创建一个云任务。
- [iPhone 安装入口](https://expo.dev/accounts/ido_pp/projects/ai-personalization-mobile/builds/9d636869-3557-4e89-9f51-6a9773b99fe3)。
- [IPA 下载](https://expo.dev/artifacts/eas/Flxomh8ZnZlA0bv6Q0rPfnd_2E0h7gyZ8UrNTFaT7iE.ipa)。本地文件 .tmp/ios-device-build-20261003-v1/ido-0.1.0-17.ipa。
- IPA 16,816,543 字节；SHA256 29454c805fe68c7bbbf8b88673a8a267b1d4c94c36817081f5bf83ceef222796。
- 已核对 Bundle ID、版本、图标、回调、测试 API/OIDC、Hermes、最低 iOS 16.4，未发现过期支付宝原生模块。
- 内嵌签名描述文件与之前验证过的文件字节相同，覆盖 1 台登记设备；CMS 数学签名、证书和期限检查通过。没有读取私钥。
- Windows 静态核验不等同于完整 macOS 签名信任链和真机安装/体验验收。静态核验记录 SHA256 d50991a50bca8d5b323e5d93340668a86c7c48f55728a3d6293e0f5516c713d9。
- 既有 lint 和 Expo Doctor 限制保持，不因构建成功而改记通过。

## 验收与回退

- 本轮不触发服务器更新、真实删除或付费生成。
- 先在已登记 iPhone 覆盖安装，验证登录、模板选择、草稿恢复、确认保存、重开作品、展示与长按删除；删除仅用新建测试作品。
- 已确认作品的长期保留、跨过原临时有效期后的访问、同作品 / 同模特展示及实际耗时仍需真机验收，历史丢失图片不会由安装新包恢复。
- 旧 build 16 安装包保留。源码回退以本次检查点审阅后 revert；Git 不回退服务器、用户数据或签名。
