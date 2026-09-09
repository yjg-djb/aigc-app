# Android 登录进入旧 Spike · B12

2026-09-09，用户反馈从主应用打开浏览器、提交账号密码后进入 Spike，并再次要求登录；随后确认手机仍安装旧 Spike。

## 原因与处理

主应用包名为 `com.fcztcx.mobile`，历史 Spike 包名为 `com.fcztcx.spike.securecredentials` 或 `com.fcztcx.spike.securecredentials.release`。三者均注册 `fcztcx` scheme，授权回调均为 `fcztcx://oauth/callback`。Android 可以将该地址交给旧 Spike。Spike 与主应用的身份 Realm、PKCE 请求和安全凭据存储独立，无法代替主应用完成正在进行的登录。

代码依据：主应用 `apps/mobile/src/platform/auth/oidcContract.ts`、`apps/mobile/app.config.mjs`、`apps/mobile/eas.json`；Spike `apps/mobile/spikes/secure-credential-storage/app.config.mjs` 和 `src/platform/auth/authPolicy.ts`。主应用 v6 的已交付 APK 也已静态核对 scheme，见 [产物核验](B11-android-artifact-review.json)。

处理步骤：

1. 卸载名称带“Spike”的两个旧测试应用（如已安装），保留 `AI 个性化平台` 主应用及其数据。
2. 退出之前未完成的浏览器登录页，从主应用重新点击登录，重新建立登录请求；不要重试旧回调链接。
3. 在登录服务的账号密码页面完成登录，确认自动返回主应用、“我的”显示已登录账号。
4. 打开需登录的创作或账号页面，确认没有再次要求登录。若仍失败，记录停留页面和脱敏错误文字继续排查；不收集密码、Token 或带授权码的回调链接。

此处理不需要新 APK、不触发云构建。不能以本报告代替手机上的实际登录成功证据。

## 本次检查与预防

- 北京时间 2026-09-09 15:10，只读检查当前 candidate Realm 的 OIDC discovery：HTTP 200，issuer 与主应用绑定一致，支持授权码和 S256。
- 用临时 state 和 PKCE challenge 请求公开授权入口：HTTP 200，现有 client/回调可打开账号密码表单。未提交凭据、未兑换 Token、未打印或保存登录页面、Cookie 或带会话参数的 URL。
- staging 构建绑定检查和移动端架构门禁通过。上述检查只能确认配置和公开入口，不能证明用户账号验证及设备回跳成功。
- Spike 的设备预检原来只排除另一 Spike，现补充在安装/启动前排除已安装的主应用；精确匹配已知包名，不自动卸载应用。主应用交付说明也补充同机冲突处理步骤。
- 修改后的 PowerShell 脚本语法检查、5 项既有 Spike 身份契约测试及 `git diff --check` 通过；未连接设备执行安装脚本。
- 本次没有更改已经批准的应用回调、服务器白名单或历史证据。如果将来必须同机保留两类应用，应为它们配置不同的 scheme，并同步修改原生配置、认证服务精确回调白名单及退出回调，再重新构建和真机验证；只改 JS 中的回调路径不能解决旧 Spike 对整个 scheme 的注册。

## 账号密码方式

当前账号密码在系统浏览器的安全授权页面输入，随后主应用通过授权码与 PKCE 建立会话；主应用尚未实现原生账号密码表单。仓库中的移动端 client 配置 `directAccessGrantsEnabled: false`，不能将密码直接发给 Token 端点作为快捷登录。本次未通过开启密码直授绕过回调问题。

官方依据：[原生应用 OAuth 的浏览器登录及唯一 scheme 要求](https://www.rfc-editor.org/rfc/rfc8252.html#section-7.1)、[Keycloak 对 Direct Grant 的说明](https://www.keycloak.org/securing-apps/oidc-layers#_resource_owner_password_credentials_flow)。

## 真机状态

已确认用户仍安装旧 Spike，已给出卸载后从主应用重新登录的步骤。卸载后的登录结果等待用户复核；尚未标记为真机验收通过。
