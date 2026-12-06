import { ensureAiCreditAccount } from "./ai-credit-account.ts";
import type { QueryExecutor } from "../../core/database.ts";
import { accountError, type IdentityPrincipal } from "../../context/account.ts";
import { managementAccountId } from "../../context/management-account.ts";

/** Shared by explicit provisioning and request-time sync. Must precede profile/store row locks. */
export async function lockIdentityProfileKeys(transaction: QueryExecutor, identity: Pick<IdentityPrincipal, "accountId" | "issuer" | "subject">): Promise<void> {
  const keys = [`identity-profile:account:${identity.accountId.toLowerCase()}`,
    `identity-profile:identity:${JSON.stringify([identity.issuer, identity.subject])}`].sort();
  for (const key of keys) await transaction.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [key]);
}

/** Call inside the profile upsert's transaction, before any profile/role writes.
 * Both unique identities are serialized across repositories without retrying a failed transaction.
 * Explicit management provisioning owns creation of store/platform profiles.
 */
export async function lockIdentityProfile(transaction: QueryExecutor, principal: IdentityPrincipal, options: { provisionAiCredits?: boolean } = {}): Promise<void> {
  const domain = principal.accountDomain ?? "consumer";
  const conflict = () => accountError("账号身份与已登记资料不一致", 409, "ACCOUNT_IDENTITY_CONFLICT");
  if (domain !== "consumer" && principal.accountId !== managementAccountId(domain, principal.issuer, principal.subject)) throw conflict();
  // Identity synchronization and account provisioning share the caller's RLS-scoped transaction.
  await transaction.query("select set_config('app.account_id',$1,true)", [principal.accountId]);
  await lockIdentityProfileKeys(transaction, principal);
  if (options.provisionAiCredits !== false) await ensureAiCreditAccount(transaction, principal.accountId);
  const profile = (await transaction.query<{
    domain: string; identity_issuer: string | null; identity_subject: string | null;
  }>(`select coalesce(to_jsonb(p)->>'account_domain','consumer') as domain,identity_issuer,identity_subject
      from profiles p where id=$1::uuid for update`, [principal.accountId])).rows[0];
  if (!profile && domain !== "consumer") throw conflict();
  if (profile && (profile.domain !== domain
    || profile.identity_issuer !== null && profile.identity_issuer !== principal.issuer
    || profile.identity_subject !== null && profile.identity_subject !== principal.subject)) throw conflict();
  const owner = (await transaction.query<{ id: string }>(
    "select id from profiles where identity_issuer=$1 and identity_subject=$2", [principal.issuer, principal.subject])).rows[0];
  if (owner && owner.id !== principal.accountId.toLowerCase()) throw conflict();
}
