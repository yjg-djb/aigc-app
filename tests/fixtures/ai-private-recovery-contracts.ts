import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import { assessGenerationSafety, generationAttemptFence } from "../../server/context/ai-generation.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { aiPrivateRecoveryCandidateMigration } from "../../server/storage/postgres/ai-private-recovery-candidate.ts";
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

export function registerAiPrivateRecoveryContracts() {
  const url = process.env.TEST_DATABASE_URL;
  (url ? describe : describe.skip).sequential("private chain assembly and durable recovery candidate", () => {
    let database: Database;
    const stores: ReturnType<typeof syntheticPrivateS3>[] = [];
    beforeAll(async () => { database = createPostgresDatabase({ connectionString: url! }); await applyPostgresMigrations(database, [...postgresSchemaMigrations, aiPrivateRecoveryCandidateMigration]); });
    afterAll(async () => { stores.forEach(s => s.storage.close()); await database?.close(); });
    async function setup(unknown = false) {
      const userId = randomUUID(), generationId = randomUUID(), projectId = randomUUID(), taskId = randomUUID(), workerId = "assembled-worker";
      const controls = { status: "completed", failComplete: false, beforeQuery: async () => {} };
      const wrapped = (tx: QueryExecutor): QueryExecutor => ({ query: async <Row extends object = Record<string, unknown>>(sql: string, params?: readonly unknown[]) => {
        const actual = sql.replace("where status='queued' and available_at", `where id='${generationId}'::uuid and status='queued' and available_at`)
          .replace("where s.eligible_at<=clock_timestamp()", `where s.generation_id='${generationId}'::uuid and s.eligible_at<=clock_timestamp()`);
        const result = await tx.query<Row>(actual, params);
        if (controls.failComplete && sql.includes("insert into ai_private_results(")) throw Error("SYNTHETIC_FINAL_COMMIT_FAULT");
        return result;
      } });
      const scoped: Database = { query: (sql, params) => wrapped(database).query(sql, params), run: operation => database.run(tx => operation(wrapped(tx))), health: () => database.health(), close: () => database.close() };
      const generation = createPostgresAiGenerationRepository(scoped);
      await generation.ensurePrincipal({ accountId: userId, subject: userId, issuer: "https://synthetic.invalid", email: null, displayName: "Synthetic recovery owner", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] });
      await generation.admit(userId, { id: generationId, kind: "product", prompt: "synthetic", input: {}, fingerprint: "a".repeat(64), priceVersion: "synthetic-recovery", estimatedCredits: 1, provider: "contract", model: "synthetic", mode: "live", safety: assessGenerationSafety({}) });
      await database.query("update ai_generation_jobs set project_id=$2::uuid where id=$1::uuid", [generationId, projectId]);
      const job = await generation.claimNext("original-worker", 300), fence = generationAttemptFence(job!, "original-worker"); await generation.markProviderInvoked(fence);
      const calls: string[] = [];
      const agent = createAiEngineStagingAdapter({ AI_ENGINE_ENABLED: "true", AI_ENGINE_BASE_URL: `https://${generationId}.synthetic.invalid/api/v1`, AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false" }, async (address, options) => {
        const path = new URL(String(address)).pathname; calls.push(`${options?.method ?? "GET"} ${path}`);
        if (path.endsWith("manifest")) return new Response(JSON.stringify({ contract_version: "1.0.0", release_scope: "pre_integration_only", real_user_traffic_allowed: false }));
        if (options?.method === "POST" && unknown) throw Error("SYNTHETIC_CREATE_UNKNOWN");
        if (options?.method !== "POST") await controls.beforeQuery();
        return new Response(JSON.stringify({ task_id: taskId, status: options?.method === "POST" ? "queued" : controls.status }));
      });
      const submissions = createPostgresAgentSubmissionRepository(scoped), service = createCreativeAgentSubmissionService(submissions, agent), idempotencyKey = randomUUID();
      const submitted = service.submit(fence, { project_id: projectId, idempotency_key: idempotencyKey, creative: { text: "synthetic original" } });
      if (unknown) await expect(submitted).rejects.toThrow(); else await submitted;
      const checkpoint = await service.checkpoint(userId, generationId), bytes = Buffer.from("synthetic assembled private result");
      const artifact = { userId, generationId, projectId, taskId, scopeHash: agent.submissionScope!, idempotencyKey, requestFingerprint: checkpoint.submission.requestFingerprint,
        sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, contentType: "image/png" as const, expiresAt: new Date(Date.now() + 3600000).toISOString(), bytes, artifactId: "synthetic-artifact", providerRequestId: "synthetic-request" };
      const object = syntheticPrivateS3(5000); stores.push(object);
      const artifacts = { scopeHash: artifact.scopeHash, read: vi.fn(async () => artifact) };
      const review = { review: vi.fn(async () => ({ decision: "allow" as "allow" | "block", sha256: artifact.sha256, reviewId: "synthetic-review", policyVersion: "synthetic-v1" })) };
      const cleanup = createPostgresPrivateCleanupRepository(scoped); cleanup.claimNext = vi.fn(cleanup.claimNext);
      const repositories = { submissions, receipts: createPostgresAgentPrivateReceiptRepository(scoped), publications: createPostgresPrivatePublicationRepository(scoped),
        results: createPostgresPrivateResultRepository(scoped), recovery: createPostgresPrivateRecoveryRepository(scoped), cleanup };
      const ports = { agent, artifacts, review, storage: object.storage }, fresh = () => createAiPrivateCandidate(repositories, ports, { workerId });
      const expire = () => database.query("update ai_generation_jobs set lease_until=clock_timestamp()-interval '1 second' where id=$1::uuid and status='processing'", [generationId]);
      const state = async () => ({ job: await generation.findJob(userId, generationId), recovery: (await database.query("select state,attempts,next_at>clock_timestamp() as delayed from ai_private_recovery_jobs where generation_id=$1::uuid", [generationId])).rows[0],
        credit: (await database.query("select lifetime_charged_credits,reserved_credits from ai_credit_accounts where user_id=$1::uuid", [userId])).rows[0] });
      return { userId, generationId, workerId, scope: artifact.scopeHash, artifact, object, artifacts, review, repositories, ports, fresh, expire, state, controls, calls };
    }
    it("assembles original task through private publication, authoritative credits and authenticated reading", async () => {
      const s = await setup(); await s.expire(); const app = s.fresh();
      await expect(app.scheduler.runOnce()).resolves.toMatchObject({ recovery: { status: "completed", generationId: s.generationId }, cleanup: { status: "idle" } });
      expect(await s.state()).toMatchObject({ job: { status: "completed", attempt_count: 1 }, recovery: { state: "completed", attempts: 1 }, credit: { lifetime_charged_credits: 1, reserved_credits: 0 } });
      expect((await app.results.read(s.userId, s.generationId)).bytes).toEqual(s.artifact.bytes);
      await expect(s.fresh().scheduler.runOnce()).resolves.toMatchObject({ recovery: { status: "idle" } }); expect(s.calls.filter(c => c.startsWith("POST"))).toHaveLength(1);
    });
    it("restarts after a lost completion using only the original stored object", async () => {
      const s = await setup(); s.controls.failComplete = true; await s.expire();
      await expect(s.fresh().scheduler.runOnce()).rejects.toThrow(); expect(await s.state()).toMatchObject({ job: { status: "processing" }, recovery: { state: "retry_wait", delayed: true }, credit: { lifetime_charged_credits: 0 } });
      const reads = s.calls.length; s.controls.failComplete = false;
      // Wait for the actual durable lease/backoff, without rewriting queue timestamps or triggers.
      await database.query("select pg_sleep(greatest(0,extract(epoch from (next_at-clock_timestamp())))+0.05) from ai_private_recovery_jobs where generation_id=$1::uuid", [s.generationId]);
      await expect(s.fresh().scheduler.runOnce()).resolves.toMatchObject({ recovery: { status: "completed" } });
      expect(s.calls.length).toBe(reads); expect(s.artifacts.read).toHaveBeenCalledTimes(1); expect(s.review.review).toHaveBeenCalledTimes(1);
      expect(await s.state()).toMatchObject({ job: { attempt_count: 1 }, credit: { lifetime_charged_credits: 1 } });
    }, 150000);
    it("persists upstream waiting and does not immediately reclaim after restart", async () => {
      const s = await setup(); s.controls.status = "processing"; await s.expire();
      await expect(s.fresh().scheduler.runOnce()).resolves.toMatchObject({ recovery: { status: "retry_wait" } });
      await expect(s.fresh().scheduler.runOnce()).resolves.toMatchObject({ recovery: { status: "idle" } }); expect(s.artifacts.read).not.toHaveBeenCalled(); expect((await s.state()).credit?.lifetime_charged_credits).toBe(0);
    });
    it.each(["failed", "unknown"])("retains %s original work for attention without another create", async mode => {
      const s = await setup(mode === "unknown"); s.controls.status = "failed"; await s.expire();
      await expect(s.fresh().scheduler.runOnce()).resolves.toMatchObject({ recovery: { status: "needs_review" } });
      expect(s.calls.filter(c => c.startsWith("POST"))).toHaveLength(1); expect(s.artifacts.read).not.toHaveBeenCalled(); expect((await s.state()).credit?.lifetime_charged_credits).toBe(0);
    });
    it("holds a rejected output review while still checking the cleanup lane", async () => {
      const s = await setup(); s.review.review.mockResolvedValue({ decision: "block", sha256: s.artifact.sha256, reviewId: "blocked", policyVersion: "synthetic-v1" }); await s.expire();
      await expect(s.fresh().scheduler.runOnce()).rejects.toThrow(); expect((await s.state()).recovery?.state).toBe("needs_review"); expect(s.repositories.cleanup.claimNext).toHaveBeenCalled(); expect(s.object.objects.size).toBe(0);
    });
    it("grants only one concurrent recovery claim without increasing generation attempt", async () => {
      const s = await setup(); await s.expire(); const claimed = await Promise.all([s.repositories.recovery.claimNext(s.scope, "first", 60), s.repositories.recovery.claimNext(s.scope, "second", 60)]);
      expect(claimed.filter(Boolean)).toHaveLength(1); expect(claimed.find(Boolean)?.attemptCount).toBe(1);
    });
    it("protects the original live generation lease", async () => { const s = await setup(); expect(await s.repositories.recovery.claimNext(s.scope, "other", 60)).toBeNull(); });
    it("takes over a real expired recovery lease and rejects the old token", async () => {
      const s = await setup(); await s.expire(); const old = await s.repositories.recovery.claimNext(s.scope, "old", 1); await database.query("select pg_sleep(1.05)");
      const fresh = await s.repositories.recovery.claimNext(s.scope, "new", 60); expect(fresh?.attempt).toBe(2); expect(fresh?.token).not.toBe(old?.token);
      await expect(s.repositories.recovery.finish(old!, "retry_wait")).rejects.toThrow(); await s.repositories.recovery.assertClaim(fresh!);
    });
    it("rejects completion without authoritative result and credit transaction", async () => {
      const s = await setup(); await s.expire(); const claim = await s.repositories.recovery.claimNext(s.scope, "worker", 60);
      await expect(s.repositories.recovery.finish(claim!, "completed")).rejects.toThrow(/AI_PRIVATE_RECOVERY_COMPLETION_INVALID/u); expect((await s.state()).recovery?.state).toBe("leased");
    });
    it("isolates upstream scopes before claiming or assembling IO", async () => {
      const s = await setup(); await s.expire(); expect(await s.repositories.recovery.claimNext("b".repeat(64), "other", 60)).toBeNull();
      expect(() => createAiPrivateCandidate(s.repositories, { ...s.ports, artifacts: { ...s.artifacts, scopeHash: "b".repeat(64) } }, { workerId: "other" })).toThrow();
    });
    it("does not recover a revoked original result", async () => {
      const s = await setup(); await s.expire(); await s.fresh().scheduler.runOnce(); await s.repositories.results.revoke(s.userId, s.generationId);
      await expect(s.fresh().scheduler.runOnce()).resolves.toMatchObject({ recovery: { status: "idle" } }); await expect(s.fresh().results.read(s.userId, s.generationId)).rejects.toThrow();
    });
    it.each(["update ai_private_recovery_jobs set scope_hash=repeat('f',64)", "delete from ai_private_recovery_jobs"])("protects recovery identity and evidence: %s", async sql => {
      const s = await setup(); await s.expire(); await s.repositories.recovery.claimNext(s.scope, "worker", 60);
      await expect(database.query(sql + " where generation_id=$1::uuid", [s.generationId])).rejects.toThrow();
    });
    it("rejects overlapping ticks and clears busy state after the active tick completes", async () => {
      const s = await setup(); await s.expire(); let release!: () => void, started!: () => void;
      const waiting = new Promise<void>(resolve => { started = resolve; }), gate = new Promise<void>(resolve => { release = resolve; }); s.controls.beforeQuery = async () => { started(); await gate; };
      const app = s.fresh(), pending = app.scheduler.runOnce(); await waiting;
      await expect(app.scheduler.runOnce()).rejects.toMatchObject({ code: "AI_PRIVATE_SCHEDULER_BUSY" }); release(); await pending;
      await expect(app.scheduler.runOnce()).resolves.toMatchObject({ recovery: { status: "idle" } });
    });
  });
}
