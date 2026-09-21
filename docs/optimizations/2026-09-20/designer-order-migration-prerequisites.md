# 0123 → 0138 迁移与部署前置审查

> 2026-09-21更新：[真实目标基线检查](../2026-09-21/designer-target-baseline.md)已补齐完整123条账本比较、历史订单归属和Agent表证据，服务器控制链已在订单到期上线中核验。下文“尚未取得”的相应表述是早期记录；0138配套运行配置、存储接入、隔离迁移及真实维护仍待完成。

## 结论

目前不能直接对历史测试环境执行设计订单 0138 验收或升级。最初审查依据为管理任务的历史 0123 记录；后续 2026-09-20 公开 readiness 也报告 `0123_management_account_domains`，见 [当前只读核对](./current-runtime-readonly-check.md)。完整迁移账本与主机控制链仍未取得，不能用健康响应替代这两项证据。本文件不包含凭据位置或秘密。

本地代码还存在明确兼容性前置条件：旧管理/App host 的完整账本校验只接受 0123 清单，追加候选迁移后会拒绝准入。仅修改 APP_SCHEMA_VERSION、放宽校验或先升库再启动旧 host，都不是可用的部署方案。本轮没有修改这些门禁。

## 已确认的迁移链

| 已审核前置账本 | 唯一追加步骤 | 主要影响 | 专用安装入口 |
| --- | --- | --- | --- |
| 完整 management 0123 清单 | 0135_designer_purchase_versions | 购买版本表、来源不可变约束、触发器与 RLS | installDesignerPurchaseVersionCandidate |
| 完整 0135 清单 | 0136_designer_delivery_jobs | 私有副本作业、状态转换约束、触发器与 RLS | installDesignerDeliveryJobsCandidate |
| 完整 0136 清单 | 0137_designer_order_deliveries | 订单设计快照、订单/履约归属约束和既有订单表触发器 | installDesignerOrderDeliveriesCandidate |
| 完整 0137 清单 | 0138_designer_order_intents | 提交凭条、幂等/终态保护、索引、触发器与 RLS | installDesignerOrderIntentsCandidate |

每一步同时支持本阶段完全相同的重放；比较完整 id、顺序和 checksum，不只看最大编号。四个安装入口使用同一迁移锁并在事务中执行。它们分别是独立步骤，不自动构成一次跨四步的原子生产升级。

0124–0134 不是需要补齐的连续编号。这一候选链直接在审核过的 management 0123 历史上追加 0135，历史 commerce/draft 等分叉不受支持；不能重编号、改 checksum、删账本或拼凑历史来使门禁通过。前置清单还含早期依赖；本地测试特别安装了账本外 Python durable task store，实际环境需独立核对，不能只凭 schema 名字推断其存在。

依据：[版本安装器](../../../server/candidates/designer-purchase-version-migrations.ts)、[作业安装器](../../../server/candidates/designer-delivery-jobs-migrations.ts)、[快照安装器](../../../server/candidates/designer-order-deliveries-migrations.ts)、[凭条安装器](../../../server/candidates/designer-order-intents-migrations.ts)。

## 迁移前必须解决的事项

1. **运行版本配套。** 明确共享数据库的管理、App、订单以及相关 worker 清单，为 0138 准备经过审查的兼容运行版本。默认 management manifest 仍是 0123；本地已有显式 `designer-orders-0138` 配套 profile、App host schema 校验和统一 API 组合测试，不再是仅有未注册资源工厂。但该 profile 仍受 `local-acceptance-only`、staging、禁用真实用户 AI 流量及配套任务开关约束，不能直接作为现有线上全部服务的替换包。迁移窗口内需停止相关写入和准入，当前只读 gate 不持有跨业务迁移锁。
2. **完整基线与分叉。** 由掌握连接资料且获授权的原任务重新只读读取完整迁移账本，并与固定代码版本的 manifest 比较；同时确认账本外依赖。历史 0123 记录不能代替这次检查。
3. **历史订单归属。** 0137 为 order_items 添加 `(fulfillment_id, order_id, store_id)` 复合外键，使用 NOT VALID 保留既有异常行；新写入仍受检查。新触发器也影响既有订单表，需核对普通订单、履约变更与历史异常行的行为。NOT VALID 不代表历史数据已修复或已通过完整验证。
4. **权限与可见性。** 新表启用 RLS，订单设计快照没有商家/买家读取策略，且撤销 public 权限。需审查真实运行账号的最小权限及设计图支付后商家可见的独立读取合同；不能为了验收临时公开表或存储。只跑通下单不等于用户和商家完整业务可用。
5. **备份、时限与恢复。** 在相同版本的隔离副本演练后，再审查迁移窗口、DDL 锁等待、数据规模影响及可验证的备份恢复方案。当前四个候选只有 up，没有经审核的生产 down。事务回滚演练不等于已提交升级的降级方案；不能删除新表或账本充当回滚。
6. **配置和身份信任。** 专用 DESIGNER_ORDERS_* 配置、消费者专用 issuer/audience、JWKS 发布权限、私有存储身份和策略仍需目标环境核对。同源 URL 和离线配置通过不是外部信任证明。只读资源检查也不验证真实用户令牌或具体图片可读性。

## 可供后续授权只读核对的查询

以下仅为审查材料，本轮没有对真实环境执行。按批准范围，在只读事务中核对；输出含内部账本信息，应留在受控记录内。

```sql
begin read only;
select id, checksum from public.app_schema_migrations order by id;
select
  count(*) filter (where i.fulfillment_id is null) as missing_fulfillment,
  count(*) filter (where i.fulfillment_id is not null and f.id is null) as unknown_fulfillment,
  count(*) filter (where f.id is not null and
    (i.order_id, i.store_id) is distinct from (f.order_id, f.store_id)) as mismatched_membership
from order_items i
left join order_fulfillments f on f.id = i.fulfillment_id;
rollback;
```

这些计数不是自动修复条件。若发现分叉、历史异常或缺依赖，先记录并制定单独处理方案；不直接更新订单归属、插入账本或运行候选安装器。

## 本轮完成与仍待授权

本轮本地审查与隔离 PostgreSQL 演练覆盖完整历史、四步追加、事务回滚、完全重放和不支持分叉拒绝。补充断言直接调用旧 host 的 `verifyAgentAppSchema`：0123 通过，0138 拒绝，防止将数据库升级误认为旧服务透明兼容。迁移测试文件 25 项全部通过，无跳过；相关测试 TypeScript、ESLint 和差异检查通过。未重跑整个订单业务套件。测试使用隔离临时 PostgreSQL，本机临时 Vitest 配置沿用已安装嵌套依赖路径映射，未改生产依赖声明。

真实目标当前基线、依赖、数据量、权限、备份及部署配套尚未确认。本文件不是迁移执行批准或发布批准，也不包含可自动执行真实升级的脚本。后续应先完成兼容运行版本方案和授权只读基线核对，再提交具体迁移/恢复方案供确认。
