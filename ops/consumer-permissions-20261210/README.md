# Consumer Permissions Release Bundle (`consumer-permissions-20261210`)

独立版本发布清单，保留历史回滚清单 [`ops/consumer-permissions-20261207/manifest.json`](../consumer-permissions-20261207/manifest.json) 与其网关 [`ops/consumer-permissions-20261207/remote-edge.independent.mjs`](../consumer-permissions-20261207/remote-edge.independent.mjs) 不动。

## 1. 基线与镜像说明

- **旧版 Node 基础镜像**：`ido-consumer-release-node:b5edd6091255de3cfbbb83a9aa33061f074932ae`
  - 镜像摘要：`sha256:61f674d9d0284df2b97df36eaf2ac6f8186bab308da512a8fca5b3d1ace39a1c`
  - 源码基线：`b5edd6091255de3cfbbb83a9aa33061f074932ae`
- **已发包 SQL 源码基线**：`1a3a8b14adc56fae7b5488247819dc134e588a64`（`1a3a8b14a`）
- **PG16 验证镜像**：`pgvector/pgvector:pg16`（`sha256:0dd3149a06e4579a0d70d8fef9945636cd514005e7237deb27f9b67886f8dc4f`）
- **摘要规范化口径**：仓库文本文件（`server/*`、`ops/**/*.sql`、bundle 脚本）按 Git 规范 LF 计算 SHA-256，跨 Windows/Linux 一致；管理端 Vite 产物（含强制 LF 规范化的 772 字节 `index.html`、`management-web/*` 与 `management-web-manifest.json`）在 LF 与 CRLF 两种检出方式下均输出完全一致的原始字节，由 `loadManagementWeb` 与 `remote-edge.independent.mjs` 硬钉死。

## 2. 所需配置名称（仅记录变量名，禁止写入任何密钥/凭据）

详见 [`manifest.json`](./manifest.json) 中的 `requiredConfigNames`：

- `api`：`DATABASE_URL`, `WEB_CONSUMER_IDENTITY_SYNC`, `TRUST_ID_HMAC_KEY`, `TRUST_ID_HMAC_KEY_VERSION`, `TRUST_ID_HMAC_PREVIOUS_KEYS`, `MERCHANT_AUTO_REFUND_MAX_YUAN`, `MANAGEMENT_SUPERVISION_ENABLED`, `MANAGEMENT_ACCOUNTS_ENABLED`, `AGENT_APP_MEDIA_ORIGIN`, `AGENT_APP_MEDIA_PATH_PREFIX`, `AI_OPERATIONS_ENABLED`
- `management-book`：`DATABASE_URL`, `MANAGEMENT_OPERATIONS_DB_ROLE`, `MANAGEMENT_OPERATIONS_DATABASE_URL_FILE`, `MANAGEMENT_PRODUCT_PHOTO_BASE`, `TRUST_ID_HMAC_KEY`, `TRUST_ID_HMAC_KEY_VERSION`, `TRUST_ID_HMAC_PREVIOUS_KEYS`, `MERCHANT_AUTO_REFUND_MAX_YUAN`, `AI_OPERATIONS_ENABLED`
- `accounting`：`DATABASE_URL`, `MERCHANT_AUTO_REFUND_MAX_YUAN`, `ALIPAY_DIRECT_REFUND_MAX_YUAN`
- `edge`：`IDO_EDGE_ADMISSION_EXECUTION_ID`

> **安全边界**：`TRUST_ID_HMAC_KEY` 须为 >= 32 字符的部署期独立高熵密钥（缺失、过短或历史占位值将直接 `503 REAL_NAME_SERVICE_UNCONFIGURED` 失败关闭）；`MERCHANT_AUTO_REFUND_MAX_YUAN` 与 `ALIPAY_DIRECT_REFUND_MAX_YUAN` 非法配置同样失败关闭。

## 3. 生成、逐文件校验与 Compose 渲染命令

