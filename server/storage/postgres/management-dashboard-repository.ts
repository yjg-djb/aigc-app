import { storeAccountPredicate } from "./management-store-scope.ts";
import type { Database } from "../../core/database.ts";
import type { ManagementDashboardRepository, ManagementMetric } from "../../context/management-dashboard.ts";
import { merchantCatalogError } from "../../context/merchant-catalog.ts";

const definitions = [
  ["products", "商品总数", "本店所有状态商品，包含草稿、待审核及下架商品"],
  ["active_products", "已上架商品", "本店 status=active 的商品；可购买性仍受规格库存及授权规则约束"],
  ["pending_products", "待审核商品", "本店 status=pending_review 的商品"],
  ["low_stock", "低库存规格", "本店未删除规格中 stock 不高于 low_stock_threshold 的规格数量"],
  ["fulfillments", "待完成履约", "本店履约中非 completed、cancelled、refunded 的记录，不按跨店订单总数计数"],
  ["licenses", "有效 IP 授权", "本店 active 授权且当前数据库时间在 starts_at（含）至 expires_at（不含）内"],
] as const;

export function createPostgresManagementDashboardRepository(database: Database, independentAccounts = false): ManagementDashboardRepository {
  return {
    readMerchant(accountId, storeId) {
      return database.run(async tx => {
        // Resolve ownership in the database, including when a caller supplies a store ID.
        // The lock keeps revocation/disable from racing the snapshot in this transaction.
        const stores = await tx.query<{ id: string }>(
          `select id from stores where ${storeAccountPredicate(independentAccounts,"stores.id","stores.owner_id","$1::uuid")} and status='active' and ($2::uuid is null or id=$2::uuid) order by id for share`,
          [accountId, storeId],
        );
        if (!stores.rows.length) throw merchantCatalogError("没有该店铺的管理权限或店铺已停用", 403, "ACTIVE_STORE_REQUIRED");
        if (stores.rows.length !== 1) throw merchantCatalogError("请明确选择要管理的店铺", 409, "MERCHANT_STORE_REQUIRED");
        const id = stores.rows[0]!.id;
        const result = await tx.query<Record<string, unknown>>(`select now() as checked_at,
          (select count(*) from products where store_id=$1::uuid) as products,
          (select count(*) from products where store_id=$1::uuid and status='active') as active_products,
          (select count(*) from products where store_id=$1::uuid and status='pending_review') as pending_products,
          (select count(*) from product_variants v join products p on p.id=v.product_id where p.store_id=$1::uuid and v.stock<=v.low_stock_threshold) as low_stock,
          (select count(*) from order_fulfillments where store_id=$1::uuid and status not in ('completed','cancelled','refunded')) as fulfillments,
          (select count(*) from policy_governance_resources where resource_type='ip_license' and payload->>'licensee_store_id'=$1::text and status='active' and (payload->>'starts_at')::timestamptz<=now() and (payload->>'expires_at')::timestamptz>now()) as licenses`, [id]);
        const row = result.rows[0];
        if (!row) throw new Error("店铺看板查询未返回结果");
        const metrics: ManagementMetric[] = definitions.map(([key, label, definition]) => {
          const value = Number(row[key]);
          if (!Number.isSafeInteger(value) || value < 0) throw new Error("店铺看板统计无效");
          return { key, label, value, definition };
        });
        return { scope: "merchant", store_id: id, checked_at: new Date(String(row.checked_at)).toISOString(), period: "current_snapshot", metrics };
      });
    },
  };
}
