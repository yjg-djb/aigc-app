import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import { assessGenerationSafety, generationAttemptFence, type GenerationAttemptFence } from "../../server/context/ai-generation.ts";
import { privateResultKey, privateResultPath } from "../../server/context/ai-private-result.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { aiPrivateResultCandidateMigration } from "../../server/storage/postgres/ai-private-result-candidate.ts";
import { aiPrivatePublicationCandidateMigration as candidate } from "../../server/storage/postgres/ai-private-publication-candidate.ts";
import { createPostgresPrivatePublicationRepository } from "../../server/storage/postgres/ai-private-publication-repository.ts";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { createPrivatePublicationService } from "../../server/orchestration/ai-private-publication-service.ts";
import { createPrivateGenerationWorker } from "../../server/orchestration/ai-private-generation-worker.ts";
import { createPrivateResultService } from "../../server/orchestration/ai-private-result-service.ts";
import { syntheticPrivateS3 } from "./private-result-s3.ts";
import { creativeAgentPrivateResultCandidateMigration } from "../../server/storage/postgres/creative-agent-private-result-candidate.ts";
import { createPostgresAgentPrivateReceiptRepository } from "../../server/storage/postgres/creative-agent-private-result-repository.ts";
import { createPostgresAgentSubmissionRepository } from "../../server/storage/postgres/creative-agent-submission-repository.ts";
import { createCreativeAgentSubmissionService } from "../../server/orchestration/creative-agent-submission-service.ts";
import { createCreativeAgentPrivateResultService } from "../../server/orchestration/creative-agent-private-result-service.ts";
import { createAiEngineStagingAdapter } from "../../server/integrations/ai-engine-staging-adapter.ts";

