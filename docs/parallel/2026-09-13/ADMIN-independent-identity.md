# 管理后台专用登录与令牌隔离（第四批）

**历史方案，已被第五批取代。** 用户明确要求三套独立账号。当前实现不再接受同 realm 共用身份目录或 `MANAGEMENT_OIDC_*`，以下第四批同 realm 描述不能作为部署指导。最新说明见 [三套独立账号](ADMIN-three-account-systems.md)。

日期：2026-09-13。

## 已完成的代码

- `/manage`、店铺后台和平台后台只读取 `VITE_MANAGEMENT_OIDC_*`。配置缺失或与 APP 完全共用客户端时拒绝登录，不回退 APP 配置。沿用 PKCE S256，令牌仅由各页面的 Keycloak 实例在内存持有。
- 后台不开放自助注册，退出后返回 `/manage`。平台操作原有的管理员身份、MFA 和数据库岗位权限校验继续执行。
- 标准 bootstrap 对全部 `/api/admin` 路径在路由分发前强制使用管理身份服务。普通 APP 的令牌，即使声明 admin 角色，也必须通过管理 issuer、audience、azp 三项校验才能进入；本地演示身份也不能绕过这个入口。
- 后台发出的共享业务请求携带 `X-IDO-Identity-Scope: management`，服务端据此选择管理令牌校验器。该头不是授权凭据；缺少/错误令牌仍被拒绝。APP 中原有的店铺接口继续接受原 APP 身份，店铺归属和权限检查不变。
- 管理身份配置完全为空时，管理接口返回 503 `MANAGEMENT_IDENTITY_NOT_CONFIGURED`；部分配置或复用 APP audience/client ID 时装配失败。没有增加弱校验或自动创建管理员账号。

## 配置契约与实际状态

当前未创建或部署真实 OIDC 客户端。以下是需要在身份服务登记的配置示例，不是已经存在的账号或服务：

| 位置 | 配置 | 对应约束 |
| --- | --- | --- |
| Web 构建 | `VITE_MANAGEMENT_OIDC_URL` / `REALM` / `CLIENT_ID` | 专用公开客户端，例如 `ido-management`，只允许管理站点 `/manage` 和 `/manage/*` 回调，使用标准授权码流程和 PKCE S256 |
| API | `MANAGEMENT_OIDC_ISSUER_URL` | 与实际 realm 签发方一致 |
| API | `MANAGEMENT_OIDC_AUDIENCE` | 独立 API audience，例如 `ido-management-api`；只向管理客户端授予此 audience |
| API | `MANAGEMENT_OIDC_CLIENT_ID` | 与 Web client ID 一致；JWT 的 `azp` 必须精确匹配 |
| API | `MANAGEMENT_OIDC_JWKS_URL` | 实际 JWKS 地址；Keycloak 通常为 realm 下 `/protocol/openid-connect/certs`，应显式填写 |

以上都是公开客户端配置，禁止在 `VITE_*` 写客户端密钥。身份服务仍需关闭管理客户端自助注册、设置管理账号/MFA 策略、精确回调与退出地址、配置 audience mapper，并禁止 APP 客户端自行取得管理 audience。

**独立登录客户端不等于独立账号数据库。** 同 realm 使用不同客户端可保留现有用户 ID、店主归属和岗位绑定，同时共享身份服务 SSO。若使用独立 realm，必须用受信任且不可由用户编辑的 `account_id` 映射已有业务账号，或先完成显式迁移；不能把不同 realm 的同名用户自动认作同一账号。本次没有迁移身份目录，也未承诺同 realm 退出不会影响共享 SSO。

本次接线仅在标准 `server/bootstrap.mjs`。最新 APP 候选 host 的身份/存储/版本契约独立，尚未接入，不应据此认定线上后台已可登录。

## 私有审核素材核查

当前发布库通过 `creation_assets.project_id + url` 核对素材来自当前作品；私有 AI 结果另有 `ai_private_results`、结果归属、有效期和存储身份约束，读取契约明确禁止返回公开 URL。现有审核组件只能预览 HTTPS 地址，对私有 API 引用显示无法预览提示。

不能直接对用户提交的对象路径签名，也不能把审核员伪装成作品作者调用私有结果接口。本轮未修改此访问边界。下一步需要在实际候选运行环境中将发布素材登记与私有结果记录关联，增加审核岗位授权、作品版本校验和读取审计，再通过有界、禁止缓存的媒体响应返回内容。权利证据上传需要自己的登记和权限关系。尚不能把私有媒体审核列为完成。

## 验证

专用身份配置、路径选择、缺配置拒绝、真实合成 JWT 签名/issuer/audience/azp 拒绝、APP 客户端伪装、PKCE、管理退出、自助注册限制、共享 API scope 传递及既有身份/管理入口回归，共 61 项通过。未使用真实账号登录、修改部署或构建 APP 安装包。

隔离启动实际标准 API 后，确认缺配置时平台路径及后台共享请求返回 503，演示头不能绕过；OPTIONS 允许新身份范围头，普通路由仍正常分发。Web/服务端类型、修改文件 ESLint、348 个服务端模块架构检查、Web 构建及体积预算均通过。全仓旧移动测试类型冲突不在本轮修改范围。
