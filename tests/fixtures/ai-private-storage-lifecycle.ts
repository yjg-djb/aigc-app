import { createHash, randomUUID } from "node:crypto";
import { expect, vi } from "vitest";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { assessGenerationSafety, generationAttemptFence } from "../../server/context/ai-generation.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { createPostgresAgentSubmissionRepository } from "../../server/storage/postgres/creative-agent-submission-repository.ts";
import { createPostgresAgentPrivateReceiptRepository } from "../../server/storage/postgres/creative-agent-private-result-repository.ts";
import { createPostgresPrivatePublicationRepository } from "../../server/storage/postgres/ai-private-publication-repository.ts";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { createPostgresPrivateCleanupRepository } from "../../server/storage/postgres/ai-private-cleanup-repository.ts";
import { createPostgresPrivateRecoveryRepository } from "../../server/storage/postgres/ai-private-recovery-repository.ts";
import { createCreativeAgentSubmissionService } from "../../server/orchestration/creative-agent-submission-service.ts";
import { createAiPrivateCandidate } from "../../server/orchestration/ai-private-candidate.ts";
import { createAiEngineStagingAdapter } from "../../server/integrations/ai-engine-staging-adapter.ts";
import { syntheticPrivateS3 } from "./private-result-s3.ts";
import type { PrivateResultStore } from "../../server/context/ai-private-result.ts";
import type { PrivateObjectCleaner } from "../../server/context/ai-private-cleanup.ts";
import type { AgentPrivateArtifactPort } from "../../server/context/creative-agent-private-result.ts";

/** Real candidate services, repositories, SDK and loopback HTTP. Only identity, upstream and S3 transport are synthetic. */
export async function privateStorageLifecycle(database: Database, suppliedStorage?: PrivateResultStore & PrivateObjectCleaner, artifactId="synthetic-lifecycle") {
  const userId = randomUUID(), generationId = randomUUID(), projectId = randomUUID(), taskId = randomUUID();
  const principal = (role: IdentityPrincipal["role"], accountId = randomUUID()): IdentityPrincipal => ({ accountId, role, subject: accountId, issuer: "https://synthetic.invalid", email: null, displayName: "Synthetic lifecycle", avatarUrl: null, assuranceLevel: "aal2", authenticationMethods: [] });
  const owner = principal("consumer", userId), foreign = principal("consumer"), admin = principal("admin");
  const controls = { failCompletion: false, loseReview: false, loseRevocation: false };
  const wrapped = (tx: QueryExecutor): QueryExecutor => ({ query: async <Row extends object = Record<string, unknown>>(sql: string, params?: readonly unknown[]) => {
    // Isolate this fixture's jobs while preserving production locking, triggers, clocks and backoff.
    const actual = sql.replace("where status='queued' and available_at", `where id='${generationId}'::uuid and status='queued' and available_at`)
      .replace("where s.eligible_at<=clock_timestamp()", `where s.generation_id='${generationId}'::uuid and s.eligible_at<=clock_timestamp()`);
    const result = await tx.query<Row>(actual, params);
    if (controls.failCompletion && sql.includes("insert into ai_private_results(")) throw Error("SYNTHETIC_FINAL_COMMIT_FAULT");
    return result;
  } });
  const scoped: Database = { query: (sql, params) => wrapped(database).query(sql, params), run: fn => database.run(tx => fn(wrapped(tx))), health: () => database.health(), close: () => database.close() };
  const generation = createPostgresAiGenerationRepository(scoped);
  await Promise.all([owner, foreign, admin].map(actor => generation.ensurePrincipal(actor)));
  await generation.admit(userId, { id: generationId, kind: "product", prompt: "private synthetic prompt", input: {}, fingerprint: "a".repeat(64), priceVersion: "synthetic-lifecycle", estimatedCredits: 1, provider: "contract", model: "synthetic", mode: "live", safety: assessGenerationSafety({}) });
  await database.query("update ai_generation_jobs set project_id=$2::uuid where id=$1::uuid", [generationId, projectId]);
  const job = await generation.claimNext("original-lifecycle", 300), fence = generationAttemptFence(job!, "original-lifecycle");
  await generation.markProviderInvoked(fence);
  const agentCalls: string[] = [];
  const upstreamTask:Record<string,unknown>={task_id:taskId,status:"completed"};
  const agent = createAiEngineStagingAdapter({ AI_ENGINE_ENABLED: "true", AI_ENGINE_BASE_URL: `https://${generationId}.synthetic.invalid/api/v1`, AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false" }, async (address, options) => {
    const path = new URL(String(address)).pathname; agentCalls.push(`${options?.method ?? "GET"} ${path}`);
    if (path.endsWith("manifest")) return new Response(JSON.stringify({ contract_version: "1.0.0", release_scope: "pre_integration_only", real_user_traffic_allowed: false }));
    return new Response(JSON.stringify(options?.method === "POST" ? {task_id:taskId,status:"queued"} : upstreamTask));
  });
  const submissions = createPostgresAgentSubmissionRepository(scoped), submitter = createCreativeAgentSubmissionService(submissions, agent), key = randomUUID();
  await submitter.submit(fence, { project_id: projectId, idempotency_key: key, creative: { text: "synthetic original" } });
  const checkpoint = await submitter.checkpoint(userId, generationId);
  const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=", "base64");
  const artifact = { userId, generationId, projectId, taskId, scopeHash: agent.submissionScope!, idempotencyKey: key, requestFingerprint: checkpoint.submission.requestFingerprint,
    sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, contentType: "image/png" as const, expiresAt: new Date(Date.now() + 3600000).toISOString(), bytes, artifactId, providerRequestId: "synthetic-request" };
  const object = syntheticPrivateS3(5000), artifacts = { scopeHash: artifact.scopeHash, read: vi.fn<AgentPrivateArtifactPort["read"]>(async () => artifact) };
  const storage = suppliedStorage ?? object.storage;
  const review = { review: vi.fn(async () => ({ decision: "allow" as "allow" | "block", sha256: artifact.sha256, reviewId: "synthetic-review", policyVersion: "synthetic-v1" })) };
  const fresh = () => createAiPrivateCandidate({ submissions: createPostgresAgentSubmissionRepository(scoped), receipts: createPostgresAgentPrivateReceiptRepository(scoped),
    publications: createPostgresPrivatePublicationRepository(scoped), results: createPostgresPrivateResultRepository(scoped), recovery: createPostgresPrivateRecoveryRepository(scoped), cleanup: createPostgresPrivateCleanupRepository(scoped) },
    { agent, artifacts, review, storage }, { workerId: "lifecycle-worker" });
  const expire = () => database.query("update ai_generation_jobs set lease_until=clock_timestamp()-interval '1 second' where id=$1::uuid", [generationId]);
  const state = async () => ({ job: await generation.findJob(userId, generationId),
    credits: (await database.query("select lifetime_charged_credits,reserved_credits from ai_credit_accounts where user_id=$1::uuid", [userId])).rows[0] });
  return { generationId, userId, foreignUserId: foreign.accountId, storage, bytes, artifact, controls, object, artifacts, review, agent, upstreamTask, agentCalls, fresh, expire, state,
    async waitDue(table: "ai_private_cleanup_sources" | "ai_private_recovery_jobs") {
      const column = table === "ai_private_cleanup_sources" ? "eligible_at" : "next_at";
      const found = await database.query(`select pg_sleep(greatest(0,extract(epoch from (${column}-clock_timestamp())))+0.05) from ${table} where generation_id=$1::uuid`, [generationId]);
      expect(found.rows).toHaveLength(1);
    },
    async close() { object.storage.close(); },
  };
}
