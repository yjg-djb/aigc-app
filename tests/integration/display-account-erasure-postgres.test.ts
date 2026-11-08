// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { readFile, mkdtemp, mkdir, writeFile, unlink, access, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { displayAccountErasureMigrations } from "../../server/candidates/display-account-erasure-migrations.ts";
import { assertDisplayErasureCoverage } from "../../server/storage/postgres/account-display-erasure.ts";
import { claimDueAccountDeletion, eraseAccountData, deferAccountDeletion } from "../../server/storage/postgres/account-deletion-execution.ts";
import { createAccountDeletionWorker, type AccountDeletionEvent } from "../../server/orchestration/account-deletion-worker.ts";
import { createPostgresPrivateCleanupRepository } from "../../server/storage/postgres/ai-private-cleanup-repository.ts";
import { createPostgresDisplayCleanupRepository } from "../../server/storage/postgres/display-agent-cleanup-repository.ts";
import { createPrivateCleanupService } from "../../server/orchestration/ai-private-cleanup-service.ts";
import { createMaterialRepository } from "../../server/storage/postgres/creative-material-repository.ts";
import { createCreativeMaterialService } from "../../server/orchestration/creative-material-service.ts";
import { materialKey } from "../../server/context/creative-material.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { installCreativeMaterialSchema } from "../../server/storage/postgres/creative-material-migration.ts";
import { installViewingHistorySchema } from "../../server/storage/postgres/viewing-history-schema.ts";
import { installContentRecommendationSchema } from "../../server/storage/postgres/content-recommendation-schema.ts";

