import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { assessGenerationSafety, generationAttemptFence } from "../../server/context/ai-generation.ts";
import { privateResultKey } from "../../server/context/ai-private-result.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { aiPrivateCleanupCandidateMigration } from "../../server/storage/postgres/ai-private-cleanup-candidate.ts";
import { createPostgresPrivateCleanupRepository } from "../../server/storage/postgres/ai-private-cleanup-repository.ts";
import { createPostgresPrivatePublicationRepository } from "../../server/storage/postgres/ai-private-publication-repository.ts";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { createPrivatePublicationService } from "../../server/orchestration/ai-private-publication-service.ts";
import { createPrivateCleanupService } from "../../server/orchestration/ai-private-cleanup-service.ts";
import { syntheticPrivateS3 } from "./private-result-s3.ts";

export function registerAiPrivateCleanupContracts() {
  const url = process.env.TEST_DATABASE_URL;
  (url ? describe : describe.skip).sequential("private object cleanup candidate", () => {
    let database: Database;
    const fixtures = new Map<string, Awaited<ReturnType<typeof seed>>>();
    async function seed(name: string) {
      const id = randomUUID(), userId = randomUUID(), workerId = `cleanup-${name}`, bytes = Buffer.from("synthetic cleanup candidate");
      const scoped: Database = { query: (sql, params) => database.query(sql.replace("where s.eligible_at<=clock_timestamp()", `where s.generation_id='${id}'::uuid and s.eligible_at<=clock_timestamp()`), params),
        run: operation => database.run(tx => operation({ query: (sql, params) => tx.query(sql.replace("where s.eligible_at<=clock_timestamp()", `where s.generation_id='${id}'::uuid and s.eligible_at<=clock_timestamp()`), params) })), health: () => database.health(), close: () => database.close() };
      const generation = createPostgresAiGenerationRepository(database), publications = createPostgresPrivatePublicationRepository(database), results = createPostgresPrivateResultRepository(database);
      await generation.ensurePrincipal({ accountId: userId, subject: userId, issuer: "https://synthetic.invalid", email: null, displayName: "Synthetic cleanup owner", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] });
      await generation.admit(userId, { id, kind: "product", prompt: "synthetic", input: {}, fingerprint: "a".repeat(64), priceVersion: "synthetic-cleanup", estimatedCredits: 1, provider: "contract", model: "synthetic", mode: "live", safety: assessGenerationSafety({}) });
      const queue: Database = { ...scoped, run: operation => database.run(tx => operation({ query: (sql, params) => tx.query(sql.replace("where status='queued' and available_at", `where id='${id}'::uuid and status='queued' and available_at`), params) })) };
      const job = await createPostgresAiGenerationRepository(queue).claimNext(workerId, 300), fence = generationAttemptFence(job!, workerId); await generation.markProviderInvoked(fence);
      const keep = ["active", "pending", "grace", "revoked"].includes(name);
      const descriptor = { userId, generationId: id, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, contentType: "image/png" as const, expiresAt: new Date(Date.now() + (keep ? 3600000 : 10000)).toISOString() };
      const object = syntheticPrivateS3(5000), publication = createPrivatePublicationService(publications, object.storage);
      if (["pending", "orphan", "live-lease"].includes(name)) { await publications.prepare(fence, descriptor); await object.storage.write(descriptor, bytes, { signal: new AbortController().signal }); }
      else await publication.publish(fence, { bytes, contentType: descriptor.contentType, expiresAt: descriptor.expiresAt }, new AbortController().signal);
      if (name === "revoked") await results.revoke(userId, id);
      if (name === "orphan") await database.query("update ai_generation_jobs set lease_until=clock_timestamp()-interval '1 second' where id=$1::uuid", [id]);
      const repository = createPostgresPrivateCleanupRepository(scoped), cleanup = createPrivateCleanupService(repository, object.storage);
      return { id, userId, workerId, descriptor, object, repository, cleanup, results, publications, scoped, bytes };
    }
    beforeAll(async () => {
      database = createPostgresDatabase({ connectionString: url! }); await applyPostgresMigrations(database, [...postgresSchemaMigrations, aiPrivateCleanupCandidateMigration]);
      for (const name of ["active", "pending", "grace", "revoked", "expired", "orphan", "live-lease", "concurrent", "takeover", "failure", "late-write", "immutable", "versioned"]) fixtures.set(name, await seed(name));
      // Real database clock, including the 60-second safety grace. No trigger/clock bypass is used.
      const last = Math.max(...[...fixtures.values()].filter(s => Date.parse(s.descriptor.expiresAt) < Date.now() + 60000).map(s => Date.parse(s.descriptor.expiresAt)));
      await database.query("select pg_sleep(greatest(0,extract(epoch from ($1::timestamptz-clock_timestamp())))+60.1)", [new Date(last).toISOString()]);
    }, 120000);
    afterAll(async () => { fixtures.forEach(s => s.object.storage.close()); await database?.close(); });
    const fixture = (name: string) => fixtures.get(name)!;
    it.each(["active", "pending", "live-lease"])("preserves %s objects", async name => { const s = fixture(name); expect(await s.cleanup.processNext(s.workerId, 60)).toBeNull(); expect(s.object.objects.size).toBe(1); });
    it("honors the real revocation grace without deleting immediately", async () => { const s = fixture("grace"); await s.results.revoke(s.userId, s.id); expect(await s.cleanup.processNext(s.workerId, 60)).toBeNull(); expect(s.object.objects.size).toBe(1); });
    it.each(["revoked", "expired", "orphan"])("cleans %s original objects and preserves evidence", async name => {
      const s = fixture(name); await expect(s.cleanup.processNext(s.workerId, 60)).resolves.toMatchObject({ objectKey: privateResultKey(s.descriptor), outcome: "absence_observed" });
      expect(s.object.objects.size).toBe(0); expect((await database.query("select generation_id from ai_private_publications where generation_id=$1::uuid", [s.id])).rows).toHaveLength(1);
      await expect(s.results.authorize(s.userId, s.id)).rejects.toThrow();
      expect((await database.query("select state,next_at>clock_timestamp()+interval '23 hours' as recheck from ai_private_cleanup_jobs where generation_id=$1::uuid", [s.id])).rows[0]).toEqual({ state: "absence_observed", recheck: true });
    });
    it("allows only one concurrent cleanup lease", async () => {
      const s = fixture("concurrent"); const claims = await Promise.all([s.repository.claimNext("worker-a", 60), createPostgresPrivateCleanupRepository(s.scoped).claimNext("worker-b", 60)]);
      expect(claims.filter(Boolean)).toHaveLength(1);
    });
    it("takes over an expired lease and rejects the old claimant", async () => {
      const s = fixture("takeover"), old = await s.repository.claimNext("old-worker", 1); expect(old).not.toBeNull(); await database.query("select pg_sleep(1.05)");
      const fresh = await s.repository.claimNext("fresh-worker", 60); expect(fresh!.token).not.toBe(old!.token);
      await expect(s.repository.finish(old!, "absence_observed")).rejects.toThrow(); await s.repository.assertClaim(fresh!);
    });
    it("persists backoff after an unknown storage outcome without claiming absence", async () => {
      const s = fixture("failure"); s.object.controls.deleteStatus = 500;
      await expect(s.cleanup.processNext(s.workerId, 60)).rejects.toThrow();
      expect((await database.query("select state,absent_observed_at,next_at>clock_timestamp()+interval '55 seconds' as delayed from ai_private_cleanup_jobs where generation_id=$1::uuid", [s.id])).rows[0]).toEqual({ state: "retry", absent_observed_at: null, delayed: true });
      expect(await s.repository.claimNext("other-worker", 60)).toBeNull(); expect(s.object.objects.size).toBe(1);
    });
    it("keeps a late rewritten object unauthorized and schedules another absence check", async () => {
      const s = fixture("late-write"); await s.cleanup.processNext(s.workerId, 60);
      await s.object.storage.write(s.descriptor, s.bytes, { signal: new AbortController().signal });
      expect(s.object.objects.size).toBe(1); await expect(s.results.authorize(s.userId, s.id)).rejects.toThrow();
      expect((await database.query("select state,next_at is not null as scheduled from ai_private_cleanup_jobs where generation_id=$1::uuid", [s.id])).rows[0]).toEqual({ state: "absence_observed", scheduled: true });
    });
    it("rejects SQL key mutation and removal of cleanup evidence", async () => {
      const s = fixture("immutable"); await s.repository.claimNext(s.workerId, 60);
      await expect(database.query("update ai_private_cleanup_jobs set object_key='public/escape' where generation_id=$1::uuid", [s.id])).rejects.toThrow();
      await expect(database.query("delete from ai_private_cleanup_jobs where generation_id=$1::uuid", [s.id])).rejects.toThrow(/AI_PRIVATE_CLEANUP_IMMUTABLE/u);
    });
    it("refuses a versioned storage environment without deleting the original object", async () => {
      const s = fixture("versioned"); s.object.controls.versioning = "Enabled"; await expect(s.cleanup.processNext(s.workerId, 60)).rejects.toThrow(); expect(s.object.objects.size).toBe(1);
    });
  });
}
