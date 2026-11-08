// @vitest-environment node
import { parallelPostgresUrl } from "../fixtures/parallel-postgres-url.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { creativeAgentSubmissionCandidateMigration } from "../../server/storage/postgres/creative-agent-submission-candidate.ts";
import { creativeAgentObservationCandidateMigration } from "../../server/storage/postgres/creative-agent-observation-candidate.ts";
import { aiPrivateResultCandidateMigration } from "../../server/storage/postgres/ai-private-result-candidate.ts";
import { aiPrivatePublicationCandidateMigration } from "../../server/storage/postgres/ai-private-publication-candidate.ts";
import { creativeAgentPrivateResultCandidateMigration } from "../../server/storage/postgres/creative-agent-private-result-candidate.ts";
import { aiPrivateCleanupCandidateMigration } from "../../server/storage/postgres/ai-private-cleanup-candidate.ts";
import { aiPrivateRecoveryCandidateMigration } from "../../server/storage/postgres/ai-private-recovery-candidate.ts";
import { aiPrivateOperationsCandidateMigration } from "../../server/storage/postgres/ai-private-operations-candidate.ts";
import { privateStorageLifecycle as privateLifecycle } from "../fixtures/ai-private-storage-lifecycle.ts";

import { aiPrivateStorageIdentityCandidateMigration } from "../../server/storage/postgres/ai-private-storage-identity-candidate.ts";
import { createPrivateResultStorage } from "../../server/engines/ai-private-result-storage.ts";
import { createPrivatePublicationService } from "../../server/orchestration/ai-private-publication-service.ts";
import { createPrivateResultService } from "../../server/orchestration/ai-private-result-service.ts";
import { createPrivateCleanupService } from "../../server/orchestration/ai-private-cleanup-service.ts";
import { createPostgresPrivatePublicationRepository } from "../../server/storage/postgres/ai-private-publication-repository.ts";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { createPostgresPrivateCleanupRepository } from "../../server/storage/postgres/ai-private-cleanup-repository.ts";
import { privateResultKey } from "../../server/context/ai-private-result.ts";

