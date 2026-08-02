# AI 个性化定制平台

移动端应用，覆盖 AI 创作、数字化展示、商品市场、购物车、订单、店铺和平台治理。

## 当前运行架构

- 前端：React + TypeScript + Vite
- API：Node.js + 严格 TypeScript，五层依赖边界
- 业务数据：PostgreSQL，是唯一事实源
- 身份：Keycloak OIDC，浏览器使用 Authorization Code + PKCE
- 对象存储：标准 S3 接口；本地使用 SeaweedFS
- 本地邮件：Mailpit；生产环境替换为标准 SMTP
- 支付：边界已建立但仍明确未配置，不会伪造支付成功

运行时代码不再依赖第三方一体化后端 SDK、PostgREST 或远程 RPC。

## 本地启动

```powershell
pnpm install
pnpm verify:local-stack
Copy-Item .env.example .env.local
pnpm api
pnpm dev
```

- 前端：`http://127.0.0.1:5173`
- API：`http://127.0.0.1:8787`
- Keycloak：`http://127.0.0.1:8080`
- Mailpit：`http://127.0.0.1:8025`
- SeaweedFS S3：`http://127.0.0.1:8333`
- PostgreSQL：`127.0.0.1:55435`

也可以运行 `pnpm configure:secrets`，交互式生成未跟踪的 `.env.local`。不要覆盖仍需备份的旧本地配置。

## 运行模式

- `production` / `staging`：必须配置 `DATABASE_URL`；禁止 Demo 和本地 JSON 降级。
- `development`：允许显式本地适配器，Provider 未配置时返回真实错误。
- `demo`：前后端均须设置为 `demo`，且页面 URL 必须包含 `?demo=1`。

真实登录所需的浏览器配置为 `VITE_OIDC_URL`、`VITE_OIDC_REALM`、`VITE_OIDC_CLIENT_ID`。API 使用 `OIDC_ISSUER_URL`、`OIDC_AUDIENCE` 和可选 `OIDC_JWKS_URL` 验证令牌。密码、重置邮件和 TOTP 均由 Keycloak 处理，应用不接收密码或验证器密钥。

对象存储使用 `S3_ENDPOINT`、`S3_REGION`、`S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY`、`PRODUCT_ASSET_BUCKET` 和 `PRIVATE_ASSET_BUCKET`。公开商品素材返回公开 URL；用户、AI 与生产素材保存为私有对象引用。

## 数据迁移

规范 PostgreSQL migration 位于 [schema-migrations.ts](server/storage/postgres/schema-migrations.ts)。离线迁移工具不会连接旧平台：

```powershell
# 仅检查导出包并生成 Keycloak 用户导入文件与报告
pnpm migrate:legacy -- --input D:\secure-export --output D:\migration-report

# 在维护窗口内写入目标 PostgreSQL 和 S3
pnpm migrate:legacy -- --input D:\secure-export --output D:\migration-report --apply
```

导入包由 `manifest.json`、账号导出、业务表 JSON 和对象清单组成。账号 ID 与角色保留，密码不迁移；用户首次登录必须重置密码并配置 TOTP。所有源行都会写入 `legacy_import_records` 留存原始 JSON 审计副本，数据库约束冲突会使整批数据库写入回滚。

仓库内的 `tests/fixtures/legacy-export` 只包含虚构数据，用于模拟迁移，不包含任何真实账号或密钥。

## 验证

```powershell
pnpm verify
pnpm verify:postgres
pnpm verify:staging
```

`verify:staging` 默认只读验证健康、OIDC 登录、账号隔离和角色边界。开启写入验证前，须先用 `prepare:staging-evidence` 在仓库外生成 PostgreSQL 备份和 migration checksum 审计；订单保持 `pending_payment/unpaid`。

## 上线前仍需完成

- 撤销此前公开过的旧数据库、AI 和管理员密钥；当前本地开发可以继续，但不得带旧密钥上线。
- 使用真实域名/HTTPS、生产 SMTP、密钥托管、备份恢复和监控告警配置单机 Docker Compose。
- 完成真实账号的密码重置与 TOTP 引导验收。
- 接入支付创建、Webhook 验签、退款、对账和资金审计。
