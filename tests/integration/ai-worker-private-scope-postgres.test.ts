// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import { assessGenerationSafety, generationAttemptFence } from "../../server/context/ai-generation.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { createPostgresPrivatePublicationRepository } from "../../server/storage/postgres/ai-private-publication-repository.ts";
import { privateStorageCandidateMigrations } from "../fixtures/ai-private-storage-migrations.ts";
import { privateStorageLifecycle } from "../fixtures/ai-private-storage-lifecycle.ts";

const url = process.env.C7_AI_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://c_storage:c_synthetic_only@127.0.0.1:56432/c7_worker") throw Error("C7_ISOLATED_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("private-aware generation worker ownership", () => {
  let database: Database;
  beforeAll(async () => {
    database = createPostgresDatabase({ connectionString: url! });
    await applyPostgresMigrations(database, postgresSchemaMigrations);
  }, 30000);
  afterAll(async () => { await database?.close(); });
  const aware = () => createPostgresAiGenerationRepository(database, { excludePrivateOwnedJobs: true });
  async function queued() {
    const id = randomUUID(), userId = randomUUID(), repo = createPostgresAiGenerationRepository(database);
    await repo.ensurePrincipal({ accountId: userId, subject: userId, issuer: "https://synthetic.invalid", email: null, displayName: "C7 synthetic", avatarUrl: null,
      role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] });
    await repo.admit(userId, { id, kind: "product", prompt: "synthetic", input: {}, fingerprint: "b".repeat(64), priceVersion: "c7-synthetic", estimatedCredits: 1,
      provider: "contract", model: "synthetic", mode: "live", safety: assessGenerationSafety({}) });
    return { id, userId, repo };
  }

  it("fails closed on a base-only schema instead of silently recovering all tasks", async () => {
    await expect(aware().claimNext("c7-unbound", 120)).rejects.toThrow();
    await expect(aware().recoverStale(new Date().toISOString())).rejects.toThrow();
    expect(await createPostgresAiGenerationRepository(database).claimNext("c7-legacy", 120)).toBeNull();
    await applyPostgresMigrations(database, privateStorageCandidateMigrations);
  }, 30000);

  it("preserves original private attempts and credits while recovering an ordinary expired job", async () => {
    const privateJob = await privateStorageLifecycle(database), ordinary = await queued();
    try {
      expect((await aware().claimNext("c7-unbound", 120))?.id).toBe(ordinary.id);
      await privateJob.expire();
      await database.query("update ai_generation_jobs set lease_until=clock_timestamp()-interval '1 second' where id=$1", [ordinary.id]);
      const recovered = await aware().recoverStale(new Date().toISOString());
      expect(recovered.map(row => row.id)).toEqual([ordinary.id]);
      expect((await privateJob.state()).job).toMatchObject({ status: "processing", attempt_count: 1 });
      expect((await privateJob.state()).credits).toMatchObject({ reserved_credits: 1, lifetime_charged_credits: 0 });
      // The original candidate can still recover and publish the same attempt after generic maintenance.
      await privateJob.fresh().scheduler.runOnce();
      expect((await privateJob.state()).job).toMatchObject({ status: "completed", attempt_count: 1 });
      expect(privateJob.object.calls.filter(c => c.operation === "put")).toHaveLength(1);
    } finally { await privateJob.close(); }
  });

  it("does not claim a queued job that already has a private revocation tombstone", async () => {
    const revoked = await queued(), ordinary = await queued();
    await createPostgresPrivateResultRepository(database).revoke(revoked.userId, revoked.id);
    expect((await aware().claimNext("c7-unbound", 120))?.id).toBe(ordinary.id);
    expect(await aware().claimNext("c7-unbound", 120)).toBeNull();
    expect(await revoked.repo.findJob(revoked.userId, revoked.id)).toMatchObject({ status: "queued", attempt_count: 0 });
    expect((await database.query("select status from ai_credit_reservations where generation_id=$1", [revoked.id])).rows[0]).toMatchObject({ status: "reserved" });
  });

  it("preserves a private publication intent even without an Agent submission", async () => {
    const source = await queued(), job = await aware().claimNext("c7-publication", 120);
    expect(job?.id).toBe(source.id);
    const fence = generationAttemptFence(job!, "c7-publication");
    await source.repo.markProviderInvoked(fence);
    await createPostgresPrivatePublicationRepository(database).prepare(fence, { userId: source.userId, generationId: source.id,
      storageIdentity: "s3-v1:" + "a".repeat(64), sha256: "b".repeat(64), byteLength: 1, contentType: "image/png", expiresAt: new Date(Date.now() + 3600000).toISOString() });
    await database.query("update ai_generation_jobs set lease_until=clock_timestamp()-interval '1 second' where id=$1", [source.id]);
    expect(await aware().recoverStale(new Date().toISOString())).toEqual([]);
    expect(await source.repo.findJob(source.userId, source.id)).toMatchObject({ status: "processing", attempt_count: 1, provider_invoked: true });
    expect((await database.query("select status from ai_credit_reservations where generation_id=$1", [source.id])).rows[0]).toMatchObject({ status: "reserved" });
  });

  it("rechecks private ownership in a fresh statement after the claim scan and row lock", async () => {
    const source = await queued();
    let injected = false;
    const wrap = (tx: QueryExecutor): QueryExecutor => ({ query: async <Row extends object = Record<string, unknown>>(sql: string, params?: readonly unknown[]) => {
      const result = await tx.query<Row>(sql, params);
      if (!injected && sql.startsWith("select * from ai_generation_jobs where status='queued'")) {
        injected = true;
        // Model a binding newly visible after the original scan snapshot, while retaining actual PG guards.
        await tx.query("insert into ai_private_results(generation_id,user_id,state,revoked_at) values($1,$2,'revoked',clock_timestamp())", [source.id, source.userId]);
      }
      return result;
    } });
    const observed: Database = { query: (sql, params) => database.query(sql, params), run: fn => database.run(tx => fn(wrap(tx))),
      health: () => database.health(), close: () => database.close() };
    expect(await createPostgresAiGenerationRepository(observed, { excludePrivateOwnedJobs: true }).claimNext("c7-unbound", 120)).toBeNull();
    expect(injected).toBe(true);
    expect(await source.repo.findJob(source.userId, source.id)).toMatchObject({ status: "queued", attempt_count: 0 });
    expect((await database.query("select id from ai_generation_cost_events where generation_id=$1", [source.id])).rows).toHaveLength(0);
  });
});
