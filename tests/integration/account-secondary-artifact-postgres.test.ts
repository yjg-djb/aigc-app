import { afterAll,afterEach,beforeAll,describe,expect,it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { installSavedWorkRetentionSchema } from "../../server/storage/postgres/saved-work-retention-schema.ts";
import { installCreativeMaterialSchema } from "../../server/storage/postgres/creative-material-migration.ts";
import { installMaterialProvenanceSchema } from "../../server/storage/postgres/creative-material-provenance.ts";
import { accountErasureSql,createPostgresAccountErasureRepository } from "../../server/storage/postgres/account-erasure-repository.ts";
import { createPostgresAccountRepository } from "../../server/storage/postgres/account-repository.ts";
import { installAccountArtifactErasureSchema } from "../../server/storage/postgres/account-artifact-erasure-schema.ts";
import { createPostgresAccountArtifactRepository } from "../../server/storage/postgres/account-artifact-erasure-repository.ts";
import { createAccountArtifactErasureService } from "../../server/orchestration/account-artifact-erasure-service.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";

const url=process.env.SECONDARY_ARTIFACT_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(!["127.0.0.1","localhost"].includes(u.hostname)||!/^\/erasure_test_[a-z0-9_]+$/u.test(u.pathname))throw Error("ISOLATED_LOCAL_SECONDARY_ARTIFACT_DATABASE_REQUIRED");}
const suite=url?describe:describe.skip,signal=()=>new AbortController().signal;
suite.sequential("erasure of every selected display image",()=>{
 let db:Database;const issuer="https://identity.example.test/realms/ido-consumer",fixtures:Awaited<ReturnType<typeof agentAppFixture>>[]=[];
 // Only this domain fixture. Production assembly must supply full coverage and real identity handling.
 const root=()=>createPostgresAccountErasureRepository(db,{async verify(){}});
 beforeAll(async()=>{
  db=createPostgresDatabase({connectionString:url!,maxConnections:8});await db.query(await readFile("ido-ai-engine/backend/migrations/0002_creative_profiles.sql","utf8"));await db.query(await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql","utf8"));
  await applyPostgresMigrations(db,designerOrderIntentsMigrations);await installSavedWorkRetentionSchema(db);await installDesignerGenerationSchema(db);await installCreativeMaterialSchema(db);await installMaterialProvenanceSchema(db);await db.query(accountErasureSql);
  await db.query("do $$begin if not exists(select 1 from pg_roles where rolname='ido_account_erasure_worker') then create role ido_account_erasure_worker nologin;end if;end $$");await installAccountArtifactErasureSchema(db);
 });
 afterEach(async()=>{await db?.query("update account_erasure.jobs set state='attention_required',token=null,lease_until=null where state in ('ready','leased')");});
 afterAll(async()=>{for(const h of fixtures)await h.close();await db?.close();});
 async function display(){
  const h=await agentAppFixture(db,300,"hold_for_review_v1",issuer);fixtures.push(h);
  const created=await h.runtime().service.create(h.userId,"creative",h.createInput());await h.runtime().scheduler.runOnce();
  const task=await h.runtime().service.get(h.userId,created.item.id);expect(task.state).toBe("completed");
  const confirmation=await h.runtime().service.confirm(h.userId,task.id,{...task.design!,idempotencyKey:randomUUID()});
  const input={idempotencyKey:randomUUID(),expectedPriceVersion:h.policies.display.priceVersion,input:{projectId:h.projectId,modelId:randomUUID(),selection:{
   confirmationId:confirmation.confirmationId,sourceTaskId:task.design!.taskId,sourceTaskVersion:task.design!.taskVersion,identityFingerprintSha256:task.design!.identitySha256,
   outputs:["model_display","scene","poster"],scene:"雪地"}}};
  const accepted=await h.request("/api/ai/agent-tasks/display",input);expect(accepted.status,await accepted.clone().text()).toBe(202);await h.runtime().scheduler.runOnce();
  const result=await h.runtime().service.get(h.userId,input.idempotencyKey);expect(result.state).toBe("completed");expect(result.assets).toHaveLength(3);
  return {h,creative:task,result};
 }
 async function claim(h:Awaited<ReturnType<typeof agentAppFixture>>){
  const r=await createPostgresAccountRepository(db).requestDeletion(h.userId,randomUUID(),"synthetic-secondary-images");
  await db.query("update account_deletion_requests set requested_at=now()-interval '8 days',scheduled_for=now()-interval '1 second' where id=$1",[r.id]);const c=(await root().claim())!;expect(c.userId).toBe(h.userId);return c;
 }
 function cleaner(h:Awaited<ReturnType<typeof agentAppFixture>>,available=true){return createAccountArtifactErasureService(createPostgresAccountArtifactRepository(db),{materials:new Map(),privateResults:available?new Map([[h.object.storage.storageIdentity!,h.object.storage]]):new Map()});}
 it("binds all original destinations before revocation or the first external deletion",async()=>{
  const {h}=await display(),c=await claim(h),start=h.object.calls.length;
  await expect(cleaner(h,false).runBatch(c,signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_ARTIFACT_STORAGE_UNBOUND"});
  expect(h.object.calls.slice(start).some(x=>x.operation==="delete")).toBe(false);
  expect((await db.query("select state from ai_private_results where user_id=$1",[h.userId])).rows.every(r=>r.state==="active")).toBe(true);
  expect((await db.query("select * from account_erasure.artifact_batches where request_id=$1",[c.requestId])).rows).toEqual([]);
 });
 it("does not accept a false deletion as proof for a secondary image",async()=>{
  const {h}=await display(),c=await claim(h);h.object.controls.retainOnDelete=true;
  await expect(cleaner(h).runBatch(c,signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_ARTIFACT_DELETE_UNCONFIRMED"});
  expect((await db.query("select absent_at from account_erasure.artifact_objects where request_id=$1 and kind='display_object'",[c.requestId])).rows).toHaveLength(2);
  expect((await db.query("select first_at from account_erasure.artifact_objects where request_id=$1",[c.requestId])).rows.every(r=>r.first_at===null)).toBe(true);
 });
 it("erases the creative original and all three display images, then verifies absence again after five actual minutes",async()=>{
  const {h,result}=await display(),c=await claim(h),service=cleaner(h);
  const keys=(await db.query<{object_key:string}>("select object_key from account_erasure.artifact_sources($1::uuid)",[h.userId])).rows.map(x=>`/synthetic-ai-private/${x.object_key}`);
  expect(keys).toHaveLength(4);expect(new Set(keys).size).toBe(4);expect(keys.every(k=>h.object.objects.has(k))).toBe(true);
  const foreign=`/synthetic-ai-private/ai-private-results/${randomUUID()}/${randomUUID()}/${"a".repeat(64)}.png`;h.object.objects.set(foreign,h.object.objects.get(keys[0]!)!);
  const late=new Map(keys.map(k=>[k,h.object.objects.get(k)!]));let progress=await service.runBatch(c,signal());
  expect(progress).toMatchObject({complete:false,objectsTotal:4,objectsConfirmed:0});progress=await service.runBatch(c,signal());
  expect(keys.every(k=>!h.object.objects.has(k))).toBe(true);expect(h.object.objects.has(foreign)).toBe(true);
  expect((await h.request(result.assets[1]!.contentPath)).status).not.toBe(200);
  for(const [k,v] of late)h.object.objects.set(k,v); // a previously admitted late PUT must not escape the second proof
  const due=(await db.query<{due:Date}>("select max(next_at) due from account_erasure.artifact_objects where request_id=$1",[c.requestId])).rows[0]!.due.toISOString();
  await root().defer(c,due);await new Promise(resolve=>setTimeout(resolve,Math.max(0,Date.parse(due)-Date.now())+100));const resumed=(await root().claim())!;expect(resumed.requestId).toBe(c.requestId);
  progress=await service.runBatch(resumed,signal());if(!progress.complete)progress=await service.runBatch(resumed,signal());
  expect(progress).toMatchObject({complete:true,objectsTotal:4,objectsConfirmed:4});expect(keys.every(k=>!h.object.objects.has(k))).toBe(true);expect(h.object.objects.has(foreign)).toBe(true);
  expect((await db.query("select * from account_erasure.artifact_objects where request_id=$1",[c.requestId])).rows).toEqual([]);
  expect((await db.query("select status from account_deletion_requests where id=$1",[c.requestId])).rows[0]?.status).toBe("executing");
 },330000);
});