const url = process.env.TRY_ON_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_TRY_ON_DATABASE_REQUIRED");
const issuer = "https://auth.synthetic.invalid/realms/consumer", storageIdentity = `oss-v1:${"e".repeat(64)}`;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe.skipIf(!url).sequential("display data in the actual account deletion worker", () => {
  let database: Database, admin: Database, directory: string;
  const name = `display_account_${randomUUID().replaceAll("-", "")}`;
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const target = new URL(url!); target.pathname = `/${name}`; database = createPostgresDatabase({ connectionString: target.href });
    directory = await mkdtemp(join(tmpdir(), "ido-display-erasure-"));
    for (const file of ["0002_creative_profiles.sql", "0003_durable_creative_tasks.sql", "0005_model_invocation_allowances.sql"])
      await database.query((await readFile(`ido-ai-engine/backend/migrations/${file}`, "utf8")).replaceAll("\r\n", "\n"));
    await applyPostgresMigrations(database, designerOrderIntentsMigrations);
    await installDesignerGenerationSchema(database);
    await installCreativeMaterialSchema(database);
    await installViewingHistorySchema(database);
    await installContentRecommendationSchema(database);
  });
  afterAll(async () => {
    await database?.close(); if (admin) { await admin.query(`drop database if exists ${name}`);
      await admin.query("drop role if exists ido_display_source_eraser_v1"); await admin.query("drop role if exists ido_erasure_executor_test"); await admin.close(); }
    if (directory) await rm(directory, { recursive: true, force: true });
  });
  async function owner(status = "deletion_scheduled") {
    const id = randomUUID(), request = randomUUID(), subject = randomUUID();
    await database.query("insert into profiles(id,display_name,bio,email,identity_issuer,identity_subject,account_status) values($1,'Private name','Private bio','test@synthetic.invalid',$2,$3,$4)", [id, issuer, subject, status]);
    await database.query("insert into account_deletion_requests(id,user_id,subject_hash,scheduled_for) values($1,$2,$3,now()-interval '1 minute')", [request, id, sha(id)]);
    return { id, request, subject };
  }
  async function run(removeIdentity: (subject: string) => Promise<"removed" | "absent"> = async () => "removed",
    erase = (r: string, u: string) => eraseAccountData(database, r, u), maxPerPass = 1) {
    const events: AccountDeletionEvent[] = [];
    const worker = createAccountDeletionWorker({ claim: () => claimDueAccountDeletion(database), erase, defer: r => deferAccountDeletion(database, r),
      removeIdentity, issuer, report: e => events.push(e), maxPerPass });
    worker.start(); await worker.stop(); return events;
  }
  async function state(user: ReturnType<typeof owner> extends Promise<infer T> ? T : never) {
    return (await database.query("select p.account_status,r.status from profiles p join account_deletion_requests r on r.user_id=p.id where r.id=$1", [user.request])).rows[0];
  }
  // Synthetic fixture only: bypass insertion guards to describe existing terminal/history rows.
  // Every deletion, update, worker call, cleanup and retry under test uses all production guards.
  async function display(user: string, mode: "wearable_v1" | "vehicle_product_v1", status = "completed") {
    const id = randomUUID(), project = randomUUID(), primary = sha(id), detail = sha(project), item = randomUUID();
    const key = `ai-private-results/${user}/${id}/${primary}.png`, detailKey = `ai-private-results/${user}/${id}/${detail}.png`;
    const body = JSON.stringify({ user_id: user, project_id: project, ...(mode === "wearable_v1" ? { wearable: { token: "private" } } : { vehicle_catalog_film: { token: "private" }, vehicle_transfer: { photo: "private" } }) });
    const intent = { mode, projectId: project, scene: "private scene" }, expires = new Date(Date.now() - 120000).toISOString();
    await database.run(async tx => {
      await tx.query("set local session_replication_role=replica");
      await tx.query(`insert into creation_projects(id,user_id,title) values($1,$2,'private')`, [project, user]);
      await tx.query(`insert into ai_generation_jobs(id,user_id,project_id,kind,status,provider,model,mode,prompt,input,input_fingerprint,billing_price_version,
        estimated_credits,provider_invoked,attempt_count,retryable,image_url,storage_path,completed_at)
        values($1,$2,$3,'scene',$4,'synthetic','synthetic','live','private prompt',$5::jsonb,repeat('a',64),'v1',1,
          $4='completed',case when $4='completed' then 1 else 0 end,$4='queued',case when $4='completed' then $6 end,case when $4='completed' then $7 end,case when $4='completed' then now() end)`,
      [id, user, project, status, JSON.stringify({ display_agent: intent, vehicle_product_source: "private" }), `/api/ai/private-results/${id}/content`, key]);
      await tx.query(`insert into ai_agent_app_tasks(generation_id,user_id,project_id,agent,scope_hash,request_fingerprint,dispatch_expires_at,undelivered_policy)
        values($1,$2,$3,'display',repeat('b',64),repeat('a',64),now()+interval '1 hour','release_undelivered_v1')`, [id, user, project]);
      await tx.query(`insert into ai_display_agent_submissions(generation_id,user_id,project_id,scope_hash,idempotency_key,intent_json,request_body,request_fingerprint,design_reference_expires_at,state)
        values($1,$2,$3,repeat('b',64),$1,$4,$5,$6,now()+interval '1 hour','prepared')`, [id, user, project, JSON.stringify(intent), body, sha(body)]);
      await tx.query("insert into ai_agent_app_drafts(id,user_id,fingerprint,command_json) values($1,$2,repeat('a',64),$3)", [randomUUID(), user, JSON.stringify({ body: { input: intent } })]);
      const snapshot = JSON.stringify({ source: "favorite", id: item, ...(mode === "wearable_v1" ? { slot: "hand", garmentKey: item } : { productKey: item }) });
      const grantTable = mode === "wearable_v1" ? "ai_wearable_source_grants" : "ai_try_on_source_grants";
      await tx.query(`insert into ${grantTable}(token_sha256,owner_id,source,source_id,snapshot_json,sha256,content_type,expires_at)
        values($1,$2,'favorite',$3,$4,$5,'image/png',now()+interval '1 hour')`, [sha(item), user, item, snapshot, primary]);
      if (mode === "wearable_v1") await tx.query(`insert into ai_wearable_items(generation_id,user_id,position,source,source_id,slot,garment_key,snapshot_json)
        values($1,$2,0,'favorite',$3,'hand',$3,$4)`, [id, user, item, snapshot]);
      if (status === "completed") {
        await tx.query(`insert into ai_private_publications(generation_id,user_id,attempt_count,provider,model,sha256,byte_length,content_type,expires_at,storage_identity)
          values($1,$2,1,'synthetic','synthetic',$3,100,'image/png',$4,$5)`, [id, user, primary, expires, storageIdentity]);
        await tx.query(`insert into ai_private_results(generation_id,user_id,state,object_key,sha256,byte_length,content_type,expires_at,storage_identity)
          values($1,$2,'active',$3,$4,100,'image/png',$5,$6)`, [id, user, key, primary, expires, storageIdentity]);
        await tx.query("insert into ai_display_publications(generation_id,user_id,manifest_json,state) values($1,$2,$3,'published')", [id, user, JSON.stringify({ primaryAssetId: item,
          assets: [{ assetId: item, sha256: primary }, { assetId: randomUUID(), sha256: detail }].map(a => ({ ...a, byteLength: 100, contentType: "image/png", expiresAt: expires, storageIdentity })) })]);
      }
    });
    for (const path of [key, detailKey]) { await mkdir(dirname(join(directory, path)), { recursive: true }); await writeFile(join(directory, path), "private fixture bytes"); }
    return { id, project, key, detailKey };
  }

  it("retains the accepted 0138 behavior and installs the extension in one transaction", async () => {
    expect(await assertDisplayErasureCoverage(database)).toBe(false);
    const before = await owner();
    expect(await claimDueAccountDeletion(database)).toMatchObject({ kind: "execute", requestId: before.request });
    await eraseAccountData(database, before.request, before.id);
    expect(await state(before)).toEqual({ account_status: "deleted", status: "completed" });
    await applyPostgresMigrations(database, displayAccountErasureMigrations);
    expect(await assertDisplayErasureCoverage(database)).toBe(true);
    expect((await applyPostgresMigrations(database, displayAccountErasureMigrations)).applied).toEqual([]);
  });

  it("erases both display modes atomically through the actual worker and retains other owners and billing fields", async () => {
    const a = await owner(), b = await owner("active"), aa = await display(a.id, "wearable_v1"), av = await display(a.id, "vehicle_product_v1"), bb = await display(b.id, "wearable_v1");
    const billing = (await database.query("select id,estimated_credits,billing_price_version,input_fingerprint,attempt_count from ai_generation_jobs order by id")).rows;
    const removals: string[] = [];
    const events = await run(async subject => { removals.push(subject); return "removed"; });
    expect(events).toHaveLength(1); expect(events[0]).toMatchObject({ code: "ACCOUNT_DELETION_COMPLETED", counts: {
      "display.jobs": 2, "display.submissions": 2, "display.drafts": 2, "display.wearableItems": 1, "display.wearableGrants": 1, "display.vehicleGrants": 1, privateResultsRevoked: 2,
    } });
    expect(removals).toEqual([a.subject]); expect(await state(a)).toEqual({ account_status: "deleted", status: "completed" });
    expect((await database.query("select input,prompt from ai_generation_jobs where user_id=$1", [a.id])).rows.every(r => r.prompt === "[erased]" && !JSON.stringify(r.input).includes("private"))).toBe(true);
    expect((await database.query("select prompt from ai_generation_jobs where id=$1", [bb.id])).rows[0]?.prompt).toBe("private prompt");
    expect((await database.query("select id,estimated_credits,billing_price_version,input_fingerprint,attempt_count from ai_generation_jobs order by id")).rows).toEqual(billing);
    expect(await run(async () => { throw Error("MUST_NOT_REPEAT_IDENTITY_REMOVAL"); })).toEqual([]);

    let fail = true;
    const storage = { storageIdentity, async remove(key: string) {
      if (fail) throw Error("STORAGE_TEMPORARILY_UNAVAILABLE");
      await unlink(join(directory, key)).catch((e: NodeJS.ErrnoException) => { if (e.code !== "ENOENT") throw e; });
      await expect(access(join(directory, key))).rejects.toMatchObject({ code: "ENOENT" });
      return { objectKey: key, outcome: "absence_observed" as const };
    } };
    const cleanup = createPrivateCleanupService(createPostgresPrivateCleanupRepository(database), storage);
    await expect(cleanup.processNext("test-account-erase", 120)).rejects.toThrow("STORAGE_TEMPORARILY_UNAVAILABLE");
    expect((await database.query("select state from ai_private_cleanup_jobs")).rows[0]?.state).toBe("retry");
    // Advance the synthetic retry clock only; production backoff and all deletes keep their guards.
    await database.run(async tx => { await tx.query("set local session_replication_role=replica"); await tx.query("update ai_private_cleanup_jobs set next_at=now()-interval '1 second'"); });
    fail = false;
    for (let i = 0; i < 3; i++) await cleanup.processNext("test-account-erase", 120);
    const details = createPrivateCleanupService(createPostgresDisplayCleanupRepository(database), storage);
    for (let i = 0; i < 3; i++) await details.processNext("test-account-detail", 120);
    for (const file of [aa.key, aa.detailKey, av.key, av.detailKey]) await expect(access(join(directory, file))).rejects.toMatchObject({ code: "ENOENT" });
    expect((await database.query("select state from ai_private_cleanup_jobs where user_id=$1", [a.id])).rows).toEqual([{ state: "absence_observed" }, { state: "absence_observed" }]);
    expect((await database.query("select state from ai_display_cleanup_jobs where user_id=$1", [a.id])).rows).toEqual([{ state: "absence_observed" }, { state: "absence_observed" }]);
    // A late duplicate write is removed again on the scheduled follow-up sweep.
    await writeFile(join(directory, aa.key), "late fixture write");
    await database.run(async tx => { await tx.query("set local session_replication_role=replica"); await tx.query("update ai_private_cleanup_jobs set next_at=now()-interval '1 second' where generation_id=$1", [aa.id]); });
    await cleanup.processNext("test-account-late-write", 120);
    await expect(access(join(directory, aa.key))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("defers pending display tasks before identity removal and lets another account proceed", async () => {
    const a = await owner(), task = await display(a.id, "vehicle_product_v1", "queued"), b = await owner();
    const removed: string[] = [];
    expect((await run(async s => { removed.push(s); return "removed"; }))[0]).toMatchObject({ code: "ACCOUNT_DELETION_DEFERRED", requestId: a.request });
    expect(removed).toEqual([]); expect(await state(a)).toEqual({ account_status: "deletion_scheduled", status: "scheduled" });
    expect((await run())[0]).toMatchObject({ code: "ACCOUNT_DELETION_COMPLETED", requestId: b.request });
    await database.run(async tx => { await tx.query("set local session_replication_role=replica"); await tx.query("update ai_generation_jobs set status='failed',error_code='FAILED',error_message='failed',completed_at=now(),retryable=false where id=$1", [task.id]); });
    expect((await run())[0]).toMatchObject({ code: "ACCOUNT_DELETION_COMPLETED", requestId: a.request });
  });

  it("rolls back erasure after a database failure and resumes with an already absent identity", async () => {
    const a = await owner(), task = await display(a.id, "wearable_v1");
    await database.query(`create function reject_synthetic_account_completion() returns trigger language plpgsql as $$begin
      if NEW.id='${a.id}'::uuid and NEW.account_status='deleted' then raise exception 'SYNTHETIC_DB_FAILURE'; end if; return NEW; end $$;
      create trigger reject_synthetic_account_completion before update on profiles for each row execute function reject_synthetic_account_completion()`);
    expect((await run())[0]).toMatchObject({ code: "ACCOUNT_DELETION_FAILED", reason: "SYNTHETIC_DB_FAILURE" });
    expect(await state(a)).toEqual({ account_status: "deletion_executing", status: "executing" });
    expect((await database.query("select prompt from ai_generation_jobs where id=$1", [task.id])).rows[0]?.prompt).toBe("private prompt");
    expect((await database.query("select count(*)::int n from ai_wearable_items where user_id=$1", [a.id])).rows[0]?.n).toBe(1);
    await database.query("drop trigger reject_synthetic_account_completion on profiles; drop function reject_synthetic_account_completion()");
    expect((await run(async () => "absent"))[0]).toMatchObject({ code: "ACCOUNT_DELETION_COMPLETED", identity: "absent" });
    expect(await state(a)).toEqual({ account_status: "deleted", status: "completed" });
  });

  it("checks actual execute permissions and rejects migration/function drift", async () => {
    await database.query("create role ido_erasure_executor_test nologin; grant usage on schema public to ido_erasure_executor_test; grant select on app_schema_migrations to ido_erasure_executor_test");
    await expect(database.run(async tx => { await tx.query("set local role ido_erasure_executor_test"); await assertDisplayErasureCoverage(tx); })).rejects.toThrow("ACCOUNT_DELETION_DISPLAY_COVERAGE_REQUIRED");
    await database.query("grant execute on function erase_display_sources_v1(uuid,uuid),erase_display_payloads_v1(uuid,uuid) to ido_erasure_executor_test");
    expect(await database.run(async tx => { await tx.query("set local role ido_erasure_executor_test"); return assertDisplayErasureCoverage(tx); })).toBe(true);
    await expect(database.run(async tx => { await tx.query("update app_schema_migrations set checksum=repeat('0',64) where id='0148_display_payload_erasure_candidate'"); await assertDisplayErasureCoverage(tx); })).rejects.toThrow("ACCOUNT_DELETION_DISPLAY_COVERAGE_REQUIRED");
    await expect(database.run(async tx => { await tx.query("create or replace function public.display_erasure_intent(project uuid,mode text) returns jsonb language sql immutable strict as $$select '{}'::jsonb$$"); await assertDisplayErasureCoverage(tx); })).rejects.toThrow("ACCOUNT_DELETION_DISPLAY_COVERAGE_REQUIRED");
    expect(await assertDisplayErasureCoverage(database)).toBe(true);
  });

  it("revokes personal vehicle photos and retains the cleanup record until physical deletion succeeds", async () => {
    const a = await owner(), b = await owner("active"), material = randomUUID(), foreign = randomUUID();
    const key = materialKey(a.id, material, "image/png"), otherKey = materialKey(b.id, foreign, "image/png");
    await database.run(async tx => { await tx.query("set local session_replication_role=replica");
      for (const [id, user, object] of [[material, a.id, key], [foreign, b.id, otherKey]]) await tx.query(`insert into creative_materials(id,owner_id,name,content_type,byte_length,md5,object_key,public_url,idempotency_key,fingerprint,state,sha256)
        values($1,$2,'vehicle.png','image/png',100,repeat('f',32),$3,$4,gen_random_uuid(),repeat('a',64),'ready',repeat('b',64))`, [id, user, object, `https://media.synthetic.invalid/${id}`]); });
    for (const path of [key, otherKey]) { await mkdir(dirname(join(directory, path)), { recursive: true }); await writeFile(join(directory, path), "vehicle fixture bytes"); }
    expect((await run())[0]).toMatchObject({ code: "ACCOUNT_DELETION_COMPLETED", requestId: a.request });
    const repo = createMaterialRepository(database, "https://media.synthetic.invalid");
    await expect(repo.owned(a.id, material)).rejects.toThrow();
    let failed = true;
    const unsupported = async (): Promise<never> => { throw Error("UNUSED_TEST_METHOD"); };
    const service = createCreativeMaterialService({ repository: repo, publicBase: "https://media.synthetic.invalid",
      privateStorage: { storageIdentity, read: unsupported }, store: { sign: unsupported, read: unsupported, write: unsupported,
        async remove(m) { if (failed) throw Error("STORAGE_TEMPORARILY_UNAVAILABLE"); await unlink(join(directory, m.objectKey)); await expect(access(join(directory, m.objectKey))).rejects.toMatchObject({ code: "ENOENT" }); } } });
    await expect(service.prune()).rejects.toThrow("STORAGE_TEMPORARILY_UNAVAILABLE");
    expect((await database.query("select state from creative_materials where id=$1", [material])).rows[0]?.state).toBe("revoked");
    failed = false; await service.prune();
    expect((await database.query("select id from creative_materials where id=$1", [material])).rows).toEqual([]);
    await expect(access(join(directory, otherKey))).resolves.toBeUndefined();
    expect((await database.query("select state from creative_materials where id=$1", [foreign])).rows[0]?.state).toBe("ready");
  });
});
