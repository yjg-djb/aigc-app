import {afterAll,beforeAll,describe,it,expect} from "vitest";
import {readFile} from "node:fs/promises";
import {createHash,randomUUID} from "node:crypto";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {applyPostgresMigrations} from "../../server/storage/postgres/migrations.ts";
import {designerOrderIntentsMigrations} from "../../server/candidates/designer-order-intents-migrations.ts";
import {installDesignerGenerationSchema} from "../../server/storage/postgres/designer-generation-schema.ts";
import {installCreativeMaterialSchema} from "../../server/storage/postgres/creative-material-migration.ts";
import {installMaterialProvenanceSchema,verifyMaterialProvenanceSchema} from "../../server/storage/postgres/creative-material-provenance.ts";
import {createMaterialRepository,requireMaterialAccess} from "../../server/storage/postgres/creative-material-repository.ts";
import {createMaterialOssStore} from "../../server/engines/creative-material-oss.ts";
import {createOssPrivateResultStorage} from "../../server/engines/oss-private-result-storage.ts";
import {ossStorageFixture} from "../fixtures/oss-private-storage.ts";
import {safetyPng} from "../fixtures/agent-safety-review.ts";
import {createPostgresAccountRepository} from "../../server/storage/postgres/account-repository.ts";
import {accountErasureSql,createPostgresAccountErasureRepository} from "../../server/storage/postgres/account-erasure-repository.ts";
import {installAccountArtifactErasureSchema} from "../../server/storage/postgres/account-artifact-erasure-schema.ts";
import {createPostgresAccountArtifactRepository} from "../../server/storage/postgres/account-artifact-erasure-repository.ts";
import {createAccountArtifactErasureService} from "../../server/orchestration/account-artifact-erasure-service.ts";
import {agentAppFixture} from "../fixtures/agent-app-runtime.ts";
import {installSavedWorkRetentionSchema} from "../../server/storage/postgres/saved-work-retention-schema.ts";
import {createPostgresPrivateResultRepository} from "../../server/storage/postgres/ai-private-result-repository.ts";
import {contentFingerprint} from "../../server/context/content-community.ts";
import type {AccountErasureClaim} from "../../server/context/account-erasure.ts";
import type {Database} from "../../server/core/database.ts";
import type {PrivateObjectCleaner} from "../../server/context/ai-private-cleanup.ts";
import {createDesignerSessionService} from "../../server/candidates/designer-session-service.ts";
import {designerGuide} from "../fixtures/designer-guide.ts";
import {createDesignerPurchaseVersionRepository} from "../../server/storage/postgres/designer-purchase-version-repository.ts";