export function registerAiPrivatePublicationContracts() {
  const url = process.env.TEST_DATABASE_URL;
  (url ? describe : describe.skip).sequential("private generation worker publication candidate", () => {
    let database: Database;
    beforeAll(async () => { database = createPostgresDatabase({ connectionString: url! }); await applyPostgresMigrations(database, [...postgresSchemaMigrations, aiPrivateResultCandidateMigration, candidate, creativeAgentPrivateResultCandidateMigration]); });
    const stores: ReturnType<typeof syntheticPrivateS3>[] = [];
    afterAll(async () => { stores.forEach(s => s.storage.close()); await database?.close(); });
    async function setup() {
      const userId = randomUUID(), generationId = randomUUID(), bytes = Buffer.from("synthetic worker publication"), workerId = `private-${randomUUID()}`;
      const generated = { bytes, contentType: "image/png" as const, expiresAt: new Date(Date.now() + 60000).toISOString() };
      const descriptor = { userId, generationId, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, contentType: generated.contentType, expiresAt: generated.expiresAt };
      let elapsed = 0, fault = false, receiptFault = false;
      const wrapped = (tx: QueryExecutor): QueryExecutor => ({ query: async (sql, params) => {
        // Narrow only the main claim query to this fixture's task, preserving its real locking/attempt logic.
        const actual = sql.replace("where status='queued' and available_at", `where id='${generationId}'::uuid and status='queued' and available_at`).replaceAll("clock_timestamp()", `(clock_timestamp()+interval '${elapsed} seconds')`);
        const result = await tx.query(actual, params);
        if (fault && sql.includes("insert into ai_private_results(")) throw new Error("SYNTHETIC_PUBLICATION_COMMIT_FAULT");
        if (receiptFault && sql.includes("insert into ai_agent_private_receipts(")) throw new Error("SYNTHETIC_RECEIPT_COMMIT_FAULT");
        return result;
      } } as QueryExecutor);
      const scoped: Database = { query: (sql, params) => wrapped(database).query(sql, params), run: operation => database.run(tx => operation(wrapped(tx))), health: () => database.health(), close: () => database.close() };
      const generation = createPostgresAiGenerationRepository(scoped), repository = createPostgresPrivatePublicationRepository(scoped), results = createPostgresPrivateResultRepository(scoped);
      await generation.ensurePrincipal({ accountId: userId, subject: userId, issuer: "https://identity.test", email: null, displayName: "Synthetic publication owner", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] });
      await generation.admit(userId, { id: generationId, kind: "product", prompt: "synthetic", input: {}, fingerprint: "a".repeat(64), priceVersion: "synthetic-publication", estimatedCredits: 1, provider: "contract", model: "synthetic", mode: "live", safety: assessGenerationSafety({}) });
      const object = syntheticPrivateS3(5000); stores.push(object);
      const publication = createPrivatePublicationService(repository, object.storage), engine = { generate: vi.fn(async () => generated) }, worker = createPrivateGenerationWorker(generation, engine, publication);
      async function prepared() {
        const job = await generation.claimNext(workerId, 300); const fence = generationAttemptFence(job!, workerId);
        await generation.markProviderInvoked(fence); await repository.prepare(fence, descriptor); return fence;
      }
      async function state() {
        const job = await generation.findJob(userId, generationId);
        const reservation = (await database.query("select status from ai_credit_reservations where generation_id=$1::uuid", [generationId])).rows[0];
        const credit = (await database.query("select reserved_credits,lifetime_charged_credits from ai_credit_accounts where user_id=$1::uuid", [userId])).rows[0];
        const privateRows = (await database.query("select state from ai_private_results where generation_id=$1::uuid", [generationId])).rows;
        return { job, reservation, credit, privateRows };
      }
      return { userId, generationId, bytes, generated, descriptor, workerId, generation, repository, results, object, publication, engine, worker, prepared, state, scoped, failReceipt: () => { receiptFault = true; },
        failCommit: (value: boolean) => { fault = value; }, expireResult: () => { elapsed = 120; } };
    }
    const write = async (s: Awaited<ReturnType<typeof setup>>) => s.object.storage.write(s.descriptor, s.bytes, { signal: new AbortController().signal });
    async function bridgeFixture(loseCreate = false) {
      const s = await setup(), projectId = randomUUID(), taskId = randomUUID(), idempotencyKey = randomUUID();
      await database.query("update ai_generation_jobs set project_id=$2::uuid where id=$1::uuid", [s.generationId, projectId]);
      const job = await s.generation.claimNext(s.workerId, 300), fence = generationAttemptFence(job!, s.workerId); await s.generation.markProviderInvoked(fence);
      const calls: string[] = [];
      const adapter = createAiEngineStagingAdapter({ AI_ENGINE_ENABLED: "true", AI_ENGINE_BASE_URL: "https://synthetic-agent.invalid/api/v1", AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false" }, async (address, options) => {
        const path = new URL(String(address)).pathname; calls.push(`${options?.method ?? "GET"} ${path}`);
        if (path.endsWith("manifest")) return new Response(JSON.stringify({ contract_version: "1.0.0", release_scope: "pre_integration_only", real_user_traffic_allowed: false }));
        if (options?.method === "POST" && loseCreate) throw Error("SYNTHETIC_CREATE_ACK_LOST");
        return new Response(JSON.stringify({ task_id: taskId, status: options?.method === "POST" ? "queued" : "completed", result: { opaque: "requires explicit artifact contract" } }));
      });
      const submissions = createCreativeAgentSubmissionService(createPostgresAgentSubmissionRepository(s.scoped), adapter);
      const submit = submissions.submit(fence, { project_id: projectId, idempotency_key: idempotencyKey, creative: { text: "synthetic bound original" } });
      if (loseCreate) await expect(submit).rejects.toMatchObject({ code: "AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN" }); else await submit;
      const checkpoint = await submissions.checkpoint(s.userId, s.generationId);
      const artifact = { ...s.descriptor, projectId, taskId, scopeHash: adapter.submissionScope!, idempotencyKey, requestFingerprint: checkpoint.submission.requestFingerprint, bytes: s.bytes, artifactId: "original-artifact", providerRequestId: "original-provider-request" };
      // Only artifact download and content review remain synthetic ports. Agent create/query uses its real HTTP adapter.
      const artifacts = { scopeHash: adapter.submissionScope!, read: vi.fn(async () => artifact) };
      const review = { review: vi.fn(async () => ({ decision: "allow" as "allow" | "block", sha256: artifact.sha256, reviewId: "original-review", policyVersion: "synthetic-policy-v1" })) };
      const receipts = createPostgresAgentPrivateReceiptRepository(s.scoped);
      const bridge = createCreativeAgentPrivateResultService({ submissions, artifacts, review, receipts, publication: s.publication });
      return { ...s, fence, calls, submissions, artifact, artifacts, review, receipts, bridge };
    }
    it("bridges original Agent query through review, durable evidence, private object and authoritative credits", async () => {
      const s = await bridgeFixture(); await s.bridge.publishObservedAttempt(s.fence);
      expect(await s.state()).toMatchObject({ job: { status: "completed" }, credit: { lifetime_charged_credits: 1 }, privateRows: [{ state: "active" }] });
      expect(await createPostgresAgentPrivateReceiptRepository(database).find(s.userId, s.generationId)).toMatchObject({ taskId: s.artifact.taskId, providerRequestId: "original-provider-request", reviewId: "original-review", sha256: s.descriptor.sha256 });
      expect(s.calls.filter(c => c.startsWith("POST"))).toHaveLength(1); expect(s.calls.filter(c => c.includes("GET /api/v1/tasks/"))).toHaveLength(1);
    });
    it("withholds bytes and credits when the mandatory output reviewer blocks", async () => {
      const s = await bridgeFixture(); s.review.review.mockResolvedValue({ decision: "block", sha256: s.artifact.sha256, reviewId: "blocked", policyVersion: "synthetic-policy-v1" });
      await expect(s.bridge.publishObservedAttempt(s.fence)).rejects.toMatchObject({ code: "AI_AGENT_PRIVATE_REVIEW_REQUIRED" });
      expect(s.object.objects.size).toBe(0); expect(await s.receipts.find(s.userId, s.generationId)).toBeNull(); expect((await s.state()).credit?.lifetime_charged_credits).toBe(0);
    });
    it("rejects an artifact from a different original Agent command before storage", async () => {
      const s = await bridgeFixture(); s.artifacts.read.mockResolvedValue({ ...s.artifact, requestFingerprint: "f".repeat(64) });
      await expect(s.bridge.publishObservedAttempt(s.fence)).rejects.toThrow(); expect(s.review.review).not.toHaveBeenCalled(); expect(s.object.objects.size).toBe(0);
    });
    it("rolls back the receipt and publication intent together after a receipt-write failure", async () => {
      const s = await bridgeFixture(); s.failReceipt(); await expect(s.bridge.publishObservedAttempt(s.fence)).rejects.toThrow(/SYNTHETIC_RECEIPT_COMMIT_FAULT/u);
      expect(await s.receipts.find(s.userId, s.generationId)).toBeNull();
      expect((await database.query("select generation_id from ai_private_publications where generation_id=$1::uuid", [s.generationId])).rows).toEqual([]); expect(s.object.objects.size).toBe(0);
    });
    it("recovers a lost publication acknowledgement without another Agent read, artifact download or review", async () => {
      const s = await bridgeFixture(); s.failCommit(true); await expect(s.bridge.publishObservedAttempt(s.fence)).rejects.toThrow();
      expect(await s.receipts.find(s.userId, s.generationId)).not.toBeNull(); expect(s.object.objects.size).toBe(1); s.failCommit(false);
      s.calls.length = 0; s.artifacts.read.mockClear(); s.review.review.mockClear();
      const fresh = createCreativeAgentPrivateResultService({ submissions: s.submissions, artifacts: s.artifacts, review: s.review, receipts: createPostgresAgentPrivateReceiptRepository(database), publication: createPrivatePublicationService(createPostgresPrivatePublicationRepository(database), s.object.storage) });
      await fresh.resumeOriginalObject(s.userId, s.generationId, s.workerId, 60, new AbortController().signal);
      expect(s.calls).toEqual([]); expect(s.artifacts.read).not.toHaveBeenCalled(); expect(s.review.review).not.toHaveBeenCalled(); expect((await s.state()).credit?.lifetime_charged_credits).toBe(1);
    });
    it.each(["update ai_agent_private_receipts set receipt=receipt||'{\"artifactId\":\"changed\"}'::jsonb", "delete from ai_agent_private_receipts"])("protects original Agent artifact evidence against SQL mutation: %s", async sql => {
      const s = await bridgeFixture(); await s.bridge.publishObservedAttempt(s.fence);
      await expect(database.query(`${sql} where generation_id=$1::uuid`, [s.generationId])).rejects.toThrow(/AI_AGENT_PRIVATE_RECEIPT_IMMUTABLE/u);
    });
    it("does not replace the original artifact evidence after a publisher failure", async () => {
      const s = await bridgeFixture(); s.failCommit(true); await expect(s.bridge.publishObservedAttempt(s.fence)).rejects.toThrow(); s.failCommit(false);
      s.artifacts.read.mockResolvedValue({ ...s.artifact, artifactId: "replacement-artifact" });
      await expect(s.bridge.publishObservedAttempt(s.fence)).rejects.toMatchObject({ code: "AI_AGENT_PRIVATE_RECEIPT_CONFLICT" }); expect((await s.state()).credit?.lifetime_charged_credits).toBe(0);
    });
    it("database rejects a forged task binding and rolls back its publication intent", async () => {
      const s = await bridgeFixture(); await s.submissions.observeAttempt(s.fence);
      await expect(s.receipts.prepare(s.fence, { ...s.artifact, taskId: randomUUID(), reviewId: "synthetic-review", reviewPolicy: "synthetic-policy" })).rejects.toThrow(/AI_AGENT_PRIVATE_RECEIPT_BINDING_INVALID/u);
      expect(await s.receipts.find(s.userId, s.generationId)).toBeNull();
      expect((await database.query("select generation_id from ai_private_publications where generation_id=$1::uuid", [s.generationId])).rows).toEqual([]);
    });
    it("keeps an unknown original create unresolved without a second POST or artifact access", async () => {
      const s = await bridgeFixture(true); await expect(s.bridge.publishObservedAttempt(s.fence)).rejects.toThrow();
      expect(s.calls.filter(c => c.startsWith("POST"))).toHaveLength(1); expect(s.artifacts.read).not.toHaveBeenCalled(); expect((await s.state()).privateRows).toEqual([]);
    });
    it("honors revocation during output review before evidence or upload", async () => {
      const s = await bridgeFixture(); const allowed = await s.review.review();
      s.review.review.mockImplementation(async () => { await s.results.revoke(s.userId, s.generationId); return allowed; });
      await expect(s.bridge.publishObservedAttempt(s.fence)).rejects.toThrow(); expect(s.object.objects.size).toBe(0); expect(await s.receipts.find(s.userId, s.generationId)).toBeNull();
    });
    it("keeps the publication migration explicit and the runtime manifest at 93", async () => {
      expect(postgresSchemaMigrations).toHaveLength(93); expect(postgresSchemaMigrations.at(-1)!.id).toBe("0093_ai_generation_job_state_authority");
      expect((await applyPostgresMigrations(database, [...postgresSchemaMigrations, aiPrivateResultCandidateMigration, candidate])).applied).toEqual([]);
    });
    it("completes the main queue attempt, credit settlement and private registration together", async () => {
      const s = await setup(), completed = await s.worker.processNext(s.workerId, 300);
      expect(completed).toMatchObject({ status: "completed", image_url: privateResultPath(s.generationId), storage_path: privateResultKey(s.descriptor) });
      expect(await s.state()).toMatchObject({ reservation: { status: "charged" }, credit: { reserved_credits: 0, lifetime_charged_credits: 1 }, privateRows: [{ state: "active" }] });
      expect((await createPrivateResultService(s.results, s.object.storage).read(s.userId, s.generationId)).bytes).toEqual(s.bytes); expect(s.engine.generate).toHaveBeenCalledOnce();
    });
    it("rolls back task, credits and registration together after an injected post-insert failure", async () => {
      const s = await setup(); s.failCommit(true);
      await expect(s.worker.processNext(s.workerId, 300)).rejects.toMatchObject({ code: "AI_PRIVATE_PUBLICATION_RECOVERY_REQUIRED" });
      expect(await s.state()).toMatchObject({ job: { status: "processing", image_url: null }, reservation: { status: "reserved" }, credit: { reserved_credits: 1, lifetime_charged_credits: 0 }, privateRows: [] });
      s.failCommit(false); await s.worker.resume(s.userId, s.generationId, s.workerId, 300, new AbortController().signal);
      expect(await s.state()).toMatchObject({ job: { status: "completed" }, credit: { lifetime_charged_credits: 1 } }); expect(s.engine.generate).toHaveBeenCalledOnce();
    });
    it("resumes a stored original object across a fresh repository without regeneration or PUT", async () => {
      const s = await setup(); await s.prepared(); await write(s); s.object.calls.length = 0;
      const fresh = createPrivatePublicationService(createPostgresPrivatePublicationRepository(database), s.object.storage);
      await fresh.resume(s.userId, s.generationId, s.workerId, 300, new AbortController().signal);
      expect(s.object.calls.some(c => c.operation === "put")).toBe(false); expect(s.engine.generate).not.toHaveBeenCalled(); expect((await s.state()).reservation).toEqual({ status: "charged" });
    });
    it("takes over an expired lease at the same attempt and fences the old worker", async () => {
      const s = await setup(), old = await s.prepared(); await write(s);
      await database.query("update ai_generation_jobs set lease_until=now()-interval '1 second' where id=$1::uuid", [s.generationId]);
      const next = await s.repository.acquire(s.userId, s.generationId, "replacement-worker", 60);
      expect(next.attemptCount).toBe(old.attemptCount); await expect(s.repository.complete(old)).rejects.toThrow();
      await s.publication.resume(s.userId, s.generationId, next.workerId, 60, new AbortController().signal);
      expect((await s.state()).job).toMatchObject({ status: "completed", attempt_count: 1 });
    });
    it("does not steal a live publication lease", async () => {
      const s = await setup(); await s.prepared();
      await expect(s.repository.acquire(s.userId, s.generationId, "other-worker", 60)).rejects.toMatchObject({ statusCode: 409 });
    });
    it("replays concurrent completion with one credit charge and one registered result", async () => {
      const s = await setup(), fence = await s.prepared(); await write(s);
      await Promise.all([s.repository.complete(fence), createPostgresPrivatePublicationRepository(database).complete(fence)]);
      expect(await s.state()).toMatchObject({ credit: { lifetime_charged_credits: 1 }, privateRows: [{ state: "active" }] });
    });
    it("rejects an attempt to replace the original prepared bytes or expiry", async () => {
      const s = await setup(), fence = await s.prepared();
      await expect(s.repository.prepare(fence, { ...s.descriptor, sha256: "b".repeat(64) })).rejects.toThrow();
      await expect(s.repository.prepare(fence, { ...s.descriptor, expiresAt: new Date(Date.now() + 86400000).toISOString() })).rejects.toThrow();
    });
    it.each(["update ai_private_publications set expires_at=expires_at+interval '1 day'", "delete from ai_private_publications"])("preserves publication evidence against SQL mutation: %s", async sql => {
      const s = await setup(); await s.prepared(); await expect(database.query(`${sql} where generation_id=$1::uuid`, [s.generationId])).rejects.toThrow(/AI_PRIVATE_PUBLICATION_IMMUTABLE/u);
    });
    it.each(["revoke", "cancel", "account"] as const)("prevents publication when %s occurs during object upload", async action => {
      const s = await setup(); s.object.controls.before = async op => { if (op !== "put") return;
        if (action === "revoke") await s.results.revoke(s.userId, s.generationId);
        if (action === "cancel") await database.query("update ai_generation_jobs set status='cancel_requested',cancel_requested_at=now() where id=$1::uuid", [s.generationId]);
        if (action === "account") await database.query("update profiles set account_status='deletion_scheduled' where id=$1::uuid", [s.userId]);
      };
      await expect(s.worker.processNext(s.workerId, 300)).rejects.toMatchObject({ code: "AI_PRIVATE_PUBLICATION_RECOVERY_REQUIRED" });
      expect((await s.state()).job?.image_url).toBeNull(); expect((await s.state()).credit?.lifetime_charged_credits).toBe(0);
      await expect(s.results.authorize(s.userId, s.generationId)).rejects.toThrow();
    });
    it("uses database time to reject a result that expires during upload", async () => {
      const s = await setup(); s.object.controls.before = async op => { if (op === "put") s.expireResult(); };
      await expect(s.worker.processNext(s.workerId, 300)).rejects.toThrow(); expect((await s.state()).privateRows).toEqual([]);
    });
    it("leaves a missing original object pending and never regenerates it during resume", async () => {
      const s = await setup(); await s.prepared();
      await expect(s.worker.resume(s.userId, s.generationId, s.workerId, 60, new AbortController().signal)).rejects.toThrow();
      expect((await s.state()).job?.status).toBe("processing"); expect(s.engine.generate).not.toHaveBeenCalled(); expect(s.object.calls.some(c => c.operation === "put")).toBe(false);
    });
    it("does not complete from corrupted stored content", async () => {
      const s = await setup(); await s.prepared(); await write(s); [...s.object.objects.values()][0]!.bytes.fill(1);
      await expect(s.worker.resume(s.userId, s.generationId, s.workerId, 60, new AbortController().signal)).rejects.toThrow(); expect((await s.state()).privateRows).toEqual([]);
    });
    it("rejects a stale invocation fence before the provider may be called", async () => {
      const s = await setup(), fence = await s.prepared(); await database.query("update ai_generation_jobs set lease_until=now()-interval '1 second' where id=$1::uuid", [s.generationId]);
      await expect(s.repository.assertAttempt(fence)).rejects.toThrow();
    });
    it("does not expose or take over another account's original publication", async () => {
      const s = await setup(), fence = await s.prepared();
      await expect(s.repository.acquire(randomUUID(), s.generationId, "foreign-worker", 60)).rejects.toThrow();
      await expect(s.repository.find({ ...fence, userId: randomUUID() } as GenerationAttemptFence)).rejects.toThrow();
    });
    it("cannot turn a completed replay into resurrection after revocation", async () => {
      const s = await setup(), fence = await s.prepared(); await write(s); await s.repository.complete(fence); await s.results.revoke(s.userId, s.generationId);
      await expect(s.repository.complete(fence)).rejects.toThrow(); expect((await s.state()).credit?.lifetime_charged_credits).toBe(1);
    });
  });
}
