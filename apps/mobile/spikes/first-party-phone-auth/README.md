# 第一方手机号登录验证模块

状态：spike-required。没有接入正式 SignInPanel，也没有真实身份服务。

包含分步挑战解析与状态机、固定 HTTPS Issuer 的网络传输、手机号双方式表单和 typed 表单适配接口。继续使用正式设计 tokens。表单由宿主提供 Safe Area、KeyboardAvoidingView 和滚动容器；尚无真机视觉、字体缩放与键盘验收。

密码和验证码不写存储；提交、切换方式和进入后台清除表单中的敏感输入。表单取消信号必须由真实 session adapter 在写入 Token 和发布账号前检查，不能仅靠 UI 忽略返回。JS 字符串无法保证物理内存擦除。

`PhoneSignInAdapter.submit` 完成的含义是：身份服务验证所有适用步骤，真实 Token 交换和安全存储成功，再由 `/api/account` 验证账号。不可注入“直接 resolve”适配器作为候选或生产实现。测试中仅使用合成适配器。

HTTP transport 只处理挑战，不持久化 Token；固定路径必须在身份服务扩展验收后批准。网关须配套响应大小限制，原生 fetch 的 `text()` 无法在分配内存前强制限制大小。

详细方案：`docs/architecture/移动端第一方认证接入方案.md`。

验证：

```powershell
node node_modules/typescript/lib/tsc.js --noEmit -p apps/mobile/spikes/first-party-phone-auth/tsconfig.json
node --test apps/mobile/scripts/first-party-challenge.test.mjs apps/mobile/scripts/first-party-transport.test.mjs
node node_modules/vitest/vitest.mjs run --config apps/mobile/tests/navigation-lifecycle.config.ts apps/mobile/tests/phone-sign-in-form.test.tsx
```
# Connected development entry

`src/ConnectedPhoneSignInPanel.tsx` connects the prepared form and optional TOTP step to the existing `MobileSessionProvider.signInWithNativeChallenge`. Mount it under that provider and the existing Safe Area using the current reviewed issuer/client and its `/ido-native-public/challenge` endpoint. It reuses the installed AuthSession SDK for PKCE/code exchange and the existing secure credential/session owner. No default App route or candidate configuration enables it. SMS stays unavailable.

Local tests cover this connection, account-verification waiting, native session refresh/revocation and a real Keycloak gateway exchange. These do not replace real-device storage, backgrounding/process restoration or candidate HTTPS evidence. Detailed status: `docs/architecture/移动端登录网关与会话接线-2026-09-10.md`.
