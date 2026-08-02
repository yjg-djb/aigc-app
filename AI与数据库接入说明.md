# AI、身份、数据库与对象存储接入说明

## 1. 环境文件

所有服务端密钥只放在未跟踪的 `.env.local` 或部署平台密钥管理中。浏览器只允许出现 OIDC 公共客户端配置，不得把数据库、S3 或 AI 密钥放进 `VITE_*`。

完整变量模板见 `.env.example`。本地可以运行 `pnpm configure:secrets` 生成配置。

## 2. AI Provider

`IMAGE_AI_PROVIDER` 支持 `doubao` 或 `openai`。API 根据 Provider 读取对应服务端 Key；未配置、超时或供应商失败时返回结构化错误，不伪造生成成功。AI 结果对象应写入 `PRIVATE_ASSET_BUCKET`，数据库只保存私有 `s3://` 引用或受控派生地址。

## 3. PostgreSQL

`DATABASE_URL` 是 staging/production 必填项。服务启动时按 `app_schema_migrations` 的 id 与 checksum 应用 migration；已应用 migration 的 checksum 变化会使启动失败。

API 通过请求上下文把账号 ID、角色和认证级别写入数据库事务会话。Repository 直接访问 PostgreSQL，不通过 REST 表接口或远程 RPC。生产和预发布连接失败时不回退 Demo/JSON。

## 4. Keycloak OIDC

前端使用授权码 + PKCE 跳转到 Keycloak。Keycloak 负责注册、邮箱验证、密码重置、暴力破解保护和 TOTP；API 只验证 JWT 的 issuer、audience、签名与时效，并读取 `account_id`、realm role、ACR/AMR。

迁移账号保留原 `account_id`，但不迁移密码哈希，统一设置 `UPDATE_PASSWORD` 和 `CONFIGURE_TOTP` required actions。管理员接口仍要求 `admin` 角色和 AAL2。

## 5. S3 对象存储

`ProductAssetStorage` 使用 AWS S3 SDK 的标准协议。当前本地 Compose 使用 SeaweedFS；以后可只改环境变量切换到 AWS S3、R2 或其他兼容服务。

- `product-assets`：通过审核的商品/品牌公开素材，可由 CDN 缓存。
- `ai-assets`：用户上传、AI 结果和生产文件，保持私有，按需生成短时访问地址。

上传时校验声明 MIME、文件签名和 6 MB 上限。迁移工具为公开对象写入长期缓存头，为私有对象写入 `private, no-store`。

## 6. 本地邮件

Keycloak 本地 SMTP 指向 Mailpit，邮件可在 `http://127.0.0.1:8025` 查看。生产环境必须改为真实 SMTP，并验证 SPF、DKIM、DMARC、退信和限流策略。

## 7. 健康检查

`GET /api/health` 返回运行模式、PostgreSQL 可达性、OIDC、AI、对象存储和支付配置状态。支付在接入前必须保持 `paymentConfigured:false`。
