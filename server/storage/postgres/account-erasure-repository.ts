import { randomUUID } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { AccountErasureError, erasureSteps, type AccountErasureClaim, type AccountErasureRepository, type AccountErasureStep } from "../../context/account-erasure.ts";

/** Explicit candidate schema; never appended to the mainline migrations or applied at API startup. */
export const accountErasureSql = `
create schema account_erasure;
create table account_erasure.jobs (
 request_id uuid primary key references public.account_deletion_requests(id) on delete restrict,
 user_id uuid not null references public.profiles(id) on delete restrict,
 next_step text not null check(next_step in ('private_data','identity','database','completed')),
 state text not null check(state in ('ready','leased','attention_required','completed','restore_superseded')),
 token uuid, lease_until timestamptz, error_code text,
 next_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 check ((state='leased')=(token is not null and lease_until is not null)),
 check ((state='completed')=(next_step='completed') or state='restore_superseded')
);
-- A restore replay has a NEW request and fresh proofs. Old completion evidence is never
-- reset/relabelled as valid for the restored source. Only one live job per owner remains.
create unique index account_erasure_one_live_owner on account_erasure.jobs(user_id) where state not in('completed','restore_superseded');
revoke all on schema account_erasure from public;
revoke all on all tables in schema account_erasure from public;
`;
const conflict = () => new AccountErasureError("ACCOUNT_ERASURE_CLAIM_INVALID");
interface Row {
  request_id: string; user_id: string; token: string; next_step: AccountErasureStep;
  identity_issuer: string; identity_subject: string;
}
/** Required coverage guard executes under the profile lock. It must reject unknown data domains/active work.
 * No production assembly supplies this guard yet; installing this ledger does not enable deletion. */
