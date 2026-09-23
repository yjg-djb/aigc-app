# App 登录浏览器跳转核查与优化

后续执行已纳入 [统一主线计划 M5 / G1–G5](mainline-followup-plan.md)。本轮源码核查确认它涉及账号兼容、身份扩展及候选装配，不能只改 URL 接通；未切换线上认证。

2026-09-23。用户要求优化 App 登录时跳转浏览器的问题。

## 根因及本次完成项

- 主入口 `SignInPanel` 调用 `MobileSessionProvider.signIn()`，最终由 `mobileOidcAdapter` 的 `AuthRequest.promptAsync()` 打开系统授权会话。这是当前实际身份认证路径，并非普通网页链接误跳。
- App 原本先收一次可选账号，再进入身份中心输入密码；本次去掉前置账号输入，只在真正认证的页面输入手机号/邮箱和密码，避免两个表单造成重复操作感。
- 主按钮仍必须由用户点击，不因页面打开、登录取消、操作结束自动打开浏览器。
- 有安全会话但暂未复核的状态仍走 App 内 `verify()`；取消切换账号之后仍可复核保留会话，不强制重开浏览器。
- `USER_CANCELLED` 改为中性“已取消登录，可重试或返回继续浏览”，不展示故障/技术诊断框。真正的网络、身份服务或账号验证错误保留原处理。
- 保留受保护目标，登录成功后由已有导航状态机返回；没有在回跳参数或页面本地伪造登录。

**以上是现有浏览器路径的交互优化，不是已完成无浏览器登录。当前手机旧包也不会自动获得源码改动。** 未新增 WebView、依赖、环境开关或原生配置，未改店铺/平台页面。

## 本次候选身份服务探测

固定 issuer（与当前 `apps/mobile/eas.json` 一致）：

`https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867`

- Discovery GET 200，未声明 `authorization_challenge_endpoint`。单独这一点不能证明私有挑战接口不存在。
- 固定 `/ido-native-public/challenge` GET 404；再以空表单、无凭据 POST 检查该路径，仍为 404，Content-Type 为 application/json。未提交账号、密码、动态码，不探测其他用户，不产生身份会话。
- 现有网关源码、身份扩展和连接面板原型在仓库中，但不能据此认定该服务已挂载或可以替换现网登录。

## 完全取消浏览器的剩余主线

产品目标仍为：App 内手机号/邮箱 + 密码 → 如需 MFA 则在 App 完成 → PKCE 授权码交换 → 安全存储 → 账号 API 复核 → 返回原功能。普通登录不应强迫用户输入 +86。短信未开通期间不能默认选中可发送验证码的路径。

实施复用 ADR-0004 和现有 prototype，不另造账号系统：

1. 固定身份扩展、网关镜像/源码摘要与运行参数；对当前 Keycloak 认证流、MFA、初次改密/required actions 做兼容预检。旧本地原型主要是手机号绑定，不能未经核验就宣称支持所有现有邮箱/手机号账号。
2. 在独立候选入口接入密码挑战网关和 PostgreSQL 限流，保留原用户 UUID、作品及订单归属。唯一手机号绑定、邮箱登录解析要用当前实际身份记录核实，不能伪造 verified 状态。
3. 明确安装路径、精确 edge 路由、网关服务端凭据注入、配套增量表/权限、恢复旧入口方案后部署；不得把 gateway client secret 放进 App，禁止密码直授、抓网页登录表单或管理员 impersonation。
4. 网关 HTTPS 协议、错误密码、限流/封禁、MFA、旧账号、撤销/刷新和并发挑战通过后，再把连接面板从 prototype 纳入受控候选入口。当前 registry 的 `first-party-phone-authentication` 为 `spike-required`；本次未将其改为 approved，未偷偷开启生产路径。
5. 针对新安装包获得明确构建指示后，验证 iOS/Android 的安全存储、切后台、取消、弱网、杀进程恢复、账号切换和退出。不能只凭单测宣布此项完成。

约束来源：根 `AGENTS.md` 原生准入/逐次构建规则、`docs/adr/ADR-0004-应用内账号密码登录变更提案.md`、`docs/architecture/移动端登录网关与会话接线-2026-09-10.md`。ADR 已授权本地开发，不必重复询问产品目标；本次没有新增部署或安装包操作。

## 验证、版本和回退

- 基线 `0a2b2e728`，标签 `checkpoint/app-login-flow-before-20260923`，开始时工作区干净。
- `sign-in-panel`、`navigation-session`、`connected-phone-sign-in`、`phone-sign-in-form` 四文件 **43 项通过**；React Native、身份操作及安全存储为测试边界，不是真机登录。
- 移动端 `tsc --noEmit`、架构守卫、变更文件 ESLint 通过。守卫保留原 OIDC adapter 518 行职责审查提示，未修改该适配器或压缩规避检查。
- 使用原有 tokens/滚动/键盘避让和 48–52 高度触控操作；未放大字体。此次没有新安装包，尚无本次设备视觉或系统浏览器回跳证据。
- 回退审阅本次登录 UI/文案/测试提交并 revert；不会影响线上账号与数据，也不恢复已撤销会话。
