# B 第三轮：B4 主 App CNG 二进制构建输入

2026-09-08。已制作指定 Git 提交的主 App 构建源输入，完成独立解包、固定依赖及两种 profile 的离线配置解析。**本记录不表示已生成 APK/IPA，也不表示签名、设备、Safe Area 或导航准入通过。**

**最终交付源为 `0d04c417a0b501e4320764d16a5e4045d14fd65f`，包含两项测试契约修复。`669771…`、`eab14e2…` 原包均保留为中间证据、不覆盖；本报告最终包不再需要测试文件覆盖或差异豁免。**


## 最终交付与来源

- 共同基线：`456b878a3f924ed148e0527ecf7537b43efbb750`；工作分支：`codex/parallel-b-round3-20260908`。
- 工具提交：`0bb76a8`，仅新增两份脚本和一份专项测试；`d37c0fe` 补充禁用 Git replace objects 的溯源修复。本线不修改业务页面、依赖/锁、app/eas 配置、native registry、根测试配置或冻结 WIP。
- 协调任务指定的最终输入源：**`0d04c417a0b501e4320764d16a5e4045d14fd65f`**，包含 D4、其并发修复 `6d83090b`、同会话引用修复 `ffad874` 和主 App paymentRecoveryBinding 实际接线，以及导航会话fixture、Node合同key所属组件两项仅测试修复。只生成了一次该最终包；未来 server/tools/PG/docs 提交不改变这里的 sourceCommit，由协调任务另核对后续输入 scope 的逐 blob 等价，不把后来的文档 HEAD 写成包来源。
- 最终包：[main-app-0d04c41.zip](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b4-main-app/main-app-0d04c41.zip)，**6,950,082 bytes**，SHA256 **`befe9883768b141589e5051489184dbd566607d6600b83be6dcf858c06450616`**。
- 最终包含 **308 个 Git 源文件 / 8,585,860 bytes**，assets 33 个，924 处字面相对引用均可解析。最终 App.tsx SHA256 为 `8fcf574508c37276857b0dc497f6719afc33d42f104cef783f2c919c67862f95`。
- 独立解包位置：`C:/Users/pp/AppData/Local/Temp/ido-b4-main-app-final-0d04c41`。308 文件逐 blob 核对通过，离线两 profile 解析与 `tsc --noEmit` 均退出 0；检查后所有源摘要仍一致，未生成 android/ios 目录。
- [最终汇总](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b4-main-app/0d04c41/final-summary.json)、[逐文件 manifest](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b4-main-app/0d04c41/final-manifest.json)、[Git/解包核验](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b4-main-app/0d04c41/final-verification.json)、[双 profile 证据](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b4-main-app/0d04c41/final-profile-check.json)、[ZIP 校验和](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b4-main-app/0d04c41/main-app-0d04c41.zip.sha256)。这些是本地忽略产物，不进 Git、不部署。
- 同目录提供来自最终源提交的独立 [Python 打包/核验器](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b4-main-app/0d04c41/mobile-build-input.py) 和 [Node 配置解析器](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b4-main-app/0d04c41/check-mobile-build-profiles.mjs)。SHA256 分别为 `55a15a8449d11c676de7ef5f012aa1efed2f1e351ba087fdb5d0903d039aa6b4`、`7b151d99255af8b7884cd2263fd318292a710b319ceadc6c1e4f44b66ab44817`，也记录在最终汇总中。
- 基线包：[baseline-checked.zip](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b4-main-app/baseline-checked.zip)，**6,944,017 bytes**，SHA256 `590afbf318f8cf447f11e2e6a541b200b0f0fb142826665c41c0f95db9631563`。
- 早期基线包含305个源文件 / 8,562,591 bytes、914处字面相对引用。两阶段清单都保留逐文件 bytes、mode、SHA256；原始 Git blob 字节原样写入，包含原有换行格式，不采用工作区转换后的文件。
- ZIP 根目录为 `manifest.json` 与 `mobile/`。校验工具的 `--extract` 将 `mobile/` 内容写入指定的新目录，该目录直接作为 Expo 工程根，不再嵌套一层 mobile。

## 输入范围与真实性

脚本 `scripts/mobile-build-input.py` 只接受明确的 40 位 Git commit。它使用 `git ls-tree`、`git cat-file blob` 读取 `apps/mobile`，所有 Git 调用统一 `--no-replace-objects`，防止本地 replace refs 偷换提交或 blob 内容，不复制当前工作目录。保留整个主 App：App.tsx、src、assets、package/lock/workspace、tsconfig、app.config、eas.json、.easignore、scripts/tests，以及存在时的 plugins/modules/patches 等 CNG 输入。