```bash
# 1) 在干净候选检出上重建管理端静态资源并校验与仓库 manifest.json / gateway 逐字节一致
node ops/consumer-permissions-20261210/build-manifest.mjs --check --web-out .tmp/management-web-20261210

# 2) 逐文件校验 manifest.json（全部 bundle / 13 个 SQL / 服务端模块与依赖闭包 / 网关钉死 / 全部管理端静态资源）
node ops/consumer-permissions-20261210/verify-manifest.mjs --web-dir .tmp/management-web-20261210 --require-web-dir

# 3) 渲染 Compose 覆盖文件（渲染前自动执行完整 SHA-256 校验，缺件或任意字节篡改均直接报错退出不落盘）
python3 ops/consumer-permissions-20261210/release-compose.py <base-compose.json> <override-compose.json> --web-dir .tmp/management-web-20261210
```

## 4. 受限库 13 个 SQL 升级顺序（全量支持幂等重跑）

升级前**必须先执行物理/逻辑备份**（见第 7 节），随后严格按 `manifest.json#sqlUpgradeOrder`（1 -> 13）以数据库 owner 身份执行（使用 `-v ON_ERROR_STOP=1` 并传入角色变量）：

1. `ops/consumer-web-runtime-20261206/install-web-read-paths.sql`（`expected_db`, `web_role`）
2. `ops/consumer-web-runtime-20261206/install-web-consumer-checkout.sql`（`expected_db`, `web_role`）
3. `ops/consumer-web-runtime-20261206/install-web-drafts-reviews.sql`（`expected_db`, `web_role`）
4. `ops/consumer-web-runtime-20261206/install-web-crowdfunding.sql`（`expected_db`, `web_role`, `crowdfunding_role`）
5. `ops/consumer-web-runtime-20261206/install-web-member-messages.sql`（`expected_db`, `web_role`）
6. `ops/consumer-web-runtime-20261206/install-finance-materialization.sql`（`expected_db`, `payment_role`）
7. `ops/consumer-web-runtime-20261206/install-management-book-reads.sql`（`expected_db`, `management_role`）
8. `ops/consumer-permissions-20261207/install.sql`（`expected_db`, `web_role`, `management_role`, `operations_role`, `operations_verifier`）
9. `ops/consumer-permissions-20261207/after-sale-loop.sql`（`expected_db`, `web_role`, `operations_role`, `payment_role`）
10. `ops/consumer-permissions-20261207/store-after-sale-reads.sql`（`expected_db`, `management_role`, `operations_role`）
11. `ops/consumer-web-runtime-20261206/install-designer-funding.sql`（`expected_db`, `ai_worker_role`）
12. `ops/consumer-web-runtime-20261206/install-designer-consumer-dialogue.sql`（`expected_db`, `web_role`）
13. `ops/consumer-permissions-20261210/upgrade-account-deletion-runtime-trust.sql`（`expected_db`；就地升级独立注销服务函数 `account_deletion_runtime.erase(uuid,uuid)` 与 `binding.manifest`，同步清理实名证件原图、认证记录、创作者认证与暂存售后凭证）

### 4.1 定期清理未提交孤立证件附件（维护入口）

- **平台接口**：`POST /api/admin/trust/orphan-files/cleanup`（需 `platform.trust.review` 权限 + `aal2`，可选 `{ "older_than_hours": 24 }`）。
- **独立运维命令**（支持 cron 定时触发，自动兼容受限角色 `ido_management_operations` 与普通连接）：
  ```bash
  node ops/consumer-permissions-20261210/cleanup-orphan-trust-files.mjs --older-than-hours 24
  ```

## 5. 发布后健康检查

- `api`：`GET /api/health` -> `200`；`GET /api/health/ready` -> `200` 且 `status === "ready"`。
- `management-book`：容器日志输出 `{"code":"MANAGEMENT_BOOK_STARTED"}`（内置校验 `ido_management_reader` 与 `ido_management_operations` 为非超管、无 `BYPASSRLS`、无 `public` 裸表权限）。
- `edge`：容器日志输出 `CANDIDATE_EDGE_READY`；经 HTTPS + SNI `staging.fcztcx.com` 访问 `GET /manage/index.html`、`GET /manage/store`、`GET /manage/platform` 与 JS 静态资源均返回 `200` 且与 `management-web-manifest.json` 摘要一致。
- 代表业务接口：实名认证（`/api/account/trust`、`/api/account/real-name/files`）、商品关联（`/api/account/product-links/eligibility`、`/api/merchant/store/product-links/authorizations`）、售后与暂存凭证（`/api/after-sales`、`/api/after-sales/fulfillments/:id/staged-evidence`）、店铺后台（`/api/merchant/overview`）、平台后台（`/api/admin/overview`、`/api/admin/trust/real-name-verifications`）。

