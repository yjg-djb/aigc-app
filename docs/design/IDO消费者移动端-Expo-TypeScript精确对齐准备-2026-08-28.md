# IDO 消费者移动端：Expo / TypeScript 精确对齐准备

审计时间：2026-08-28 15:50（Asia/Shanghai）

分支：`codex/mobile-p0-p1-hardening-20260826`

基线提交：`703d4adfbc0637d999c97925199f78bea75dbda5`

性质：只读候选与供应链年龄审计；没有修改 package/lockfile、SDK registry、Expo 配置或原生工程，没有运行 EAS

## 1. 当前结论

当前 Expo Doctor 的 20/21 不是一个可以在 2026-08-31 固定日期直接消除的问题。约 2026-08-31 只处理已经满龄的 TypeScript 单变量；已安装的 Expo CLI 在本次审计中把完整兼容项展开为 6 个精确候选，其中 4 个 Expo 包发布于 2026-08-26 UTC，仓库 `minimumReleaseAge=10080` 会在北京时间 2026-09-03 凌晨之前拒绝它们。

当前候选集的最晚到龄时刻是：

> `expo@57.0.17`：2026-09-02 20:02:58.891 UTC，即北京时间 2026-09-03 04:02:58.891。

这个精确时刻只作为原始审计证据。为避免时钟与毫秒边界误差，完整 Expo 兼容集不得早于北京时间 **2026-09-03 04:03** 重新核对后再精确升级。执行前必须重新运行 Expo CLI 并重新读取 npm registry `publishedAt`；如果 Expo 又给出更晚补丁，完整对齐时间按新的最晚版本顺延。普通检查、测试和业务开发不会重置既有包龄；只有 Expo 必需兼容基线变成更新版本时，才按那个新版本的发布时间重新计算。

## 2. 精确候选和年龄证据

| 包 | 当前精确版本 | CLI 当前期望 | npm 发布时间 UTC | 满 10080 分钟 UTC | 北京时间结论 |
| --- | --- | --- | --- | --- | --- |
| `expo` | `57.0.10` | `57.0.17` | 2026-08-26 20:02:58.891 | 2026-09-02 20:02:58.891 | 2026-09-03 04:02:58.891 后 |
| `expo-auth-session` | `57.0.6` | `57.0.10` | 2026-08-26 20:01:19.157 | 2026-09-02 20:01:19.157 | 2026-09-03 04:01:19.157 后 |
| `expo-dev-client` | `57.0.10` | `57.0.16` | 2026-08-26 20:00:55.686 | 2026-09-02 20:00:55.686 | 2026-09-03 04:00:55.686 后 |
| `expo-secure-store` | `57.0.1` | `57.0.2` | 2026-08-26 19:59:00.097 | 2026-09-02 19:59:00.097 | 2026-09-03 03:59:00.097 后 |
| `react-native` | `0.86.2` | `0.86.3` | 2026-08-24 16:16:06.034 | 2026-08-31 16:16:06.034 | 2026-09-01 00:16:06.034 后 |
| `typescript` | `5.9.3` | `6.0.3` | 2026-04-16 23:38:27.905 | 2026-04-23 23:38:27.905 | 已满龄 |

Expo CLI 展示的是兼容范围（例如 `~57.0.17`）；仓库仍要求 `package.json` 使用最终选定的精确版本，并由独立 `apps/mobile/pnpm-lock.yaml` 固定完整解析图。上述发布时间来自 npm 官方 registry 的对应包 `time` 字段。

## 3. 固定边界

