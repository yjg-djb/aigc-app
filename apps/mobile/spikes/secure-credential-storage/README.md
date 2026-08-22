# M2 Secure Credential Storage Spike

隔离验证 `expo-secure-store`、`expo-auth-session`、`expo-crypto` 与 `expo-web-browser` 的原生运行边界。

- 不属于生产 `apps/mobile`。
- 不使用 Expo Go。
- 不连接业务 API、真实 Keycloak 或生产账号。
- 不显示、记录或导出原始随机凭据夹具。
- 未生成并提交 `ios/` 或 `android/`；继续由 CNG 管理。

当前真实登录被 `docs/mobile/handoffs/API-P0-gap-2026-08-07.md` 的 C1 阻塞。移动 public client、Audience、回调与刷新/登出契约完成后，才能增加真实 OIDC 测试。
