# IDO 4.2：第十八批——恢复全量 lint 与移动工具诊断

日期：2026-10-04。本批继续 B04，修复全量 lint 入口与 11 项现有错误，补上 22 份 TypeScript 声明的检查，并对齐 CI 的 Node 版本。使用本机已经缓存的正式工具重新运行 Expo Doctor，原 16/21 提升为 20/21，剩余兼容门禁如实保留。

消费者 APP 和管理 UI、图片资产、原生 SDK、依赖和锁文件均未改；没有安装工具、构建安装包、部署、执行真实交易或更改全局 PATH。

## 基线与源码

- 工作树：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；分支：`codex/mobile-ux-3-20260919`。
- 基线：`a881a45144e428aa4a25f7387c77b28e8e5a3bbf`。
- 检查点：`checkpoint/uiux-42-phase18-20261004`。
- 源码提交：`34bc795a3f8dc6176055a113a4f2dc9d0a7fd4b7`，6 个文件。
- 保留原有三个 `__pycache__` 目录，没有删除缓存或修改其权限来制造干净结果。

## 修复内容

1. 原 `eslint .` 在扫描 `.pytest_cache`、`.tmp` 时先后因本地权限错误退出，尚未到达业务诊断。现在仅将根临时证据目录与 Python 测试缓存设为全局忽略，阻止扫描这些非源码目录；Git 确认两类目录没有跟踪源码。基线采集使用临时 CLI ignore 参数，最终原入口无需额外参数即可运行。
2. TypeScript 范围由 `ts/tsx` 扩到 `ts/tsx/mts/cts`，server 范围同步扩展，保留服务端禁 `any`。原本漏扫的 22 份声明全部纳入；没有降低规则严重程度。非 server 原有 `no-explicit-any: off` 仍属于现行政策，本批未宣称全部声明都受该项强约束。
3. JS 解析设置为 ES2025，识别现有 Node 24 脚本的 JSON import attributes，未修改支付宝 spike 配置。登录主题静态脚本单独使用浏览器环境，Node block 明确排除该狭窄路径，避免两种 globals 合并；`document`、`process` 的错误使用仍被对应环境拒绝。登录页面源码未改。
4. 图标导出脚本移除未用解构绑定，使用真实 lucide 图标节点比较，SVG 路径输出与基线一致，没有生成或写入图标资产。HTTP 检查脚本显式消费请求块，正常与异常迭代行为保持一致。
5. `verify-api-extra.mjs` 是交付工具插入固定父 verifier 的片段，原 6 个 `no-undef` 来自其 5 个宿主词法绑定。只声明这 5 个确证的只读宿主名字并解释上下文，没有禁用 `no-undef`。使用摘要匹配的真实父源码拼装、移除该声明后 lint 仍为 0/0；故意拼错变量会被拒绝。未运行交付或生成安装包。
6. CI 原 Node 22 与仓库 `>=24.14 <25` 冲突，改为本机验证所用的 `24.19.0`，pnpm 仍固定 `11.9.0`。已解析 YAML 并对照 package 声明；没有触发 GitHub workflow，也不把本地结果标为 Linux CI 通过。

## 验证结果

| 检查 | 结果与边界 |
|---|---|
| 全量 lint | 基线 2,201 文件、11 errors / 105 warnings；最终 2,224 文件、0 errors / 105 warnings，退出 0。新增范围为 22 份声明和 1 份新测试，少检查的源码文件为 0。警告未隐藏，也未设为已解决。 |
| ESLint 配置回归 | 13 项通过：不安全声明、禁止注释逃逸、正常源码仍被扫描、缓存忽略、JSON attributes 解析、Node/浏览器 globals 双向隔离。只检查合成代码，不执行 App 配置或业务动作。 |
| 离线交付边界 | 12 项通过；另有图标路径、请求体正常/异常消费和实际 verifier 拼装等价检查。没有实际交付。 |
| TypeScript | 原 `tsc -b --pretty false` 通过，app/node/server 为 0 项诊断；均为 noEmit。 |
| 架构与移动规则 | 522 个服务端模块检查、移动 guardrails、staging binding 通过；既有 526/513 行职责提示保留。 |
| CI 配置 | YAML 解析、Node/pnpm 版本与项目声明核对通过；workflow 未执行。 |