- 约 2026-08-31 只执行移动端 TypeScript 单变量对齐，不与 Expo/RN 或其他依赖混合。
- 完整 Expo 兼容集不得早于北京时间 2026-09-03 04:03 重新核对；执行前候选漂移则顺延。
- 普通检查、测试和业务功能开发不会重置包龄；只有 Expo 必需兼容基线变成更新版本时，才从新版本的 `publishedAt` 重新计算 10080 分钟。
- `expo`、`react-native`、`expo-auth-session`、`expo-dev-client` 与 `expo-secure-store` 都会影响 native runtime 或已批准身份能力。其版本变化必须触发 SDK registry 复评，不能只改 package/lockfile。
- native-like 依赖或配置变化需要新二进制，不能作为 JS-only OTA。只有用户明确授权后才运行 EAS。
- 不安装 Safe Area、React Navigation、Screens、支付、推送、媒体或其他相邻依赖；这些仍按各自 Spike 和 registry 流程推进。
- 不通过 `--force`、忽略 Doctor、修改 `minimumReleaseAge`、追 `latest`、宽版本范围或手改 lockfile 制造全绿。

## 4. 单变量执行顺序

### A. 执行前重新审计

1. 确认工作树干净、分支和基线提交正确。
2. 用当前已安装 Expo CLI 重新运行 `expo install --check`，记录当时的完整精确候选。
3. 从 npm registry 读取每个候选的原始 UTC `publishedAt`，确认当前时间已超过最晚值 10080 分钟。
4. 核对 package-level registry 的 `allowedSpec`、review trigger 和新二进制影响；native-like 候选未复评前停止。

### B. 非原生变量

1. 仅把移动端 TypeScript 从 `5.9.3` 精确改为当时 CLI 要求且已满龄的版本。
2. 只更新移动端 package 与独立 lockfile，不修改根仓库 TypeScript。
3. 运行移动端 config、合同、TypeScript，再运行根 TypeScript、ESLint、架构、runtime lock、mobile guardrails 和完整 Vitest。
4. 单独提交；失败时回退该变量，不与 Expo/RN 合并排障。

### C. native-like 变量组

1. 先完成候选版本的 registry 复评和所需隔离证据计划，不直接进入主 App。
2. 按 Expo SDK 的精确兼容集合更新 Expo、React Native 和受影响的已批准 Expo 模块；不把 Safe Area/导航候选夹带进来。
3. 更新 package-level `allowedSpec` 只能基于已完成的复评证据，且保持 feature 代码的平台适配器边界不变。
4. 重跑全部本地门禁、Expo Doctor 与 CNG 配置审计；不手改生成的 `android/ios`。
5. 记录“必须新二进制”，等待用户单独授权 EAS，再做 Android/iOS Development 与 Release-evidence 真机复验。

## 5. 退出条件

- 移动端 package 与独立 lockfile 使用精确、已满龄、Expo-compatible 的版本。
- SDK registry 与实际 native-like 版本一致，review trigger 和所需证据完整。
- Expo Doctor 21/21；移动端和全仓门禁保持通过。
- 没有新增未经批准依赖，没有忽略供应链或架构检查。
- 在新二进制和双平台真机证据完成前，只能称为“依赖代码对齐完成”，不能称为主 App 可发布。

## 6. 2026-08-31 TypeScript 单变量执行记录

- 执行起始检查点：`179b78cbf2a0da1597056b3ad1d1f64ce026b5a6`；Codex 隔离 worktree 为 detached HEAD，固定分支引用仍保持在规定起点 `f2d139f9b1025b45a65155de16e1e4520dcefc0f`，执行前工作区干净。
- npm 官方 registry 执行时复核：`typescript@6.0.3` 发布于 `2026-04-16T23:38:27.905Z`，满龄时刻为 `2026-04-23T23:38:27.905Z`；北京时间 2026-08-31 执行时约满龄 195399 分钟，超过 `minimumReleaseAge=10080`。
- 只把主 App 的移动端 TypeScript 从精确 `5.9.3` 对齐到精确 `6.0.3`，使用仓库指定 `pnpm@11.9.0` 更新 `apps/mobile/package.json` 与独立 `apps/mobile/pnpm-lock.yaml`。锁文件版本集合只移除 `5.9.3`、新增 `6.0.3`；Expo、React Native、React 与已批准身份模块版本未变化。
- TypeScript 6 预检发现既有 `baseUrl` 已弃用并触发 TS5101。移动端源码没有 `@/*` 导入，因此删除无效的 `baseUrl` 与 `paths`，没有用 `ignoreDeprecations`、`--force` 或关闭类型检查掩盖问题。
- 增加移动合同，固定 `typescript@6.0.3`、`pnpm@11.9.0`、独立 lockfile 和无弃用屏蔽边界。移动端与根仓库实际编译器均为 6.0.3；离线 `--frozen-lockfile` 复验通过。
- 本次没有运行 Expo CLI，因为用户固定要求完整 Expo 候选不得早于北京时间 2026-09-03 04:03 重新核对。没有修改 Expo/RN/native-like 版本、Expo/native 配置或 SDK registry，没有运行 EAS，也没有部署 staging/production。
- 本次 TypeScript 工具链变化不需要新二进制；它也不构成 Expo Doctor 21/21 或主 App 发布证据。完整 native-like 对齐仍按新的执行时 CLI 候选和 npm `publishedAt + 10080 分钟` 重新判断，候选漂移则顺延。

