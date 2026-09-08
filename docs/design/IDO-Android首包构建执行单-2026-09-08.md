# IDO Android 首包构建执行单

2026-09-08，北京时间。本执行单固定真实云动作。本地代码、输入和 CNG 已完成；用户随后已明确授权“启动开发包和内测 APK”，同一范围内无需再次确认。

**实际执行结果：development 与 internal-release 均已 FINISHED；两份 APK 已下载，实际包名、版本及既有签名证书核验通过。** 开发包 versionCode 为 2，内测 APK 为 3。获取入口、制品摘要与设备验收顺序见 [首包交付](./IDO-Android首包交付与设备验收-2026-09-08.md)。

首次 development 调用在本地命令模块加载阶段因 EAS 内部 `@expo/steps` 未声明的 `fast-glob` 引用而停止，未进入源码上传或创建云构建。随后通过精确 caller、版本和摘要限定的进程内解析修复完成完整命令离线加载验证，提交为 `ab3325f80bad7706d30881e2ff329fde72e0af4a`；未更改全局依赖。原 App 输入与既有签名保护保持不变。修复后两次实际提交均成功。

## 本次交付

已在已有 EAS 主项目依次提交并完成两项 Android 构建：

| Profile | 用途 | 已固定配置 |
| --- | --- | --- |
| development | 开发与真机联调 | developmentClient=true、internal 分发 |
| internal-release | 本人安装检查的 APK | developmentClient=false、buildType=apk、internal 分发 |

项目：`@ido_pp/ai-personalization-mobile`，ID `e7b675bc-a14b-4ff1-9f91-4cfaf08562d3`。两者包名都是 `com.fcztcx.mobile`，使用现有项目的既有 Android 签名关联。每项构建使用现有 EAS 构建额度，并按现有 `remote` + `autoIncrement=true` 配置增加远端 Android 版本号。服务返回和实际 APK 均确认 development 为 2、internal-release 为 3；未修改静态 app config 的本地版本号来冒充远端结果。

上传内容仅为下述封存源码归档和该归档的文件列表元数据。结果留在已有 EAS 项目中，不包含商店提交、公开发布、iOS 构建或服务器部署。

## 固定输入

| 项目 | 值 |
| --- | --- |
| 最终源码提交 | `c001db231d7b2406f6b9094ccf3b7a34a1df2fa0` |
| ZIP 来源提交 | `cdbab4f6ab9dd191099c2829ffae9593af1303c0`，全部构建文件与最终提交相同 |
| 源文件 | 308 个，8,586,153 字节 |
| 源目录 | `C:/Users/pp/AppData/Local/Temp/ido-b6-source-cdbab4f` |
| 清单 | `docs/parallel/2026-09-08/B6-mobile-upload-manifest.json` |
| 清单 SHA-256 | `e041512ccc6c0bfae0444c13faea6def2578349ec49a45358fbe390c0a6179f7` |
| 规范化文件列表摘要 | `931d0d65af5f463d4076ce4acc0cfaca70f5a4cb11063d601a8bcd30be6ff594` |
| ZIP SHA-256 | `d118f210bae6270078a64760fbd86687e5baf400d4a4f81c7ea567efcf766e65` |

独立复核已证明源码、实际 EAS 浅拷贝、ZIP 和最终 Git blob 逐文件一致。唯一源外依赖是 `node_modules` junction，精确指向 `C:/Users/pp/.codex/worktrees/a31e/app-ui-opt/apps/mobile/node_modules`；它不在上传清单。旧 ZIP 保持原样。构建入口、清单、根仓库 WIP、候选服务器配置与签名保护脚本均不上传。

API 为 `https://staging.fcztcx.com/mobile-candidate/app-api`；issuer 为 `https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867`。客户端是 `ido-mobile`，回调 `fcztcx://oauth/callback`。候选绑定仍为 **prepared-not-deployed / remoteVerified=false**：构建成功不代表该地址已部署或能够登录。

