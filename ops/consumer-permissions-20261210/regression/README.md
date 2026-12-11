# PG16 升级、受限权限与旧镜像冷启动回归套件（`consumer-permissions-20261210`）

本目录提供新接手者与复审者可在**干净检出 + 本地隔离 Docker** 中一键复跑的全部验证材料（全部使用合成标识与随机临时密码，不含任何真实密钥、凭据、真实证件或本机绝对路径）。

## 1. 环境与镜像固定口径

- **PG16 镜像**：`pgvector/pgvector:pg16`
  - 固定摘要：`pgvector/pgvector@sha256:0dd3149a06e4579a0d70d8fef9945636cd514005e7237deb27f9b67886f8dc4f`
- **旧版 Node 基础镜像**：`ido-consumer-release-node:b5edd6091255de3cfbbb83a9aa33061f074932ae`
  - 固定摘要：`sha256:61f674d9d0284df2b97df36eaf2ac6f8186bab308da512a8fca5b3d1ace39a1c`
- **已发包 SQL 源码基线**：`1a3a8b14adc56fae7b5488247819dc134e588a64`（`1a3a8b14a`）
- **受限业务角色初始化**（脚本自动创建并断言 `rolsuper = false` 且 `rolbypassrls = false`）：
  `ido_consumer_web`, `ido_management_reader`, `ido_management_operations`, `ido_alipay_accounting`, `ido_ai_worker`, `ido_crowdfunding_settler`, `ido_deletion_worker`。

## 2. 复跑入口命令（隔离本地 Docker）

```bash
# 1) 启动隔离本地 PG16 容器（使用随机临时管理员密码）
docker run -d --name ido-pg16-verify \
  -e POSTGRES_PASSWORD=postgres \
  -p 127.0.0.1:55432:5432 \
  pgvector/pgvector@sha256:0dd3149a06e4579a0d70d8fef9945636cd514005e7237deb27f9b67886f8dc4f

# 2) 重建管理端静态产物并验证与仓库 manifest.json 一致（LF 与 CRLF 检出均产出 772 字节 index.html）
node ops/consumer-permissions-20261210/build-manifest.mjs --check --web-out .tmp/management-web-20261210

# 3) 运行 PG16 原地 13-SQL 升级 + 2 次幂等重跑 + 普通库/受限库全量断言 + 独立 ido_deletion_worker 擦除 + 官方 81/81 权限探针
#    （传 --keep-db 保留升级后库及升级前 1a3a8b14a pg_dump 供第 4 步冷启动与回滚演练；两个脚本默认共享同一 PG16_ROLE_PASSWORD 与 MANAGEMENT_WEB_DIR）
node --experimental-transform-types ops/consumer-permissions-20261210/regression/verify-pg16-upgrade-and-rbac.mts --keep-db

# 4) 运行旧版基础镜像冷启动挂载 + 真实 edge(TLS) -> 受限 api(ido_consumer_web) -> management-book 全链路业务与真实岗位登录
#    + 未改写原版 20261207 网关配正式归档 ZIP（ido-permissions-b746f48dbb09c095.zip，SHA-256 b746f48d...）回滚实起演练
#    （必须提供原版归档 ZIP 或包含该 ZIP 的目录；缺件或任意摘要错配均直接失败关闭，严禁改写历史网关）
node ops/consumer-permissions-20261210/regression/verify-cold-start-mount.mjs --historical-archive <path-to-ido-permissions-b746f48dbb09c095.zip>
#    也可通过环境变量 HISTORICAL_20261207_ARCHIVE=<path> 指定，或置于 .tmp/ido-permissions-b746f48dbb09c095.zip

# 5) 清理隔离容器与临时目录
docker rm -f ido-pg16-verify
rm -rf .tmp/management-web-20261210 .tmp/pre-upgrade-1a3a8b14a.dump
```

### 2.1 历史 `20261207` 原件回滚固定摘要（脚本硬校验，不匹配即失败退出）