export function createPostgresAccountErasureRepository(database: Database, coverage: {
  verify(transaction: QueryExecutor, userId: string): Promise<void>;
}): AccountErasureRepository {
  async function locked(tx: QueryExecutor, claim: AccountErasureClaim) {
    // Keep lock order identical to claim/cancel: profile before deletion request before job.
    const profile = (await tx.query<{ account_status: string; identity_issuer: string; identity_subject: string }>(
      "select account_status,identity_issuer,identity_subject from profiles where id=$1::uuid for update", [claim.userId])).rows[0];
    if (!profile || profile.account_status !== "deletion_executing" || profile.identity_issuer !== claim.identity.issuer
      || profile.identity_subject !== claim.identity.subject) throw conflict();
    const request = (await tx.query("select id from account_deletion_requests where id=$1::uuid and user_id=$2::uuid and status='executing' for update", [claim.requestId, claim.userId])).rows[0];
    if (!request) throw conflict();
    const job = (await tx.query(`select request_id from account_erasure.jobs where request_id=$1::uuid and user_id=$2::uuid
      and next_step=$3 and token=$4::uuid and state='leased' and lease_until>clock_timestamp() for update`,
    [claim.requestId, claim.userId, claim.nextStep, claim.token])).rows[0];
    if (!job) throw conflict();
  }
  return {
    async claim() {
      return database.run(async tx => {
        // The request is deliberately not locked first: cancel locks the profile first.
        const ids = (await tx.query<{ id: string; user_id: string }>(`select d.id,d.user_id from account_deletion_requests d
          left join account_erasure.jobs j on j.request_id=d.id
          where d.user_id is not null and d.scheduled_for<=clock_timestamp()
          and (d.status='scheduled' and j.request_id is null or d.status='executing' and
            (j.state='ready' and j.next_at<=clock_timestamp() or j.state='leased' and j.lease_until<=clock_timestamp()))
          order by d.scheduled_for,d.id limit 20`)).rows;
        for (const candidate of ids) {
          const profile = (await tx.query<{ account_status: string; identity_issuer: string | null; identity_subject: string | null; domain: string }>(
            `select account_status,identity_issuer,identity_subject,coalesce(to_jsonb(p)->>'account_domain','consumer') as domain
              from profiles p where id=$1::uuid for update skip locked`, [candidate.user_id])).rows[0];
          if (!profile) continue;
          const request = (await tx.query<{ status: string }>(`select status from account_deletion_requests
            where id=$1::uuid and user_id=$2::uuid and scheduled_for<=clock_timestamp() for update`, [candidate.id, candidate.user_id])).rows[0];
          if (!request || !["scheduled", "executing"].includes(request.status)) continue;
          if (profile.domain !== "consumer" || !profile.identity_issuer || !profile.identity_subject
            || profile.account_status !== (request.status === "scheduled" ? "deletion_scheduled" : "deletion_executing")) throw conflict();
          // Role/store checks are repeated because they may change during the cancellable period.
          const privileged = (await tx.query(`select 1 where exists(select 1 from account_roles where user_id=$1::uuid and active and role<>'consumer')
            or exists(select 1 from stores where owner_id=$1::uuid)`, [candidate.user_id])).rows[0];
          if (privileged) throw new AccountErasureError("ACCOUNT_ERASURE_MANAGEMENT_TRANSFER_REQUIRED");
          await coverage.verify(tx, candidate.user_id);
          await tx.query(`insert into account_erasure.jobs(request_id,user_id,next_step,state)
            values($1::uuid,$2::uuid,'private_data','ready') on conflict(request_id) do nothing`, [candidate.id, candidate.user_id]);
          const token = randomUUID();
          const row = (await tx.query<Row>(`update account_erasure.jobs set state='leased',token=$3::uuid,
            lease_until=clock_timestamp()+interval '2 minutes',error_code=null,updated_at=clock_timestamp()
            where request_id=$1::uuid and user_id=$2::uuid and (state='ready' and next_at<=clock_timestamp() or state='leased' and lease_until<=clock_timestamp())
            returning request_id,user_id,next_step,token`, [candidate.id, candidate.user_id, token])).rows[0];
          if (!row) continue;
          await tx.query("update profiles set account_status='deletion_executing',updated_at=clock_timestamp() where id=$1::uuid", [row.user_id]);
          await tx.query("update account_deletion_requests set status='executing',version=version+1,updated_at=clock_timestamp() where id=$1::uuid and status='scheduled'", [row.request_id]);
          return { requestId: row.request_id, userId: row.user_id, token: row.token, nextStep: row.next_step,
            identity: { issuer: profile.identity_issuer, subject: profile.identity_subject } };
        }
        return null;
      });
    },
    async assertClaim(claim) { await database.run(tx => locked(tx, claim)); },
    async advance(claim) {
      await database.run(async tx => {
        await locked(tx, claim);
        const next: AccountErasureStep | "completed" = claim.nextStep === "database" ? "completed" : erasureSteps[erasureSteps.indexOf(claim.nextStep) + 1]!;
        if (next === "completed") {
          // Personal records are erased by the required data adapter. This minimal FK tombstone cannot log in.
          await tx.query(`update profiles set account_status='deleted',display_name='',bio=null,avatar_url=null,email=null,
            identity_issuer=null,identity_subject=null,profile_version=profile_version+1,updated_at=clock_timestamp() where id=$1::uuid`, [claim.userId]);
          await tx.query("update account_deletion_requests set status='completed',version=version+1,updated_at=clock_timestamp() where id=$1::uuid", [claim.requestId]);
        }
        await tx.query(`update account_erasure.jobs set next_step=$2,state=$3,token=null,lease_until=null,next_at=clock_timestamp(),updated_at=clock_timestamp()
          where request_id=$1::uuid`, [claim.requestId, next, next === "completed" ? "completed" : "ready"]);
      });
    },
    async defer(claim, nextCheckAt) {
      if (!Number.isFinite(Date.parse(nextCheckAt))) throw new AccountErasureError("ACCOUNT_ERASURE_NEXT_CHECK_INVALID");
      await database.run(async tx => {
        await locked(tx, claim);
        const result = await tx.query(`update account_erasure.jobs set state='ready',token=null,lease_until=null,
          next_at=greatest(clock_timestamp()+interval '1 second',$2::timestamptz),updated_at=clock_timestamp()
          where request_id=$1::uuid and $2::timestamptz<=clock_timestamp()+interval '1 day'`, [claim.requestId, nextCheckAt]);
        if (result.rowCount !== 1) throw new AccountErasureError("ACCOUNT_ERASURE_NEXT_CHECK_INVALID");
      });
    },
    async fail(claim, code) {
      if (!/^ACCOUNT_ERASURE_[A-Z_]{1,100}$/u.test(code)) throw conflict();
      await database.run(async tx => {
        await locked(tx, claim);
        await tx.query(`update account_erasure.jobs set state='attention_required',error_code=$2,token=null,lease_until=null,
          updated_at=clock_timestamp() where request_id=$1::uuid`, [claim.requestId, code]);
        // Keep the profile frozen and the request executing. Failure never restores access or signals completion.
      });
    },
  };
}
