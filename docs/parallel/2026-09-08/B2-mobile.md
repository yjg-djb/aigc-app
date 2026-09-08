# B 第二轮：B3 双平台主 App JS 导出

2026-09-08。Android / iOS 均从两份独立提取的干净源码完成本地 JS 导出，未发现需要修改主 App 的 Metro/JS 装配缺陷。本轮只提交本记录；**这些产物不是 APK/IPA、Hermes 字节码、签名包或 React Native 设备证据**。

## 来源与隔离

- 代码基线：`95c62c1227bc3ae1a92344e6472f736068531cce`。本线分支：`codex/parallel-b-round2-20260908`；第一轮分支与提交完整保留。
- 换分支前、导出后逐项核对冻结清单：18 modified + 32 untracked，50/50 字节数、SHA256、Git 状态不变，index 空。未 reset/stash/clean，未修改或复制旧 DL/DW 包。
- 使用 `git archive` 直接读取上述提交，选取 `apps/mobile/{App.tsx,src,assets,package.json,pnpm-lock.yaml,pnpm-workspace.yaml,app.config.mjs,eas.json,tsconfig.json}`。共 **255 文件 / 7,955,412 bytes**；不读取当前工作区源文件，不含 README、`.env*`、测试、Spike、服务端、WIP 或凭据文件。
- 两次完整成功分别提取到 `C:/Users/pp/AppData/Local/Temp/ido-b3-95c62c1-iroph1cw`、`C:/Users/pp/AppData/Local/Temp/ido-b3-95c62c1-thtcodkg`，位于已有 Git 工作区外。
- 仅把现有 `C:/Users/pp/.codex/worktrees/a31e/app-ui-opt/apps/mobile/node_modules` 以 junction 供解析使用。导出前后提取源码哈希保持一致；每个平台 source map 中的 **198 个应用源文件**逐字节匹配本次提取文件，未使用依赖来源工作区中的旧 App 源码。
- 子进程使用显式环境白名单，设置独立 HOME/USERPROFILE、TEMP/TMP、APPDATA/LOCALAPPDATA，设置 `CI=1 EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1 EXPO_NO_DOTENV=1`。公开构建参数仅来自提交内 `eas.json` 的 `build.internal-release.env`；没有继承凭据、EXPO_TOKEN、NODE_OPTIONS 或读取 `.env`。
- 配置实际为 staging、`com.fcztcx.mobile` 双平台标识、`fcztcx` scheme、development client=false、updates=false、New Architecture=true。公开 API/OIDC 地址沿用已提交配置；未连接真实业务或调用 EAS。
- 已完整读取的四份移动治理文件沿用；依赖、锁、Expo/eas 配置、native 准入和付款模块均未修改。未执行约定推迟的在线版本候选复核。

## 实际工具与命令

复用本机已安装工具：Node **24.19.0**，Expo **57.0.10**，`@expo/cli` **57.0.14**，`@expo/metro-config` **57.0.8**，Metro **0.84.4**，Babel core **7.29.7**。9 项直接依赖/开发依赖版本逐项与固定 package.json 一致（含 React 19.2.3、RN 0.86.2、TypeScript 6.0.3）。这只证明本机已有版本，没有在线查询或自动安装升级。

没有找到现成主 App JS 导出封装；现有 Expo CLI 已满足任务，因此不新增仓库发布校验器或 package script。在各隔离 `apps/mobile` 目录依次运行：

```text
node node_modules/expo/bin/cli export --platform android --output-dir <独立输出>/android --no-bytecode --source-maps --dump-assetmap --max-workers 2
node node_modules/expo/bin/cli export --platform ios     --output-dir <独立输出>/ios     --no-bytecode --source-maps --dump-assetmap --max-workers 2
```

`--no-bytecode` 明确限定此次验收为压缩 JS 导出；Expo 对关闭 bytecode 的提示保留于日志，未冒充默认 Hermes Release 构建通过。未用 `--clear`，临时缓存隔离，没有清理共享 Metro/依赖缓存。

初次临时准备脚本曾因 PowerShell 参数绑定失败退出；下一次 CLI 尝试按帮助文本传入 `<dir>` 被实际解析器拒绝。修正为在隔离项目 cwd 执行以上命令后成功，未调整应用或依赖来掩盖错误。相关失败记录仍保留，均不作为成功证据。

## 两次独立导出结果

| 平台 | 首次 / 再次耗时 | 每次产物 | JS bytes | JS SHA256 |
| --- | --- | --- | --- | --- |
| Android | 11.204s / 11.233s | 33 文件：29 资源 + JS + map + assetmap + metadata | 1,971,701 | `0e521148fdf44b62ff7e7882455b25d1fe0987599584b1a0908c16152e8fbda1` |
| iOS | 11.222s / 10.543s | 同上 | 1,966,036 | `1376e1cba8d0c9f0eea8423acd89790052cb471760bb8300eddac572a42c9d6a` |

