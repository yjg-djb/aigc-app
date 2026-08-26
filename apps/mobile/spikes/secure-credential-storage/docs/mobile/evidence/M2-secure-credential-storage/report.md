# M2 安全凭据隔离 Spike：构建与真机证据

更新时间：2026-08-26
能力：`secure-credential-storage`
Registry 状态：`approved`（仓库治理者于 2026-08-25 在完整证据基础上明确批准）

## 结论

本轮已经解除 EAS 额度门禁，并完成当前检查点对应的 Android / iOS Expo Development Build 与独立 `release-evidence` 构建。两份 APK 与两份 IPA 均已下载、计算 SHA-256 并检查归档结构。2026-08-25 又在 Galaxy S25 Edge（SM-S9370，Android 16 / API 36）与 iPhone 14 Pro Max（iOS 26.6）上完成双 Profile 真机核心链路：PKCE S256、真实 Keycloak 登录、SecureStore 保存、`/api/account` HTTP 200、杀进程恢复、Refresh、整机重启恢复、远端退出/撤销/本地清除以及 A→B 凭据覆盖读取均通过。Release-evidence 卸载重装后，Android 夹具被清空，iOS Keychain 夹具 A 保留，符合必须显式清除的 iOS 平台行为边界。

`secure-credential-storage` 的 registry 必需证据已经齐备，仓库治理者已明确批准，`config/mobile-sdk-registry.json` 已更新为 `approved`。当前真机二进制只有在响应包含非空 `X-Request-Id` / `X-Trace-Id` 时才会把 `/api/account` 标记为已验证，因此本轮通过证明 Request ID 存在；但旧 UI 未渲染具体值，服务器时间窗口候选也无法直接关联到验收账号。源码和主 App Session Provider 已补充 Request ID 安全显示，留待下一主 App 二进制复验。Expo Doctor 已收敛到 20/21；读屏/大字体矩阵仍是后续主 App / Release 门禁，不冒充已经完成。

## 固定边界

| 项目 | 值 |
| --- | --- |
| EAS 项目 | `@ido_pp/ai-personalization-secure-credential-spike` |
| EAS Project ID | `6ebc0f1a-9901-4801-a8dc-4c3c0e225927` |
| 平台 / Profile | Android + iOS / `development` + `release-evidence` |
| Application ID / Bundle ID | `com.fcztcx.spike.securecredentials`；Release-evidence 使用 `.release` 后缀 |
| App 版本 | `0.0.3 (3)` |
| Expo / React Native | `57.0.10` / `0.86.2` |
| New Architecture / Hermes | 开启 / 开启 |
| OTA | 关闭 |
| OIDC Issuer | `https://staging.fcztcx.com/auth/realms/ido-staging` |
| Public Client | `ido-mobile`，无 Client Secret |
| Redirect URI | `fcztcx://oauth/callback` |
| App API | `https://staging.fcztcx.com/app-api` |
| Production Eligible | `false` |

## 构建记录

| 字段 | 当前证据 |
| --- | --- |
| Build ID | `d6abbbdc-2f4d-4362-91a3-4201a2d7cc19` |
| 状态 | `FINISHED` |
| 优先级 | `HIGH`（会员队列） |
| 创建时间 | `2026-08-25T12:01:26.449Z` |
| Fingerprint | `5f07c18925411871e9ef4e8238a552f0a7ee285e` |
| 基线提交 | `14d30157331342368980b0b3a48c16551caa6439`；当前未提交续作由 EAS 工作树上传 |
| Build 页面 | `https://expo.dev/accounts/ido_pp/projects/ai-personalization-secure-credential-spike/builds/d6abbbdc-2f4d-4362-91a3-4201a2d7cc19` |
| 完成时间 / 构建耗时 | `2026-08-25T12:07:41.627Z` / `368633 ms` |
| APK | `https://expo.dev/artifacts/eas/obFaqv9jiA-gtPil3Xld0_qyLeiiRirhOx9pkge8Nb0.apk` |
| 本地制品 | `.eas-artifacts/secure-credential-development-0.0.3-3.apk`，`167576053` bytes |
| SHA-256 | `7EA1DC5AFA662A1BF0148EE442F51812148DE718809CCBD3953A627E77CDE38F` |

### Android release-evidence 构建

