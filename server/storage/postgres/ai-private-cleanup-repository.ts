import {isAgentSchedulerDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {createSchedulerResultCleanup} from "./agent-scheduler-asset-cleanup.ts";
import { assertPrivateStorageIdentity, requirePrivateStorageIdentity } from "../../context/ai-private-storage-identity.ts";
import { randomUUID } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { requireAiGenerationLeaseSeconds, requireAiWorkerId } from "../../context/ai-generation.ts";
import { capturePrivateCleanupClaim, type PrivateCleanupClaim, type PrivateCleanupRepository } from "../../context/ai-private-cleanup.ts";
import { privateResultError } from "../../context/ai-private-result.ts";
import type { PrivateOwnershipBlock, PrivateOwnershipBlockPage } from "../../context/ai-private-operations.ts";
import { privateResultId } from "../../context/ai-private-result.ts";

const conflict = () => privateResultError("AI_PRIVATE_CLEANUP_LEASE_INVALID", 409);
// Publication takes precedence even when its identity is NULL: never fall back to another record.
const ownershipSources = `with ownership as (
  select s.*,case when p.generation_id is not null then p.storage_identity else r.storage_identity end as storage_identity
  from ai_private_cleanup_sources s left join ai_private_publications p on p.generation_id=s.generation_id
  left join ai_private_results r on r.generation_id=s.generation_id
)`;

/** Read-only operational evidence. Immutable legacy rows stay unbound; no lease or object IO is attempted. */
export async function readPrivateCleanupOwnershipBlocks(database: QueryExecutor, limit = 25) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw privateResultError("AI_PRIVATE_CLEANUP_POLICY_INVALID", 500);
  return (await database.query<{ generationId: string; state: "needs_review"; reason: "original_identity_missing" | "cleanup_identity_mismatch" }>(`${ownershipSources}
    select s.generation_id as "generationId",'needs_review' as state,
      case when s.storage_identity is null then 'original_identity_missing' else 'cleanup_identity_mismatch' end as reason
    from ownership s left join ai_private_cleanup_jobs c on c.generation_id=s.generation_id
    where s.eligible_at<=clock_timestamp() and (s.storage_identity is null or
      (c.generation_id is not null and c.storage_identity is distinct from s.storage_identity))
    order by s.eligible_at,s.generation_id limit $1`, [limit])).rows;
}

