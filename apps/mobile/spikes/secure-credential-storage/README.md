# M2 Secure Credential Storage Spike

隔离验证 `expo-secure-store`、`expo-auth-session`、`expo-crypto` 与 `expo-web-browser` 的原生运行边界，并连接已验收的 Staging Keycloak 与只读账号接口。

- 不属于生产 `apps/mobile`。
- 不使用 Expo Go。
- 只连接 `https://staging.fcztcx.com/auth/realms/ido-staging` 与 `https://staging.fcztcx.com/app-api/api/account`；不连接生产身份或生产账号。
- 使用 public client `ido-mobile`、精确回调 `fcztcx://oauth/callback` 与 PKCE S256；不包含 Client Secret。
- 不显示、记录或导出原始随机凭据夹具、Access Token、Refresh Token 或 ID Token。
- 未生成并提交 `ios/` 或 `android/`；继续由 CNG 管理。
- `productionEligible` 继续保持 `false`，真实用户 AI 流量继续关闭。

## 真机证据步骤

1. 构建新的 Development Build；本次 Scheme 与身份配置变化不能复用旧二进制，也不能用 Expo Go 验收。
2. 在真实 iOS/Android 设备点击“浏览器登录并验号”，使用已有 Staging 测试账号交互登录。
3. 确认 `/api/account` 返回 HTTP 200 且具有 Request ID；界面不得出现原始 Token。
4. 杀进程重启后重新验证账号，再执行“刷新并验号”。当前 Realm 未启用 Refresh Token 轮换，本轮只记录实际行为，不伪称已覆盖轮换策略。
5. 执行“远端退出并清除”，分别记录浏览器会话退出、Refresh Token 撤销和本地凭据删除结果。
6. 分别验证 iOS Keychain 与 Android Keystore 的重装、设备锁、账号切换和无日志泄漏行为，补齐 `docs/mobile/evidence/M2-secure-credential-storage/report.md` 后再申请 registry 审批。

本任务只准备了可测试代码和构建配置，尚未运行 EAS，也尚未取得 Release 真机证据。
