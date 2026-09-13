# 手机号注册开发与接入准备

用户确认：短信尚未开通，本轮只开发与准备。只允许 APP 用户、店铺管理自助注册；平台不开放注册页面或接口，继续内部授权。当前代码没有启用线上短信或创建真实账号。

## 已实现的行为

- APP 登录页增加「没有账号？手机号注册」；Web APP 用户入口改为手机号注册，移除旧通用 Keycloak 注册跳转。
- 店铺入口增加 `/manage/store/register`。独立手机号、验证码、密码、确认密码及协议同意。即使管理登录配置缺失，也可看到注册入口和真实的不可用提示。
- 平台没有注册链接。访问 `/manage/platform/register` 只显示内部授权说明。所有 `/api/auth/registration/platform/*` 均不注册路由。
- 注册完成不发登录令牌、不设置本地登录状态、不创建管理权限。消费者随后正常登录；店铺账号必须经过平台入驻审核及明确店铺绑定。已有 APP 账号不会被转换成店铺账号，同一手机号允许在两个独立 realm 分别注册。
- 公共接口只接收 `consumer`、`store`，不接受角色、店铺 ID、平台域等额外字段。验证码随机 6 位、5 分钟有效、60 秒重发间隔、5 次错误用尽即失效。
- PostgreSQL 原子限流覆盖两个域合计：手机号每分钟 1 次、每小时 5 次、每天 10 次；可信网络来源每小时 30 次；全局每小时 500 次。发送失败不退配额，超时不自动补发。
- 验证码和请求指纹使用服务端 HMAC；不落库明文验证码、密码、访问令牌。数据库保存验证手机号、同意协议版本/时间和注册状态，因此按账号数据实施访问控制与保留策略。
- 同域手机号唯一约束、请求租约与恢复状态处理重复提交以及身份创建成功但响应丢失。恢复仅允许相同验证码、密码、手机号、协议版本，最长首次挑战后 30 分钟；表单的常规验证码提交窗口仍为 5 分钟。超过窗口的未决记录需要内部核对，禁止盲目重新建号。
- Web 公共注册请求不携带浏览器 Cookie、Authorization 或管理 scope；APP 使用现有 typed API 和 `auth:none`/`replayPolicy:never`。离开页面/APP 进入后台会清除密码和验证码并忽略迟到响应。

## 接口

下列路径中的 `{domain}` 只允许 `consumer` 或 `store`：

| 方法 | 路径 | 内容 |
| --- | --- | --- |
| GET | `/api/auth/registration/{domain}/availability` | 是否可用、当前协议版本和地址；当前默认 `available:false, policy:null` |
| POST | `/api/auth/registration/{domain}/sms` | `{phone}`；返回 challengeId、有效期、重发等待时间 |
| POST | `/api/auth/registration/{domain}/complete` | `{phone,challengeId,code,password,policyVersion}`；返回 registered、domain、next |

手机号支持中国大陆 11 位或 `+86`，保存为 E.164。密码 12–128 位，至少包含字母和数字。协议地址必须 HTTPS，客户端同意项不预选。接口请求体上限 8 KB，读取时限 5 秒；服务未启用时写接口直接 503。不要把假的验证码、测试短信适配器或身份模拟器接入产品运行时。

## 接入文件与待上线步骤