相关单元测试共 **25 项通过**。旧 `test-edge-response.py` 在 setup 阶段因缺少历史封存的 `.tmp/login-theme-20260909/.../remote-edge.mjs` 失败，实际执行用例为 0；未生成替代工件或将它记为通过。此次仅改其 HTTP 配套脚本中的未用绑定，正常/异常消费语义已有离线等价检查；完整历史 HTTP 回环仍需原始输入。

结果及完整剩余警告见 [lint 对照](phase18-evidence/lint-results.json)、[基线错误](phase18-evidence/lint-errors-before.json)、[测试输出](phase18-evidence/quality-tests.txt)、[离线交付测试](phase18-evidence/workspace-delivery-tests.txt)、[脚本等价审查](phase18-evidence/script-contract-audit.json)、[历史输入缺失记录](phase18-evidence/edge-response-tests.txt)、[类型及门禁汇总](phase18-evidence/validation-results.json)。

## Doctor 与本机工具

旧日志中的 5 项失败实际分为 4 项 npm 不可用与 1 项版本兼容提示。当前默认 PATH 没有 npm，但本机已有正式缓存 npm `11.6.2` 与 Doctor `1.20.2`。本次只对诊断子进程前置既有 npm shim 路径，未下载、安装、伪造 npm 或修改系统环境。Doctor 使用开发配置、禁用 dotenv 和遥测；网络访问仅为公共配置 schema、版本与 React Native Directory 元数据。

**实际完整 Doctor：20/21，退出码 1。** 原 npm 版本与三项依赖树检查恢复通过，剩余一项是以下六个包的补丁版本偏离：

| 包 | 当前安装 | 本次在线 Doctor 期望 |
|---|---|---|
| expo | 57.0.10 | ~57.0.26 |
| expo-auth-session | 57.0.6 | ~57.0.13 |
| expo-dev-client | 57.0.10 | ~57.0.19 |
| expo-secure-store | 57.0.1 | ~57.0.4 |
| expo-web-browser | 57.0.2 | ~57.0.3 |
| react-native | 0.86.2 | 0.86.3 |

这是仍未通过的版本兼容检查，不等于六项已证实的设备运行故障。未采纳工具输出中的自动升级或排除建议，没有新增 `expo.install.exclude`。原生升级必须依 ADR、registry、spike 与每次安装包批准分步推进。

离线 Expo CLI 返回 `upToDate: true`，只表示与当前随包 `bundledNativeModules` 清单一致；其自身明确提示离线校验不可靠，不能覆盖在线 Doctor 的失败。Doctor 1.20.2 本身不支持以 `EXPO_OFFLINE` 保证断网，离线 CLI 和在线 Doctor 的证据分开保存。

本机默认 pnpm 是 `11.19.0`，不是项目要求的 `11.9.0`；已有正确版本的缓存可显式使用，不能把默认 PATH 当作版本匹配。此次源码检查直接调用已安装工具，没有通过包管理器安装依赖。工具真实路径、入口、受控子进程环境及退出码见 [Doctor 完整输出](phase18-evidence/doctor-online-check.json)、[离线检查](phase18-evidence/doctor-offline-check.json)、[安装清单](phase18-evidence/doctor-installed-inventory.json)、[源码摘要核对](phase18-evidence/doctor-source-hashes.json)。这些临时路径的可用性需在未来运行前重新确认。

## 下一批与回退

继续 B04 剩余 105 条警告的职责与行为审查，优先处理非可视 hooks/controller 中确有价值的问题；不为了清零警告盲目拆分组件、改 APP 布局或关闭规则。六包兼容门禁、真实设备与原生发布验收继续保留，**B04 和完整发布门禁尚未关闭**。F07/F04/F05/F03 等既有部署、真实样本与设备条件仍按主计划执行，不因工具检查改善而自动启用或发布。

源码回退使用审查后的 `git revert 34bc795a3f8dc6176055a113a4f2dc9d0a7fd4b7`。没有新增数据库结构、全局环境变更或线上状态需要回滚。证据文件摘要见 [SHA256 清单](phase18-evidence/SHA256SUMS.txt)。
