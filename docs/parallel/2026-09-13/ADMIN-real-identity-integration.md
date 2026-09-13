# APP / 管理后台真实身份接入验证

2026-09-13。承接 [组合业务联调](./ADMIN-app-joint-integration.md)，本轮继续验证真实 Keycloak 登录，未部署线上、未构建安装包。

## 发现并修复

- 两个管理 realm 之前只有首次 OTP 绑定要求，客户端没有最低/默认 ACR 2。补上最低 ACR、默认 ACR 和 level 映射；Web 管理登录也显式请求 ACR 2。真实测试刻意不传 `acr_values`，仍须 OTP，防止只依赖前端参数。
- API audience 改为 custom audience，避免依赖不存在的 `ido-store-api` / `ido-platform-api` Keycloak client。真实服务签名令牌经过现有 API verifier 验证通过。
- 补充 JWKS 地址说明：通用 verifier 默认路径是 `/.well-known/jwks.json`，不是自动 discovery；Keycloak 必须明确配置 `/protocol/openid-connect/certs`。配置生成器为两个管理目录分别提供该地址。
- 新增公开身份配置生成器与只读 discovery 检查，不使用在 APP realm 增加管理员的旧候选脚本。示例输出目录仅用 `.example.test` 域名，未宣称是已核准的线上站点。

## 实际验证

固定 Keycloak 26.7.0 镜像、临时 H2、回环随机端口、三个独立 realm 和随机合成用户：4 组真实 HTTP 集成测试通过。包括两管理目录 OTP 绑定与再次登录、缺失/错误 OTP、错误 PKCE、3 个本体系令牌接受及 6 个跨体系令牌拒绝、3 个不同业务身份 ID、错误 client 刷新、密码直授和跨体系回调拒绝。签名由真实 Keycloak 生成，使用业务服务原有 JWT/JWKS 验证器验证；不是伪造 JWT fixture。

真实动态码防重放生效，测试等待下一个时间窗，没有关闭重放校验。

13 项相关单元回归、Web 源码类型检查、改动文件 ESLint、Web 构建和 bundle budget 通过。公开示例配置生成命令已实际运行。临时容器与哈希导入文件按本轮所有权核对后清理，不改已有 PostgreSQL 测试容器。

## 当前线上观察与下一部署边界

本轮通过只读 HTTPS GET 核查：APP readiness 为 ready，仍是 `77dca4f0c67999447dea45e1221564e50ef692ce` / `0121_display_try_on_v2_candidate`；APP 原 issuer discovery 正常。`/mobile-candidate/auth/realms/ido-store/.well-known/openid-configuration` 和对应 platform 地址均为 HTTP 404。这说明预定公网入口未就绪，不能仅据此断言内部数据库没有 realm。

本轮没有使用远程管理权限，没有导入真实目录、创建真实用户、修改入口代理、迁移线上数据库或更换服务。上线前仍需核对真实后台 HTTPS origin、代理的两个精确 realm 路由、备份/恢复与完整 0123 迁移、独立首个平台身份和店铺绑定，再执行真实 APP 回读和真机验收。本地 H2/HTTP 登录通过不等同远程 PostgreSQL/TLS/浏览器或真机通过。

具体生成命令、部署顺序和回退限制见 [独立管理账号接入](../../../ops/staging/keycloak/management-accounts.md)。此前联调记录中的私有素材审核、设计师文字额度和支付履约等未完成项仍须继续，不因本轮身份验证通过而标记全部 APP 监管完成。
