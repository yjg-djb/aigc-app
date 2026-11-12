import { createHash } from "node:crypto";
import type { Database } from "../../core/database.ts";
import { assertDeletionCompletion, assertDeletionIntent, type DeletionCompletion, type DeletionIntent } from "../../context/account-deletion-recovery.ts";
import { accountDeletionBlockers } from "./account-deletion-execution.ts";
import { assertDisplayErasureCoverage, displayTasksPending } from "./account-display-erasure.ts";

/** Repairs the only crash gap: DB erasure committed, but the external completion record did not.
 * The immutable intent retained the identity mapping before profiles was anonymised.
 */
export async function inspectAccountDeletionCompletion(database: Database, intent: DeletionIntent): Promise<DeletionCompletion | null> {
  assertDeletionIntent(intent);
  const rows = (await database.query<{ user_id: string; status: string; account_status: string; event_at: Date | string | null;
    counts: Record<string, number> | null }>(`select r.user_id,r.status,p.account_status,e.created_at event_at,e.summary->'counts' counts
    from account_deletion_requests r join profiles p on p.id=r.user_id
    left join account_security_events e on e.user_id=p.id and e.event_type='deletion.completed' and e.summary->>'request_id'=r.id::text
    where r.id=$1::uuid`, [intent.requestId])).rows;
  if (rows.length === 0) throw Error("DELETION_JOURNAL_DATABASE_REQUEST_MISSING");
  if (rows.length !== 1 || rows[0]!.user_id !== intent.userId) throw Error("DELETION_JOURNAL_DATABASE_CONFLICT");
  const row = rows[0]!;
  if (row.status === "executing" && row.account_status === "deletion_executing" && row.event_at === null) return null;
  if (row.status !== "completed" || row.account_status !== "deleted" || row.event_at === null || row.counts === null)
    throw Error("DELETION_JOURNAL_DATABASE_CONFLICT");
  const completion = { completedAt: new Date(row.event_at).toISOString(), counts: row.counts };
  assertDeletionCompletion(completion); return completion;
}

/** Recovery-only primitive. Caller must own an isolated restore and keep ALL writers/admission stopped.
 * Exact journal identity is mandatory; no phone/email lookup, cooling-off claim, automatic cancellation or revival.
 * A completed intent is already past the cooling-off decision, even if the restored snapshot predates the request.
 */
export async function prepareAccountDeletionReplay(database: Database, intent: DeletionIntent): Promise<"execute" | "completed" | "absent"> {
  assertDeletionIntent(intent);
  return database.run(async tx => {
    await tx.query("set local lock_timeout='3s'"); await tx.query("set local statement_timeout='30s'");
    await tx.query("select pg_advisory_xact_lock(hashtextextended('account-deletion-recovery-v1',0))");
    const covered = await assertDisplayErasureCoverage(tx);
    const profile = (await tx.query<{ account_status: string; identity_issuer: string | null; identity_subject: string | null }>(
      "select account_status,identity_issuer,identity_subject from profiles where id=$1::uuid for update", [intent.userId])).rows[0];
    const request = (await tx.query<{ user_id: string; status: string }>(
      "select user_id,status from account_deletion_requests where id=$1::uuid for update", [intent.requestId])).rows[0];
    if (request && request.user_id !== intent.userId) throw Error("DELETION_REPLAY_REQUEST_OWNER_CONFLICT");
    if (!profile) { if (request) throw Error("DELETION_REPLAY_PROFILE_MISSING"); return "absent"; }
    if (profile.account_status === "deleted") {
      if (!request || request.status !== "completed" || profile.identity_subject !== null || profile.identity_issuer !== null)
        throw Error("DELETION_REPLAY_COMPLETION_CONFLICT");
      return "completed";
    }
    if (profile.identity_issuer !== intent.identityIssuer || profile.identity_subject !== intent.identitySubject)
      throw Error("DELETION_REPLAY_IDENTITY_CONFLICT");
    if (!["active", "deletion_scheduled", "deletion_executing"].includes(profile.account_status)
      || (request && !["scheduled", "executing"].includes(request.status))) throw Error("DELETION_REPLAY_STATE_CONFLICT");
    const other = await tx.query("select id from account_deletion_requests where user_id=$1::uuid and id<>$2::uuid and status in ('scheduled','executing','completed') limit 1",
      [intent.userId, intent.requestId]);
    if (other.rowCount !== 0) throw Error("DELETION_REPLAY_OTHER_REQUEST_CONFLICT");
    const blockers = await accountDeletionBlockers(tx, intent.userId);
    if (blockers.length) throw Error("DELETION_REPLAY_BUSINESS_CONFLICT");
    if (covered && await displayTasksPending(tx, intent.userId)) throw Error("DELETION_REPLAY_DISPLAY_TASKS_PENDING");
    if (!request) await tx.query(`insert into account_deletion_requests(id,user_id,subject_hash,status,scheduled_for)
      values($1::uuid,$2::uuid,$3,'executing',$4::timestamptz)`, [intent.requestId, intent.userId,
      createHash("sha256").update(intent.userId).digest("hex"), intent.preparedAt]);
    else await tx.query("update account_deletion_requests set status='executing',version=version+1,updated_at=now() where id=$1::uuid and status='scheduled'", [intent.requestId]);
    await tx.query("update profiles set account_status='deletion_executing',updated_at=now() where id=$1::uuid and account_status<>'deletion_executing'", [intent.userId]);
    return "execute";
  });
}
