// @vitest-environment node
import { parallelPostgresUrl } from "../fixtures/parallel-postgres-url.ts";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { privateStorageCandidateMigrations } from "../fixtures/ai-private-storage-migrations.ts";
import { privateStorageLifecycle } from "../fixtures/ai-private-storage-lifecycle.ts";
import { createPostgresPrivateCleanupRepository, readPrivateCleanupOwnershipBlocks } from "../../server/storage/postgres/ai-private-cleanup-repository.ts";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { createPrivateCleanupService } from "../../server/orchestration/ai-private-cleanup-service.ts";

const url = process.env.C_STORAGE_TEST_DATABASE_URL ?? parallelPostgresUrl("cleanup-legacy", process.env);
describe.skipIf(!url).sequential("C legacy cleanup queue isolation", () => {
  let database: Database;
  const legacyIds: string[] = [];
  beforeAll(async () => {
    if (process.env.C_STORAGE_TEST_DATABASE_URL && !url?.startsWith("postgresql://c_storage:c_synthetic_only@127.0.0.1:56432/")) throw Error("C_STORAGE_ISOLATED_DATABASE_REQUIRED");
    database = createPostgresDatabase({ connectionString: url! });
    await applyPostgresMigrations(database, privateStorageCandidateMigrations.filter(m => !m.id.startsWith("0102_")));
    // Explicit synthetic legacy completed-state boundary, before identity migration. No clock/trigger alteration.
    for (let n = 0; n < 26; n++) {
      const id = randomUUID(), user = randomUUID(), key = `ai-private-results/${user}/${id}/${"a".repeat(64)}.png`;
      legacyIds.push(id);
      await database.query("insert into profiles(id,display_name) values($1,'legacy synthetic owner')", [user]);
      await database.query(`insert into ai_generation_jobs(id,user_id,kind,status,provider,model,mode,prompt,input,input_fingerprint,billing_price_version,estimated_credits,
        provider_invoked,attempt_count,max_attempts,image_url,storage_path,retryable,started_at,completed_at)
        values($1,$2,'product','completed','contract','synthetic','live','legacy','{}',repeat('a',64),'synthetic',1,true,1,3,$3,$4,false,now(),now())`,
      [id, user, `/api/ai/private-results/${id}/content`, key]);
      await database.query(`insert into ai_private_results(generation_id,user_id,state,object_key,sha256,byte_length,content_type,expires_at,revoked_at)
        values($1,$2,'revoked',$3,repeat('a',64),1,'image/png',clock_timestamp()-interval '2 hours',clock_timestamp())`, [id, user, key]);
    }
    await applyPostgresMigrations(database, privateStorageCandidateMigrations);
  }, 30000);
  afterAll(async () => { await database?.close(); });
  it("filters 26 unbound records before LIMIT, preserves review evidence and advances bound objects across ticks", async () => {
    const first = await privateStorageLifecycle(database), second = await privateStorageLifecycle(database);
    try {
      for (const s of [first, second]) {
        await s.expire(); await s.fresh().scheduler.runOnce();
        await createPostgresPrivateResultRepository(database).revoke(s.userId, s.generationId);
      }
      await second.waitDue("ai_private_cleanup_sources");
      const ordered = await database.query<{ generation_id: string }>("select generation_id from ai_private_cleanup_sources order by eligible_at,generation_id limit 26");
      expect(ordered.rows.every(row => legacyIds.includes(row.generation_id))).toBe(true);
      expect(ordered.rows).toHaveLength(26);
      // Both fixtures represent one synthetic bucket; use one shared S3 HTTP object map for cleanup.
      for (const [key, object] of second.object.objects) first.object.objects.set(key, object);
      first.object.calls.length = 0; second.object.calls.length = 0;
      for (let tick = 0; tick < 2; tick++) {
        const repository = createPostgresPrivateCleanupRepository(database);
        await expect(createPrivateCleanupService(repository, first.object.storage).processNext("c-mixed-cleanup", 120)).resolves.toMatchObject({ outcome: "absence_observed" });
        const blocked = await readPrivateCleanupOwnershipBlocks(database, 100);
        expect(blocked).toHaveLength(26);
        expect(blocked.every(row => row.state === "needs_review" && row.reason === "original_identity_missing" && legacyIds.includes(row.generationId))).toBe(true);
      }
      expect(await createPostgresPrivateCleanupRepository(database).claimNext("c-mixed-cleanup", 120)).toBeNull();
      expect(first.object.objects.size).toBe(0);
      expect(first.object.calls.filter(c => c.operation === "delete")).toHaveLength(2);
      expect(first.object.calls.every(c => legacyIds.every(id => !c.request.path.includes(id)))).toBe(true);
      expect(second.object.calls).toHaveLength(0);
      expect((await database.query("select generation_id from ai_private_results where generation_id=any($1::uuid[]) and storage_identity is null and state='revoked'", [legacyIds])).rows).toHaveLength(26);
      expect((await database.query("select generation_id from ai_private_cleanup_jobs where generation_id=any($1::uuid[])", [legacyIds])).rows).toHaveLength(0);
    } finally { await first.close(); await second.close(); }
  }, 90000);
});