const url=process.env.ARTIFACT_TEST_DATABASE_URL;
if(url){const target=new URL(url);if(!["127.0.0.1","localhost"].includes(target.hostname)||!/^\/erasure_test_[a-z0-9_]+$/u.test(target.pathname))throw Error("ISOLATED_LOCAL_ARTIFACT_DATABASE_REQUIRED");}
const suite=url?describe:describe.skip, signal=()=>new AbortController().signal;
suite.sequential("artifact provenance and actual erasure over PostgreSQL and synthetic OSS/S3",()=>{
 let db:Database;
 const issuer="https://identity.example.test/realms/ido-consumer",legacyOwner=randomUUID(),legacyId=randomUUID();
 const harnesses:Awaited<ReturnType<typeof agentAppFixture>>[]=[];
 const materialInput={name:"Synthetic private image",contentType:"image/png" as const,byteLength:safetyPng.length,md5:createHash("md5").update(safetyPng).digest("hex")};
 async function owner(id=randomUUID()){
  await createPostgresAccountRepository(db).ensureIdentity({accountId:id,subject:id,issuer,email:null,displayName:"Synthetic owner",avatarUrl:null,role:"consumer",assuranceLevel:"aal1",authenticationMethods:[]});return id;
 }
 beforeAll(async()=>{
  db=createPostgresDatabase({connectionString:url!,maxConnections:6});
  await db.query(await readFile(new URL("../../ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql",import.meta.url),"utf8"));
  await applyPostgresMigrations(db,designerOrderIntentsMigrations);await installDesignerGenerationSchema(db);await installCreativeMaterialSchema(db);
  await owner(legacyOwner);
  await db.query(`insert into creative_materials(id,owner_id,name,content_type,byte_length,md5,object_key,public_url,state,sha256,idempotency_key,fingerprint,created_at)
   values($1,$2,$3,$4,$5,$6,$7,$8,'ready',$9,$10,$11,clock_timestamp()-interval '1 hour')`,[legacyId,legacyOwner,materialInput.name,materialInput.contentType,materialInput.byteLength,materialInput.md5,
   `creation-materials/${legacyOwner}/${legacyId}.png`,`https://app.example/api/ai/materials/${legacyId}/public`,createHash("sha256").update(safetyPng).digest("hex"),randomUUID(),contentFingerprint(materialInput)]);
  await installMaterialProvenanceSchema(db);
  await db.query(`do $$begin if not exists(select 1 from pg_roles where rolname='ido_account_erasure_worker') then create role ido_account_erasure_worker nologin;end if;
   if not exists(select 1 from pg_roles where rolname='ido_material_storage_operator') then create role ido_material_storage_operator nologin;end if;end $$`);
  await db.query(accountErasureSql);await installAccountArtifactErasureSchema(db);
  await db.query(`grant usage on schema public,material_storage to ido_material_storage_operator;
   grant select,update(id) on public.creative_materials to ido_material_storage_operator;
   grant insert,select on material_storage.bindings to ido_material_storage_operator;
   grant execute on all functions in schema material_storage to ido_material_storage_operator`);
 });
 afterAll(async()=>{for(const h of harnesses)await h.close();await db?.close();});
 function storage(){
  const f=ossStorageFixture(),privacy=createOssPrivateResultStorage(f.config,f.fetcher);
  const fetcher:typeof fetch=(address,init)=>f.fetcher(String(address).replace(".oss-cn-shenzhen.aliyuncs.com/",".oss-cn-shenzhen-internal.aliyuncs.com/"),init);
  return {...f,privacy,store:createMaterialOssStore(f.config,privacy.preflight,fetcher)};
 }
 async function material(who=undefined as string|undefined){
  const id=who??await owner(),s=storage(),repo=createMaterialRepository(db,"https://app.example"),key=randomUUID();
  const reserved=await repo.reserve(id,materialInput,key,s.store.storageIdentity);await s.store.write(reserved,safetyPng,signal());
  const ready=await repo.ready(id,reserved.id,createHash("sha256").update(safetyPng).digest("hex"));
  await repo.issuePreview(id,ready.id,createHash("sha256").update(randomUUID()).digest("hex"));return {...s,repo,key,ready,owner:id};
 }
 async function claim(who:string){
  const request=await createPostgresAccountRepository(db).requestDeletion(who,randomUUID(),"synthetic-artifact-erasure");
  await db.query("update account_deletion_requests set requested_at=now()-interval '8 days',scheduled_for=now()-interval '1 second' where id=$1",[request.id]);
  // An isolated domain fixture; this is not production/full-account coverage evidence.
  const c=await createPostgresAccountErasureRepository(db,{async verify(){}}).claim();expect(c?.userId).toBe(who);return c!;
 }
 async function park(c:AccountErasureClaim){await createPostgresAccountErasureRepository(db,{async verify(){}}).fail(c,"ACCOUNT_ERASURE_SCOPE_UNREVIEWED");await clock(0);}
 async function clock(minutes:number){await db.query(`create or replace function account_erasure.artifact_clock() returns timestamptz language sql volatile as $$select clock_timestamp()+interval '${minutes} minutes'$$`);}
 function eraser(s:ReturnType<typeof storage>,privateStores=new Map<string,PrivateObjectCleaner>()){
  const repo=createPostgresAccountArtifactRepository(db);return {repo,service:createAccountArtifactErasureService(repo,{materials:new Map([[s.store.storageIdentity,s.store]]),privateResults:privateStores})};
 }
 it("does not infer a historical source binding and requires a separate operator for an attestation",async()=>{
  await expect(requireMaterialAccess(db,legacyOwner,legacyId)).rejects.toMatchObject({code:"MATERIAL_STORAGE_BINDING_REQUIRED"});
  const identity=storage().store.storageIdentity;
  await expect(db.query(`insert into material_storage.bindings(material_id,owner_id,storage_identity,source_sha256,origin)
   select id,owner_id,$2,material_storage.source_hash(creative_materials),'new_upload' from creative_materials where id=$1`,[legacyId,identity])).rejects.toThrow("MATERIAL_STORAGE_HISTORICAL_ATTESTATION_REQUIRED");
  const attest=`insert into material_storage.bindings(material_id,owner_id,storage_identity,source_sha256,origin,evidence_sha256)
    select id,owner_id,$2,material_storage.source_hash(creative_materials),'historical_attestation',$3 from creative_materials where id=$1`;
  const evidence=createHash("sha256").update("synthetic historical original-bucket evidence").digest("hex");
  await expect(db.query(attest,[legacyId,identity,evidence])).rejects.toThrow("MATERIAL_STORAGE_OPERATOR_REQUIRED");
  await db.run(async tx=>{await tx.query("set local role ido_material_storage_operator");await tx.query("select set_config('app.account_id',$1,true)",[legacyOwner]);expect((await tx.query(attest,[legacyId,identity,evidence])).rowCount).toBe(1);});
  expect((await requireMaterialAccess(db,legacyOwner,legacyId)).storageIdentity).toBe(identity);
 });
 it("keeps new reservations bound across replay and prevents retargeting/source mutation",async()=>{
  const m=await material();expect((await m.repo.reserve(m.owner,materialInput,m.key,m.store.storageIdentity)).id).toBe(m.ready.id);
  await expect(m.repo.reserve(m.owner,materialInput,m.key,"oss-v1:"+"f".repeat(64))).rejects.toThrow();
  await expect(db.query("update material_storage.bindings set storage_identity=$2 where material_id=$1",[m.ready.id,"oss-v1:"+"f".repeat(64)])).rejects.toThrow("MATERIAL_STORAGE_BINDING_IMMUTABLE");
  await expect(db.query("update creative_materials set object_key='creation-materials/other' where id=$1",[m.ready.id])).rejects.toThrow("MATERIAL_STORAGE_SOURCE_IMMUTABLE");
 });
 it("removes real original material objects, previews, bindings and rows after two spaced proofs, preserving another owner",async()=>{
  const m=await material(),other=await material();for(const [key,value] of other.objects)m.objects.set(key,value);
  const c=await claim(m.owner),e=eraser(m),first=await e.service.runBatch(c,signal());expect(first).toMatchObject({complete:false,objectsTotal:1,objectsConfirmed:0});
  expect(m.objects.has(m.ready.objectKey)).toBe(false);expect((await db.query("select id from creative_materials where id=$1",[m.ready.id])).rows).toHaveLength(1);
  // Simulate a previously admitted upload arriving between absence checks.
  m.objects.set(m.ready.objectKey,{bytes:Buffer.from(safetyPng),headers:new Headers()});await clock(6);
  expect(await e.service.runBatch(c,signal())).toMatchObject({complete:true,objectsConfirmed:1});expect(m.objects.has(m.ready.objectKey)).toBe(false);
  expect(m.objects.has(other.ready.objectKey)).toBe(true);
  for(const [table,column] of [["creative_materials","id"],["creative_material_previews","material_id"],["material_storage.bindings","material_id"]])expect((await db.query(`select ${column} from ${table} where ${column}=$1`,[m.ready.id])).rows).toEqual([]);
  expect((await db.query("select status from account_deletion_requests where id=$1",[c.requestId])).rows[0]?.status).toBe("executing");await park(c);
 });
 it("deletes a saved private work's actual bytes while retaining its separately reviewed immutable evidence",async()=>{
  await installSavedWorkRetentionSchema(db);
  const h=await agentAppFixture(db,300,"hold_for_review_v1",issuer);harnesses.push(h);
  const input=h.createInput();await h.runtime().service.create(h.userId,"creative",input);await h.runtime().scheduler.runOnce();
  const work=await h.runtime().service.get(h.userId,input.idempotencyKey);expect(work.state).toBe("completed");
  await h.runtime().service.confirm(h.userId,work.id,{...work.design!,idempotencyKey:randomUUID()});
  expect((await db.query("select generation_id from saved_work.assets where user_id=$1",[h.userId])).rows).toHaveLength(1);
  const c=await claim(h.userId),s=storage(),e=eraser(s,new Map([[h.object.storage.storageIdentity,h.object.storage]]));
  expect(await e.service.runBatch(c,signal())).toMatchObject({complete:false,objectsTotal:1});await clock(6);
  expect(await e.service.runBatch(c,signal())).toMatchObject({complete:true});expect(h.object.objects.size).toBe(0);
  await expect(createPostgresPrivateResultRepository(db).authorize(h.userId,work.id)).rejects.toThrow();
  expect((await db.query("select state from ai_private_results where generation_id=$1",[work.id])).rows[0]?.state).toBe("revoked");
  expect((await db.query("select generation_id from saved_work.assets where user_id=$1",[h.userId])).rows).toHaveLength(1);await park(c);
 });
 it("rejects false DELETE acknowledgement and stale leases before accepting any proof",async()=>{
  const m=await material(),c=await claim(m.owner),e=eraser(m);m.controls.keepDeleted=true;
  await expect(e.service.runBatch({...c,token:randomUUID()},signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_ARTIFACT_AUTHORITY_REQUIRED"});
  await expect(e.service.runBatch(c,signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_ARTIFACT_DELETE_UNCONFIRMED"});
  expect((await db.query("select first_at from account_erasure.artifact_objects where request_id=$1",[c.requestId])).rows[0]?.first_at).toBeNull();await park(c);
 });
 it("detects platform ownership holds even through RLS and performs no object deletion",async()=>{
  const m=await material();await db.query("insert into platform_ip_materials(material_id,title,rights_ref,rights_expires_at,enabled) values($1,'Synthetic IP','synthetic-license',now()+interval '1 day',true)",[m.ready.id]);
  const c=await claim(m.owner),e=eraser(m);
  await expect(e.service.runBatch(c,signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_ARTIFACT_PLATFORM_TRANSFER_REQUIRED"});
  expect(m.calls.some(call=>call.method==="DELETE")).toBe(false);expect(m.objects.size).toBe(1);await park(c);
 });
 it("refuses an account with any unbound original before revoking or deleting its other known files",async()=>{
  const m=await material(),unbound=randomUUID();
  await db.query(`insert into creative_materials(id,owner_id,name,content_type,byte_length,md5,object_key,public_url,state,sha256,idempotency_key,fingerprint)
   values($1,$2,$3,$4,$5,$6,$7,$8,'ready',$9,$10,$11)`,[unbound,m.owner,materialInput.name,materialInput.contentType,materialInput.byteLength,materialInput.md5,
   `creation-materials/${m.owner}/${unbound}.png`,`https://app.example/api/ai/materials/${unbound}/public`,createHash("sha256").update(safetyPng).digest("hex"),randomUUID(),contentFingerprint(materialInput)]);
  const c=await claim(m.owner);await expect(eraser(m).service.runBatch(c,signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_ARTIFACT_ORIGINAL_BINDING_REQUIRED"});
  expect(m.calls.some(call=>call.method==="DELETE")).toBe(false);
  expect((await db.query("select state from creative_materials where id=$1",[m.ready.id])).rows[0]?.state).toBe("ready");await park(c);
 });
 it("sees an immutable purchase source after account freezing, instead of losing the hold behind active-only RLS",async()=>{
  const h=await agentAppFixture(db,300,"hold_for_review_v1",issuer);harnesses.push(h);
  const category=randomUUID(),store=randomUUID(),product=randomUUID();
  await db.query("insert into product_categories(id,name,slug) values($1::uuid,'服装',$1::uuid::text)",[category]);
  await db.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'Synthetic seller',$1::uuid::text,'merchant','active',clock_timestamp()+interval '1 day')",[store,h.foreign]);
  await db.query("insert into products(id,store_id,category_id,name,category,base_price,status) values($1,$2,$3,'Synthetic jacket','服装',10,'active')",[product,store,category]);
  const sessions=createDesignerSessionService(db,h.policies.creative,{engine:{guideConfigured:true,guideProvider:"synthetic",guideModel:"synthetic",guide:async()=>designerGuide()},
   allowance:{id:randomUUID(),maximumCalls:10,dailyUserLimit:10,expiresAt:new Date(Date.now()+3600000).toISOString()},generationEnabled:true});
  const session=(await sessions.create(h.userId,{idempotencyKey:randomUUID(),template:{id:product,title:"Synthetic jacket",productType:"服装",productId:product},attributes:{}})).item;
  await sessions.turn(h.userId,session.id,{idempotencyKey:randomUUID(),expectedVersion:1,message:"蓝色夹克，保留口袋",attributes:{}});await sessions.runOnce();
  const generated=await sessions.generate(h.userId,session.id,{idempotencyKey:randomUUID(),expectedVersion:2,expectedPriceVersion:h.policies.creative.priceVersion});
  await h.runtime().scheduler.runOnce();const work=await h.runtime().service.get(h.userId,generated.item.id);expect(work.state).toBe("completed");
  const confirmed=await h.runtime().service.confirm(h.userId,work.id,{...work.design!,idempotencyKey:randomUUID()});
  await createDesignerPurchaseVersionRepository(db).capture(h.userId,{...work.design!,generationId:work.id,confirmationId:confirmed.confirmationId});
  const c=await claim(h.userId),s=storage(),e=eraser(s,new Map([[h.object.storage.storageIdentity,h.object.storage]]));
  await expect(e.service.runBatch(c,signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_ARTIFACT_TRADE_REVIEW_REQUIRED"});
  expect(h.object.calls.some(call=>call.operation==="delete")).toBe(false);expect(h.object.objects.size).toBe(1);await park(c);
 });
 it("detects foreign private content references without deleting the shared source",async()=>{
  const m=await material(),other=await owner(),creation=randomUUID();
  await db.query("insert into creation_projects(id,user_id,title) values($1,$2,'Synthetic private reference')",[creation,other]);
  await db.query("insert into creation_assets(id,project_id,asset_type,url) values($1,$2,'image',$3)",[randomUUID(),creation,m.ready.publicUrl]);
  const c=await claim(m.owner);await expect(eraser(m).service.runBatch(c,signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_ARTIFACT_FOREIGN_REFERENCE"});
  expect(m.calls.some(call=>call.method==="DELETE")).toBe(false);await park(c);
 });
 it("ordinary API authority cannot delete sources or assume the erasure role even with the correct request/token",async()=>{
  const m=await material(),c=await claim(m.owner),role="artifact_api_"+randomUUID().replaceAll("-","");
  await db.query(`create role ${role} login password 'synthetic-artifact-api-only';grant usage on schema public,material_storage to ${role};grant select,delete on public.creative_materials to ${role}`);
  const address=new URL(url!);address.username=role;address.password="synthetic-artifact-api-only";const api=createPostgresDatabase({connectionString:address.href});
  try {
   await expect(api.run(async tx=>{await tx.query("set local role ido_account_erasure_worker");})).rejects.toThrow("permission denied");
   await expect(api.run(async tx=>{await tx.query("select set_config('app.account_id',$1,true),set_config('app.erasure_request',$2,true),set_config('app.erasure_token',$3,true)",[c.userId,c.requestId,c.token]);await tx.query("delete from creative_materials where id=$1",[m.ready.id]);})).rejects.toThrow("MATERIAL_ERASURE_AUTHORITY_REQUIRED");
  } finally {await api.close();}
  expect((await db.query("select id from creative_materials where id=$1",[m.ready.id])).rows).toHaveLength(1);await park(c);
 });
 it("rolls back source/preview deletion if another unreviewed foreign key remains",async()=>{
  const m=await material(),c=await claim(m.owner),e=eraser(m);await e.service.runBatch(c,signal());await clock(6);
  await db.query("create table material_external_hold(id uuid primary key references creative_materials(id))");await db.query("insert into material_external_hold values($1)",[m.ready.id]);
  await expect(e.service.runBatch(c,signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_ARTIFACT_STEP_UNCONFIRMED"});
  expect((await db.query("select material_id from material_storage.bindings where material_id=$1",[m.ready.id])).rows).toHaveLength(1);
  expect((await db.query("select material_id from creative_material_previews where material_id=$1",[m.ready.id])).rows).toHaveLength(1);
  await db.query("drop table material_external_hold");await park(c);
 });
 it("rejects modified provenance guards and never auto-repairs a drifted installation",async()=>{
  await db.query("alter trigger material_storage_source_guard on creative_materials rename to altered_material_guard");
  await expect(verifyMaterialProvenanceSchema(db)).rejects.toMatchObject({code:"MATERIAL_PROVENANCE_SCHEMA_REQUIRED"});
  await expect(installMaterialProvenanceSchema(db)).rejects.toMatchObject({code:"MATERIAL_PROVENANCE_SCHEMA_REQUIRED"});
  await db.query("alter trigger altered_material_guard on creative_materials rename to material_storage_source_guard");await verifyMaterialProvenanceSchema(db);
 });
});