## 既有签名与执行入口

既有 Android App credential：`6cdf075d-8bfe-46cb-af96-0df56f6869c6`；唯一默认 build credential：`26e564f2-aedf-4960-a9cf-8f76ffabc4e1`；keystore：`4064b008-ef17-48f1-98d8-ca0cda9fd59e`。公开证书 SHA-256 为 `53d355c6a907865fd6bffec1a8ac18d8c192f1cd90329a1e09cb4fc0bc9d42ba`。

签名保护会在原始构建查询中重新核对项目、App、默认凭据及公开指纹。关联缺失、重复或变化时停止；创建、更换、删除凭据及 keystore 生成路径已阻断。实际获批构建仍由原 EAS CLI 正常使用既有签名材料；本地准备没有读取私钥，不能将此表述为云构建也不需要其签名材料。

执行入口为上传目录之外的 `scripts/eas-android-candidate-build.cjs`，使用固定 Node 24.19.0 和 EAS CLI 21.5.0。默认只做离线检查；真实构建必须单独指定 `--execute` 及一个允许的 profile。独立复审已核对实际 CLI 上下文、环境合并及复制→归档→上传调用链；两 profile 在独立 Node 进程的离线预检均退出 0，核验 308 文件，`cliExecuted=false` / `uploaded=false` / `signingVerified=false`。

既有签名保护 52 项离线测试通过；构建入口原 12 项和兼容修复后 15 项测试分别通过，ESLint 与严格 TypeScript 检查通过。修复后的完整命令实际加载 1,806 模块；离线探针未进行网络、认证、子进程或命令执行。入口测试使用实际 NoVcs 浅拷贝、归档生成和实际 EAS/Expo 配置解析，上传处使用明确合成替身；测试结果不替代后续真实上传或构建证据。证据位于 `.tmp/eas-candidate-build-verification-20260908/`。

构建入口提交：`7d2f6fa4d5d19e0cefc33688a2da28cde0bff5ab`；既有签名保护提交：`5f2207a724de1fae6985f0fde70d0cb0ffe0f8ad`。原 50 项未提交工作逐路径核对状态与摘要保持不变。

EAS 的 Android `--freeze-credentials` 本身不能保证不创建 keystore，本次依靠已实现的执行进程保护。保护针对固定 CLI 和已审查输入，不是任意插件或云端执行环境的权限沙箱。云端不可见 secret 环境及最终二进制仍需分别验收，不能由本地输入校验代替。

固定 CLI 会尝试上传可选的 `EAS_UPDATE_FINGERPRINT` 附件。本入口阻断此附件；原 CLI 会警告后保留 fingerprint hash 并继续构建。该预期警告不等于构建失败，也不代表所有非源码附件拒绝都会终止整项构建。允许的源码与文件列表上传仍须通过各自完整校验。

## 构建后的验收

两项构建、下载、官方验签的实际回执已关联到 [B7 制品记录](../parallel/2026-09-08/B7-android-artifacts.json)。以下第 1、2 项的二进制核验已完成，第 3 项设备流程仍待执行。

1. 记录两项真实 build ID、状态、源码/清单摘要、实际版本号及所用 profile。失败保留实际原因，不循环重试消耗额度或自动变更签名。
2. 构建完成后取得实际 Android 制品，核验包名、版本、证书公开指纹和制品摘要；再记录 release 的开发入口/manifest 检查结果。不同 profile 的实际签名结果须以制品为准。
3. 交付本人设备安装；系统浏览器 OIDC、回调、安全存储、重启恢复和登录仍待真机记录。当前无安装通过、当前 IPA、真实 AI 输出或真实付款验收。

[新输入与验证](../parallel/2026-09-08/B6-mobile.md) · [第四轮验收](./IDO多窗口第四轮集成验收-2026-09-08.md) · [总进度看板](./IDO项目总进度看板-2026-09-06.md)