1. 开通阿里云短信并取得审核通过的验证码签名与模板，模板仅含 `code`、文案明确 5 分钟有效。按 `ops/management/phone-registration.config.example.json` 准备公开配置和服务器密钥引用。密钥只由部署密钥库注入，不能写入示例文件、APP、浏览器或聊天。
2. 准备真实可访问的用户协议/隐私政策 HTTPS 地址及版本。没有真实协议时不开放同意及发送按钮。
3. 身份服务配置两套独立 provisioning client（client credentials，仅各自 realm 的必要用户查询/创建权限）；不能给主 realm 或平台 realm 管理权限。店铺 realm 固定 `ido-store`，消费者使用现有独立 realm。通用 `registrationAllowed` 保持 false，避免绕过短信流程。
4. Keycloak User Profile 中 `phone_number`、`phone_number_verified`、`ido_registration_id` 仅服务端管理员可写；不能通过用户资料、注册表单或普通 account API 修改验证标志。手机号必须不可由终端用户直接改写。检查必填 email/name 不阻挡纯手机号注册，并检查密码策略与 12–128 位规则一致。
5. 清查已有 verified phone：按 realm 归一化、查重、将已有账号映射纳入 phone binding 迁移；不能自动合并消费者和店铺账号或覆盖已有密码。新手机号以规范 E.164 作 username，Keycloak realm 内唯一用户名与注册库域/手机号唯一约束共同防重。与其他建号通道并存时，也必须复用同一绑定约束，不能旁路写已验证手机号。
6. 检查 realm 的默认组/默认角色没有店铺或平台权限；保留店铺双重验证（新建店铺 identity 要求 `CONFIGURE_TOTP`）。用户注册不能创建 `management_accounts`、店铺绑定或平台角色。店铺入驻审核后由现有平台管理账号流程显式绑定 subject；注册完成提示尚未开通，不能直接放行控制台。
7. `ops/management/phone-registration.sql` 是独立、未应用的迁移准备稿。本轮只在随机命名的本地测试数据库执行；上线时纳入当前正式 schema ledger 的下一次受审迁移，不能手工修改线上 0123 记录。运行账号仅授予该 schema 必要权限。定时清理超过 24 小时的 quota，及无 binding 的过期 pending/cancelled 请求；保留未决记录用于人工核对，不清理身份绑定来允许重复注册。
8. `server/phone-registration-runtime.ts` 已组合真实 PostgreSQL store、阿里云 SMS、Keycloak registrar 与 HTTP 路由。完成上述验收后，由部署入口显式调用该工厂并替换 bootstrap 的 `service:null` 路由；目前没有一个环境变量能偷偷打开它。工厂检查表结构存在，配置或存储缺失会拒绝启动。
9. `networkIdentity` 必须取已验证代理提供的真实来源或 socket 地址；不要直接信任客户端 X-Forwarded-For，也不要让所有用户共享一个未识别的代理地址。Web Origin 精确白名单；代理日志不得记录注册请求体、验证码、密码、凭证。Keycloak 管理请求的手机号查询参数也应脱敏。
10. 进行一次明确授权的真实短信验收、真实 Keycloak 创建/登录/店铺 MFA 与跨域拒绝联调，再部署 Web/服务端。APP 当前原生手机号登录适配仍处于原有待接入状态，注册后可用现有显式安全登录入口；原生登录与新安装包/真机验收另行完成。本轮不生成 APK、IPA 或 EAS 构建，不声称真机已验证。

## 验证

运行 `REGISTRATION_TEST_DATABASE_URL` 指向本机 PostgreSQL 后执行 `tests/integration/phone-registration-postgres.test.ts`：只创建/清理自己的随机测试库，不使用通用 DATABASE_URL。覆盖共享限流、跨域验证码、错误次数、过期、并发重复提交、独立同手机号账号、未知创建结果恢复和权限字段注入。

`tests/unit/phone-registration.test.ts` 使用阿里云官方签名样例做黄金校验；模拟传输验证 SMS 不重发、Keycloak 丢响应恢复不重置密码/授予角色；实际本机 HTTP 请求验证默认关闭及平台 404。

Web 与 APP 真实表单组件测试覆盖不可用状态、协议、密码确认、成功提示和后台清理；这些是代码/本地验证，不是短信运营商送达或真机证据。

本轮结果（2026-09-14）：注册与身份入口回归共 24 项通过（含本机独立 PostgreSQL 与 APP 表单）；桌面 1440、窄屏 390 的真实组件预览无横向溢出、无页面错误、禁用态与返回入口正确。服务端/APP/网页源码类型检查、改动文件 ESLint、架构门禁、原生 Node 模块加载和管理 Web 构建通过。

全量网页 tsconfig 仍有 44 条既有测试/fixture 类型错误，新注册文件无类型错误；拓展运行现有移动兼容性套件时 51 项通过、1 项失败，其旧预期仍停在 0117，实际允许列表已包含 0119–0123，这两个文件本轮未改。`pnpm check:mobile-guardrails` 被本机 pnpm 11.19.0 与仓库要求 11.9.0 不匹配阻止；改为直接执行 package.json 中相同两条 Node 门禁脚本通过，没有安装或升级依赖。

参考：[阿里云 SendSms](https://help.aliyun.com/zh/sms/developer-reference/api-dysmsapi-2017-05-25-sendsms)、[ACS3 签名与固定样例](https://help.aliyun.com/zh/sdk/product-overview/v3-request-structure-and-signature)、[Keycloak 管理 REST API](https://www.keycloak.org/docs-api/latest/rest-api/index.html)。适配器针对仓库 Keycloak 26.7.0 目标准备，真实版本验收尚待接入。
