# APP 与独立管理后台联调

2026-09-13。本轮完成源码接线及本地真实 HTTP / PostgreSQL 联调，尚未部署到 staging，也不代表已安装 APP 的真机验收。

## 核实的当前入口

只读请求 `https://staging.fcztcx.com/mobile-candidate/app-api/api/health/ready` 返回 ready：releaseSha 为 `77dca4f0c67999447dea45e1221564e50ef692ce`，公共 API 与 Agent schema 均为 `0121_display_try_on_v2_candidate`。旧 mobile-staging-candidate.json 的 0102 不是该在线服务的当前版本。

本分支通过三方合并引入该提交的服务端及对应服务测试，保留已有独立身份域、管理权限和店铺绑定。包括设计师、试穿、异常任务处理、OSS 私有存储及支付宝独立签名服务；没有回退这些能力。未合入其他分支的 APP 页面改版、部署工具集合或 Python 引擎改动。新增 XML 解析直接依赖使用锁文件已有的 3.972.37。

## 已验证链路

`tests/integration/management-app-joint-postgres.test.ts` 使用实际移动端网络客户端、真实公共 API、真实 Agent host 与调度器、隔离 PostgreSQL。三套 JWT 真实签名并通过本地 JWKS 验证；模型、审核和外部素材服务使用明确的测试替身，没有调用付费模型或真实支付。

| 链路 | 验证结果 |
| --- | --- |
| 当前 APP 升级 | 在完整 0121 之上追加 0122/0123，原迁移校验和不变；两个服务及移动端健康协议均通过 |
| 三类账号 | 同一 subject 在三个 issuer 下形成独立身份；跨体系接口拒绝；APP 用户列表排除管理账号 |
| 平台权限 | 独立平台账号仍须岗位授权；未授权账号不能访问私有 AI 复核接口 |
| 用户封禁/恢复 | 后台操作后，APP 账号接口、Agent 草稿/策略、Agent 私有监听入口立即拒绝；恢复后可读；403 不触发刷新令牌 |
| AI 生成额度 | 后台调整并发及积分后提交立即受限；失败不占用预留积分；恢复额度后实际调度器完成合成任务，重复提交只调用一次模型 |
| 作品发布及举报 | APP 发布进入待审，平台批准后作者回读已发布；另一合成用户举报、平台隐藏后作者回读 hidden |
| 私有素材授权 | 普通 APP 请求仍需 JWT；三个精确的内部图片 GET 入口由既有短期数据库 grant 验证器校验；缺失、短令牌、错路径或无效 grant 均拒绝 |
| 数据库漂移 | 校验和变化后公共 API readiness 及 Agent schema 验证失败，不自动修改数据库 |

修复了两个实际接线缺口：候选 AI 入口启用时额度只读接口仍被旧生成开关拦截；公共 API 在转发私有任务复核前没有执行岗位权限校验。还统一了 Agent/设计师提交与后台额度、封禁的 credit → profile 加锁顺序。

移动端仅更新经过联调验证的 schema 兼容名单，未改页面布局、原生依赖、认证客户端或安装包。

## 接入要求

1. 使用上述当前 APP 服务的完整迁移序列，不把标准后台的 0093 + 0122/0123 数据库冒充完整 APP 数据库。`managementAppRuntimeMigrations` 是当前 APP 的完整 123 项清单。现有 Python durable task 表属于 0120 的前置依赖，不能省略。
2. 公共 API 和 Agent host 同时配置 `MANAGEMENT_SUPERVISION_ENABLED=true`、`MANAGEMENT_ACCOUNTS_ENABLED=true`、`APP_SCHEMA_VERSION=0123_management_account_domains`，保留 designer、try-on、held、try-on-v2 四项已启用标志以及现有存储、模型、回调配置。
3. APP 保持原 consumer OIDC；店铺与平台分别配置 STORE_OIDC_*、PLATFORM_OIDC_*。必须是三个不同 issuer/realm，独立 audience/client。身份目录创建、MFA、首次平台管理员登记按 ADMIN-three-account-systems.md 操作。
4. 迁移由部署方显式执行并核对完整清单；候选公共 API、Agent host 启动及健康检查只验证，不隐式升级。0123 后不能直接切回只支持 0121 的旧服务；应使用兼容完整新清单的回滚版本或已演练的数据恢复流程。

## 检查与剩余工作

- 相关服务回归：31 个文件、634 项通过。
- 组合联调 7 项、显式监管配置 3 项通过；readiness 2 项再次通过。
- 支付宝配置及签名协议 Node 测试 9 项通过；没有发起付款。
- 独立账号 PostgreSQL 回归 6 项通过，原标准 API 的三域签名令牌/店铺绑定/停用烟测通过。
- 服务端、Web、移动端 TypeScript，移动端 guardrails、staging binding 和服务架构检查通过。

尚待真实环境完成：独立 Keycloak 目录导入与三账号登录、123 迁移及服务部署、已安装 APP 的真机回归。平台审核读取私有作品素材/权利证明、设计师文本对话的独立候选额度监管、真实支付回调与整条购买履约流程，不在本轮上述通过结论内。不能据此宣称所有 APP 功能均完成线上监管。

本轮没有构建 IPA/APK、EAS 安装包、OTA 或执行远程写入。5187 管理预览仍是只读测试数据，不能作为真实服务验收证据。