| 历史 `20261207` 制品对象 | 固定 SHA-256（LF / 原始交付字节） | 说明 |
| --- | --- | --- |
| 正式交付归档 ZIP（`ido-permissions-b746f48dbb09c095.zip`） | `b746f48dbb09c0957e9b019545aedb7230f23eefc7d717e9dd77ab47efe8008b` | 由 `--historical-archive` / `HISTORICAL_20261207_ARCHIVE` 按摘要定位 |
| 未改写历史网关（`remote-edge.independent.mjs`） | `7c8eb2073db7d92af487ebdea93e7ae82183e56bc24b86e6b83a258dccc5ad21` | 与 `git archive 1a3a8b14a` 及交付 ZIP 逐字节一致；脚本严禁改写 |
| 历史发布清单（`manifest.json`） | `eb1d511976cd34d4453f5c063249852274d3ae01244e3328cf6ccb7e65f29c39` | 71 项服务端逐文件挂载与历史校验清单 |
| 历史网关钉死静态清单（`management-web/management-web-manifest.json`） | `9f7be1742c95c4fe8dc6f584db6859735e170f7c5cce364c20dd190ad0ed3cb6` | 58 个历史静态文件；篡改或错配触发未改写旧网关 `WEB_MANIFEST_MISMATCH` 失败退出 |
| 历史原包入口（`management-web/index.html`） | `7d374e44b045f1d2105b2ca5c539210c1446b5a2415dc580028c1f83f090f63f` | 772 字节、零 CR |

## 3. 原 35 项、原 24 项与本次整改 01–12 断言映射表

