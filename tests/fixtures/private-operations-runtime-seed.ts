import { randomUUID } from "node:crypto";
import type { Database } from "../../server/core/database.ts";
import { privateOperationsRuntimeMigrations } from "../../server/candidates/private-operations-runtime.ts";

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