| 字段 | 当前证据 |
| --- | --- |
| Build ID | `1911c481-c830-4cc8-bba4-2fa567c3b99d` |
| 状态 | `FINISHED` |
| Profile / Application ID | `release-evidence` / `com.fcztcx.spike.securecredentials.release` |
| App 版本 | `0.0.4 (4)` |
| Fingerprint | `0587a6b135fef9555dc1039ba1f0a285b27c7c3d` |
| Build 页面 | `https://expo.dev/accounts/ido_pp/projects/ai-personalization-secure-credential-spike/builds/1911c481-c830-4cc8-bba4-2fa567c3b99d` |
| 完成时间 / 构建耗时 | `2026-08-25T12:20:16.209Z` / `399218 ms` |
| APK | `https://expo.dev/artifacts/eas/Xi47XpmnOy0NtI9MLqVp3hNx5cxTvgVirDl8KhCF9TY.apk` |
| 本地制品 | `.eas-artifacts/secure-credential-release-evidence-0.0.4-4.apk`，`68662437` bytes |
| SHA-256 | `B8340828779D7C48D29EBCB2F2C81AC5E1828176932E2CC7F5C65F7EBB9F61CC` |

### iOS Development 构建

| 字段 | 当前证据 |
| --- | --- |
| Build ID | `ac853e1b-b964-4fb7-8233-3189d4d83e7e` |
| 状态 / 优先级 | `FINISHED` / `HIGH`（会员队列） |
| Profile / Bundle ID | `development` / `com.fcztcx.spike.securecredentials` |
| App 版本 | `0.0.3 (3)` |
| Fingerprint | `006c6423508ac6e2814d93b460507cf9a3e5f441` |
| 基线提交 | `14d30157331342368980b0b3a48c16551caa6439`；当前未提交续作由 EAS 工作树上传 |
| Build 页面 | `https://expo.dev/accounts/ido_pp/projects/ai-personalization-secure-credential-spike/builds/ac853e1b-b964-4fb7-8233-3189d4d83e7e` |
| 完成时间 / 构建耗时 | `2026-08-25T12:32:19.109Z` / `239205 ms` |
| IPA | `https://expo.dev/artifacts/eas/BRYc1nfd-D0cvFeg_bsAe9yTbVAD_cueZPtwb2_7_fE.ipa` |
| 本地制品 | `.eas-artifacts/secure-credential-development-0.0.3-3.ipa`，`17732805` bytes |
| SHA-256 | `C9EDB0E99824DF34E2C36971ADE3FBD1109817EF9C13E696ACF4573FA3607D13` |

### iOS release-evidence 构建

| 字段 | 当前证据 |
| --- | --- |
| Build ID | `c82ed387-692d-4a10-b5b3-230213a883cf` |
| 状态 / 优先级 | `FINISHED` / `HIGH`（会员队列） |
| Profile / Bundle ID | `release-evidence` / `com.fcztcx.spike.securecredentials.release` |
| App 版本 | `0.0.4 (4)` |
| Fingerprint | `8e151714583cc53ed76887391d8d7c191dc1a294` |
| 基线提交 | `14d30157331342368980b0b3a48c16551caa6439`；当前未提交续作由 EAS 工作树上传 |
| Build 页面 | `https://expo.dev/accounts/ido_pp/projects/ai-personalization-secure-credential-spike/builds/c82ed387-692d-4a10-b5b3-230213a883cf` |
| 完成时间 / 构建耗时 | `2026-08-25T12:36:32.722Z` / `223543 ms` |
| IPA | `https://expo.dev/artifacts/eas/ohOsKXisGNOawUZKgs9cGoMPKbOIbx0sgXpAkX0fYKY.ipa` |
| 本地制品 | `.eas-artifacts/secure-credential-release-evidence-0.0.4-4.ipa`，`7402675` bytes |
| SHA-256 | `A01B69B5E4F2CD61D71674AFA04487A2C7342FE264C6BB5B9A1C87366F103318` |

### 制品结构检查

