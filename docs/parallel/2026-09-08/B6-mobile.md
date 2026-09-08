# B6：独立候选地址修正与新构建输入封存

日期：2026-09-08。分支 `codex/parallel-b6-candidate-20260908`；起点 `a91f09ee4e013c158816f6fb9b0f1b33c1bc3e0d`。

两个 EAS profile 已精确绑定独立候选 API/issuer，并封存、验证新的 308 文件输入。候选仍是 **prepared-not-deployed / remoteVerified=false**；没有部署、上传、云构建、签名或真机验收。本轮没有安装/升级依赖、查询账户或读取私密签名材料，没有修改既有 Android 签名保护。

## 代码来源与修改

- `cdbab4f6ab9dd191099c2829ffae9593af1303c0`：两个 profile 的地址、对应旧断言、绑定门禁及 10 项契约。
- `c001db231d7b2406f6b9094ccf3b7a34a1df2fa0`：总控复审后的最小测试修正，将 Node 专属测试完整路径加入普通 Vitest exclude，并使用实际允许的 `/api/health`。
- 最终代码来源是 c001db2。ZIP 已在 cdbab4f 提交后生成；后一个提交仅改根测试/Vitest 配置。逐原始 Git blob 比较证明最终 c001db2 的全部 308 构建输入与封存 ZIP 字节、模式一致，因此没有重打同输入 ZIP。清单同时记录 sourceCommit 与 sealedZipSourceCommit，不能把两者混写。

已完整重读 AGENTS.md、ADR-0003、移动端 AI 强制规约、architecture policy 和 SDK registry。50 项冻结 WIP 的状态/内容保持不变；提交仅含本轮局部代码、报告与清单。

## 候选绑定与兼容链路

绑定源：根 `config/mobile-staging-candidate.json`，executionId `34bcd68236c945dcaa6c181b1d505867`。

| 项目 | development / internal-release |
| --- | --- |
| API | `https://staging.fcztcx.com/mobile-candidate/app-api` |
| Issuer | `https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867` |
| Public client | `ido-mobile`，沿用 oidcContract 常量，无需新增 env 字段 |
| Callback | `fcztcx://oauth/callback`；PKCE S256、audience `ido-app-api` |
| Android/iOS identifier | `com.fcztcx.mobile` |
| EAS project | `e7b675bc-a14b-4ff1-9f91-4cfaf08562d3` |
| Runtime contract/schema | `2026-09-05-b80` / 已显式支持的 `0102_ai_private_storage_identity_candidate` |

app.config.mjs 仍负责 staging/身份/scheme/插件配置，不引入根候选 JSON 或服务端实例信息到 App。API/issuer 通过 eas.json 的 EXPO_PUBLIC env 交给既有 mobileRuntime/oidcContract；解析器保留完整路径前缀，discovery URL 追加 `/.well-known/openid-configuration`。真实 createMobileApiClient 的注入传输契约验证请求为 `${apiBaseUrl}/api/health`，不会丢掉 mobile-candidate 命名空间。该测试不访问远端，也不证明远端 readiness。

新增根脚本 `scripts/check-mobile-staging-build-binding.mjs` 比较实际绑定文件、两个 profile、客户端解析器与已评审 runtime schema；接入 `check:mobile-guardrails`。候选 execution 变化但 issuer 未更新、任一 profile 回退旧 API/realm、callback scheme 漂移、public client 或 schema 不兼容都会失败。根 `test:candidate-tooling` 执行新增 Node 测试；Vitest 只精确排除 `tests/unit/mobile-staging-build-binding.test.mjs`，没有新增 broad exclude 或更改 passWithNoTests。

根绑定/门禁/测试文件不属于移动端上传清单，App 源码没有新增指向这些根文件的 import。现有锁文件、app config、依赖版本、包名、scheme 与 OIDC client ID 均未改变。

## 构建输入的精确变化

与旧 `0d04c417a0b501e4320764d16a5e4045d14fd65f` ZIP 相比，308 个文件中仅 3 个改变，无新增或删除，源字节总量从 8,585,860 增至 8,586,153（+293）。完整旧/新 hash 已放在清单 `sourceChangesFrom0d04c41`。

| 文件 | 旧字节 | 新字节 | 差值 |
| --- | ---: | ---: | ---: |
| eas.json | 1,332 | 1,470 | +138 |
| scripts/check-config.mjs | 4,069 | 4,207 | +138 |
| scripts/mobile-contracts.test.mjs | 262,723 | 262,740 | +17 |

这是实质公开运行配置变化，不能用旧 0d04 CNG/JS 导出结果冒充新候选配置已验证。

## 本轮验证

