# B5：主 App Android CNG 与实际构建前缺项

日期：2026-09-08。第四轮 B lane，分支 `codex/parallel-b-round4-20260908`，基线 `b947d158357d28325a2a6c7a7de0bbd057437550`。

本轮完成两 profile 的真实 Android CNG 原生项目生成及只读 EAS 身份/项目检查。没有生成 APK/AAB/IPA，没有安装依赖、运行 Gradle、上传、签名或提交云构建。没有修改主 App 代码、配置、依赖或生成项目。SafeArea/navigation 仍受既有 spike 门禁约束。

## 来源与隔离

已完整重读 AGENTS.md 与其指定的四份移动端规约。50 项冻结 WIP 保持原内容与状态，索引仅用于本报告提交。

- 输入沿用已封存 `0d04c417a0b501e4320764d16a5e4045d14fd65f` 的主 App ZIP，未重打包。ZIP SHA-256：`befe9883768b141589e5051489184dbd566607d6600b83be6dcf858c06450616`。
- 通过已有 `mobile-build-input.py` 的 `verify_bytes` 校验 ZIP，再以禁用 Git replace objects 的原始 blob 比较证明：新基线的全部 308 个纳入构建文件与封存输入字节、模式完全相同。
- 两个全新目录：`C:/Users/pp/AppData/Local/Temp/ido-b5-cng-development-b947d15`、`C:/Users/pp/AppData/Local/Temp/ido-b5-cng-internal-release-b947d15`。各自从封存 ZIP 验证解压，node_modules junction 只复用 a31e 已有固定依赖。
- 本地 Expo 57.0.10 自带 `template.tgz`，模板 package 版本 57.0.12，SHA-256 `294e72cf7301554114a19cb3c84efc7bb4dc95dd470f32fbebc66fac4d67846a`。没有下载模板。
- 两目录生成后再次逐字节检查：308 个原始文件均未变，包含 package.json、锁文件、App 与资源。仅新增原生生成结果；没有手改生成文件。

## 实际 CNG 与验证

对每个目录单独加载其 eas.json 对应 profile 的公开 env，使用 CI=1、EXPO_OFFLINE=1、EXPO_NO_TELEMETRY=1、EXPO_NO_DOTENV=1。用现有 Node 24.19.0 直接执行已安装 Expo CLI：

```text
node node_modules/expo/bin/cli prebuild --no-install --no-clean --platform android --template file:<已存在的 template.tgz 绝对路径> --skip-dependency-update expo,react,react-native
```

两个 CLI 日志均报告 `Finished prebuild`、package.json `no changes`。internal-release 退出码 0。development 的 CLI 已完成并写入日志，但 Python 外层在打印 Unicode 勾号时触发 Windows GBK 编码异常；原生命令返回码当时未持久化，故不将外层退出 1 隐去或宣称其退出 0。随后只修正证据脚本的 JSON 输出编码，未重跑/修改该原生项目；独立文件验证与 autolinking 检查通过。

| 检查 | development | internal-release |
| --- | --- | --- |
| CNG 原生日志 | Finished prebuild | Finished prebuild |
| 原始输入保持不变 | 308/308 | 308/308 |
| Android 生成文件 | 36 | 36 |
| autolinking resolve --platform android --json | 退出 0，21 个模块 | 退出 0，21 个模块 |
| 两目录 Android 文件集与 SHA-256 比较 | 完全相同 | 完全相同 |
| 原生编译/二进制验收 | 未执行 | 未执行 |

已安装 Expo CLI 57.0.14 的 `ensureValidPlatforms` 在 Windows 明确剔除 ios。没有绕过平台判断；本轮不能提供 iOS CNG 或 iOS 构建结果。

两 profile 均生成 applicationId/namespace `com.fcztcx.mobile`、versionCode 1、versionName 0.1.0、Hermes 与 New Architecture 开启、edgeToEdgeEnabled=true、updates.ENABLED=false、SecureStore 备份排除规则。versionCode 1 是本地 CNG 输出，不代表 EAS remote autoIncrement 后的版本号。

## development 与 internal-release 的差异边界

eas.json 的 development 为 developmentClient=true、distribution=internal；internal-release 为 developmentClient=false、distribution=internal、Android buildType=apk。两者均 autoIncrement=true、appVersionSource=remote，使用同一 staging API/OIDC、包名、scheme 与 EAS project。CNG 只消费 profile env，不会替 EAS 选择最终 Gradle 构建 variant。

