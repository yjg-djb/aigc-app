# 2026-09-30 苹果真机测试包 v1

## 授权与范围

- 用户明确要求“那你构建苹果安装包给我，我去真机验证一下”，授权本次一个 iOS internal-release 云构建。没有 Android 构建、自动重试、上架或服务端部署。
- 沿用既有 Expo 项目、测试 API/OIDC、AD_HOC 签名和 1 台已登记 iPhone。未修改 UI 布局、组件、原生依赖或签名配置。
- 9 月 30 日服务端创作衣类保持、历史简报否定语义修复尚未部署；手机安装新包不能使服务端改动自动生效。当前候选服务不构成全链路通过证据。

## 源码与回退

- 初始源码 `c097b7e925156b513879e80b248c19e1b9220129`；检查点 `checkpoint/ios-device-before-20260930-c097b7e92`。
- 最终打包源码 `be8dab3828b299fcf2dc596ec93643ce99d776c2`；检查点 `checkpoint/ios-device-source-20260930-be8dab382`。唯一新增修正是测试断言允许 TextInput 标签属性顺序变化，仍要求创作输入框无障碍名称存在；业务源码与初始提交完全一致。
- 隔离源码 `.tmp/ios-device-build-20260930-v1/source`，从 Git blobs 提取手机端及共享注册客户端，沿用已审阅的共享路径重定位；不包含服务端、环境文件、实验工程、过期支付宝模块或私钥。
- 清单 `ios-device-build-v1-upload-manifest.json`：733 文件，12,559,068 字节；SHA256 `10a13f560074d833d7f6fac82a861a899232dc8a1f891d56d1272796c79946c6`。EAS 实际复制树与每个文件摘要一致；本地导出缓存位于上传树外。
- 固定启动器 `scripts/eas-ios-device-build-20260930-v1.cjs`：EAS CLI 21.5.0、Node 24.19.0、单次构建防重复、复用既有签名、精确项目/环境/上传摘要检查。旧构建和安装包均保留。
- 源码回退使用上述检查点审阅后 revert；既有 build 15 安装包保留。Git 回退不等于远端服务、账户数据或签名回退。

## 构建前验证

- 移动端架构/SDK 门禁、staging 绑定、公开配置通过。既有 OIDC adapter 526 行仅触发职责审查警告。
- Node 契约测试 946/946 通过，无跳过；React 交互回归 48 文件、419/419 通过，无失败。
- 移动端 strict TypeScript 通过。仅修改的测试文件 ESLint 通过。
- Expo introspection 与 Apple/Android autolinking 检查通过；过期支付宝原生模块未链接。
- iOS Metro/Hermes 离线导出通过，980 模块、200 资源；测试断言修正不影响该业务 bundle。
- 离线 Expo 依赖兼容检查显示匹配已安装基线；工具明确提示离线检查不能代替在线诊断。

## 已知检查限制（未豁免、未关闭检查）

- 全客户端 ESLint：8 errors、56 warnings。错误来自既有 `usePrivatePreview.ts` 渲染期间写入 ref（2 处）及 `useStudioTryOn.ts` 渲染读取恢复状态 ref（同一表达式 6 条）。本次未修改这两个 Hook，不将整个客户端 lint 标记通过。
- Expo Doctor 1.20.2 在线检查 16/21：4 项因当前 Windows runtime 缺少 npm 命令而不可完成；1 项提示 Expo/RN 已发布较新补丁（6 个包）。未安装 npm、未升级原生依赖、未添加排除项来掩盖诊断。
- pnpm 入口默认 11.19.0，与项目要求 11.9.0 不同；缓存的 11.9.0 报已共享安装的 workspace 元数据变化。本次直接执行同一门禁脚本、测试和 tsc；没有重新安装或改写锁文件，不宣称 pnpm 入口命令本身通过。
- 本次是内部真机验证包，不是完成生产发布门禁；完整 lint、在线诊断、服务端部署与真机体验仍需后续验收。

## 构建结果

待本次获准的单次云构建完成后填写实际构建号、IPA 摘要、签名静态检查和安装入口。
