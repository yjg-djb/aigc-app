// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { displayProductMigrations } from "../../server/candidates/display-product-migrations.ts";
import { displaySourceErasureCandidate } from "../../server/storage/postgres/display-source-erasure-candidate.ts";
import { displayPayloadErasureCandidate } from "../../server/storage/postgres/display-payload-erasure-candidate.ts";
import { createPostgresPrivateCleanupRepository } from "../../server/storage/postgres/ai-private-cleanup-repository.ts";
import { createPrivateCleanupService } from "../../server/orchestration/ai-private-cleanup-service.ts";

const url = process.env.TRY_ON_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_TRY_ON_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("restricted display source erasure candidate", () => {
  let database: Database, admin: Database;
  const name = `display_erase_${randomUUID().replaceAll("-", "")}`;
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const target = new URL(url!); target.pathname = `/${name}`; database = createPostgresDatabase({ connectionString: target.href });
    for (const file of ["0002_creative_profiles.sql", "0003_durable_creative_tasks.sql", "0005_model_invocation_allowances.sql"])
      await database.query((await readFile(`ido-ai-engine/backend/migrations/${file}`, "utf8")).replaceAll("\r\n", "\n"));
    await applyPostgresMigrations(database, displayProductMigrations);
    await database.run(tx => displaySourceErasureCandidate.up(tx));
    await database.run(tx => displayPayloadErasureCandidate.up(tx));
    await database.query("create role ido_display_erase_test_caller nologin");
    await database.query("grant usage on schema public to ido_display_erase_test_caller");
    await database.query("grant select on profiles,account_deletion_requests to ido_display_erase_test_caller");
    // Synthetic caller has the read access used by the existing deferred billing check; live role still needs verification.
    await database.query("grant select on ai_agent_app_adjudications to ido_display_erase_test_caller");
    await database.query("grant select on ai_agent_app_tasks,ai_private_publications,ai_private_results,ai_agent_private_receipts to ido_display_erase_test_caller");
    await database.query("grant select,delete on ai_wearable_items,ai_wearable_source_grants,ai_try_on_source_grants to ido_display_erase_test_caller");
  }, 30000);
  afterAll(async () => {
    await database?.close();
    if (admin) { await admin.query(`drop database if exists ${name}`); await admin.query("drop role if exists ido_display_erase_test_caller");
      await admin.query("drop role if exists ido_display_source_eraser_v1"); await admin.close(); }
  });
  it("requires explicit caller permission and a matching executing request, then removes only that account's sources", async () => {
    const a = randomUUID(), b = randomUUID(), request = randomUUID(), otherRequest = randomUUID(), product = randomUUID(), task = randomUUID(), key = randomUUID();
    const item = JSON.stringify({ source: "favorite", id: product, slot: "hand", garmentKey: key });
    const vehicle = JSON.stringify({ source: "favorite", id: product, productKey: key });
    const expires = new Date(Date.now() + 300_000).toISOString();
    // Only fixture seeding bypasses FK/authorization triggers; all operations under test retain every guard.
    await database.run(async tx => {
      await tx.query("set local session_replication_role=replica");
      await tx.query("insert into profiles(id,display_name,account_status) values($1,'A','deletion_executing'),($2,'B','deletion_executing')", [a, b]);
      await tx.query(`insert into account_deletion_requests(id,user_id,subject_hash,status,scheduled_for)
        values($1,$2,$3,'executing',now()),($4,$5,$6,'executing',now())`,
        [request, a, createHash("sha256").update(a).digest("hex"), otherRequest, b, createHash("sha256").update(b).digest("hex")]);
      await tx.query(`insert into ai_wearable_items(generation_id,user_id,position,source,source_id,slot,garment_key,snapshot_json)
        values($1,$2,0,'favorite',$3,'hand',$4,$5),($6,$7,0,'favorite',$3,'hand',$4,$5)`, [task, a, product, key, item, randomUUID(), b]);
      await tx.query(`insert into ai_wearable_source_grants(token_sha256,owner_id,source,source_id,snapshot_json,sha256,content_type,expires_at)
        values($1,$2,'favorite',$3,$4,$5,'image/png',$6),($7,$8,'favorite',$3,$4,$5,'image/png',$6)`,
      ["a".repeat(64), a, product, item, "f".repeat(64), expires, "b".repeat(64), b]);
      await tx.query(`insert into ai_try_on_source_grants(token_sha256,owner_id,source,source_id,snapshot_json,sha256,content_type,expires_at)
        values($1,$2,'favorite',$3,$4,$5,'image/png',$6),($7,$8,'favorite',$3,$4,$5,'image/png',$6),
          ($9,$2,'favorite',$3,$10,$5,'image/png',$6)`,
      ["c".repeat(64), a, product, vehicle, "f".repeat(64), expires, "d".repeat(64), b, "e".repeat(64), item]);
    });
    await expect(database.query("delete from ai_wearable_items where user_id=$1", [a])).rejects.toThrow("AI_WEARABLE_SNAPSHOT_IMMUTABLE");
    await expect(database.query("delete from ai_wearable_source_grants where owner_id=$1", [a])).rejects.toThrow("AI_WEARABLE_SOURCE_GRANT_IMMUTABLE");
    await expect(database.query("delete from ai_try_on_source_grants where owner_id=$1", [a])).rejects.toThrow("AI_TRY_ON_SOURCE_GRANT_IMMUTABLE");
    await expect(database.run(async tx => { await tx.query("set local role ido_display_erase_test_caller");
      await tx.query("delete from ai_wearable_items where user_id=$1", [a]); })).rejects.toThrow("AI_WEARABLE_SNAPSHOT_IMMUTABLE");
    expect((await database.query("select pg_has_role('ido_display_erase_test_caller','ido_display_source_eraser_v1','member') member")).rows[0]).toEqual({ member: false });
    await expect(database.run(async tx => { await tx.query("set local role ido_display_erase_test_caller");
      await tx.query("select erase_display_sources_v1($1,$2)", [request, a]); })).rejects.toThrow(/permission denied/u);
    await database.query("grant execute on function erase_display_sources_v1(uuid,uuid) to ido_display_erase_test_caller");
    const visible = await database.run(async tx => { await tx.query("set local role ido_display_source_eraser_v1");
      await tx.query("select set_config('app.account_id',$1,true)", [a]);
      return (await tx.query("select p.id,p.account_status,r.id request_id,r.status from profiles p join account_deletion_requests r on r.user_id=p.id where p.id=$1", [a])).rows; });
    expect(visible).toEqual([{ id: a, account_status: "deletion_executing", request_id: request, status: "executing" }]);
    await expect(database.run(async tx => { await tx.query("set local role ido_display_erase_test_caller");
      await tx.query("select erase_display_sources_v1($1,$2)", [request, b]); })).rejects.toThrow("DISPLAY_ERASER_REQUEST_INVALID");
    const result = await database.run(async tx => { await tx.query("set local role ido_display_erase_test_caller");
      await tx.query("select set_config('app.account_id',$1,true)", [b]);
      const result = (await tx.query("select erase_display_sources_v1($1,$2) result", [request, a])).rows[0]!.result;
      expect((await tx.query("select current_setting('app.account_id',true) id")).rows[0]).toEqual({ id: b }); return result; });
    expect(result).toEqual({ wearableItems: 1, wearableGrants: 1, vehicleGrants: 1 });
    for (const [table, column] of [["ai_wearable_items", "user_id"], ["ai_wearable_source_grants", "owner_id"]]) {
      expect((await database.query(`select ${column} from ${table}`)).rows).toEqual([{ [column]: b }]);
    }
    expect((await database.query("select owner_id,token_sha256 from ai_try_on_source_grants order by token_sha256")).rows)
      .toEqual([{ owner_id: b, token_sha256: "d".repeat(64) }, { owner_id: a, token_sha256: "e".repeat(64) }]);
    const repeat = await database.run(async tx => { await tx.query("set local role ido_display_erase_test_caller");
      return (await tx.query("select erase_display_sources_v1($1,$2) result", [request, a])).rows[0]!.result; });
    expect(repeat).toEqual({ wearableItems: 0, wearableGrants: 0, vehicleGrants: 0 });
  });
  it("scrubs only terminal display payloads and refuses pending tasks without changing data", async () => {
    const owner = randomUUID(), other = randomUUID(), request = randomUUID(), project = randomUUID();
    const wearable = randomUUID(), vehicle = randomUUID(), pending = randomUUID(), untouched = randomUUID();
    const records = [[wearable, owner, "wearable_v1", "failed"], [vehicle, owner, "vehicle_product_v1", "failed"],
      [pending, owner, "wearable_v1", "queued"], [untouched, other, "vehicle_product_v1", "failed"]] as const;
    await database.run(async tx => {
      await tx.query("set local session_replication_role=replica");
      await tx.query("insert into profiles(id,display_name,account_status) values($1,'A','deletion_executing'),($2,'B','active')", [owner, other]);
      await tx.query("insert into account_deletion_requests(id,user_id,subject_hash,status,scheduled_for) values($1,$2,$3,'executing',now())",
        [request, owner, createHash("sha256").update(owner).digest("hex")]);
      for (const [draftOwner, mode] of [[owner, "wearable_v1"], [owner, "vehicle_product_v1"], [owner, "creative"], [other, "wearable_v1"]]) {
        await tx.query("insert into ai_agent_app_drafts(id,user_id,fingerprint,command_json) values($1,$2,repeat('a',64),$3)",
          [randomUUID(), draftOwner, JSON.stringify({ body: { input: { mode, scene: "private" } } })]);
      }
      for (const [id, user, mode, status] of records) {
        const intent = { mode, projectId: project, scene: "private scene", extra: "personal" };
        const input = { display_agent: intent, vehicle_product_source: "private-source" };
        const body = { user_id: user, project_id: project, ...(mode === "wearable_v1" ? { wearable: { private: "token" } }
          : { vehicle_catalog_film: { private: "token" }, vehicle_transfer: { private: "photo" } }) };
        const raw = JSON.stringify(body), hash = createHash("sha256").update(raw).digest("hex");
        await tx.query(`insert into ai_generation_jobs(id,user_id,project_id,kind,status,provider,model,mode,prompt,input,input_fingerprint,billing_price_version,estimated_credits,error_code,error_message,completed_at)
          values($1,$2,$3,'scene',$4,'synthetic','synthetic','live','private prompt',$5::jsonb,repeat('a',64),'v1',1,
           case when $4='failed' then 'FAILED' end,case when $4='failed' then 'failed' end,case when $4='failed' then now() end)`, [id, user, project, status, JSON.stringify(input)]);
        await tx.query(`insert into ai_agent_app_tasks(generation_id,user_id,project_id,agent,scope_hash,request_fingerprint,dispatch_expires_at,undelivered_policy)
          values($1,$2,$3,'display',repeat('b',64),repeat('a',64),now()+interval '1 hour','release_undelivered_v1')`, [id, user, project]);
        await tx.query(`insert into ai_display_agent_submissions(generation_id,user_id,project_id,confirmation_id,scope_hash,idempotency_key,intent_json,request_body,request_fingerprint,design_reference_expires_at,state)
          values($1,$2,$3,null,repeat('b',64),$1,$4,$5,$6,now()+interval '1 hour','prepared')`, [id, user, project, JSON.stringify(intent), raw, hash]);
      }
    });
    await expect(database.query("update ai_generation_jobs set prompt='modified' where id=$1", [wearable])).rejects.toThrow();
    await database.query("grant execute on function erase_display_payloads_v1(uuid,uuid) to ido_display_erase_test_caller");
    const run = () => database.run(async tx => { await tx.query("set local role ido_display_erase_test_caller");
      return (await tx.query("select erase_display_payloads_v1($1,$2) result", [request, owner])).rows[0]!.result; });
    await expect(run()).rejects.toThrow("DISPLAY_ERASER_TASKS_PENDING");
    expect((await database.query("select prompt from ai_generation_jobs where id=$1", [wearable])).rows[0]).toEqual({ prompt: "private prompt" });
    await database.run(async tx => { await tx.query("set local session_replication_role=replica");
      await tx.query("update ai_generation_jobs set status='failed',error_code='FAILED',error_message='failed',completed_at=now() where id=$1", [pending]); });
    expect(await run()).toEqual({ jobs: 3, submissions: 3, drafts: 2 });
    for (const [id, , mode] of records.slice(0, 3)) {
      const row = (await database.query("select prompt,input,input_fingerprint from ai_generation_jobs where id=$1", [id])).rows[0];
      expect(row).toEqual({ prompt: "[erased]", input: { display_agent: { mode, projectId: project } }, input_fingerprint: "a".repeat(64) });
      const submission = (await database.query<{ intent_json: string; request_body: string; request_fingerprint: string }>(
        "select intent_json,request_body,request_fingerprint from ai_display_agent_submissions where generation_id=$1", [id])).rows[0]!;
      expect(JSON.parse(submission.intent_json)).toEqual({ mode, projectId: project });
      expect(submission.request_fingerprint).toBe(createHash("sha256").update(submission.request_body).digest("hex"));
      expect(submission.request_body).not.toContain("token");
    }
    expect((await database.query("select prompt from ai_generation_jobs where id=$1", [untouched])).rows[0]).toEqual({ prompt: "private prompt" });
    expect((await database.query("select user_id,command_json::jsonb->'body'->'input'->>'mode' mode from ai_agent_app_drafts order by mode")).rows)
      .toEqual([{ user_id: owner, mode: "creative" }, { user_id: other, mode: "wearable_v1" }]);
    expect(await run()).toEqual({ jobs: 0, submissions: 0, drafts: 0 });
  });
  it("keeps completed result metadata usable by the existing cleanup after payload scrubbing", async () => {
    const owner = randomUUID(), request = randomUUID(), project = randomUUID(), id = randomUUID(), sha = "b".repeat(64);
    const key = `ai-private-results/${owner}/${id}/${sha}.png`, identity = `oss-v1:${"c".repeat(64)}`;
    const input = { display_agent: { mode: "wearable_v1", projectId: project, scene: "private" } };
    await database.run(async tx => {
      await tx.query("set local session_replication_role=replica");
      await tx.query("insert into profiles(id,display_name,account_status) values($1,'A','deletion_executing')", [owner]);
      await tx.query("insert into account_deletion_requests(id,user_id,subject_hash,status,scheduled_for) values($1,$2,$3,'executing',now())",
        [request, owner, createHash("sha256").update(owner).digest("hex")]);
      await tx.query(`insert into ai_generation_jobs(id,user_id,project_id,kind,status,provider,model,mode,prompt,input,input_fingerprint,billing_price_version,
        estimated_credits,provider_invoked,attempt_count,retryable,image_url,storage_path,completed_at)
        values($1,$2,$3,'scene','completed','synthetic','synthetic','live','private',$4::jsonb,repeat('a',64),'v1',1,true,1,false,$5,$6,now())`,
      [id, owner, project, JSON.stringify(input), `/api/ai/private-results/${id}/content`, key]);
      await tx.query(`insert into ai_agent_app_tasks(generation_id,user_id,project_id,agent,scope_hash,request_fingerprint,dispatch_expires_at,undelivered_policy)
        values($1,$2,$3,'display',repeat('b',64),repeat('a',64),now()+interval '1 hour','release_undelivered_v1')`, [id, owner, project]);
      const expires = new Date(Date.now() - 120_000).toISOString();
      await tx.query(`insert into ai_private_publications(generation_id,user_id,attempt_count,provider,model,sha256,byte_length,content_type,expires_at,storage_identity)
        values($1,$2,1,'synthetic','synthetic',$3,100,'image/png',$4,$5)`, [id, owner, sha, expires, identity]);
      await tx.query(`insert into ai_private_results(generation_id,user_id,state,object_key,sha256,byte_length,content_type,expires_at,storage_identity)
        values($1,$2,'active',$3,$4,100,'image/png',$5,$6)`, [id, owner, key, sha, expires, identity]);
    });
    const result = await database.run(async tx => { await tx.query("set local role ido_display_erase_test_caller");
      return (await tx.query("select erase_display_payloads_v1($1,$2) result", [request, owner])).rows[0]!.result; });
    expect(result).toEqual({ jobs: 1, submissions: 0, drafts: 0 });
    await database.query("update ai_private_results set state='revoked' where generation_id=$1", [id]);
    const resultRow = (await database.query("select state,object_key,storage_identity from ai_private_results where generation_id=$1", [id])).rows[0];
    expect(resultRow).toEqual({ state: "revoked", object_key: key, storage_identity: identity });
    expect((await database.query("select object_key from ai_private_cleanup_sources where generation_id=$1", [id])).rows).toEqual([{ object_key: key }]);
    const objects = new Set([key]);
    const cleanup = createPrivateCleanupService(createPostgresPrivateCleanupRepository(database), { storageIdentity: identity,
      async remove(objectKey) { objects.delete(objectKey); return { objectKey, outcome: "absence_observed" as const }; } });
    expect(await cleanup.processNext("display-erasure-test", 120)).toMatchObject({ objectKey: key, outcome: "absence_observed" });
    expect(objects.has(key)).toBe(false);
    expect((await database.query("select state from ai_private_cleanup_jobs where generation_id=$1", [id])).rows[0]).toEqual({ state: "absence_observed" });
  });
});
