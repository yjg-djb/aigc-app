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

export function registerAiPrivatePublicationContracts() {
  const url = process.env.TEST_DATABASE_URL;
  (url ? describe : describe.skip).sequential("private generation worker publication candidate", () => {
    let database: Database;
    beforeAll(async () => { database = createPostgresDatabase({ connectionString: url! }); await applyPostgresMigrations(database, [...postgresSchemaMigrations, aiPrivateResultCandidateMigration, candidate]); });
    const stores: ReturnType<typeof syntheticPrivateS3>[] = [];
    afterAll(async () => { stores.forEach(s => s.storage.close()); await database?.close(); });
    async function setup() {
      const userId = randomUUID(), generationId = randomUUID(), bytes = Buffer.from("synthetic worker publication"), workerId = `private-${randomUUID()}`;
      const generated = { bytes, contentType: "image/png" as const, expiresAt: new Date(Date.now() + 60000).toISOString() };
      const descriptor = { userId, generationId, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, contentType: generated.contentType, expiresAt: generated.expiresAt };
      let elapsed = 0, fault = false;
      const wrapped = (tx: QueryExecutor): QueryExecutor => ({ query: async (sql, params) => {
        // Narrow only the main claim query to this fixture's task, preserving its real locking/attempt logic.
        const actual = sql.replace("where status='queued' and available_at", `where id='${generationId}'::uuid and status='queued' and available_at`).replaceAll("clock_timestamp()", `(clock_timestamp()+interval '${elapsed} seconds')`);
        const result = await tx.query(actual, params);
        if (fault && sql.includes("insert into ai_private_results(")) throw new Error("SYNTHETIC_PUBLICATION_COMMIT_FAULT");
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
      return { userId, generationId, bytes, generated, descriptor, workerId, generation, repository, results, object, publication, engine, worker, prepared, state,
        failCommit: (value: boolean) => { fault = value; }, expireResult: () => { elapsed = 120; } };
    }
    const write = async (s: Awaited<ReturnType<typeof setup>>) => s.object.storage.write(s.descriptor, s.bytes, { signal: new AbortController().signal });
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
