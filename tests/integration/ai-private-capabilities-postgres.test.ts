// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { privateStorageCandidateMigrations } from "../fixtures/ai-private-storage-migrations.ts";
import { privateStorageLifecycle } from "../fixtures/ai-private-storage-lifecycle.ts";
import { syntheticPrivateS3 } from "../fixtures/private-result-s3.ts";

const url = process.env.C6_STORAGE_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://c_storage:c_synthetic_only@127.0.0.1:56432/c6_storage") throw Error("C6_ISOLATED_DATABASE_REQUIRED");
// Actual PostgreSQL and SDK, synthetic upstream and S3 transport. This is not vendor acceptance.
describe.skipIf(!url).sequential("C6 candidate storage capability boundaries", () => {
  let database: Database;
  beforeAll(async () => {
    database = createPostgresDatabase({ connectionString: url! });
    await applyPostgresMigrations(database, privateStorageCandidateMigrations);
  }, 30000);
  afterAll(async () => { await database?.close(); });

  it.each(["owner", "versioning"])("never registers or charges a result when %s capability fails", async fault => {
    const s = await privateStorageLifecycle(database);
    try {
      if (fault === "owner") s.object.controls.ignoreOwner = true;
      else s.object.controls.versioning = "Enabled";
      await s.expire();
      await expect(s.fresh().scheduler.runOnce()).rejects.toThrow();
      expect(s.object.calls.some(c => ["put", "get", "delete"].includes(c.operation))).toBe(false);
      expect((await database.query("select generation_id from ai_private_results where generation_id=$1", [s.generationId])).rows).toHaveLength(0);
      expect((await s.state()).credits).toMatchObject({ lifetime_charged_credits: 0, reserved_credits: 1 });
      await expect(s.fresh().results.read(s.userId, s.generationId)).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_UNAVAILABLE" });
    } finally { await s.close(); }
  });

  it("uses the supplied store throughout publication, private reads, revocation and retained cleanup", async () => {
    const supplied = syntheticPrivateS3(5000), s = await privateStorageLifecycle(database, supplied.storage);
    try {
      await s.expire(); await s.fresh().scheduler.runOnce();
      expect(s.object.calls).toHaveLength(0);
      expect(supplied.objects.size).toBe(1);
      expect((await s.fresh().results.read(s.userId, s.generationId)).bytes).toEqual(s.bytes);
      const beforeForeign = supplied.calls.length;
      await expect(s.fresh().results.read(s.foreignUserId, s.generationId)).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_UNAVAILABLE" });
      expect(supplied.calls).toHaveLength(beforeForeign);
      await s.fresh().results.revoke(s.userId, s.generationId);
      await expect(s.fresh().results.read(s.userId, s.generationId)).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_UNAVAILABLE" });
      expect((await s.fresh().scheduler.runOnce()).cleanup.status).toBe("idle");
      expect(supplied.objects.size).toBe(1);
      await s.waitDue("ai_private_cleanup_sources");
      expect((await s.fresh().scheduler.runOnce()).cleanup.status).toBe("absence_observed");
      expect(supplied.objects.size).toBe(0);
      expect((await database.query("select state from ai_private_results where generation_id=$1", [s.generationId])).rows[0]).toMatchObject({ state: "revoked" });
      expect((await s.state()).credits).toMatchObject({ lifetime_charged_credits: 1, reserved_credits: 0 });
    } finally { await s.close(); supplied.storage.close(); }
  }, 90000);
});