## 7. 2026-09-03 04:03 执行时复核记录

- 复核起始检查点：`0d15e92f4a01b5b7b5534cb13f39504132b3359f`。Codex 隔离 worktree 为 detached HEAD，固定分支引用仍为 `f2d139f9b1025b45a65155de16e1e4520dcefc0f`，执行前工作区干净。
- 北京时间 `2026-09-03 04:03:07` 已超过原始门槛后，使用仓库现有 Expo CLI 执行只读 `expo install --check`。第一次调用因未注入 `MOBILE_ENV` 等 app config 必需环境而按设计失败，没有访问依赖写入路径；随后使用 `scripts/check-config.mjs` 固定的非秘密 development 标识重跑成功取得候选。全程未使用 `--fix`、未运行 EAS。
- 执行时 CLI 候选已漂移为：`expo@57.0.19`、`expo-auth-session@57.0.11`、`expo-dev-client@57.0.18`、`expo-secure-store@57.0.3`、`react-native@0.86.3`。TypeScript 不再被报告，`expo-web-browser@57.0.2` 也没有被要求变化；这不是追 `latest`，只记录 CLI 给出的精确兼容集合。
- npm 官方 registry 的精确时间与七天门槛如下：

| 包 | 执行时精确候选 | `publishedAt` UTC | `publishedAt + 10080 分钟` 北京时间 |
| --- | --- | --- | --- |
| `expo` | `57.0.19` | `2026-09-01T08:19:14.000Z` | `2026-09-08 16:19:14.000 +08:00` |
| `expo-auth-session` | `57.0.11` | `2026-09-01T08:17:34.000Z` | `2026-09-08 16:17:34.000 +08:00` |
| `expo-dev-client` | `57.0.18` | `2026-09-01T10:08:27.000Z` | `2026-09-08 18:08:27.000 +08:00` |
| `expo-secure-store` | `57.0.3` | `2026-09-01T08:21:09.000Z` | `2026-09-08 16:21:09.000 +08:00` |
| `react-native` | `0.86.3` | `2026-08-24T08:16:06.000Z` | `2026-08-31 16:16:06.000 +08:00` |

- 完整兼容组的新最晚满龄项是 `expo-dev-client@57.0.18`。为避开秒级时钟边界，下一次 CLI/registry 复核不得早于北京时间 **2026-09-08 18:09**；如果届时候选再次漂移，继续按新候选顺延。
- `expo`、React Native、Auth Session、Dev Client 与 Secure Store 均是 native-like 变量；其中三个 Expo 模块的 registry `allowedSpec` 仍指向已验收旧二进制版本。当前复核只证明“需要重新评审”，不授权修改 package/lockfile、SDK registry 或 native 配置，也不构成 Expo Doctor 21/21、新二进制或真机通过证据。
- 复核命令结束时 Git 工作区仍干净；本节随后只记录文档证据。package、独立 lockfile、app config、架构 policy 与 SDK registry 均无变化；没有运行 EAS，也没有部署 staging/production。普通业务开发可继续，且不会重置上述候选的包龄。