| 检查 | 结果与边界 |
| --- | --- |
| 移动端 architecture guardrails + 新候选 binding gate | 通过，使用已安装依赖直接执行对应 Node 命令 |
| Mobile TypeScript --noEmit | 退出 0 |
| 新候选契约 | 10/10；包括两 profile 的真实 API client 路径拼接与独立漂移拒绝 |
| 普通 Vitest 实际收集该精确 Node 文件 | `vitest list ... --project ordinary --json` 返回 `[]`，退出 0；Node 测试仍实际通过 |
| 新检查脚本/测试 ESLint | 退出 0 |
| apps/mobile/scripts/check-config.mjs | 通过 |
| 移动端合同 | 892/892，0 failed、0 skipped；最终使用封存 Git 原字节快照 |
| 新输入的实际 Expo config/prebuild plugin 解析 | 两 profile 均退出 0，9 项直接依赖版本匹配；identity、插件、Hermes、New Architecture、updates 检查通过 |
| 新输入 Android CNG | 两个全新目录各执行 `prebuild --no-install --no-clean --platform android --template file:<现有本地模板> --skip-dependency-update expo,react,react-native`，均退出 0；各 36 文件，两个 profile 文件 hash 相同 |
| CNG 后源输入保护 | 每个目录原始 308 文件保持封存字节，未手改生成工程 |
| 固定 EAS CLI 离线 archive-stage 浅拷贝 | 实际复制集合/字节严格等于封存 308 文件，不包括唯一 node_modules junction |

合同测试支持文件从 a91f09e 的 22 个既有 Git blob 构造，没有拿服务端冻结 WIP 当测试来源；未运行无关全部 PG。第一次隔离测试因未接入已有 Expo 依赖缺 1 项，接入固定 junction 后通过；随后发现 3 个修改文件的 Windows 换行与 Git blob 不同，改用 ZIP 原字节后再次取得 892/892，并独立比较全部 308 文件与最终提交一致。

新 CNG 仅证明当前公开 env 下原生生成可完成。API/issuer 并不会因 Android 生成文件相同就变成旧配置；本轮没有重新导出 Metro JS 包，没有 APK/AAB/IPA 或远端网络验收。Windows 的 iOS CNG 限制不变。developmentClient=false 仍不能证明开发原生模块完全被排除；B5 中对 release 桩和 Android freeze flag 的修正继续有效。

## 交付给总控上传前校验入口

最终 manifest 绝对路径：

```text
C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/docs/parallel/2026-09-08/B6-mobile-upload-manifest.json
```

该文件 SHA-256（文件原字节，UTF-8 LF）：

```text
e041512ccc6c0bfae0444c13faea6def2578349ec49a45358fbe390c0a6179f7
```

sourceDirectory：`C:/Users/pp/AppData/Local/Temp/ido-b6-source-cdbab4f`。

唯一允许的额外项是该目录根 `node_modules` **junction**，其已验证真实精确目标为 `C:/Users/pp/.codex/worktrees/a31e/app-ui-opt/apps/mobile/node_modules`。保留它用于固定依赖的实际 Expo 配置解析及后续受控构建准备；不得把“任意 node_modules”或其他链接当作允许项。没有其他额外文件、符号链接或 CNG android/ios 目录。实际 EAS 浅拷贝输出 `C:/Users/pp/AppData/Local/Temp/ido-b6-eas-archive-cdbab4f` 只有 308 清单文件，无 junction。

清单沿用 B4 schemaVersion/scope/sourceCommit/sealedZipSha256/fileCount/totalBytes/fileListSha256/files 等字段，并显式添加 sealedZipSourceCommit、候选 prepared-not-deployed 状态及唯一 junction 目标。规范化文件列表摘要为 `931d0d65af5f463d4076ce4acc0cfaca70f5a4cb11063d601a8bcd30be6ff594`，编码规则见清单。

新 ZIP：`C:/Users/pp/.codex/worktrees/09f8/app-ui-opt/.tmp/b6-mobile/main-app-cdbab4f.zip`，6,950,208 字节，SHA-256 `d118f210bae6270078a64760fbd86687e5baf400d4a4f81c7ea567efcf766e65`。旧 0d04 ZIP 及其 `befe988...` 摘要保持原样。

EAS 检查直接调用已审阅固定 CLI 21.5.0 的 NoVcsClient.makeShallowCopyAsync，绝对 EAS_PROJECT_ROOT 指向新 sourceDirectory，不进入顶层登录/凭据/build 上下文；不自写替代忽略算法。现有 `.easignore` 对敏感文件名的不足由总控的**完整集合与字节**入口拒绝处理，本轮不扩展额外文件允许范围。清单、报告、根候选绑定、签名保护、WIP 和 spike 均不在上传根目录。

本地复核证据在 `.tmp/b6-mobile/`：sealed-inputs.json、profile-check.json、native-check.json、两 profile prebuild 日志、archive-method.json、final-verification.json（含新原生 hash）、contracts-final-git-bytes.log。总控继续通过共享仓库/本任务结果读取，无跨任务发送重试。
