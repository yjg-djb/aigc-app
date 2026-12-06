import {originalPublication,finishPublication} from "../../candidates/agent-publication-db.ts";
import {isAgentSchedulerDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {agentExecutionLease} from "../../candidates/agent-execution-lease.ts";
import { requirePrivateStorageIdentity, assertPrivateStorageIdentity } from "../../context/ai-private-storage-identity.ts";
import { requireAiGenerationLeaseSeconds, requireAiWorkerId, type GenerationAttemptFence, type GenerationJob } from "../../context/ai-generation.ts";
import { privateResultError, privateResultId, privateResultKey, privateResultPath, validatePrivateResult } from "../../context/ai-private-result.ts";
import { privatePublicationFence, type PrivatePublication, type PrivatePublicationRepository } from "../../context/ai-private-publication.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { createPostgresAiGenerationRepository } from "./ai-generation-repository.ts";
import { createPostgresPrivateResultRepository } from "./ai-private-result-repository.ts";

const conflict = () => privateResultError("AI_PRIVATE_PUBLICATION_CONFLICT", 409);
export function createPostgresPrivatePublicationRepository(database: Database): PrivatePublicationRepository {
  // Existing generation completion and credit settlement execute on this exact transaction, never a nested commit.
  const scoped = (tx: QueryExecutor): Database => ({ query: (sql, params) => tx.query(sql, params), run: operation => operation(tx), health: () => database.health(), close: () => database.close() });
  async function locked(tx: QueryExecutor, userId: string, id: string): Promise<GenerationJob> {
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`ai-private-result:${id}`]);
    if (!(await tx.query("select id from profiles where id=$1::uuid and account_status='active' for share", [userId])).rows.length) throw conflict();
    if (!(await tx.query("select id from ai_generation_jobs where id=$1::uuid and user_id=$2::uuid for update", [id, userId])).rows.length) throw conflict();
    if ((await tx.query("select generation_id from ai_private_results where generation_id=$1::uuid and state='revoked'", [id])).rows.length) throw conflict();
    const job = await createPostgresAiGenerationRepository(scoped(tx)).findJob(userId, id); if (!job) throw conflict(); return job;
  }
  async function future(tx: QueryExecutor, at: string | null) {
    if (!at || !(await tx.query<{ valid: boolean }>("select $1::timestamptz>clock_timestamp() as valid", [at])).rows[0]?.valid) throw conflict();
  }
  async function attempt(tx: QueryExecutor, job: GenerationJob, fence: GenerationAttemptFence, requireInvoked = true) {
    if (job.status !== "processing" || job.attempt_count !== fence.attemptCount || job.lease_owner !== fence.workerId || (requireInvoked && !job.provider_invoked) || job.mode !== "live") throw conflict();
    await future(tx, job.lease_until);
  }
  async function intent(tx: QueryExecutor, userId: string, id: string): Promise<PrivatePublication | null> {
    const row = (await tx.query("select * from ai_private_publications where generation_id=$1::uuid and user_id=$2::uuid", [id, userId])).rows[0];
    return row ? { ...validatePrivateResult({ storageIdentity: requirePrivateStorageIdentity(row.storage_identity), userId, generationId: id, sha256: String(row.sha256), byteLength: Number(row.byte_length), contentType: row.content_type as PrivatePublication["contentType"], expiresAt: new Date(row.expires_at as string).toISOString() }), attemptCount: Number(row.attempt_count), provider: String(row.provider), model: String(row.model) } : null;
  }
  async function current(tx: QueryExecutor, job: GenerationJob, fence: GenerationAttemptFence, value: PrivatePublication) {
    if (value.attemptCount !== fence.attemptCount || job.attempt_count !== value.attemptCount || job.provider !== value.provider || job.model !== value.model) throw conflict();
    await future(tx, value.expiresAt);
    if (job.status === "completed") {
      const authorized = await createPostgresPrivateResultRepository(scoped(tx)).authorize(fence.userId, fence.generationId);
      assertPrivateStorageIdentity(authorized.storageIdentity, value.storageIdentity);
      if (authorized.objectKey !== privateResultKey(value) || authorized.byteLength !== value.byteLength || authorized.expiresAt !== value.expiresAt) throw conflict();
    } else await attempt(tx, job, fence);
  }
  return {
    async assertAttempt(value) {
      const fence = privatePublicationFence(value);
      if(isAgentSchedulerDatabase(database)){
        await database.query("select (ido_agent_execution.assert_lease($1,$2,$3,$4,$5,$6)).id",agentExecutionLease(fence.userId,fence.generationId));return;
      }
      await database.run(async tx => { const job = await locked(tx, fence.userId, fence.generationId); await attempt(tx, job, fence, false); });
    },
    async prepare(inputFence, input) {
      const fence = privatePublicationFence(inputFence), value = validatePrivateResult(input);
      requirePrivateStorageIdentity(value.storageIdentity);
      if (value.userId !== fence.userId || value.generationId !== fence.generationId) throw conflict();
      if(isAgentSchedulerDatabase(database)){
        const prepared=await originalPublication(database,fence);
        if(prepared.storageIdentity!==value.storageIdentity || prepared.sha256!==value.sha256 || prepared.byteLength!==value.byteLength
          || prepared.contentType!==value.contentType || prepared.expiresAt!==value.expiresAt)throw conflict();
        return prepared;
      }
      return database.run(async tx => {
        const job = await locked(tx, fence.userId, fence.generationId), prior = await intent(tx, fence.userId, fence.generationId);
        if (prior) {
          assertPrivateStorageIdentity(prior.storageIdentity, value.storageIdentity);
          if (privateResultKey(prior) !== privateResultKey(value) || prior.byteLength !== value.byteLength || prior.expiresAt !== value.expiresAt) throw conflict();
          await current(tx, job, fence, prior); return prior;
        }
        await attempt(tx, job, fence); await future(tx, value.expiresAt);
        await tx.query(`insert into ai_private_publications(generation_id,user_id,attempt_count,provider,model,sha256,byte_length,content_type,expires_at,storage_identity)
          values($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8,$9::timestamptz,$10)`, [value.generationId, value.userId, fence.attemptCount, job.provider, job.model, value.sha256, value.byteLength, value.contentType, value.expiresAt, value.storageIdentity]);
        return { ...value, attemptCount: fence.attemptCount, provider: job.provider, model: job.model };
      });
    },
    async find(inputFence) {
      const fence = privatePublicationFence(inputFence);
      if(isAgentSchedulerDatabase(database))return originalPublication(database,fence);
      return database.run(async tx => { const job = await locked(tx, fence.userId, fence.generationId), value = await intent(tx, fence.userId, fence.generationId); if (!value) throw conflict(); await current(tx, job, fence, value); return value; });
    },
    async complete(inputFence) {
      const fence = privatePublicationFence(inputFence);
      if(isAgentSchedulerDatabase(database))return finishPublication(database,fence);
      return database.run(async tx => {
        const job = await locked(tx, fence.userId, fence.generationId), value = await intent(tx, fence.userId, fence.generationId); if (!value) throw conflict();
        await current(tx, job, fence, value); if (job.status === "completed") return job;
        // Existing settlement tolerates a missing reservation. Private publication requires the original reserved credit evidence.
        const credit = (await tx.query(`select r.generation_id from ai_credit_reservations r join ai_credit_accounts a on a.user_id=r.user_id
          where r.generation_id=$1::uuid and r.user_id=$2::uuid and r.attempt_count=$3 and r.status='reserved' and r.credits=$4 and a.reserved_credits>=r.credits for update of r,a`,
          [fence.generationId, fence.userId, fence.attemptCount, job.estimated_credits])).rows[0];
        if (!credit) throw conflict();
        await future(tx, job.lease_until);
        const completed = await createPostgresAiGenerationRepository(scoped(tx)).complete(fence, { imageUrl: privateResultPath(fence.generationId), storagePath: privateResultKey(value), provider: value.provider, model: value.model, mode: "live" });
        await createPostgresPrivateResultRepository(scoped(tx)).register(value);
        // Lock waits and settlement must not publish after the original lease or result lifetime expires.
        await future(tx, job.lease_until); await future(tx, value.expiresAt);
        return completed;
      });
    },
    async acquire(user, generation, worker, seconds) {
      const userId = privateResultId(user), id = privateResultId(generation), workerId = requireAiWorkerId(worker), leaseSeconds = requireAiGenerationLeaseSeconds(seconds);
      if(isAgentSchedulerDatabase(database)){
        const lease=agentExecutionLease(userId,id),fence={userId,generationId:id,workerId,attemptCount:lease[5]};
        await originalPublication(database,fence);return fence;
      }
      return database.run(async tx => {
        const job = await locked(tx, userId, id), value = await intent(tx, userId, id); if (!value || job.attempt_count !== value.attemptCount || job.provider !== value.provider || job.model !== value.model) throw conflict();
        const fence = { userId, generationId: id, workerId, attemptCount: value.attemptCount }; await future(tx, value.expiresAt);
        if (job.status === "completed") { await current(tx, job, fence, value); return fence; }
        const updated = await tx.query(`update ai_generation_jobs set lease_owner=$3,lease_until=greatest(lease_until,clock_timestamp()+$4*interval '1 second'),updated_at=clock_timestamp()
          where id=$1::uuid and user_id=$2::uuid and status='processing' and provider_invoked and mode='live' and attempt_count=$5
          and (lease_owner=$3 or lease_until<=clock_timestamp()) returning id`, [id, userId, workerId, leaseSeconds, value.attemptCount]);
        if (!updated.rows.length) throw conflict(); return fence;
      });
    },
  };
}