基线没有本地 plugins/modules/patches；这不是省略它们的理由。专项测试包含本地 config plugin、Expo Module 清单和 Swift 文件，解包后均存在。当前包不含已生成 android/ios 工程，生成工程仍由 CNG 负责。

89 个已提交文件被明确排除并逐项记录原因：旧独立 Spike、文档/README、`.env*`（包括 example）；同时拒绝打包缓存、node_modules、日志、凭据和签名文件。未跟踪文件天然不属于 Git 输入，18 modified + 32 untracked 冻结 WIP 的状态、字节数和摘要不变，提交时 index 只包含本线文件。原 `apps/mobile/.easignore` 没有显式排除 `.env`，所以排除发生在干净源输入包生成阶段，没有把现有 ignore 文件当作凭据隔离证据。

主入口是 `@fcztcx/mobile` 的 `expo/AppEntry` → 当前 App.tsx → MobileSessionProvider/ConsumerSessionNavigation → PaymentSessionProvider → ConsumerApp；App 装配发现、创作、市场、工作室、我的及订单等实际业务入口。包内没有 `spikes/**`，未复用旧 authentication Spike 或 DL/DW 二进制。最终 Provider 使用 `paymentRecoveryBinding(session)` 管理同会话引用生命周期；资料/偏好写入、验证/刷新等临时操作保留原引用。卡片动作仍由原 `paymentReadBinding(session)` 限制，操作未结束、账号读取未就绪时不放宽读取或付款权限。换账号、登录/退出、身份失效及运行时替换仍清理旧作用域。相关 D 修复为 `ffad874`，主 App 接线由协调任务完成，B 未修改业务代码。

脚本要求主包直接依赖为精确版本且与锁文件 importer 一致；未来遇到 workspace/file/范围依赖、缺失字面相对资源、外部相对输入、symlink/submodule 或已提交原生工程时会失败，不宣称那些布局已被支持。字面引用核对不是任意 JS 动态引用/构建 hook 的完整语义分析；真实 Metro/CNG/native compilation 仍是后续阶段。

## Profile 与固定工具

| 项目 | development | internal-release |
| --- | --- | --- |
| EAS distribution | internal | internal |
| EAS developmentClient | true | false |
| MOBILE_ENV | staging | staging |
| MOBILE_DEVELOPMENT_CLIENT | true | false |
| 显式 config plugins | expo-dev-client、expo-secure-store | expo-secure-store |
| Android 配置 | Development Build；未覆盖 gradleCommand/buildType | 显式 buildType=apk |
| iOS 配置 | internal，未设置 simulator | internal，未设置 simulator |

两者均为 `com.fcztcx.mobile` 双平台标识、`fcztcx` scheme、owner `ido_pp`、EAS projectId `e7b675bc-a14b-4ff1-9f91-4cfaf08562d3`。API 为 `https://staging.fcztcx.com/app-api`，OIDC issuer 为 `https://staging.fcztcx.com/auth/realms/ido-staging`。这是提交中的公开参数，不代表当前账号拥有该项目或服务已在线验证。两者使用 Hermes/New Architecture、updates=false、autoIncrement=true、远程 appVersionSource；没有 production profile。

9 项直接依赖/开发依赖实际安装版本与输入完全一致：Expo 57.0.10、expo-auth-session 57.0.6、expo-dev-client 57.0.10、expo-secure-store 57.0.1、expo-web-browser 57.0.2、React 19.2.3、React Native 0.86.2、@types/react 19.2.18、TypeScript 6.0.3。packageManager 固定 pnpm 11.9.0；eas.json 要求 EAS CLI 21.5.0。未安装、升级或改锁；现有 Node 24.19.0 用于离线核验。原有 pnpm minimumReleaseAge/overrides 随 workspace 文件保留。

`scripts/check-mobile-build-profiles.mjs` 在已解包目录借用现有依赖，实际运行 `expo config --type prebuild --json`，这只是配置和 plugin 解析，**不是 `expo prebuild`**。两个 profile 均退出 0，无 stderr。子进程采用环境白名单、独立 HOME/TEMP、EXPO_OFFLINE/EXPO_NO_DOTENV/EXPO_NO_TELEMETRY，不继承 token、NODE_OPTIONS 或 `.env`；未发起 EAS/API/OIDC 请求。

