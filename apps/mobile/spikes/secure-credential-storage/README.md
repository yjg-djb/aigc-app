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

主应用 `com.fcztcx.mobile` 与历史 Spike 均注册 `fcztcx://oauth/callback`。包名隔离不代表回调隔离；同机安装可能把主应用的登录结果交给 Spike。主应用复核设备应卸载两个旧 Spike 包（`com.fcztcx.spike.securecredentials` 和 `.release`），保留主应用，然后从主应用重新发起登录。Spike 证据请使用单独设备；预检脚本会在安装或启动前拒绝已装主应用或另一 Spike 的设备。详见 [2026-09-09 登录排查](../../../../docs/parallel/2026-09-09/B12-android-login-callback.md)。

1. 构建新的 Development Build；本次 Scheme 与身份配置变化不能复用旧二进制，也不能用 Expo Go 验收。
2. 在真实 iOS/Android 设备点击“浏览器登录并验号”，使用已有 Staging 测试账号交互登录。
3. 确认 `/api/account` 返回 HTTP 200 且具有 Request ID；界面不得出现原始 Token。
4. 杀进程重启后重新验证账号，再执行“刷新并验号”。当前 Realm 未启用 Refresh Token 轮换，本轮只记录实际行为，不伪称已覆盖轮换策略。
5. 执行“远端退出并清除”，分别记录浏览器会话退出、Refresh Token 撤销和本地凭据删除结果。
6. 分别验证 iOS Keychain 与 Android Keystore 的重装、设备锁、账号切换和无日志泄漏行为；证据完成后由仓库治理者明确审批 registry。

### Android 设备预检脚本

在本人接受 Android SDK License 并安装官方 Platform Tools、且手机已开启 USB 调试后，可从仓库根目录执行：

```powershell
powershell -ExecutionPolicy Bypass -File apps/mobile/spikes/secure-credential-storage/scripts/android-device-evidence.ps1 -Profile release-evidence -Install -Launch
```

脚本只接受 `development` 或 `release-evidence`，会校验当前 APK 的固定 SHA-256、要求恰好一台已授权设备、阻止与主应用或另一 Spike 共用 `fcztcx` Scheme，并核对已安装包版本。冲突检查只查询上述已知包名，不自动卸载任何应用。输出只包含设备型号、Android 版本、脱敏序列号指纹和安装/启动结果；不会采集 `logcat`、原始设备序列号、Token、截图或 App 私有存储。Development Profile 运行时仍需要设备可访问 Metro。未使用默认路径时可通过 `-AdbPath` 指定 `adb.exe`。

2026-08-25 已完成当前检查点对应的四个 EAS Build：Android Development `d6abbbdc-2f4d-4362-91a3-4201a2d7cc19`、Android `release-evidence` `1911c481-c830-4cc8-bba4-2fa567c3b99d`、iOS Development `ac853e1b-b964-4fb7-8233-3189d4d83e7e` 与 iOS `release-evidence` `c82ed387-692d-4a10-b5b3-230213a883cf`。两份 APK 与两份 IPA 均已下载并记录 SHA-256；Android/iOS 双 Profile 真机登录、安全存储、刷新、退出/撤销、重装、账号切换、设备解锁和备份边界证据均已完成。仓库治理者已在完整证据基础上把 registry 更新为 `approved`；隔离 Spike 自身的 `productionEligible` 仍保持 `false`。详见 `docs/mobile/evidence/M2-secure-credential-storage/report.md`。
