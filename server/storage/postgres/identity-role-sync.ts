import type { AccountRole } from "../../context/account.ts";
import type { QueryExecutor } from "../../core/database.ts";

/** Request-time identity synchronization cannot restore a previously disabled administrator.
 * Reactivation requires an explicit authorized update of the existing role row. A refreshed
 * token is still identity synchronization, not a new local authorization decision.
 */
export async function synchronizeIdentityRole(
  transaction: QueryExecutor,
  accountId: string,
  role: AccountRole,
  replacePriorIdentityRoles = false,
): Promise<void> {
  if (replacePriorIdentityRoles) {
    await transaction.query(`
      update account_roles set active=false,updated_at=now()
      where user_id=$1 and source='identity_provider' and role<>$2
    `,[accountId,role]);
  }
  await transaction.query(`
    insert into account_roles(user_id,role,active,source)
    values($1::uuid,$2,true,'identity_provider')
    on conflict(user_id,role) do update set
      active=true,
      source=case when $3::boolean then excluded.source else account_roles.source end,
      updated_at=now()
    where account_roles.role<>'admin' or account_roles.active
  `,[accountId,role,replacePriorIdentityRoles]);
}
