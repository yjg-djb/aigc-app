# Supabase API 真实数据迁移验收记录（2026-08-02）

## 结论

已通过 Supabase Data API、Auth Admin API 和 Storage Admin API 完成一次只读导出，并将真实数据导入隔离的 PostgreSQL、Keycloak 与 S3 兼容对象存储验收环境。远端 Supabase 未被写入或切换，现有本地 `aigc_app` 数据库未被覆盖。

本次是迁移验收，不是生产切换。真实支付、Webhook、退款、对账和密钥轮换均未执行。

## 源数据与导出证据

- Supabase 项目引用：`sghjrpmtplwkbcoqwxyq`
- 导出 ID：`98103f1e-66be-4ba0-9e53-1ee2d9518d49`
- 导出时间：`2026-08-02T09:19:58.161Z`
- 导出目录：`D:\AIAIGC-DISIGN\aigc-app-migration-backups\supabase-sghjrpmtplwkbcoqwxyq-20260802T172500`
- Manifest SHA-256：`436194f498108276e7ead16994d0bbbc328cf10c34c21aee176f92e3103ed59f`
- 数据表：30 张，260 行；其中 27 张非空
- Auth 用户：4 个；角色分布为 2 个管理员、1 个商家、1 个消费者
- Storage：2 个 bucket，33 个对象，共 9,532,950 bytes
- 校验：67 个导出文件均通过 SHA-256；33 个对象在目标端逐对象通过 SHA-256 与字节数复核

稳定业务表采用两次读取并比较哈希的乐观一致性检查。`ai_worker_heartbeats` 是运行时易变表，导出期间发生变化，因此按最终快照记录，不宣称这是数据库事务级快照。

## 导入目标与结果

- PostgreSQL 数据库：`aigc_app_migration_20260802`
- Keycloak realm：`ido-migration-20260802`
- S3 对象前缀：`legacy/sghjrpmtplwkbcoqwxyq/98103f1e-66be-4ba0-9e53-1ee2d9518d49/`
- Migration run：`9029e6c8-7537-4281-913e-8097a1a074be`
- 状态：`completed`
- 原始审计记录：264 条（260 条业务记录 + 4 条 Auth 用户记录）
- 现行业务模型已落库：4 个资料、8 个店铺、9 个分类、13 个分类属性、28 个商品、84 个规格、25 个审核版本、2 个作品项目、11 个 AI 任务、1 个地址、2 个购物车项、1 个订单、1 个订单项、1 个履约、1 个支付历史和 6 个通知

4 个账号保留原 `account_id` 与角色，但不迁移密码。Keycloak 已给每个账号设置 `UPDATE_PASSWORD` 和 `CONFIGURE_TOTP` 必做动作。Mailpit 捕获到 4 封单收件人的账号更新邮件，没有向外部邮箱发送邮件。

源系统有 1 条 `manual/succeeded` 支付历史及对应已支付订单；它作为历史事实迁移，不代表新系统已接入支付。当前验收 API 仍报告 `paymentConfigured:false` 和 `refundConfigured:false`，不会创建或伪造新的支付成功。

## 兼容处理

- 1 条平台模板缺少当前模型要求的店铺或商品归属，因此没有写入活动 `product_templates`，但完整保留在原始审计记录中；其余 3 条模板正常物化。
- 8 个旧店铺没有新模型要求的资质字段。迁移器为其写入带 `requires_review:true` 标记的 30 天临时迁移资质，截止 `2026-09-01T09:19:58.161Z`，不是永久资质。处理后公共目录可返回 25 个商品。
- 原对象 URL 已改写为 S3 引用；数据库导入失败时会回滚数据库并撤销本次已上传对象。

## 验收证据

- 完整工程门禁：`pnpm verify` 通过；211 个单测通过、45 个环境测试跳过、10 个 Playwright E2E 通过、生产构建与 111 个服务端模块架构门禁通过。
- PostgreSQL 专项门禁：`pnpm verify:postgres` 通过；11 组契约测试共 45 项通过，临时 PostgreSQL 从零启动、健康/就绪探针和单次 worker 执行通过，随后自动清理。
- 账号隔离：在迁移数据库上按 4 个账号检查地址、购物车、订单、通知和作品归属；跨账号订单与作品查询均不可见。
- 未登录权限：订单、商家订单和管理员入口均返回 HTTP 401。
- 运行态：API `http://127.0.0.1:8790`，前端 `http://127.0.0.1:5176/create`；健康响应为 `runtimeMode:"staging"`，数据库、OIDC、S3 和豆包均已配置，支付与退款未配置。

## 尚未执行与人工门禁

1. 在 `http://127.0.0.1:8025` 打开 Mailpit，分别为 4 个迁移账号完成首次改密与 TOTP 配置，再做消费者、商家和管理员的真实浏览器登录回归。
2. 未轮换此前公开的 Supabase、豆包和管理员密钥；按当前用户决定，本次只完成迁移。发布 staging/production 前仍必须撤销并重新签发。
3. 未进行生产流量切换，远端 Supabase 仍是原系统数据源；正式切换前需要停写、执行最终增量导出、复核哈希并保留回滚窗口。
4. 未接入真实支付、退款和对账，不得把本次历史支付迁移解释为真实交易闭环。

## 回滚与敏感文件

- 代码回滚点：`140c5a4`
- 迁移前原数据库：`aigc_app`，本次未修改
- 本次验收数据库：`aigc_app_migration_20260802`
- 成功导出包与应用报告保存在仓库外目录，包含真实业务数据，应按敏感备份管理。
- 第一次一致性检查失败留下的部分目录 `D:\AIAIGC-DISIGN\aigc-app-migration-backups\supabase-sghjrpmtplwkbcoqwxyq-20260802T172000`，以及第一次回滚导入目录 `...-applied`，不是有效备份；确认不再排查后应由操作员手动删除。