本轮原生生成结果中，两者均有 `exp+ai-personalization-mobile` 与 `fcztcx` scheme、`EX_DEV_CLIENT_NETWORK_INSPECTOR=true`，并包含 SYSTEM_ALERT_WINDOW 等模板/插件产生的权限。两者 autolinking 都解析出 expo-dev-client 57.0.10、expo-dev-launcher 57.0.13、expo-dev-menu 57.0.13 及 menu-interface。internal-release 的显式 plugin 列表不含 dev-client，并不等于自动插件、模块图和原生 manifest 已移除开发相关内容。

检查固定安装包的 Android build.gradle 与 release 源码，确认：

1. launcher 的 `expo.devlauncher.configureInRelease`、menu 的 `expo.devmenu.configureInRelease` 只有值为字符串 true 时才将 debug Java/resources 加入 release。
2. 默认 release 源集使用 `src/disableInRelease`；两份生成的 gradle.properties 均未设置上述覆盖属性。launcher 的 release delegate 各生命周期/Activity/Host 方法返回空列表，loadApp 为空实现；menu 的 release package 与 module 为最小桩。
3. debugOnly 依赖默认没有加入 releaseImplementation；显式 configureInRelease=true 才加入。但包/模块注册、共同源码和 release 桩仍存在。

因此当前证据支持“固定依赖默认为 release 选择禁用开发功能的桩实现”，不支持“开发模块完全不进入 APK”或“release APK 已验证没有开发入口”。后续必须检查真实构建 variant、合并 manifest、APK 内容与真机开发菜单/网络行为；也要确认构建宿主/远端环境未注入 configureInRelease 覆盖值。本轮没有调整依赖或配置来追求静态排除。

本地模板的 app/build.gradle 同时给 debug/release 引用标准模板 debug.keystore。它不构成内部发布签名已准备好的证据；没有打开、输出或复制任何用户签名材料，也未执行签名。EAS 的签名注入仍需实际构建阶段确认。

## 已有工具与 EAS 只读结果

PATH 没有 eas/java/adb/gradle/sdkmanager/keytool/npm。bundled Node 可用，pnpm 只有既有 fallback wrapper，本轮未执行任何 installer。另在已有 pnpm store 找到并成功运行 EAS CLI 21.5.0：

```text
C:/Users/pp/AppData/Local/pnpm/store/v11/links/@/eas-cli/21.5.0/b62fa8102a866f2f92def4cca64ef744dc59d57a64a481f495c6c3600874ba76/node_modules/eas-cli/bin/run
```

通过 CLI whoami 读取到已登录 ido_pp，对 ido_pp 账户为 Owner；在主 App 隔离目录执行 project:info 退出 0，返回 `@ido_pp/ai-personalization-mobile`、`e7b675bc-a14b-4ff1-9f91-4cfaf08562d3`。未读取原始凭据、未执行 credentials/init/configure/build。项目读取成功不等于签名或完整云构建链路已验证。未使用 navigation spike 的 `c3cb377e-a2c1-4e51-8658-90839a379312`。

随后按根任务补充授权，通过已有 CLI 只读执行 `build:list --platform android --limit 5 --json --non-interactive` 与 `account:usage ido_pp --json --non-interactive`，均退出 0：

- 主 App 最近 5 条 Android 记录均 FINISHED/internal-release/INTERNAL；最新 ID `1225f387-0a62-4e77-95da-a6f9bdb95fb6`，2026-08-19 14:24–14:56 UTC，Git `de10197ffba9d467fdf5996ffa06e5b1a37db4b4`、app 0.1.0/build 1。它不是本轮 0d04c41 的构建证据，也不能证明现在凭据仍可用。本次 limit 5 没有返回 development，不能据此断言其没有历史构建。
- ido_pp 账户返回 Starter，concurrency total=1/android=1/ios=1；周期 2026-08-25T11:46:16Z 至 2026-09-25T11:46:16Z；builds.plan used=600、limit=4500、percentUsed=13。保留 API 原计量值，不能将 4500 误解为剩余构建次数。返回当期 Android medium 2 次、iOS medium 2 次；没有更改套餐或计费。额度是查询时快照，不保证未来队列/任务成功。

