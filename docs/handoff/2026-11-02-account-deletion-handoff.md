# 交接：账号注销（常规做法）与 review21 发布（2026-11-02，Claude → Codex）

## 当前线上状态
- 11-02 v3 注销引擎安装导致停服，已用安装前备份恢复，review20 后台运行、入口已开（记录见主仓库 ops/account-erasure-switch-20261102/observed-recovery-20261102.json）。
- Codex 的"逐行物理删除"注销引擎（c4cc1b176）**搁置不上线**：它改绑 45 个触发器、替换 8 个函数、新增 124 项授权，新旧后台都无法启动。
- 用户确认改为常规做法：docs/architecture/账号注销-常规做法方案.md（主仓库 96fe74f14）。

## 代码（worktree C:/Users/pp/Documents/Codex/ido-account-deletion，分支 claude/account-deletion-executor，基于线上源码 bbab3e4ee）
- a2a60ed99：公司素材/试穿照片清理不再无限重复（第二次确认文件缺失且间隔≥4 分钟 → cleanup_after=infinity）。
- c95e55633：注销执行器（冷静期满后执行）。见 server/storage/postgres/account-deletion-execution.ts、server/orchestration/account-deletion-worker.ts、Keycloak createKeycloakAccountRemoval、mobile-native-auth-runtime 接线、bootstrap reportDeletion、素材文件删除（creative-material prune）。
- 2797ff4b9：review21 镜像工具（ops/creation-review21-release-20261102，由 derivation/make_images.py 从 review20 工具精确替换生成）。
- 本地测试全部通过：执行器 215 表模拟库 5/5、素材 8/8、账号 52/52、应用内登录 11/11、单元 60/60、镜像工具 9/9、tsc。

## 未完成（按顺序）
1. **镜像内自检 verify-auth-hardening.mjs 需更新**：它断言启动后只有 1 次事务，现在注销执行器也启动 → 2 次。修改方法（加入 derivation/make_images.py 的 derive("verify-auth-hardening.mjs", AUTH_REPS, 0)）：
   - `const queries = [], events = [];` → 增加 `deletionEvents = []`
   - createMobileNativeAuthRuntime 参数增加 `reportDeletion: event => deletionEvents.push(event)`
   - `assert.equal(transactions, 1)` → 2，并断言 `snapshot().deletion.stopped===true`、`lastResult==='idle'`、`deletionEvents` 为空、有一次 `pg_try_advisory_xact_lock` 参数为 `account-deletion-executor-v1`。
   本地验证：scratchpad/app21 模拟 /app（git -c core.autocrlf=false archive 提取 server、node_modules 连接、ops/checkout-direct/verify-bootstrap.mjs 作为 verify-checkout-bootstrap.mjs），`node verify-review21-release-image.mjs <sourceSha256>` 必须输出 review21-api-source-verified。改完重跑 test_images（9 项）并提交。
2. 导出镜像包：`python ops/creation-review21-release-20261102/prepare-images.py <提交> deliverables/creation-review21-release-20261102-images-v1`，交用户上传执行；回执写 observed-image-receipt.json（不能用截图转录的摘要，见 memory transcribed-digests）。
3. review21 切换工具：参照主仓库 ops/creation-review20-release-20261030 的 switch/derive-runtime/run-template/prepare-switch/retention 推导（BEFORE=creation-review20-20261030-v1，PARENT=1f4234cd…，OLD_IMAGE=4cc7ca22…，PREVIOUS=creation-review20-switch-20261030-v1）。先给用户一条只读命令确认服务器现状（progress.json revision/phase、state.json、review20 定时器、v1–v3 遗留的 ido-account-erasure-retention 单元为禁用）。无表结构变化。
4. 上线后测试账号验收：申请注销 → 运维把该账号 scheduled_for 提前 → 执行 → 核对（Keycloak 用户已删、资料匿名、订单保留）。登录服务删除尚未在真实 Keycloak 上验证（需 accounts 客户端 manage-users 权限）。
5. 发布用户协议和 APP 隐私政策（写明注销规则：7 天冷静期、删除/匿名范围、依法保留的记录）。

## 规则提醒
不构建 APP 安装包；不改 APP 界面；每次服务器操作由用户执行；不提交或输出密钥；worktree 删除前先移除 node_modules 与 apps/mobile/node_modules 两个 junction。
