# B20：应用内手机号认证基础开发与未完成项

工作树：`C:/Users/pp/.codex/worktrees/627b/app-ui-opt`。
分支：`codex/in-app-password-login-20260910`，直接基于 `d4c653e9`。
初始旧 Web 分支合并发生冲突后已完整撤销，未保留冲突或无关旧版改动。

用户补充目标：手机号验证码或手机号密码；登录后保留安全会话。暂无短信服务，先开发及准备接入方案。仍禁止部署、构建、EAS 上传和付费。

## 本地开发

- 更新 ADR-0004 和第 10.4 条，记录已授权开发范围，避免反复确认；新 capability 仍为 `spike-required`。
- 第一方挑战解析/状态机：严格区分授权码、TOTP、拒绝、过期、限流、必须额外交互；无自动浏览器跳转；取消和迟到结果隔离。
- 短信挑战核心服务：安全随机码、HMAC 摘要、PKCE 绑定、过期/消费存储端口、供应商失败脱敏。尚无真实 provider、生产 store、HTTP route。
- 详细接入方案记录 Keycloak 扩展、既有账号手机号绑定、MFA、会话期限、短信供应商、回滚与候选验收边界。
- 没有修改 SignInPanel、App.tsx、商品、创作、全局 tokens 或 AI 业务。没有将未连接的基础模块接到生产登录路径。

## 验证证据

`node --test tests/unit/mobile-sms-challenge.test.mjs apps/mobile/scripts/first-party-challenge.test.mjs apps/mobile/scripts/credential-operation-coordinator.test.mjs apps/mobile/scripts/mobile-session-lifecycle.test.mjs`：41/41 通过，全部本地合成测试。

新增两个 TypeScript 模块通过 TypeScript 6.0.3 的 strict / noUncheckedIndexedAccess / noEmit 定向检查（只读复用主工作树已安装编译器）。这不是移动端全项目 typecheck。

`node scripts/check-mobile-staging-build-binding.mjs`：通过，离线绑定一致，非部署证据。

`pnpm check:mobile-guardrails`：没有通过。本机 pnpm 11.19.0 与仓库要求 11.9.0 不匹配，本 worktree 未安装依赖。直接执行时缺 TypeScript；只读提供 TypeScript 后仍缺 Expo tsconfig 无法完成边界解析。未修改锁文件、禁用检查或伪造 Expo 配置。

候选公开 Discovery 只读检查：Issuer 匹配、PKCE S256=true、未声明 authorization_challenge_endpoint。未读取管理端或真实用户密码。

## 明确未完成

实际应用内手机号密码认证、真实短信发送/登录、手机号绑定迁移、Keycloak 扩展及生产原子 store、长期会话参数启用、移动端双方式表单接线和真机验证均未完成。现有用户点击登录仍走显式浏览器 PKCE。

当前候选模板会话空闲 300 秒、最长 600 秒；拟议 30 天/90 天属于未部署方案，不能宣称已修复反复登录。

后续应从 `docs/architecture/移动端第一方认证接入方案.md` 的实施清单继续。无需再次确认用户是否要应用内登录；身份服务实际扩展、短信开通与设备构建授权是独立外部事项。没有发起部署批准，因为还没有可验证的完整身份服务制品。