需要精确解释：`internal-release` 的显式 plugins 没有 expo-dev-client，但 Expo 自动 pluginHistory 仍记录已安装的 expo-dev-client 57.0.10、dev-menu/dev-launcher 57.0.13；另有若干 UNVERSIONED 自动插件条目。pluginHistory 不是最终 native 链接或 Release 依赖清单，不能据此断言这些功能已启用，也不能据 developmentClient=false 断言 native 二进制已排除 dev-client。最终构建应检查实际 Gradle/Xcode 配置及产物。

## 已完成的核验

- Python stdlib 专项测试 **10/10**：原始提交与脏工作区隔离、CNG 文件保留、确定性 ZIP、拒绝覆盖、SHA/内容篡改、Zip Slip、符号链接/大小写别名、依赖与锁漂移、缺失/排除/越界资源、commit/blob replace refs。后者先证明普通 Git 已读到替换内容，再确认工具仍打包原 SHA 对应原字节且 `verify --repo` 通过。临时测试 Git 仓库只有合成输入，没有真实凭据。本轮使用 Python 3.12.14、zlib 1.3.2；ZIP 确定性测试指同工具运行环境，不承诺不同压缩库版本产生相同外层压缩字节。
- 移动架构 guardrail 通过；独立解包主 App `tsc --noEmit` 通过。
- 基线首次完整解包到 `C:/Users/pp/AppData/Local/Temp/ido-b4-main-app-baseline-456b878`；305 个文件逐字节匹配 Git blobs，离线配置和 typecheck 后仍匹配。
- 配置解析证据：[baseline-profile-check.json](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b4-main-app/baseline-profile-check.json)。只以 junction 使用原有固定 node_modules，不复制其工作区旧 App。
- 基线清单增强前曾生成 `baseline.zip`；它与 `baseline-checked.zip` 的源文件完全相同，后者 manifest 增加914处引用核对，所以上层 ZIP 摘要不同。仅以本记录列出的 checked 摘要作为基线交接值。

包是二进制构建源输入，保留的测试/脚本不是完整 monorepo 验证分发。尤其原 `check:config` 会读取有意排除的 `.env.example`，部分 tests 引用根仓库；不要在解包包内运行 `pnpm verify` 并把失败通过补 env 文件掩盖。应在原仓库运行既有完整门禁，在干净输入目录运行本轮配置解析与 typecheck。此次没有重复上一轮 JS export。

## 最终独立测试复验

根集成暴露的两项旧测试契约已包含在最终 pin 中：`tests/navigation-session.test.tsx` 以真实 `useMobileSession` 返回类型补全会话fixture（B修复80334d1）；`scripts/mobile-contracts.test.mjs` 将key所属结构断言对齐至包裹ConsumerApp的PaymentSessionProvider（协调任务修复）。生产App函数没有为测试添加宽松fallback。新包相对旧eab包仅这两个测试文件变化，运行源码/配置/资源相同；旧eab与0015881的“仅一项fixture差异”结论只属于当时中间阶段，不用于本次最终交付。

最终配置/类型检查使用 `C:/Users/pp/AppData/Local/Temp/ido-b4-main-app-final-0d04c41`。为保留Node合同中的monorepo相对导入关系，另从同一ZIP独立解包到 `C:/Users/pp/AppData/Local/Temp/ido-b4-contracts-0d04c41/apps/mobile`；两处均308文件全部与最终manifest相符，没有覆写fixture。测试均从后者cwd运行，复用现有移动固定依赖及根React 18.3.1/Vitest 4.1.10 DOM测试依赖，未安装任何包。

| 核验 | 最终实际结果 |
| --- | --- |
| development / internal-release config plugin解析 | 两者退出0 |
| 主App `tsc --noEmit` | 退出0 |
| navigation-session / screen-focus / connected-create-focus | 10 + 11 + 2 = **23/23**，0失败、0跳过，约4.9秒 |
| Node mobile contracts | **892/892**，0失败、0跳过，约2.5秒 |
| 检查后源文件 | 两个独立解包目录各308文件bytes/SHA256全部不变 |
| 检查后测试支撑文件 | 22文件bytes/SHA256全部不变 |

