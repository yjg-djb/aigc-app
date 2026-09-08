import { randomUUID } from "node:crypto";
import type { Database } from "../../server/core/database.ts";
import { privateOperationsRuntimeMigrations } from "../../server/candidates/private-operations-runtime.ts";
import { assessGenerationSafety, generationAttemptFence } from "../../server/context/ai-generation.ts";
import { captureAgentSubmission, requireAgentScope } from "../../server/context/creative-agent-submission.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { createPostgresAgentSubmissionRepository } from "../../server/storage/postgres/creative-agent-submission-repository.ts";

/** Explicit synthetic upgrade rehearsal only. Run in an owned empty candidate database after 0001–0101, before 0102. */
export async function seedLegacyPrivateOwnershipForRuntimeRehearsal(database: Database, count = 26): Promise<readonly string[]> {
  if (!Number.isSafeInteger(count) || count < 1 || count > 100) throw Error("PRIVATE_OPERATIONS_REHEARSAL_COUNT_INVALID");
  return database.run(async tx => {
    // Same migration lock as applyPostgresMigrations: installation cannot race the pre-0102 check/seed.
    await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
    const rows = (await tx.query<{ id: string; checksum: string }>("select id,checksum from app_schema_migrations")).rows;
    const installed = new Map(rows.map(row => [row.id, row.checksum]));
    if (installed.has("0102_ai_private_storage_identity_candidate") || privateOperationsRuntimeMigrations.filter(m => !m.id.startsWith("0102_")).some(m => installed.get(m.id) !== m.checksum)) throw Error("PRIVATE_OPERATIONS_REHEARSAL_PRE_0102_REQUIRED");
    if ((await tx.query("select id from ai_generation_jobs limit 1")).rows.length) throw Error("PRIVATE_OPERATIONS_REHEARSAL_EMPTY_JOBS_REQUIRED");
    const ids: string[] = [];
    for (let n = 0; n < count; n++) {
      const id = randomUUID(), userId = randomUUID(), objectKey = `ai-private-results/${userId}/${id}/${"a".repeat(64)}.png`;
      await tx.query("insert into profiles(id,display_name) values($1,'C4 synthetic legacy owner')", [userId]);
      await tx.query(`insert into ai_generation_jobs(id,user_id,kind,status,provider,model,mode,prompt,input,input_fingerprint,billing_price_version,estimated_credits,
        provider_invoked,attempt_count,max_attempts,image_url,storage_path,retryable,started_at,completed_at)
        values($1,$2,'product','completed','contract','synthetic','live','synthetic upgrade history','{}',repeat('a',64),'c4-rehearsal',1,true,1,3,$3,$4,false,now(),now())`,
      [id, userId, `/api/ai/private-results/${id}/content`, objectKey]);
      await tx.query(`insert into ai_private_results(generation_id,user_id,state,object_key,sha256,byte_length,content_type,expires_at,revoked_at)
        values($1,$2,'revoked',$3,repeat('a',64),1,'image/png',clock_timestamp()-interval '2 hours',clock_timestamp())`, [id, userId, objectKey]);
      ids.push(id);
    }
    return Object.freeze(ids);
  });
}

/** Owned synthetic rehearsal only: no provider request, artifact, storage identity or object IO is created. */
export async function seedPrivateOperationsReviewForRuntimeRehearsal(database: Database, submissionScope: string): Promise<Readonly<{
  generationId: string; userId: string; projectId: string; taskId: string; submissionScope: string; synthetic: true;
}>> {
  const scope = requireAgentScope(submissionScope);
  return database.run(async tx => {
    await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
    const installed = new Map((await tx.query<{ id: string; checksum: string }>("select id,checksum from app_schema_migrations")).rows.map(row => [row.id, row.checksum]));
    if (privateOperationsRuntimeMigrations.some(m => installed.get(m.id) !== m.checksum)) throw Error("PRIVATE_OPERATIONS_REHEARSAL_0102_REQUIRED");
    // Exclude concurrent admissions and reject any existing non-legacy work, including a repeated seed.
    await tx.query("lock table ai_generation_jobs in share row exclusive mode");
    if ((await tx.query(`select j.id from ai_generation_jobs j where not (
      j.status='completed' and j.provider='contract' and j.model='synthetic' and j.billing_price_version='c4-rehearsal'
      and j.prompt='synthetic upgrade history' and exists (select 1 from ai_private_results r where r.generation_id=j.id
        and r.state='revoked' and r.storage_identity is null)) limit 1`)).rows.length
      || (await tx.query("select generation_id from ai_agent_submissions limit 1")).rows.length) throw Error("PRIVATE_OPERATIONS_REHEARSAL_EMPTY_REVIEW_REQUIRED");
    // Repositories share this one transaction; no nested connection, SQL rewriting or trigger bypass.
    const scoped: Database = { query: (sql, params) => tx.query(sql, params), run: fn => fn(tx), health: () => database.health(), close: async () => {} };
    const generationId = randomUUID(), userId = randomUUID(), projectId = randomUUID(), taskId = randomUUID();
    const generation = createPostgresAiGenerationRepository(scoped);
    await generation.ensurePrincipal({ accountId: userId, subject: userId, role: "consumer", issuer: "https://c4-rehearsal.synthetic.invalid",
      email: null, displayName: "C4 synthetic review owner", avatarUrl: null, assuranceLevel: "aal1", authenticationMethods: [] });
    await generation.admit(userId, { id: generationId, kind: "product", prompt: "Synthetic local review rehearsal; no provider dispatch", input: {},
      fingerprint: "b".repeat(64), priceVersion: "c4-review-rehearsal", estimatedCredits: 1, provider: "contract", model: "synthetic", mode: "live", safety: assessGenerationSafety({}) });
    await tx.query("update ai_generation_jobs set project_id=$2::uuid where id=$1::uuid", [generationId, projectId]);
    const job = await generation.claimNext("c4-synthetic-review-seed", 300);
    if (!job || job.id !== generationId) throw Error("PRIVATE_OPERATIONS_REHEARSAL_CLAIM_CONFLICT");
    const fence = generationAttemptFence(job, "c4-synthetic-review-seed"), submissions = createPostgresAgentSubmissionRepository(scoped);
    await submissions.prepare(fence, captureAgentSubmission(scope, userId, { project_id: projectId, idempotency_key: randomUUID(), creative: { text: "Synthetic local receipt; no upstream task exists" } }));
    const claimed = await submissions.claim(fence, scope);
    if (!claimed.dispatchToken) throw Error("PRIVATE_OPERATIONS_REHEARSAL_DISPATCH_CONFLICT");
    // Explicit receipt simulation at the repository boundary. No AI/provider port is invoked.
    await submissions.bind(userId, generationId, claimed.dispatchToken, taskId);
    return Object.freeze({ generationId, userId, projectId, taskId, submissionScope: scope, synthetic: true as const });
  });
}
