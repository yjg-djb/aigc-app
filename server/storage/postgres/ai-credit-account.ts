import type { QueryExecutor } from "../../core/database.ts";
import { experiencePolicyActive } from "./ai-experience-runtime.ts";

export type AiCreditAccountRow = Record<string, unknown>;

/** One idempotent provisioning rule for identity, administration, creation and display.
 * Call before taking an existing profile row lock. Existing balances, expiry, reservations
 * and versions are never rewritten. Terminal identities must never be re-provisioned.
 */
export async function ensureAiCreditAccount(tx: QueryExecutor, userId: string, lock = false): Promise<AiCreditAccountRow | null> {
  const read = async () => (await tx.query<AiCreditAccountRow>(
    `select * from ai_credit_accounts where user_id=$1::uuid${lock ? " for update" : ""}`, [userId],
  )).rows[0] ?? null;
  const existing = await read();
  if (existing) return existing;
  const eligible = `select id from profiles where id=$1::uuid
    and coalesce(to_jsonb(profiles)->>'account_domain','consumer')='consumer'
    and account_status in ('active','suspended','deletion_scheduled')`;
  if (!(await tx.query(eligible, [userId])).rows.length) return null;
  // Preserve the existing budget API's policy: DB starter defaults before experience
  // activation; no extra starter grant once an experience policy is effective.
  let inserted: boolean;
  if (await experiencePolicyActive(tx)) {
    inserted = (await tx.query(`insert into ai_credit_accounts(user_id,available_credits)
      select id,0 from (${eligible}) eligible on conflict(user_id) do nothing returning user_id`, [userId])).rows.length > 0;
  } else {
    inserted = (await tx.query(`insert into ai_credit_accounts(user_id)
      ${eligible} on conflict(user_id) do nothing returning user_id`, [userId])).rows.length > 0;
  }
  // The FK insert may wait behind a terminal lifecycle transition. Recheck under
  // a profile lock AFTER owning the new credit row, preserving credit-before-profile
  // order. Discard only our uncommitted insert if deletion won the race.
  if (inserted && !(await tx.query(`${eligible} for share`, [userId])).rows.length) {
    await tx.query("delete from ai_credit_accounts where user_id=$1::uuid", [userId]);
    return null;
  }
  return read();
}