- Development APK：1306 个 ZIP 条目；包含 `AndroidManifest.xml`、DEX、原生库和 `META-INF` 签名元数据。
- Release-evidence APK：1148 个 ZIP 条目；包含 `AndroidManifest.xml`、DEX、原生库和 `META-INF` 签名元数据。
- Development IPA：94 个 ZIP 条目；包含 App `Info.plist`、`_CodeSignature/CodeResources`、`embedded.mobileprovision` 和 50 个 Framework 条目。
- Release-evidence IPA：88 个 ZIP 条目；包含 App `Info.plist`、`_CodeSignature/CodeResources`、`embedded.mobileprovision` 和 50 个 Framework 条目。
- 两个 iOS Bundle ID 均使用当前有效的远端 Distribution Certificate 与 Ad Hoc Provisioning Profile，Profile 包含 1 台已登记 iPhone；本轮未记录设备 UDID 或任何签名私钥。
- 此检查只证明制品可作为 APK / IPA 归档读取且具有预期结构，不能替代 `apksigner`、iOS 安装签名校验、启动和真机行为验证。

## 构建前检查

- 隔离 Spike 配置检查：通过。
- 隔离认证与设备证据合同：5/5 通过。
- 隔离 Spike TypeScript：通过。
- 主 App 生产公开配置：通过。
- 主 App 移动端合同：64/64 通过。
- 主 App TypeScript：通过。
- `check-mobile-guardrails`：通过。
- 仓库架构门禁：通过。
- Expo Doctor：20/21；本地工具环境已补齐 `npm`，本地 EAS CLI 已从项目依赖移除，主 App 的 `expo-constants` / `expo-linking` 已对齐已验收 Spike 图谱。唯一未通过项为 Expo 57 最新补丁与 TypeScript 6 基线；这些版本于 2026-08-24 发布，当前 7 天 `minimumReleaseAge` 会拒绝安装。没有绕过发布年龄策略、禁用检查或加入忽略项制造通过结果；最早约 2026-08-31 到龄后再升级并出新二进制。

## 上传过程记录

1. 前两次尝试在生成上传浅克隆时被工作区 `.pnpm-store` 的项目 Junction 阻断，均未创建 Build ID、未消耗构建。
2. Spike `.easignore` 已补充 `.pnpm-store/`；另移除本轮 `pnpm install` 生成、指向 Spike 本身的单个缓存 Junction，源码与 `node_modules` 保持存在。
3. Development 成功上传归档为 189 MB；下载 Development APK 后，Release-evidence 归档增至 253 MB。原因是根级 `.pnpm-store` 与嵌套 `.eas-artifacts` 未被 Git 忽略，EAS 的 VCS 复制阶段早于项目级 `.easignore`。
4. 已在根 `.gitignore` 排除 `.pnpm-store/` 与 `apps/mobile/spikes/**/.eas-artifacts/`，并在 Spike `.gitignore` 排除 `.eas-artifacts/`；后续两次 iOS 上传归档均为 63.7 MB，确认归档体积已恢复。

## Android 真机验收

仓库已增加 `scripts/android-device-evidence.ps1`：它在设备接入后校验 APK SHA-256、ADB 授权、单设备、互斥 Profile、包版本和可选启动结果，并只输出脱敏设备摘要。脚本不采集 `logcat`、Token、截图或 App 私有存储；OIDC 与安全存储行为仍必须人工交互验收。