// Dedicated entry: actual PG and S3 SDK; Agent/artifact/review/S3 HTTP remain synthetic.
const url = process.env.C_STORAGE_TEST_DATABASE_URL ?? parallelPostgresUrl("storage-identity", process.env);
describe.skipIf(!url).sequential("C private storage ownership", () => {
if (process.env.C_STORAGE_TEST_DATABASE_URL && !url!.startsWith("postgresql://c_storage:c_synthetic_only@127.0.0.1:56432/")) throw Error("C_STORAGE_ISOLATED_DATABASE_REQUIRED");
let database: Database;
let legacy: Awaited<ReturnType<typeof privateLifecycle>>;
beforeAll(async () => {
  database = createPostgresDatabase({ connectionString: url! });
  await applyPostgresMigrations(database, [...postgresSchemaMigrations, creativeAgentSubmissionCandidateMigration, creativeAgentObservationCandidateMigration,
    aiPrivateResultCandidateMigration, aiPrivatePublicationCandidateMigration, creativeAgentPrivateResultCandidateMigration,
    aiPrivateCleanupCandidateMigration, aiPrivateRecoveryCandidateMigration, aiPrivateOperationsCandidateMigration]);
  legacy = await privateLifecycle(database);
  await database.query(`insert into ai_private_publications(generation_id,user_id,attempt_count,provider,model,sha256,byte_length,content_type,expires_at)
    select id,user_id,attempt_count,provider,model,$2,$3,$4,$5 from ai_generation_jobs where id=$1::uuid`,
    [legacy.generationId, legacy.artifact.sha256, legacy.bytes.length, legacy.artifact.contentType, legacy.artifact.expiresAt]);
  await applyPostgresMigrations(database, [aiPrivateStorageIdentityCandidateMigration]);
}, 30000);
afterAll(async () => { await legacy?.close(); await database?.close(); });
const signal = () => new AbortController().signal;
const drift = [{ bucket: "other-private-bucket" }, { expectedBucketOwner: "123456789013" }, { endpoint: "https://other-private.invalid" }, { region: "us-west-1" }];
it("legacy publication remains unbound and cannot be silently rebound or restored", async () => {
  const row = (await database.query("select storage_identity from ai_private_publications where generation_id=$1", [legacy.generationId])).rows[0];
  expect(row?.storage_identity).toBeNull();
  await expect(database.query("update ai_private_publications set storage_identity=$2 where generation_id=$1", [legacy.generationId, legacy.object.storage.storageIdentity])).rejects.toThrow();
  await expect(createPrivatePublicationService(createPostgresPrivatePublicationRepository(database), legacy.object.storage)
    .resume(legacy.userId, legacy.generationId, "original-lifecycle", 120, signal())).rejects.toMatchObject({ code: "AI_PRIVATE_STORAGE_IDENTITY_REQUIRED" });
  expect(legacy.object.calls).toHaveLength(0);
});
it("restarts from the original durable publication and rejects every changed destination before SDK IO", async () => {
  const s = await privateLifecycle(database);
  try {
    s.controls.failCompletion = true; await s.expire();
    await expect(s.fresh().scheduler.runOnce()).rejects.toThrow();
    expect(s.object.calls.filter(c => c.operation === "put")).toHaveLength(1);
    const intent = (await database.query("select storage_identity from ai_private_publications where generation_id=$1", [s.generationId])).rows[0];
    expect(intent?.storage_identity).toBe(s.object.storage.storageIdentity);
    s.object.calls.length = 0;
    for (const changed of drift) {
      const wrong = createPrivateResultStorage({ ...s.object.config, ...changed }, s.object.handler);
      try {
        await expect(createPrivatePublicationService(createPostgresPrivatePublicationRepository(database), wrong)
          .publish({ userId: s.userId, generationId: s.generationId, workerId: "lifecycle-worker", attemptCount: 1 },
            { bytes: s.bytes, contentType: s.artifact.contentType, expiresAt: s.artifact.expiresAt }, signal())).rejects.toMatchObject({ code: "AI_PRIVATE_STORAGE_IDENTITY_MISMATCH" });
        await expect(createPrivatePublicationService(createPostgresPrivatePublicationRepository(database), wrong)
          .resume(s.userId, s.generationId, "lifecycle-worker", 120, signal())).rejects.toMatchObject({ code: "AI_PRIVATE_STORAGE_IDENTITY_MISMATCH" });
        await expect(wrong.write({ ...s.artifact, storageIdentity: s.object.storage.storageIdentity }, s.bytes, { signal: signal() })).rejects.toMatchObject({ code: "AI_PRIVATE_STORAGE_IDENTITY_MISMATCH" });
      } finally { wrong.close(); }
    }
    expect(s.object.calls).toHaveLength(0);
    s.controls.failCompletion = false;
    const restarted = createPrivateResultStorage({ ...s.object.config, credentials: { accessKeyId: "rotated-synthetic", secretAccessKey: "rotated-secret" } }, s.object.handler);
    try {
      await createPrivatePublicationService(createPostgresPrivatePublicationRepository(database), restarted).resume(s.userId, s.generationId, "lifecycle-worker", 120, signal());
      expect(s.object.calls.filter(c => c.operation === "put")).toHaveLength(0);
      expect((await s.state()).credits?.lifetime_charged_credits).toBe(1);
      const results = createPostgresPrivateResultRepository(database);
      expect((await results.authorize(s.userId, s.generationId)).storageIdentity).toBe(intent?.storage_identity);
      await expect(database.query("update ai_private_results set storage_identity=$2 where generation_id=$1", [s.generationId, "s3-v1:" + "a".repeat(64)])).rejects.toThrow();
      s.object.calls.length = 0;
      for (const changed of drift) {
        const wrong = createPrivateResultStorage({ ...s.object.config, ...changed }, s.object.handler);
        try { await expect(createPrivateResultService(results, wrong).read(s.userId, s.generationId)).rejects.toMatchObject({ code: "AI_PRIVATE_STORAGE_IDENTITY_MISMATCH" }); }
        finally { wrong.close(); }
      }
      expect(s.object.calls).toHaveLength(0);
      expect((await createPrivateResultService(results, restarted).read(s.userId, s.generationId)).bytes).toEqual(s.bytes);
      await results.revoke(s.userId, s.generationId);
      expect(await createPostgresPrivateCleanupRepository(database).claimNext("c-cleanup", 120)).toBeNull();
      await s.waitDue("ai_private_cleanup_sources");
      const cleanup = createPostgresPrivateCleanupRepository(database), claim = await cleanup.claimNext("c-cleanup", 120);
      expect(claim?.storageIdentity).toBe(intent?.storage_identity);
      expect(claim?.objectKey).toBe(privateResultKey(s.artifact));
      s.object.calls.length = 0;
      for (const changed of drift) {
        const wrong = createPrivateResultStorage({ ...s.object.config, ...changed }, s.object.handler);
        try { await expect(wrong.remove(claim!.objectKey, signal(), claim!.storageIdentity)).rejects.toMatchObject({ code: "AI_PRIVATE_STORAGE_IDENTITY_MISMATCH" }); }
        finally { wrong.close(); }
      }
      expect(s.object.calls).toHaveLength(0);
      const freshCleanup = createPostgresPrivateCleanupRepository(database);
      await freshCleanup.assertClaim(claim!);
      await expect(database.query("update ai_private_cleanup_jobs set storage_identity=$2 where generation_id=$1", [s.generationId, "s3-v1:" + "a".repeat(64)])).rejects.toThrow();
      const service = createPrivateCleanupService({ ...freshCleanup, claimNext: async () => claim }, restarted);
      await service.processNext("c-cleanup", 120);
      expect(s.object.objects.size).toBe(0);
      await expect(results.authorize(s.userId, s.generationId)).rejects.toThrow();
      expect((await database.query("select state,storage_identity from ai_private_cleanup_jobs where generation_id=$1", [s.generationId])).rows[0]).toMatchObject({ state: "absence_observed", storage_identity: intent?.storage_identity });
    } finally { restarted.close(); }
  } finally { await s.close(); }
}, 90000);

});