/** UUID keyset pagination includes legacy results with no Agent submission. Caller must authorize the administrator. */
export async function pagePrivateCleanupOwnershipBlocks(database: QueryExecutor, limit: number, after: string | null): Promise<PrivateOwnershipBlockPage> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw privateResultError("AI_PRIVATE_OPERATIONS_INPUT_INVALID", 400);
  const cursor = after === null ? null : privateResultId(after);
  const rows = (await database.query<PrivateOwnershipBlock>(`${ownershipSources}
    select s.generation_id as "generationId",'needs_review' as state,
      case when s.storage_identity is null then 'original_identity_missing' else 'cleanup_identity_mismatch' end as reason,
      case when exists(select 1 from ai_agent_submissions a where a.generation_id=s.generation_id and a.scope_hash is not null)
        then 'recorded' else 'missing' end as "agentScope"
    from ownership s left join ai_private_cleanup_jobs c on c.generation_id=s.generation_id
    where s.eligible_at<=clock_timestamp() and ($1::uuid is null or s.generation_id>$1::uuid)
      and (s.storage_identity is null or (c.generation_id is not null and c.storage_identity is distinct from s.storage_identity))
    order by s.generation_id limit $2`, [cursor, limit + 1])).rows;
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? items.at(-1)!.generationId : null };
}
export function createPostgresPrivateCleanupRepository(database: Database): PrivateCleanupRepository {
  if(isAgentSchedulerDatabase(database))return createSchedulerResultCleanup(database,"primary");
  async function eligible(tx: QueryExecutor, id: string) {
    await tx.query("select id from ai_generation_jobs where id=$1::uuid for share", [id]);
    return (await tx.query<{ generation_id: string; user_id: string; object_key: string; storage_identity: string | null }>("select s.generation_id,s.user_id,s.object_key,case when p.generation_id is not null then p.storage_identity else r.storage_identity end as storage_identity from ai_private_cleanup_sources s left join ai_private_publications p on p.generation_id=s.generation_id left join ai_private_results r on r.generation_id=s.generation_id where s.generation_id=$1::uuid and s.eligible_at<=clock_timestamp()", [id])).rows[0];
  }
  async function locked(tx: QueryExecutor, claim: PrivateCleanupClaim) {
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`ai-private-result:${claim.generationId}`]);
    const source = await eligible(tx, claim.generationId);
    if (!source || source.user_id !== claim.userId || source.object_key !== claim.objectKey) throw conflict();
    assertPrivateStorageIdentity(source.storage_identity, claim.storageIdentity);
    const row = (await tx.query(`select generation_id from ai_private_cleanup_jobs where generation_id=$1::uuid and user_id=$2::uuid and object_key=$3
      and storage_identity=$6 and state='leased' and token=$4::uuid and worker_id=$5 and lease_until>clock_timestamp() for update`, [claim.generationId, claim.userId, claim.objectKey, claim.token, claim.workerId, claim.storageIdentity])).rows[0];
    if (!row) throw conflict();
  }
  return {
    async claimNext(worker, seconds) {
      const workerId = requireAiWorkerId(worker), leaseSeconds = requireAiGenerationLeaseSeconds(seconds);
      return database.run(async tx => {
        const candidates = await tx.query<{ generation_id: string }>(`${ownershipSources}
          select s.generation_id from ownership s left join ai_private_cleanup_jobs c on c.generation_id=s.generation_id
          where s.eligible_at<=clock_timestamp() and s.storage_identity is not null
          and (c.generation_id is null or c.storage_identity=s.storage_identity)
          and (c.generation_id is null or (c.next_at<=clock_timestamp() and (c.state<>'leased' or c.lease_until<=clock_timestamp())))
          order by coalesce(c.next_at,s.eligible_at),s.generation_id limit 25`);
        for (const candidate of candidates.rows) {
          const acquired = (await tx.query<{ acquired: boolean }>("select pg_try_advisory_xact_lock(hashtextextended($1,0)) as acquired", [`ai-private-result:${candidate.generation_id}`])).rows[0]?.acquired;
          if (!acquired) continue;
          const source = await eligible(tx, candidate.generation_id); if (!source || source.storage_identity === null) continue;
          const current = (await tx.query<{ due: boolean; storage_identity: string | null }>("select storage_identity,next_at<=clock_timestamp() and (state<>'leased' or lease_until<=clock_timestamp()) as due from ai_private_cleanup_jobs where generation_id=$1::uuid for update", [source.generation_id])).rows[0];
          if (current && (!current.due || current.storage_identity !== source.storage_identity)) continue;
          const claim = capturePrivateCleanupClaim({ generationId: source.generation_id, userId: source.user_id, objectKey: source.object_key, storageIdentity: requirePrivateStorageIdentity(source.storage_identity), token: randomUUID(), workerId });
          await tx.query(`insert into ai_private_cleanup_jobs(generation_id,user_id,object_key,state,token,worker_id,lease_until,attempts,next_at,storage_identity)
            values($1::uuid,$2::uuid,$3,'leased',$4::uuid,$5,clock_timestamp()+$6*interval '1 second',1,clock_timestamp(),$7)
            on conflict(generation_id) do update set state='leased',token=excluded.token,worker_id=excluded.worker_id,lease_until=excluded.lease_until,
              attempts=ai_private_cleanup_jobs.attempts+1,next_at=clock_timestamp()`, [claim.generationId, claim.userId, claim.objectKey, claim.token, workerId, leaseSeconds, claim.storageIdentity]);
          return claim;
        }
        return null;
      });
    },
    async assertClaim(value) { const claim = capturePrivateCleanupClaim(value); await database.run(tx => locked(tx, claim)); },
    async finish(value, outcome) {
      const claim = capturePrivateCleanupClaim(value);
      if (outcome !== "retry" && outcome !== "absence_observed") throw conflict();
      await database.run(async tx => {
        await locked(tx, claim);
        await tx.query("update ai_private_cleanup_jobs set state=$2,next_at=clock_timestamp()+$3*interval '1 second' where generation_id=$1::uuid", [claim.generationId, outcome, outcome === "retry" ? 60 : 86400]);
      });
    },
  };
}