| 场景 | 结果 | 设备 / 系统 / 证据 |
| --- | --- | --- |
| APK 安装与首次启动 | 通过 | Galaxy S25 Edge（SM-S9370），Android 16 / API 36；Development `0.0.3 (3)` 与 Release-evidence `0.0.4 (4)` 均由用户在真机安装并启动 |
| 系统浏览器 Authorization Code + PKCE S256 登录 | 通过 | Release 截图直接显示 S256/回调通过、外部登录未打开；Development 由用户现场确认同链路通过 |
| `/api/account` HTTP 200 与 Request ID | 通过（具体值未留存） | Release 截图直接显示 HTTP 200，Development 由用户现场确认；当前二进制只有读取到非空 Request ID 响应头才会进入“已验证”，但旧 UI 未渲染具体值；服务器候选无法归属到验收账号；未记录 Token |
| 杀进程后重启并重新验号 | 通过 | Release 与 Development 均由用户现场确认重新验证返回 HTTP 200 |
| Refresh 后重新验号 | 通过 | Release 与 Development 均由用户现场确认；Realm 未启用 Refresh Token 轮换，本报告不宣称轮换通过 |
| 整机重启后重新验号 | 通过 | Release 由用户现场确认重启后 SecureStore 会话存在且重新验证 HTTP 200 |
| 远端 Logout、Revoke 与本地删除 | 通过 | Release 与 Development 均由用户现场确认显示完整成功消息，重开后为未登录/无会话 |
| 重启/解锁、重装、账号切换 | 通过 | 整机重启并解锁后会话恢复通过；Release 写入夹具 A 后直接卸载重装，Android 状态为空；Development 中 A→B 覆盖、读取校验、清除为空由用户现场确认通过；未启用生物识别，生物识别场景不适用 |
| 日志 / 截图 / AsyncStorage / 崩溃上报无 Token | 通过 | 提交截图与 Metro 输出未出现 Token；合同禁止页面/日志泄漏，源码与依赖清单不使用 AsyncStorage、文件存储或崩溃上报 SDK |
| Android 备份边界 | 通过 | `configureAndroidBackup: true` 由配置合同固定；项目没有自定义 Android 备份规则。Expo 官方规则明确由 SecureStore 配置插件自动排除 `SecureStore` shared preferences，防止不可解密凭据进入 Auto Backup；不要求用真实 Token 做备份恢复试验 |
| 100% / 135% / 200% 字体与系统返回 | 待补 | 当前仅取得默认字体真机截图 |

## iOS 真机验收

| 场景 | 结果 | 设备 / 系统 / 证据 |
| --- | --- | --- |
| IPA 安装、签名校验与首次启动 | 通过 | iPhone 14 Pro Max，iOS 26.6；Development `0.0.3 (3)` 与 Release-evidence `0.0.4 (4)` 均在 Ad Hoc Profile 已登记设备安装并启动 |
| 系统浏览器 Authorization Code + PKCE S256 登录 | 通过 | Release 截图直接显示真实登录后安全会话与 HTTP 200；Development 由用户现场确认同链路通过 |
| `/api/account` HTTP 200 与 Request ID | 通过（具体值未留存） | Release 截图直接显示 HTTP 200，Development 由用户现场确认；当前二进制只有读取到非空 Request ID 响应头才会进入“已验证”，但旧 UI 未渲染具体值；服务器候选无法归属到验收账号；未记录 Token |
| 杀进程后重启、Refresh 并重新验号 | 通过 | Release 与 Development 均由用户现场确认；Realm 未启用轮换，只记录实际刷新成功 |
| 整机重启后重新验号 | 通过 | Release 由用户现场确认重启后 Keychain 会话存在且重新验证 HTTP 200 |
| 远端 Logout、Revoke 与本地删除 | 通过 | Release 与 Development 均由用户现场确认显示完整成功消息，重开后为未登录/无会话 |
| 重启/解锁、重装、账号切换与 Keychain 行为 | 通过 | 整机重启并解锁后会话恢复通过；Release 写入夹具 A 后直接卸载重装，iOS 仍显示夹具 A；Development 中 A→B 覆盖、读取校验、清除为空由用户现场确认通过；未启用生物识别，生物识别场景不适用 |
| 日志 / 截图 / 普通存储 / 崩溃上报无 Token | 通过 | 提交截图与 Metro 输出未出现 Token；合同禁止页面/日志泄漏，源码与依赖清单不使用 AsyncStorage、文件存储或崩溃上报 SDK |
| iOS 备份/迁移边界 | 通过 | 凭据使用 `WHEN_UNLOCKED_THIS_DEVICE_ONLY`；Expo 官方规则明确该可访问级别不会随备份迁移到另一设备。已记录同 Bundle ID 卸载重装仍保留 Keychain 条目的平台行为，且退出会显式删除 |
| 100% / 135% / 200% 字体、VoiceOver 与系统返回 | 待补 | 当前仅取得默认字体真机截图 |

## Development Build 运行记录

- Metro LAN 地址为 `http://192.168.1.208:8081`，验收完成后已停止，不是长期服务地址。
- Metro 输出直接确认 Android 与 iOS 均成功打包并加载 743 个模块；用户现场确认两端 PKCE、登录、重新验证、Refresh 与远端退出均通过。
- 运行期间没有 JS 崩溃或 Token 输出；存在 `SafeAreaView` 已弃用警告，与主 App Safe Area 迁移门禁一致。
- 受控 Windows 环境无权写入用户级 Expo schema cache，Metro 多次输出 manifest asset 解析警告；实际页面与核心身份链路可用，但该环境告警必须继续保留，不记为全绿。