检查 PATH、已知工具缓存和常见 Java/Android 安装目录，未找到可用本地工具链；JAVA_HOME/ANDROID_HOME/ANDROID_SDK_ROOT 未配置，标准 Android SDK 与 .gradle/wrapper/dists 路径不存在。这是检查范围内未发现，不是全盘不存在的证明。生成的 Gradle wrapper 指向 9.3.1；未运行 wrapper，避免隐式下载或编译。

## 启动实际 Android 新二进制构建的最小待决项

建议根任务优先评估既有 EAS 云构建路径，无需为此在本机安装新版本 native SDK。本轮只把可操作输入与缺项交回根任务，不发起构建。

| 项目 | 已确认 | 尚缺/须由根任务决定 |
| --- | --- | --- |
| 主 App 来源 | 0d04c41 封存 ZIP；与 b947d15 构建范围等价 | 若后续主 App 代码变更，必须选择新的明确构建源，不能让旧包代表新改动 |
| Profile/项目 | development、internal-release；主 App project ID 已读通；账户额度/并发已只读查询 | 明确授权两个 profile 的上传、云端固定依赖安装与构建、remote autoIncrement；查询快照不保证提交时队列可用 |
| 签名 | 未检查用户签名材料 | 确认既有 Android 凭据可用，或另行授权创建/配置凭据；不得把模板 debug 签名当作内部发布签名完成 |
| 上传输入 | 原始 CNG 源已封存，独立上传目录与 EAS 浅拷贝均严格匹配 308 文件白名单 | 每条真实命令前重复白名单验证；不能上传本轮含 android 输出的 CNG 检查目录或 spike；本机依赖 junction 不属于上传输入 |
| 远端环境 | eas.json 中 staging 公开 env 已验证 | 实际任务中核验版本、profile/variant、远端环境覆盖与签名，不把本地静态 CNG 等同于远端最终输入 |
| 本机编译替代方案 | 未发现现成可用 JDK/Android SDK/Gradle 缓存 | 如要走本机方案，先提供或批准匹配固定 Expo/RN 的工具链及依赖下载，再单独批准编译；当前未满足 |
| 安装与验收 | 尚无本轮二进制 | 构建后留存 job/source/profile/artifact hash/签名身份，安装到受控 Android 真机；development 验证 Metro 连接，internal-release 验证脱离 Metro 启动与开发入口禁用 |

SafeArea、react-navigation、screens 仍为 spike-required，没有新增/升级/批准。edge-to-edge 与导航生命周期/恢复的真机矩阵仍是后续验收缺口，不因为 CNG 成功而关闭。

## 离线 EAS 上传边界与拟执行命令

新增纯源码目录 `C:/Users/pp/AppData/Local/Temp/ido-b5-eas-source-0d04c41`，从原封存 ZIP 校验解压，没有重做同源码 ZIP。其唯一额外项是指向固定安装依赖的 node_modules junction。上传清单见同目录报告附件 [B4-mobile-upload-manifest.json](B4-mobile-upload-manifest.json)：308 文件、8,585,860 字节；规范化文件列表 SHA-256 `2c0bf08af3500ce71b619fbb34c94f2345e20d6447c38a2089b8386278e5fb61`。摘要编码写在附件中，所有路径/大小/文件 hash 都可逐项复核。

先读已有 CLI 的 `build/commands/build/inspect.js`、`vcs/clients/noVcs.js`、`vcs/local.js`。archive stage 只走 VCS shallow copy；pre-build/post-build 会走实际 build 流程，本轮没有调用。顶层 inspect 仍声明 LoggedIn/DynamicProjectConfig 上下文，因此为了保持归档检查完全离线，直接调用该已安装 CLI 的同一个 `NoVcsClient.makeShallowCopyAsync` 实现，绝对 EAS_PROJECT_ROOT 固定到上述纯源码目录，没有自写替代忽略算法。结果输出到新的 `C:/Users/pp/AppData/Local/Temp/ido-b5-eas-archive-inspection-0d04c41`。

逐字节比对证明：源码目录（仅排除已确认的根 node_modules junction）及 CLI 实际浅拷贝结果均恰好为原封存 308 文件，无多余文件、符号链接或 native 目录。没有创建压缩归档或上传。此结果证明当前源码文件集合，不涵盖后续 CLI 上传 job 元数据、远端环境与签名注入。

