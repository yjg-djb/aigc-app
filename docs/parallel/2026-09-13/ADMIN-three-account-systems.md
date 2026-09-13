# 三套独立账号实施与验收（第五批）

日期：2026-09-13。本轮修正此前“独立客户端但共用账号目录”的设计，决策见 [账号体系 ADR](../../adr/ADR-management-account-domains.md)。

## 已落地

- 用户、店铺管理员、平台管理员采用不同身份 realm、client、audience；后端按 API 路径强制选择账号体系，并核对独立账号目录。不能共用登录令牌，不能通过修改角色或旧 `account_id` 切换体系。
- 店铺账号独立绑定店铺，不再使用 APP 用户 `owner_id` 作为管理权限。一个管理员绑定一家店铺，一家店铺可有多个管理员；本轮没有提供店铺员工岗位细分或跨店切换。
- 平台新增 `/manage/platform/store-accounts` 与 `/manage/platform/platform-accounts`，支持已创建身份的账号登记、列表分页、停用/恢复和平台岗位授权。APP 用户页已移除平台角色授权入口。
- 新账号迁移、数据库跨体系角色约束、停用后的绑定权限失效、版本和幂等审计已实现。原业务外键使用独立 ID 的技术投影，不是共用登录账号。
- 本地 Keycloak 新增 `ido-store-realm.json`、`ido-platform-realm.json`；只允许各自 5186 后台路径回调，禁自助注册、密码直授和服务账号，保留 PKCE 与 OTP 配置；不导入用户、密码、APP 账号映射或身份联合。

## 本地配置和初始化

以下地址是本地模板配置，尚未导入或启用真实身份服务：

| 项目 | 店铺 | 平台 |
| --- | --- | --- |
| `VITE_*_OIDC_URL` | `http://127.0.0.1:8080` | `http://127.0.0.1:8080` |
| `VITE_*_OIDC_REALM` | `ido-store` | `ido-platform` |
| Web 与 API `*_OIDC_CLIENT_ID` | `ido-store` | `ido-platform` |
| API `*_OIDC_ISSUER_URL` | `http://127.0.0.1:8080/realms/ido-store` | `http://127.0.0.1:8080/realms/ido-platform` |
| API `*_OIDC_AUDIENCE` | `ido-store-api` | `ido-platform-api` |
| API `*_OIDC_JWKS_URL` | issuer 后接 `/protocol/openid-connect/certs` | issuer 后接 `/protocol/openid-connect/certs` |

星号分别替换为 `STORE`、`PLATFORM`；旧 `MANAGEMENT_OIDC_*` 不再使用。原 APP 的 `OIDC_*` 保持在原 `ido` realm。真实站点须换成实际 HTTPS 地址和精确回调，不使用本地回调通配到 APP 或另一后台。

启用标准 host 前需显式应用 `0122`、`0123`，配置两项开关和正确 `APP_SCHEMA_VERSION`。先在独立 platform realm 创建首个平台身份并配置 MFA。随后设置 `BOOTSTRAP_PLATFORM_SUBJECT`、`BOOTSTRAP_PLATFORM_NAME` 和对应 OIDC 环境变量，运行 `node scripts/provision-platform-bootstrap.ts` 只生成可审阅的身份 ID；经运维核对目标数据库后才使用该命令的 `--apply` 写入首个管理员。该命令不会创建身份密码；已有独立超级管理员时拒绝再次初始化。

之后由该账号在独立账号页面登记其他身份；店铺账号必须提供已开通的店铺 ID，平台账号登记后还需岗位授权。停用登记账号会阻止后续 API 请求；身份服务自身的密码重置、身份冻结仍通过对应 realm 的管理流程完成，本轮没有虚构这些远程操作。

## 验证和未完成项

新增账号域数据库测试覆盖：明确登记、同一意图重试、相同 subject 不同身份、拒绝冒用 APP ID、用户列表隔离、禁止账号转换、店铺绑定及跨店拒绝、订单/售后/结算查询、数据库层禁止跨域授予平台岗位、停用与恢复。

Web 测试覆盖：独立入口选择、缺配置拒绝、跨域请求拒绝、退出回到本体系、PKCE、自助注册限制、只读岗位、账号登记幂等、状态版本和 APP 用户无平台角色入口。真实合成 JWT 验证 issuer、audience、azp、签名、过期及恶意 `account_id`；实际标准 API 验证无配置时管理路径拒绝、演示头不能绕过。

浏览器已验证两个独立账号页面、登记表单、平台角色区域、390px 布局以及预览禁止写入。截图在 `.tmp/management-check/`。原店铺目录 8 项、售后/结算 23 项数据库回归通过。

最终新增及相关单元/数据库回归 86 项，加上述旧业务 31 项，共 117 项通过。隔离 PostgreSQL 上启动实际标准 API，使用三个体系的合成签名令牌验证独立登录、管理账号列表、店铺绑定、跨体系拒绝及停用拒绝，均通过。Web/服务端类型、修改文件 ESLint、354 个服务端模块架构检查、Web 构建和体积预算通过。首个平台管理员命令仅执行了 `review_only` 模式验证，没有对真实账号运行 `--apply`。

**尚未进行**真实 Keycloak 导入/多账号登录验收、旧账号显式迁移、当前 APP 候选 host 接线、私有作品素材审核和权利证明上传。这些不能算已经上线。此轮没有修改移动 APP、构建安装包或部署业务环境。


后续进展：当前 APP 服务源码对齐及本地组合联调见 [ADMIN-app-joint-integration.md](./ADMIN-app-joint-integration.md)。上述未完成项中的候选 host 源码接线已完成，真实部署与登录仍待验收。