四次命令退出码全部为 0。Android Metro 报告 840 modules，iOS 842 modules。每个平台两次输出除 `assetmap.json` 外逐字节一致；assetmap 仅源临时目录绝对路径变化，归一化路径后对象相同。因此不声称整目录 ZIP 位级可复现，而是确认 JS/map/metadata/资源一致、路径差异有明确解释。

源 assets 共 **33 文件 / 6,269,185 bytes**，本入口导出 29 个可达资源；assetmap 中每个源资源都指向本次隔离源码 assets，源字节摘要已核对。source map 中非应用/资源/依赖项目仅为 Metro 的四个生成前导模块：`__prelude__`、external-require、environment-variables、assets-registry。

## 摘要与可交付产物

| 项目 | SHA256 |
| --- | --- |
| committed-source.tar（两次相同） | `4cd583dcecb246210c3bd3569fdbbe30d69450ca42d4cdb13a47cac692c5f6d6` |
| 排序源文件 path/bytes/SHA256 清单的规范 JSON | `5c2234dac9a35740044cf5fcda263d437c56a0ba0454f4f70a3a0952e6446d37` |
| 同算法的 assets 子清单 | `e7c65a2dfde637a804e21cea60c6cae6486cafd5857cd35e0955e0f7ebe65e50` |
| pnpm-lock.yaml | `d73213faae079644099e8f6f664dc460f21b2ce199a876d1a55f89801d575cba` |
| pnpm-workspace.yaml | `e0a14844650b950cd9fede75912d52170fcbab5fd1fef3ca7dae869a28c02f65` |
| package.json | `2d3fefff4bc3bdec1f35885c0842ab58949e7b67a8ae980853dca09570260e04` |
| app.config.mjs | `5829bd2b2388d634da07aacd72d248b10a2136058d1a441166c7079cda76e845` |
| eas.json | `42b5b2367a110703e29ed47388fafd479bdfb2a651d02474ecd3db30590227f5` |

本机证据目录为 `C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b3-js-export-95c62c1-run4`（首次完整成功为相邻 `run3`）。均为忽略的本地证据，未进入源码提交或部署：

- [Android JS ZIP](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b3-js-export-95c62c1-run4/android-js-export.zip)：8,121,182 bytes；SHA256 `c79c3cf1bcc1f4de59dab252f8d0782fe6f8cf96c5aa0c38447dc8a71d338778`。
- [iOS JS ZIP](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b3-js-export-95c62c1-run4/ios-js-export.zip)：8,113,130 bytes；SHA256 `b4330fb68192816d8a89d75dcc163197611c75c8267d7a520b3abd2018761db0`。
- [完整源文件/命令/环境白名单/产物摘要](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b3-js-export-95c62c1-run4/evidence.json)、[重复性核对摘要](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b3-js-export-95c62c1-run4/reproducibility-summary.json)、[Android 日志](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b3-js-export-95c62c1-run4/android.log)、[iOS 日志](C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b3-js-export-95c62c1-run4/ios.log)。ZIP 含 source maps，仅用于当前本地审查交接。

## 最短复跑步骤与下一边界

保留本机已安装 `apps/mobile/node_modules`，在含目标 Git 提交的仓库 cwd 运行以下本地证据脚本。脚本只封装上述 git archive、隔离环境和原生 Expo CLI 命令；拒绝覆盖现有证据目录，不会复制 WIP/README/env，任一平台失败时返回非零。它不是新增的仓库发布门禁。脚本 SHA256：`83fa9c60011f91436b511c6275bb988a81665e42a87718a9acfcb98d363ea694`。

```powershell
& 'C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe' -I -B `
  'C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b3-js-export-95c62c1-run4/reproduce-export.py' `
  '95c62c1227bc3ae1a92344e6472f736068531cce' `
  ('b3-js-export-recheck-' + [guid]::NewGuid().ToString('N'))
```

输出为当前仓库 `.tmp/<新名称>/`，stdout 给出独立源码目录。确认 `evidence.json` 的两个平台 exitCode=0，并按记录的 SHA256 核对文件；每次选新目录，不覆盖旧证据。依赖缺失或版本不一致时停止并报告，不自动安装/升级。

本轮没有实际 App 源码缺陷或接口变更，因此不重复根单测、移动合同或 PG 套件；验证聚焦于四次真实 Metro 导出、来源和产物一致性。总控完成 D 第二轮或其他代码合并后，应把脚本参数替换为新的完整提交再导出，不能把本次 `95c62c1` 产物当成后续版本。

未验：Hermes bytecode、APK/IPA、签名/EAS、安装和设备运行、Native SDK/SafeArea/辅助功能设备矩阵、真实 AI/支付退款、商店/备案。当前主 App 设备/OS/Build ID 缺口没有因此消除。源码/JS 打包通过也不证明依赖准入或生产开放。