## 6. 服务失败恢复步骤（无损切回 `20261207`）

1. **升级前保留历史包与前置基础层**：不要删除或覆盖现有 `<base-compose.json>`（含升级前既有的前置基础覆盖层）及历史交付目录 [`ops/consumer-permissions-20261207/`](../consumer-permissions-20261207/)（包含其 71 项服务端覆盖文件、未改写历史网关 `remote-edge.independent.mjs` `7c8eb2073db7d92af487ebdea93e7ae82183e56bc24b86e6b83a258dccc5ad21`，以及源自正式交付包 `ido-permissions-b746f48dbb09c095.zip` 的 58 文件历史 `management-web/` 静态包，静态清单 `9f7be1742c95c4fe8dc6f584db6859735e170f7c5cce364c20dd190ad0ed3cb6`、`index.html` `7d374e44b045f1d2105b2ca5c539210c1446b5a2415dc580028c1f83f090f63f`）。
2. 停止当前 `20261210` 覆盖层启动的容器：`docker compose -f <base-compose.json> -f <override-20261210.json> down`。
3. 使用保留未动的历史目录 [`ops/consumer-permissions-20261207/`](../consumer-permissions-20261207/) 重新渲染 `20261207` 覆盖文件（保留全部 71 项逐文件挂载与历史 `edge` 网关/静态包挂载）：
   `python3 ops/consumer-permissions-20261207/release-compose.py <base-compose.json> <override-20261207.json>`。
4. 使用历史覆盖文件拉起 `management-book`、`accounting`、`api`、`edge`，并**经历史 `20261207` TLS 网关**核验：
   - 管理端静态入口与 JS 资源：`GET /manage/index.html`、`GET /manage/store`、`GET /manage/platform` 与关键店铺/平台 JS 资源均返回 `200` 且 SHA-256 与历史 `management-web-manifest.json` 一致；
   - 业务接口：`GET /mobile-candidate/app-api/api/health`、`GET /mobile-candidate/app-api/api/health/ready`、`GET /mobile-candidate/app-api/api/after-sales`、`GET /mobile-candidate/app-api/api/merchant/overview`、`GET /mobile-candidate/app-api/api/admin/overview` 均返回 `200`。
5. 保持原有基础镜像 `ido-consumer-release-node:b5edd6091255de3cfbbb83a9aa33061f074932ae` 未做就地覆盖，所有挂载均为 `read_only: true`，服务层可秒级回滚。

## 7. 数据库升级的独立恢复方法

本轮 SQL 升级包含新增表/列（`ido_trust.*`、`after_sale_staged_evidence`、`user_identity_verifications.compat_id_hashes` 等）与视图/函数替换，**不可仅靠服务回滚撤销结构变更**，数据库恢复必须独立执行：

1. **升级前强制备份（自定义格式，支持选择性/全库快速恢复）**：
   ```bash
   pg_dump -U <owner> -Fc -f pre-20261210-upgrade.dump <database>
   ```
2. **仅需撤销管理只读视图时（不丢失升级后写入业务数据）**：
   - 执行 `ops/consumer-web-runtime-20261206/rollback-management-book-reads.sql`（`-v expected_db=<database> -v management_role=ido_management_reader`），随后可按 `1a3a8b14a` 版本重装旧版 `install-management-book-reads.sql`。
3. **需要整库回滚至升级前快照时（隔离验证后切换）**：
   - 先停写业务容器，创建新库并通过 `pg_restore -U <owner> -d <recovery_db> pre-20261210-upgrade.dump` 还原，核验表结构、角色权限与行计数后再切换连接或重命名库，避免在原库直接覆盖导致二次破坏。

## 8. 隔离环境全自动验证与演练入口

详见 [`regression/README.md`](./regression/README.md)。