真实 Ignore.createForCopyingAsync 规则探针结果：.git、node_modules、.tmp、spikes 被忽略；credentials.json、.env、.env.local、release.keystore 不被现有 `.easignore` 忽略。因此后续执行前必须重新检查**完整文件集合和字节**等于附件白名单，任何多余项或变更都中止，不能只扫描已知密钥扩展名；50 WIP、仓库其他源码、报告、清单本身均不在上传根目录。配置/依赖未为此修改。

以下是提交根任务审阅的拟执行命令，**本轮未执行，需要根任务先取得云端步骤授权**。只使用现有 EAS 21.5.0 与新纯源码目录，不使用工作树或 CNG 输出目录。先将 Node bin 放进 PATH，固定公开 env 与无 Git 根目录：

```powershell
$b5Node = 'C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe'
$b5Eas = 'C:/Users/pp/AppData/Local/pnpm/store/v11/links/@/eas-cli/21.5.0/b62fa8102a866f2f92def4cca64ef744dc59d57a64a481f495c6c3600874ba76/node_modules/eas-cli/bin/run'
$env:PATH = (Split-Path $b5Node) + [IO.Path]::PathSeparator + $env:PATH
$env:EAS_NO_VCS = '1'
$env:EAS_PROJECT_ROOT = 'C:/Users/pp/AppData/Local/Temp/ido-b5-eas-source-0d04c41'
$env:EXPO_NO_DOTENV = '1'
$env:EXPO_NO_TELEMETRY = '1'
$env:EXPO_OFFLINE = $null
$env:DEBUG = $null
$env:EXPO_DEBUG = $null
Set-Location -LiteralPath $env:EAS_PROJECT_ROOT
$b5Profiles = (Get-Content -LiteralPath ./eas.json -Raw | ConvertFrom-Json).build
```

完成白名单复核后，拟执行第一条：

```powershell
$b5Profiles.development.env.PSObject.Properties | ForEach-Object { [Environment]::SetEnvironmentVariable($_.Name, [string]$_.Value, 'Process') }
& $b5Node $b5Eas build --platform android --profile development --non-interactive --freeze-credentials --wait --message 'source=0d04c417a0b501e4320764d16a5e4045d14fd65f;files=2c0bf08af3500ce71b619fbb34c94f2345e20d6447c38a2089b8386278e5fb61'
```

第一条失败应停止并审查。成功后重新复核源目录白名单，再拟执行第二条：

```powershell
$b5Profiles.'internal-release'.env.PSObject.Properties | ForEach-Object { [Environment]::SetEnvironmentVariable($_.Name, [string]$_.Value, 'Process') }
& $b5Node $b5Eas build --platform android --profile internal-release --non-interactive --freeze-credentials --wait --message 'source=0d04c417a0b501e4320764d16a5e4045d14fd65f;files=2c0bf08af3500ce71b619fbb34c94f2345e20d6447c38a2089b8386278e5fb61'
```

两条命令的参数已用现有 CLI `build --help` 校验。`--freeze-credentials` 阻止非交互模式更新凭据，不能把尚缺凭据静默创建；如果失败要交根任务决策。`--wait` 便于按账户总并发 1 串行处理。没有 auto-submit 或本地编译参数；两条仍会上传、创建云构建、使用已配置签名和推进 remote version，因此必须等授权。无 Git 模式不能承诺 EAS 自动产生正确 gitCommitHash；用完整 source/hash message 与外部白名单作审计绑定，提交后还应保存 build ID 到该来源记录。未设置任何虚构 Git 元数据。

## 可复核证据

B lane 工作区 `.tmp/b5-cng/` 保存 `inputs.json`、两份 prebuild 日志、development-project.log、已筛除 artifact URL 的 development-history.log、development-usage.log、两份 autolinking JSON、`verification.json`、archive-method.json、archive.cjs 与 prepare/run/inspect/verify-upload Python 脚本；均为本地证据，不含原始认证/签名材料。`verification.json` 含两个目录全部 36 个生成文件的 SHA-256（不包含文件内容）。未把含模板 debug.keystore 的原生目录打包交付。额度原始返回有计费字段，公开交付只保留必要摘要，不传播账单行项目。

本提交只有报告与上传清单。没有重复根任务正在进行的 guardrails 修复，也没有将此前 JavaScript 测试通过冒充原生构建通过。
