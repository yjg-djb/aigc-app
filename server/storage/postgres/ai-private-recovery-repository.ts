import { randomUUID } from "node:crypto";
import { requireAiGenerationLeaseSeconds, requireAiWorkerId } from "../../context/ai-generation.ts";
import { capturePrivateRecoveryClaim, type PrivateRecoveryClaim, type PrivateRecoveryRepository } from "../../context/ai-private-recovery.ts";
import { privateResultError } from "../../context/ai-private-result.ts";
import { requireAgentScope } from "../../context/creative-agent-submission.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";

const conflict = () => privateResultError("AI_PRIVATE_RECOVERY_LEASE_INVALID", 409);
export function createPostgresPrivateRecoveryRepository(database: Database): PrivateRecoveryRepository {
  async function lock(tx: QueryExecutor, claim: PrivateRecoveryClaim) {
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`ai-private-result:${claim.generationId}`]);
    await tx.query("select id from ai_generation_jobs where id=$1::uuid for update", [claim.generationId]);
    const rows = await tx.query(`select c.generation_id from ai_private_recovery_jobs c join ai_generation_jobs j on j.id=c.generation_id
      where c.generation_id=$1::uuid and c.user_id=$2::uuid and c.scope_hash=$3 and c.token=$4::uuid and c.worker_id=$5
      and c.attempt_count=$6 and c.state='leased' and c.lease_until>clock_timestamp() and j.attempt_count=c.attempt_count
      and (j.status='completed' or (j.status='processing' and j.lease_owner=c.worker_id and j.lease_until>clock_timestamp())) for update of c`,
      [claim.generationId, claim.userId, claim.scopeHash, claim.token, claim.workerId, claim.attemptCount]);
    if (!rows.rows.length) throw conflict();
  }
  return {
    async claimNext(scope, worker, seconds) {
      const scopeHash = requireAgentScope(scope), workerId = requireAiWorkerId(worker), leaseSeconds = requireAiGenerationLeaseSeconds(seconds);
      return database.run(async tx => {
        const candidates = await tx.query<{ generation_id: string }>(`select s.generation_id from ai_agent_submissions s
          join ai_generation_jobs j on j.id=s.generation_id and j.user_id=s.user_id
          left join ai_private_recovery_jobs c on c.generation_id=j.id
          where s.scope_hash=$1 and j.provider_invoked and j.mode='live'
          and ((j.status='processing' and j.lease_until<=clock_timestamp()) or (j.status='completed' and c.generation_id is not null))
          and (c.generation_id is null or (c.state in('leased','retry_wait') and c.attempt_count=j.attempt_count and c.next_at<=clock_timestamp() and (c.state<>'leased' or c.lease_until<=clock_timestamp())))
          and exists(select 1 from profiles p where p.id=j.user_id and p.account_status='active')
          and not exists(select 1 from ai_private_results r where r.generation_id=j.id and r.state='revoked')
          and not exists(select 1 from ai_private_publications p where p.generation_id=j.id and p.expires_at<=clock_timestamp())
          order by coalesce(c.next_at,s.created_at),s.generation_id limit 25`, [scopeHash]);
        for (const candidate of candidates.rows) {
          if (!(await tx.query<{ acquired: boolean }>("select pg_try_advisory_xact_lock(hashtextextended($1,0)) as acquired", [`ai-private-result:${candidate.generation_id}`])).rows[0]?.acquired) continue;
          // Same lock order as publication. Recheck all time-dependent predicates after acquiring the job lock.
          const owner = (await tx.query<{ user_id: string }>("select user_id from ai_generation_jobs where id=$1::uuid", [candidate.generation_id])).rows[0];
          if (!owner || !(await tx.query("select id from profiles where id=$1::uuid and account_status='active' for share", [owner.user_id])).rows.length) continue;
          await tx.query("select id from ai_generation_jobs where id=$1::uuid for update", [candidate.generation_id]);
          const row = (await tx.query<{ user_id: string; attempt_count: number; has_publication: boolean; has_receipt: boolean }>(`select j.user_id,j.attempt_count,
            exists(select 1 from ai_private_publications p where p.generation_id=j.id) as has_publication,
            exists(select 1 from ai_agent_private_receipts a where a.generation_id=j.id) as has_receipt
            from ai_generation_jobs j join ai_agent_submissions s on s.generation_id=j.id and s.user_id=j.user_id
            left join ai_private_recovery_jobs c on c.generation_id=j.id
            where j.id=$1::uuid and s.scope_hash=$2 and j.provider_invoked and j.mode='live'
            and ((j.status='processing' and j.lease_until<=clock_timestamp()) or (j.status='completed' and c.generation_id is not null))
            and (c.generation_id is null or (c.state in('leased','retry_wait') and c.attempt_count=j.attempt_count and c.next_at<=clock_timestamp() and (c.state<>'leased' or c.lease_until<=clock_timestamp())))
            and not exists(select 1 from ai_private_results r where r.generation_id=j.id and r.state='revoked')
            and not exists(select 1 from ai_private_publications p where p.generation_id=j.id and p.expires_at<=clock_timestamp())`, [candidate.generation_id, scopeHash])).rows[0];
          if (!row) continue;
          await tx.query("update ai_generation_jobs set lease_owner=$2,lease_until=clock_timestamp()+$3*interval '1 second',updated_at=clock_timestamp() where id=$1::uuid and status='processing'", [candidate.generation_id, workerId, leaseSeconds]);
          const token = randomUUID();
          const saved = (await tx.query<{ attempts: number }>(`insert into ai_private_recovery_jobs(generation_id,user_id,scope_hash,attempt_count,state,token,worker_id,lease_until,attempts,next_at)
            values($1::uuid,$2::uuid,$3,$4,'leased',$5::uuid,$6,clock_timestamp()+$7*interval '1 second',1,clock_timestamp())
            on conflict(generation_id) do update set state='leased',token=excluded.token,worker_id=excluded.worker_id,lease_until=excluded.lease_until,
              attempts=ai_private_recovery_jobs.attempts+1,next_at=clock_timestamp() returning attempts`, [candidate.generation_id, row.user_id, scopeHash, row.attempt_count, token, workerId, leaseSeconds])).rows[0]!;
          return capturePrivateRecoveryClaim({ generationId: candidate.generation_id, userId: row.user_id, scopeHash, attemptCount: row.attempt_count, token, workerId,
            attempt: saved.attempts, hasPublication: row.has_publication, hasReceipt: row.has_receipt });
        }
        return null;
      });
    },
    async assertClaim(value) { const claim = capturePrivateRecoveryClaim(value); await database.run(tx => lock(tx, claim)); },
    async finish(value, outcome) {
      const claim = capturePrivateRecoveryClaim(value);
      if (!["completed", "retry_wait", "needs_review"].includes(outcome)) throw conflict();
      await database.run(async tx => {
        await lock(tx, claim);
        await tx.query("update ai_private_recovery_jobs set state=$2,next_at=clock_timestamp()+interval '60 seconds' where generation_id=$1::uuid", [claim.generationId, outcome]);
        // Only release our still-current processing attempt. Never rewrite a completed generation or settle credits here.
        await tx.query("update ai_generation_jobs set lease_until=clock_timestamp(),updated_at=clock_timestamp() where id=$1::uuid and status='processing' and lease_owner=$2 and attempt_count=$3", [claim.generationId, claim.workerId, claim.attemptCount]);
      });
    },
  };
}
