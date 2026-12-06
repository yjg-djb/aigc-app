import type { QueryExecutor } from "../../core/database.ts";

export async function lockRefundActor(tx: QueryExecutor, actorId: string, isolated: boolean, manage = true): Promise<boolean> {
  if (isolated) {
    const result = await tx.query<{ allowed: boolean }>(
      "select ido_alipay_runtime.lock_active_finance_actor($1::uuid,$2) allowed", [actorId, manage]);
    return result.rows[0]?.allowed === true;
  }
  const result = await tx.query(`select p.id from profiles p join account_roles r on r.user_id=p.id
    where p.id=$1::uuid and p.account_status='active' and r.role='admin' and r.active=true for share of p,r`, [actorId]);
  return result.rows.length === 1;
}