| 原历史脚本 / 本轮整改项 | 原断言编号 / 范围 | 现入仓脚本中的可追溯用例 ID | 覆盖路径 |
| --- | --- | --- | --- |
| `pg16_audit_verify.mts`（原 35 项） | `R2-P0-01`（普通安装取消与冻结 0093/0149 校验） | `R2-P0-01` | 普通库 |
| `pg16_audit_verify.mts` | `P1-08 (without table)`（无评价表双跑 `install.sql` 与总览） | `P1-08-NO-REV` | 受限库（无评价表） |
| `pg16_audit_verify.mts` | `BASELINE` + `UPGRADE-1` + `P0-03`（原地升级与幂等重跑） | `UPGRADE-PRE`, `UPGRADE-PASS-1..3`, `UPGRADE-POST` | 真实 `1a3a8b14a` 基线 -> 13 SQL 升级 + 2 次幂等 |
| `pg16_audit_verify.mts` | `P1-01`（`request_refund` 重载无歧义与授权） | `P1-01`（升级为 6/7/8 参无默认参数校验） | 受限库 |
| `pg16_audit_verify.mts` | `P1-06`（支付角色收窄 `after_sale_events.note/evidence`） | `P1-06` | 受限库 |
| `pg16_audit_verify.mts` | `P0-01`, `P0-02`（未支付取消回库、停售 SKU 恢复库存后仍拦截） | `P0-01`, `P0-02` | 受限库 |
| `pg16_audit_verify.mts` | `P1-05/P1-10`, `R2-P1-05`（买家协作、真实 HTTP 客户端回读、跨店隔离） | `P1-05/P1-10/R2-P1-05` | 受限库 + HTTP |
| `pg16_audit_verify.mts` | `P1-02`（超额退货退款验货后平台核准） | `P1-02` | 受限库 |
| `pg16_audit_verify.mts` | `P1-07`, `R3-P1-07`, `B2-PLAT-P1-5`（历史佣金率、半入整分、已完结后退款回补） | `ITEM-10/P1-07` | 受限库 |
| `pg16_audit_verify.mts` | `R3-P1-02`, `R4-P1-04`（未生产阈值路由、`source_event_key :3` 人工复核封顶） | `ITEM-01/R3-P1-02/R4-P1-04` | 受限库 |
| `pg16_audit_verify.mts` | `P1-09`（多店订单收件箱会话隔离） | `P1-09` | 受限库 |
| `pg16_audit_verify.mts` | `P1-11`, `SZN-03`, `B2-PLAT-P1-7`（评价公开回复与活跃评价下架） | `P1-11/SZN-03/B2-PLAT-P1-7` | 受限库 |
| `pg16_audit_verify.mts` | `P1-12/P2-03`, `P1-15`, `SoD`, `SZN-01..05`, `B1-PLAT-P0-4`, `R2-mobile_templates` | `P1-12/P1-15/SoD/SZN-01..05` | 受限库 |
| `pg16_audit_verify.mts` | `B1-PLAT-P0-2`（售后读与订单读视图最小权限隔离） | `ITEM-08/B1-PLAT-P0-2` | 受限库 |
| `pg16_batch3_verify.mts`（原 6 项） | `B3-01..B3-06`（实名 L1->L2、私有文件隔离、一证一号、创作者、续期、反刷单/反刷评/风控） | `ITEM-04/05/B3/R-01..08` + `ITEM-04/05-ORD` | 普通库 + 受限库 |
| `pg16_batch4_verify.mts`（原 7 项） | `B4-AI-1..3`（月度免费 AI 额度与对话 15 次/分限流） | `ITEM-03-ORD`, `ITEM-03/B4-AI` | 普通库 + 受限库 |
| `pg16_batch4_verify.mts` | `B4-LINK-1..5`, `B4-SEC-1`（方案 A 关联授权、一键解绑、内部函数隔离） | `ITEM-06-ORD`, `ITEM-06/07/B4-LINK` | 普通库 + 受限库 |
| `pg16_audit_remediation_verify.mts`（原 11 项） | `R-01..R-11`（防自批、RLS 收窄、平台信任 RBAC 拆分、续期防过期、全停售隐藏、售后视图权限） | `ITEM-04/05/B3/R-01..08`, `ITEM-08/B1-PLAT-P0-2`, `P1-12/P1-15/SoD/SZN-01..05` | 普通库 + 受限库 |
| 官方权限探针（81 项） | `ops/consumer-permissions-20261207/regression/probe.mjs` | `OFFICIAL-PROBE` | 受限库（81/81） |
| 整改项 01（退款限额） | 整数分失败关闭 + 独立支付上限 | `ITEM-01/R3-P1-02/R4-P1-04` + `tests/unit/phase2-store-console-chains.test.ts` | 单测 + 受限库 |
| 整改项 02（售后暂存凭证） | 预上传暂存 + 同事务原子建单 + 旧端已发货兼容（补图前隐藏、首图原子转正、客户端伪造标记剥离）+ 新端跨进程草稿与待确认同键恢复（含暂存图已消费且查单失败的独立核对重放、落盘严格确认、退出与切账号即时清理） | `ITEM-02-ORD`, `ITEM-02-RES` + 单元/移动端故障套件 | 普通库 + 受限库 + APP |
| 整改项 03（免费月度 AI 额度） | 同数据普通/受限双跑（1 免费+1 购单赠送+1 积分=剩 9/10）、无 `plan_key` 回退；数据库资金函数层 2 路并发竞争、同任务防重、状态释放恢复与上海跨月 | `ITEM-03-ORD`, `ITEM-03/B4-AI` | 普通库 + 受限库（函数直调） |
| 整改项 04–05（实名 HMAC 轮换与原图生命周期） | 同意与密钥前置检查、审核队列与用户详情双入口按面独立查看审计、真实 `1a3a8b14a` 旧注销基线原地升级与独立 `ido_deletion_worker` 擦除、可运行孤儿清理 API/CLI | `ITEM-04/05-ORD`, `ITEM-04/05/B3/R-01..08`, `ITEM-05-DELETION-WORKER` + UI/单测 | 普通库 + 受限库 + 三端 |
| 整改项 06（关联商品失败关闭） | 缺表/缺函数/缺结果 503；单品未授权 403；无商品发布与草稿保留 | `ITEM-06-ORD`, `ITEM-06/07/B4-LINK` + 集成/单测 | 普通库 + 受限库 |
| 整改项 07（店铺后台游标分页） | >50 作品 / >100 授权稳定游标分页、同时间戳、翻页间插入、服务端检索、跨店隔离 | `ITEM-07-ORD`, `ITEM-06/07/B4-LINK` + UI 测试 | 普通库 + 受限库 + 前端 |
| 整改项 08（售后读取视图权限） | 普通/受限双模式最小权限 100% 对齐：`super_admin`、`order_operator`、`auditor` 可读售后，`finance_operator` 仅财务权限（结算 200 / 售后 403），`merchant_reviewer` 售后 403；5 个内置岗位经网关 TLS 全链路验证；最小 5 列 `order_after_sale_summaries` | `ITEM-08/B1-PLAT-P0-2` + `verify-cold-start-mount.mjs#platformBuiltInRoles` | 受限库 + 真实受限全链路 |
| 整改项 09（15 分钟结账地址保活） | 整条交易栈 + 表单草稿豁免 | `apps/mobile/tests/foreground-resume-policy.test.tsx` | 移动端模拟时钟（真机单列待验） |
| 整改项 10（结算全额退款顺序无关） | 4 分录总账+冲销口径（先记账再退款 == 先退款再记账；未完结=0 分录） | `ITEM-10-ORD`, `ITEM-10/P1-07` + `tests/integration/after-sales-settlement-postgres.test.ts` | 普通库 + 受限库 |
| 整改项 11（独立发布清单与冷启动） | LF/CRLF 双检出 772 字节一致、篡改/缺件拦截、`edge -> 受限 api(ido_consumer_web) -> management-book` 实起、完整 `1a3a8b14a` 真旧注销备份 + 分层 `20261207` 覆盖 + 未改写 `7c8eb207...` 原网关配 `b746f48d...` 原版静态包实起回滚（错配失败关闭） | `verify-cold-start-mount.mjs` | Docker 旧镜像全链路实测 |