Node合同会导入包外的服务端支付路由/签名实现、合成测试fixture和postgres-verification-policy中的环境白名单函数。已沿相对导入从同一0d04c41 Git原对象提取 **22文件 / 147,258 bytes**，单独交付 [node-contract-test-support.zip](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b4-main-app/0d04c41/node-contract-test-support.zip)，SHA256 `c44c30c0655ba65879360241f249ba909d56d59cf02f6cc06981ca0d12ef0a7b`；[逐文件支撑清单](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b4-main-app/0d04c41/node-contract-test-support.json) 记录来源与摘要。这些不是移动二进制构建输入，没有加入main-app ZIP，也不用于EAS上传。没有复制工作区server WIP或凭据，没有执行PG/真实业务请求；测试中的签名数据与OIDC传输为合成验证。

子进程采用独立HOME/TEMP和环境白名单，不继承DB/provider配置或token；设置NODE_ENV=test及Expo offline/no-dotenv/no-telemetry。导航只在RN平台边界用DOM替身，实际App/Provider/钩子来自解包源码。该结果仍不是原生设备验收。

证据：[导航23 JSON](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b4-main-app/0d04c41/navigation.json)、[导航日志](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b4-main-app/0d04c41/navigation.log)、[892合同TAP](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b4-main-app/0d04c41/contracts.log)、[命令/cwd/退出码](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b4-main-app/0d04c41/test-commands.json)、[复跑包装](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b4-main-app/run-final-mobile-tests.py)、[导航独立配置](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b4-main-app/navigation-0d04c41.config.mjs)。最终汇总同时记录23、892及两个源码副本未变。

在本机保留上述独立目录/现有deps后，从B仓库cwd运行 `python -I -B .tmp/b4-main-app/run-final-mobile-tests.py` 即可按同一隔离环境复跑两组；或按test-commands.json中的绝对命令与cwd分别执行。重建独立测试目录时，应把main-app ZIP通过核验器提取到 `<test-root>/apps/mobile`，把已核对摘要的test-support ZIP解包到 `<test-root>`，再提供已有固定deps并将临时导航配置root指向该mobile目录；支撑清单与移动manifest分别核对，不能混成一份构建源清单。

## 交叉审查闭环

D 只读审查发现本工具未禁用 Git replace refs，可能把替换对象内容标注为原 SHA；B 在 `d37c0fe` 修复并增加真实激活 commit/blob replacement 的合成测试。

协调任务另委托 B 只读审查 D4。B 在 `b75c1a81` 的 PaymentSessionProvider 发现 render 阶段永久 dispose 旧 owner：StrictMode 中从 runtime A transition 到暂挂的 B，尚未提交 B 时 A 的引用已被清空；取消回 A 后 owner 仍失效。B 未改 D 文件，只用 Git 原源及现有 React 18.3.1 DOM 作单点复现并回传。D 修复 `6d83090b` 将销毁绑定到已提交作用域；B 用同一中断场景复验通过：暂挂期间和取消回 A 后 owner 均 active=true、原 idempotencyKey 均保留。该结果是实际 Provider 逻辑的 DOM 回归，不是 React Native 真机验收；没有全套重跑或 HTTP/PG 调用。

## 独立复核命令

以下命令只打包/核验，不构建二进制。`python` 需 Python 3.11+；本机可使用 bundled Python 绝对路径。先准备输出父目录，ZIP 和解包目录必须不存在；脚本拒绝覆盖。校验摘要必须来自本记录或另一可信交接渠道，manifest 自身不是签名。复制已交付 ZIP 时使用下列固定摘要；重新打包应记录命令返回的摘要，同一运行环境可复现本次值。

```powershell
python -I -B scripts/mobile-build-input.py pack --repo . --commit 0d04c417a0b501e4320764d16a5e4045d14fd65f --output C:/BuildInputs/main-app.zip
python -I -B scripts/mobile-build-input.py verify --archive C:/BuildInputs/main-app.zip --sha256 befe9883768b141589e5051489184dbd566607d6600b83be6dcf858c06450616 --repo . --extract C:/BuildInputs/main-app
python -I -B tests/unit/mobile-build-input.test.py
node scripts/check-mobile-build-profiles.mjs C:/BuildInputs/main-app
node C:/BuildInputs/main-app/node_modules/typescript/bin/tsc --noEmit -p C:/BuildInputs/main-app/tsconfig.json
```

`verify` 不依赖 Git 或 node_modules 即可按可信 ZIP 摘要及内部清单核验、解包；加 `--repo` 才回读原始 Git blob 复核来源。后两条 Node 命令要求解包目录已具备与锁相符的固定依赖，本轮仅使用已有依赖 junction，没有执行 install。

