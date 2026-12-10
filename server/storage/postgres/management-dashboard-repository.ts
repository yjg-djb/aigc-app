import { storeAccountPredicate } from "./management-store-scope.ts";
import type { Database } from "../../core/database.ts";
import type { ManagementDashboardRepository, ManagementMetric } from "../../context/management-dashboard.ts";
import { merchantCatalogError } from "../../context/merchant-catalog.ts";

// Plain-language definitions: merchants read these on the dashboard.
const definitions = [
  ["awaiting_shipment", "待发货", "已付款、还没有发货的本店订单"],
  ["open_after_sales", "待处理售后", "还没有结束的本店售后申请"],
  ["low_stock", "低库存规格", "库存不高于预警值的规格"],
  ["rejected_products", "被驳回商品", "平台审核没有通过、需要修改后重新提交的商品"],
  ["products", "商品总数", "本店全部商品，包括草稿、待审核和已下架"],
  ["active_products", "已上架商品", "正在 APP 市场展示的商品"],
  ["pending_products", "待审核商品", "已提交、等待平台审核的商品"],
  ["fulfillments", "未完成订单", "还没有完成、取消或退款的本店订单（含未付款）"],
  ["licenses", "有效 IP 授权", "当前在有效期内的 IP 授权"],
] as const;

export function createPostgresManagementDashboardRepository(database: Database, independentAccounts = false, scopedDashboard = false): ManagementDashboardRepository {
  return {
    readMerchant(accountId, storeId) {
      return database.run(async tx => {
        // Resolve ownership in the database, including when a caller supplies a store ID.
        // The lock keeps revocation/disable from racing the snapshot in this transaction.
        const stores = await tx.query<{ id: string }>(
          scopedDashboard ? "select store_id id from ido_management_book.dashboard_actor('store.dashboard') where actor_id=$1::uuid and ($2::uuid is null or store_id=$2::uuid)" : `select id from stores where ${storeAccountPredicate(independentAccounts,"stores.id","stores.owner_id","$1::uuid")} and status='active' and ($2::uuid is null or id=$2::uuid) order by id for share`,
          [accountId, storeId],
        );
        if (!stores.rows.length) throw merchantCatalogError("没有该店铺的管理权限或店铺已停用", 403, "ACTIVE_STORE_REQUIRED");
        if (stores.rows.length !== 1) throw merchantCatalogError("请明确选择要管理的店铺", 409, "MERCHANT_STORE_REQUIRED");
        const id = stores.rows[0]!.id;
        const row = scopedDashboard ? (await tx.query<{report:Record<string,unknown>|null}>("select ido_store_book.dashboard($1,$2) report", [accountId,id])).rows[0]?.report : (await tx.query<Record<string, unknown>>(
          `select now() as checked_at,
          (select count(*) from products where store_id=$1::uuid) as products,
          (select count(*) from products where store_id=$1::uuid and status='active') as active_products,
          (select count(*) from products where store_id=$1::uuid and status='pending_review') as pending_products,
          (select count(*) from product_variants v join products p on p.id=v.product_id where p.store_id=$1::uuid and p.status='active' and coalesce(v.manufacturing_spec->>'sale_paused','false')<>'true' and v.stock<=v.low_stock_threshold) as low_stock,
          (select count(*) from order_fulfillments where store_id=$1::uuid and status not in ('completed','cancelled','refunded')) as fulfillments,
          (select count(*) from policy_governance_resources where resource_type='ip_license' and payload->>'licensee_store_id'=$1::text and status='active' and (payload->>'starts_at')::timestamptz<=now() and (payload->>'expires_at')::timestamptz>now()) as licenses,
          (select count(*) from order_fulfillments where store_id=$1::uuid and status in ('paid','processing')) as awaiting_shipment,
          (select count(*) from after_sale_requests where store_id=$1::uuid and status not in ('refund_confirmed','resolved','rejected','withdrawn') and coalesce(consumer_evidence->>'_awaiting_initial_evidence','false')<>'true') as open_after_sales,
          (select count(*) from products where store_id=$1::uuid and status='rejected') as rejected_products,
          (select count(*) from order_fulfillments f join orders o on o.id=f.order_id where f.store_id=$1::uuid and o.created_at>=(date_trunc('day',now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai')) as today_orders,
          (select coalesce(sum(f.subtotal),0) from order_fulfillments f join orders o on o.id=f.order_id where f.store_id=$1::uuid and o.paid_at>=(date_trunc('day',now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai') and f.status not in ('cancelled','refunded')) as today_sales,
          (select qualification_expires_at from stores where id=$1::uuid) as qualification_expires_at`, [id])).rows[0];
        if (!row) throw new Error("店铺看板查询未返回结果");
        const metrics: ManagementMetric[] = definitions.map(([key, label, definition]) => {
          const value = Number(row[key]);
          if (!Number.isSafeInteger(value) || value < 0) throw new Error("店铺看板统计无效");
          return { key, label, value, definition };
        });
        const todayOrders = Number(row.today_orders), todaySales = Number(row.today_sales);
        if (!Number.isSafeInteger(todayOrders) || todayOrders < 0 || !Number.isFinite(todaySales) || todaySales < 0) throw new Error("店铺看板统计无效");
        return { scope: "merchant", store_id: id, checked_at: new Date(String(row.checked_at)).toISOString(), period: "current_snapshot", metrics,
          today: { orders: todayOrders, sales: Math.round(todaySales * 100) / 100, currency: "CNY" },
          qualification_expires_at: row.qualification_expires_at ? new Date(String(row.qualification_expires_at)).toISOString() : null };
      });
    },
  };
}
