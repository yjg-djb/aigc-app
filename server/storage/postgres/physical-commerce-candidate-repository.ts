import type { Database } from "../../core/database.ts";
import { paymentError } from "../../context/payment.ts";
import type { PhysicalCommerceRepositories } from "../../orchestration/physical-commerce-candidate.ts";

/** Routing hints only. Selected channel repositories recheck all bindings under their own locks. */
export function createPostgresPhysicalCommerceCandidateRepository(database: Database): PhysicalCommerceRepositories["refundRouting"] {
  return { resolve(actorId, kind, id) {
    return database.run(async tx => {
      const admins = await tx.query(`select p.id from profiles p join account_roles r on r.user_id=p.id
        where p.id=$1::uuid and p.account_status='active' and r.role='admin' and r.active=true for share of p,r`, [actorId]);
      if (admins.rows.length !== 1) throw paymentError("退款管理权限不可用", 403, "PHYSICAL_COMMERCE_REFUND_ADMIN_REQUIRED");
      const rows = kind === "refund"
        ? (await tx.query<{ provider: string }>(`select r.provider from payment_refunds r join payments p on p.id=r.payment_id
            where r.id=$1::uuid and r.provider=p.provider and r.order_id=p.order_id limit 2`, [id])).rows
        : (await tx.query<{ provider: string }>(`select p.provider from after_sale_requests s join payments p on p.order_id=s.order_id
            where s.id=$1::uuid and p.status in ('succeeded','partially_refunded','refunded')
            and (not exists(select 1 from payment_refunds r where r.after_sale_id=s.id)
              or exists(select 1 from payment_refunds r where r.after_sale_id=s.id and r.payment_id=p.id and r.provider=p.provider)) limit 2`, [id])).rows;
      if (rows.length !== 1) throw paymentError("原退款支付记录不明确", 409, "PHYSICAL_COMMERCE_REFUND_SOURCE_UNAVAILABLE");
      return rows[0]!.provider;
    });
  } };
}
