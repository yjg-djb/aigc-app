# B19：登录入口、Logo 与认证阻塞核对

## 已实现的源码修改

- 删除 `App.tsx` 的登录页 autoStart 参数及 `SignInPanel` 中自动登录的 effect。进入受保护功能先停留在应用登录页；打开浏览器、重新验证和换号都必须由用户点击。
- 保留真实 PKCE 登录及服务端账号复核；取消后留在页面，不自动重复调起。
- Logo 继续使用现有品牌素材，通过与页面底色一致的边缘过渡消除原裁切区域的矩形分界，没有重新生成 Logo 或修改品牌图形。
- 移除未开放验证码方式与无实际表单的双标签布局，统一登录标题、操作和错误恢复文案；保留浏览器提示，避免误称已实现原生密码认证。
- 未验证的留存会话使用单独文案，不再暗示必须重新输入密码。
- 一并保留上一轮用户要求的空心圆角长方形消息图标。

## 当前认证事实

- `mobileOidcAdapter.performSignIn` 通过 `AuthRequest.promptAsync` 使用系统浏览器。
- `scripts/mobile-candidate-package.ts` 和 `ops/mobile-candidate/linux-runtime-template.json` 中 `ido-mobile` 的密码直授被明确关闭。
- 当前没有应用内账号密码验证接口。这个目标仍未实现，不能把本轮入口和 UI 修改当作完成。
- 2026-09-10 本轮只读运行 `node apps/mobile/scripts/verify-oidc-staging.mjs` 通过：候选 Discovery、Issuer、PKCE S256、公开 JWKS（2 个 key）及授权入口通过检查。未提供账号密码、未验证某个真实用户的登录，不能据此推断截图当时的失败原因已消失。
- 认证方式与现行规约第 10.4 条冲突，已在 `docs/adr/ADR-0004-应用内账号密码登录变更提案.md` 列出待确认的范围；未修改规约、准入注册或线上身份服务。

## 验证

- 移动端 TypeScript、架构规约和候选 binding 离线检查通过。
- `sign-in-panel`、`login-navigation`、`navigation-session` 三个测试文件，27 项通过：明确点击才调用认证、启动或会话状态变化不自动跳转、取消/失败不循环、恢复目标绑定真实账号。
- 8 个本地 DOM 预览场景通过：375/390/430 竖屏、844 横屏、200% 字体、错误、离线、已有会话、启动与登录中状态。测试适配器使用合成状态，没有提交真实凭据；不属于原生真机验收。
- 本地截图和记录：`.tmp/b19-login/shots/`、`.tmp/b19-login/result.json`、`.tmp/b19-login/tests.log`。

本轮没有 EAS 上传、APK 构建、版本更新、服务部署或真实账号密码操作。