## 后续正式构建命令与当前缺口

下列是未来具有构建权限、工具和签名条件后的执行配方，**本轮未运行**。在新的、已校验且位于任何现有 Git 工作区之外的解包目录执行。使用已有/另行准备的固定 pnpm 11.9.0、EAS CLI 21.5.0；不得临时用 latest 代替。安装必须使用 frozen-lockfile，失败保留原因，不改依赖来过关。

```powershell
Set-Location C:/BuildInputs/main-app
pnpm --version
eas --version
pnpm install --frozen-lockfile
$env:EAS_NO_VCS = '1'
$env:EAS_PROJECT_ROOT = (Get-Location).Path
eas build --platform android --profile development
eas build --platform ios --profile development
eas build --platform android --profile internal-release
eas build --platform ios --profile internal-release
```

四条 build 分别表达四个目标，应按已获批目标选择执行；会访问 EAS、上传源输入、操作远程版本并涉及签名，不能视作本轮离线验证步骤。独立目录加显式 EAS_PROJECT_ROOT 是为限制输入根，避免拾取父仓库 WIP；环境用法来源于 [Expo EAS archive 官方说明](https://github.com/expo/fyi/blob/main/eas-build-archive.md)。不要把 `.env`、签名材料、README WIP 或整个 monorepo 放进该目录。

| 边界 | 本次准确状态 | 下一阶段需要 |
| --- | --- | --- |
| 本地 Android | PATH 未找到 java/adb/gradle；JAVA_HOME、ANDROID_HOME、ANDROID_SDK_ROOT 未配置；常见 Android SDK/Studio、Java/Adoptium 目录不存在 | 有版本记录的 JDK、SDK/NDK、构建平台，或受控 EAS 构建机；未断言全盘没有任何工具副本 |
| EAS CLI | PATH 与常见用户 npm 路径未发现可执行 EAS；21.5.0 是配置要求，非本机实测已安装版本 | 准备固定 CLI并确认版本；构建者对现有 owner/project 的权限与可用额度 |
| iOS 本地 | 当前是 Windows，无 xcodebuild/pod 可执行 | macOS/Xcode/CocoaPods 或受控 EAS macOS runner |
| 身份/签名 | 没有登录、whoami、凭据读取或签名检查；不能把“未核验”写成“账号/证书不存在” | 当前 EAS 项目权限、Android keystore 沿用策略；Apple Team、匹配 Bundle ID 的证书和 provisioning、目标设备登记 |
| 工具链可复现 | Git 输入和固定锁可追溯；没有构建日志、runner image、Gradle/Xcode/签名产物 | 记录实际远程/本地构建环境及 APK/IPA 摘要；不能把输入 ZIP 确定性扩大成 native 构建可复现 |
| 真机 | 本轮零 APK/IPA 安装或设备操作 | 双平台主 App Development Build + internal-release 的启动、冷暖/杀进程深链、受保护入口、返回优先级、键盘、弱网/失败、订单权威状态回归 |
| Safe Area | registry 仍 spike-required；core SafeAreaView 仅受控预览 | iOS 刘海/灵动岛、Android 刘海/手势/三键、键盘/固定栏/modal、375–430dp、100/135/200% 字号、VoiceOver/TalkBack 真机证据 |
| 导航 | navigation/safe-area/screens 候选仍未 approved，现有内存栈仅受控预览 | Android硬件/手势返回，iOS侧滑返回，冷暖/杀进程恢复、鉴权深链单次恢复、进程恢复引用重新取服务端权威事实，完成准入记录 |

官方说明：iOS internal distribution 使用 ad hoc/enterprise provisioning，ad hoc 仅允许 profile 中的设备安装；Android internal 通常产生 APK，仍需签名。[Expo internal distribution](https://docs.expo.dev/build/internal-distribution/)。Windows 不属于官方支持的 EAS local build 平台，`--local` 也仍要求 Expo 身份且可能联系 EAS，因此这里没有提供“离线无凭据本机 APK/IPA”的捷径。[Expo local builds](https://docs.expo.dev/build-reference/local-builds/)。

本轮仅为核对正式构建配方查阅上述官方文档，未进行新版本候选审查。9 月 8 日 18:09 的最早在线候选复核时间不构成安装、升级或 SDK 准入授权；无需为它空等，也未改变现有依赖。