## Registry 必需证据对照

| `secure-credential-storage` requiredEvidence | 当前状态 | 证据结论 |
| --- | --- | --- |
| Release 中 access / refresh token 读、写、删 | 通过 | 双平台 Release-evidence 完成真实登录写入、重启/Refresh 读取与退出清除；界面与日志不展示 Token |
| Logout、账号切换、重装 | 通过 | 双平台 Logout/Revoke/本地清除、A→B 覆盖读取与清空通过；Android 重装清空、iOS Keychain 跨重装保留行为已记录 |
| 设备锁与已启用的生物识别策略 | 通过 / 生物识别不适用 | 双平台整机重启、解锁后恢复通过；本 Spike 未启用生物识别，不虚构生物识别通过证据 |
| 日志、AsyncStorage、崩溃上报与备份无 Token/密钥 | 通过 | 现场输出与静态合同覆盖日志、AsyncStorage、文件存储和崩溃 SDK；Android Auto Backup 排除策略及 iOS `THIS_DEVICE_ONLY` 已由配置、官方平台规则和重装行为共同验证 |

因此 registry 列出的四组必需证据已经闭环，当前能力可提交 `approved` 治理决策。Request ID 具体值留存、Expo Doctor 与可访问性矩阵是本项目额外的审计/Release 门禁，不用来降低已经完成的 registry 证据，也不冒充主 App 可发布。

备份结论依据：[Expo SecureStore 官方文档](https://docs.expo.dev/versions/latest/sdk/securestore/)中的 Android Auto Backup、iOS 数据持久化与 `WHEN_UNLOCKED_THIS_DEVICE_ONLY` 说明。

## 证据来源与限制

- Release-evidence 的 Android / iOS PKCE、真实会话保存和 `/api/account` HTTP 200 由本任务中用户提交的真机截图直接观察；截图未写入仓库，也未包含密码、Token 或回调授权码。
- 杀进程、重新验证、Refresh、整机重启、退出以及 Development Profile 的结果来自同一验收会话中的用户逐步现场确认；报告明确标为用户确认，不伪装成自动采集。
- 设备设置截图直接记录 Galaxy S25 Edge（SM-S9370，Android 16 / API 36）与 iPhone 14 Pro Max（iOS 26.6）；不记录销售型号、基带、序列号或 UDID。
- A→B 覆盖、读取校验和清除为空来自同一 Development Build 验收会话中的用户现场确认；报告不把它伪装成自动采集。
- 服务器只读日志审计在验收窗口找到 9 条 `/api/account` HTTP 200，`directly_associated_matches=0` 且 `trace_id=unavailable`；这些 Request ID 不记录为验收账号的确认证据。
- 当前二进制的 `verifyAccount` 在 Request ID 响应头为空时会显式失败，本轮“HTTP 200 · 已验证”因此证明响应头存在；旧 UI 没有展示具体值。源码现已增加 Request ID 行，下一二进制或主 App 必须留存可截图的非敏感请求标识。

Development 与 Release-evidence 使用相同 URI Scheme `fcztcx`；为避免回调解析歧义，真机应一次只安装并验收一个包。Development Build 需要可达的 Metro 开发服务器；Release-evidence 为独立运行包，优先用于无 Metro 的回调与存储复验。

## 后续门禁

1. 下一二进制或主 App 使用新增的 Request ID 行留存可审计值；服务器时间窗口候选已确认无法直接归属，不再重复调用服务器猜测。
2. `secure-credential-storage` 已由仓库治理者明确批准；后续任何 review trigger 发生时必须重新评审，不能沿用旧证据。
3. Expo Doctor 已处理到 20/21；等待最新补丁满足 7 天供应链策略后升级。任何原生依赖变化必须生成新二进制并复验，不能用 OTA 冒充。
4. 主 App Session Provider 与 Request ID 展示代码已接入；在新 Development Build 中留存具体值，并完成 100% / 135% / 200% 字体与读屏证据。
