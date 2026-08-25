# M2 Secure Credential Storage 真机证据

- 能力：`secure-credential-storage`
- 当前状态：`code-ready / real-device-pending`
- 生产资格：`false`
- Issuer：`https://staging.fcztcx.com/auth/realms/ido-staging`
- Public Client：`ido-mobile`
- Redirect URI：`fcztcx://oauth/callback`
- API Audience：`ido-app-api`
- PKCE：`S256`

## 已完成的自动证据

- OIDC Discovery、Authorization、Token、Logout、Revoke、JWKS 均通过公网复验；JWKS 当前包含 2 把有效密钥。
- App API health/ready 为 HTTP 200，匿名 `/api/account` 为 HTTP 401。
- Spike 配置检查通过，4/4 身份合同测试通过，TypeScript strict 通过。
- 正式移动端 49/49 合同测试、TypeScript 和 `check:mobile-guardrails` 通过。
- Spike 仍为隔离工程，未修改正式移动端依赖，未生成或提交 `ios/`、`android/`，未取得 EAS 构建产物。

## 构建阻塞记录

- 2026-08-25 已完成 EAS 登录、项目、远程 Android 签名、压缩、上传和 fingerprint 计算。
- EAS 在创建构建前返回本月 Android 免费构建次数已用完；额度预计于 2026-09-01 重置，因此没有生成 Build ID 或安装包。
- 本次上传没有云端构建产物，不能作为 Development Build 或真机证据。仓库 `.pnpm-store` 临时缓存已原位恢复，没有删除或遗失数据。
- 额度重置或套餐升级后，只重提 Android `development` profile；在当前 96% 额度状态下不追加 iOS 或 Release Evidence 构建。

## 待补真机矩阵

| 平台/构建 | PKCE 与回跳 | 登录后 `/api/account` 200 | 杀进程恢复 | Refresh 后再次 200 | Logout | Revoke | 本地删除 | 重装/设备锁 | 结果 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| iOS Development Build | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | Pending |
| Android Development Build | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | Pending |
| Android Release Evidence APK | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | Pending |
| iOS Release Evidence | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | Pending |

## 验收规则

1. 只使用已有 Staging 测试账号交互登录；报告、截图、日志和仓库不得记录账号密码或 Token。
2. UI 只能显示“安全保存、HTTP 200、Request ID 已存在”等摘要，不显示 Access/Refresh/ID Token 原值。
3. 当前 Realm 未启用 Refresh Token 轮换；本轮记录实际刷新与撤销结果，不把“无轮换”误写为“轮换已通过”。
4. 退出需要分别记录浏览器会话、Refresh Token 撤销和 Keychain/Keystore 删除结果，部分成功不能写成全部成功。
5. iOS 与 Android 均取得真机证据后，才能申请把 registry 从 `spike-required` 调整为 `approved`；在此之前正式 App 不注册真实 Session Provider。

## 回滚

删除或停用隔离 Spike 的身份入口不会影响正式 App；正式 App 在安全凭据能力批准前继续以 `AUTHENTICATION_UNAVAILABLE` 明确失败，不降级到 Demo 登录。
