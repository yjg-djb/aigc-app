// @vitest-environment node
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { GenerationAdmission } from "../../server/context/ai-generation.ts";
import { ensureAiCreditAccount } from "../../server/storage/postgres/ai-credit-account.ts";
import { managementAccountMigration } from "../../server/storage/postgres/management-account-migration.ts";
import { supervisionMutation } from "../../server/context/platform-supervision.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { platformSupervisionMigration } from "../../server/storage/postgres/platform-supervision-migration.ts";
import { designerSessionCandidateMigration } from "../../server/storage/postgres/designer-session-candidate.ts";
import { createPostgresAccountRepository } from "../../server/storage/postgres/account-repository.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";
import { createPostgresPlatformSupervisionRepository } from "../../server/storage/postgres/platform-supervision-repository.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { createPostgresDesignerRepository } from "../../server/storage/postgres/designer-session-repository.ts";
import { createDesignerWorkspaceRepository } from "../../server/storage/postgres/designer-workspace-repository.ts";

const person = (): IdentityPrincipal => { const id=randomUUID();return {accountId:id,subject:id,issuer:"quota-lifecycle-test",email:null,displayName:"Quota lifecycle",avatarUrl:null,role:"consumer",assuranceLevel:"aal2",authenticationMethods:[]}; };
const suite=process.env.TEST_DATABASE_URL?describe:describe.skip;
suite.sequential("AI quota lifecycle across identity, administration, creation and display",()=>{
 let db:Database;
 let accounts:ReturnType<typeof createPostgresAccountRepository>;
 let admin:ReturnType<typeof createPostgresPlatformSupervisionRepository>;
 let ai:ReturnType<typeof createPostgresAiGenerationRepository>;
 let workspace:ReturnType<typeof createDesignerWorkspaceRepository>;
 let actor:IdentityPrincipal;
 beforeAll(async()=>{
  db=createPostgresDatabase({connectionString:process.env.TEST_DATABASE_URL!,maxConnections:12});
  await applyPostgresMigrations(db,[...postgresSchemaMigrations,designerSessionCandidateMigration,platformSupervisionMigration,managementAccountMigration]);
  accounts=createPostgresAccountRepository(db);admin=createPostgresPlatformSupervisionRepository(db);
  ai=createPostgresAiGenerationRepository(db);workspace=createDesignerWorkspaceRepository(db);
  actor=person();await accounts.ensureIdentity(actor);
 },120000);
 afterAll(async()=>{await db?.close();});
 async function legacy(status="active"){
  const p=person();await db.query("insert into profiles(id,identity_issuer,identity_subject,display_name,account_status) values($1,$2,$3,$4,$5)",[p.accountId,p.issuer,p.subject,p.displayName,status]);return p;
 }
 const stored=async(id:string)=>(await db.query("select * from ai_credit_accounts where user_id=$1",[id])).rows;
 const rule=(credits=7)=>supervisionMutation({action:"quota",expected_version:1,reason:"Configure quota regression",idempotency_key:randomUUID(),daily_limit:4,active_limit:2,credit_delta:credits,expires_at:new Date(Date.now()+7*86400_000).toISOString()});
 const admission=(kind:"product"|"scene"):GenerationAdmission=>({id:randomUUID(),kind,prompt:"local test",input:{},fingerprint:"a".repeat(64),priceVersion:"quota-test",estimatedCredits:1,provider:"synthetic",model:"local",mode:"live",safety:{decision:"allow",categories:[],ruleIds:[],policyVersion:"test",fingerprint:"a".repeat(64)}});
 it("provisions an account on first identity sync without an AI request",async()=>{
  const p=person();await accounts.ensureIdentity(p);
  expect(await stored(p.accountId)).toEqual([expect.objectContaining({available_credits:100,reserved_credits:0,quota_version:"1"})]);
 });
 it("provisions profiles first created by content or governance repositories",async()=>{
  for(const repo of [createPostgresContentRepository(db),createPostgresPlatformGovernanceRepository(db)]){
   const p=person();await repo.ensurePrincipal(p);expect(await stored(p.accountId)).toHaveLength(1);
  }
 });
 it("makes an untouched historical user immediately manageable",async()=>{
  const p=await legacy();expect(await stored(p.accountId)).toHaveLength(0);
  expect(await admin.user(p.accountId)).toMatchObject({quota:{available_credits:100,quota_version:1}});
  const input=rule();await admin.mutate(actor.accountId,p.accountId,input);await admin.mutate(actor.accountId,p.accountId,input);
  expect(await admin.user(p.accountId)).toMatchObject({quota:{available_credits:107,daily_limit:4,active_limit:2,quota_version:2}});
  expect((await db.query("select id from platform_admin_audit_events where resource_id=$1 and action='user.quota'",[p.accountId])).rows).toHaveLength(1);
 });
 it("allows a direct authorized quota edit even before an admin detail read",async()=>{
  const p=await legacy();await expect(admin.mutate(actor.accountId,p.accountId,rule())).resolves.toMatchObject({snapshot:{quota:{available_credits:107}}});
 });
 it("initializes the installed APP's credits endpoint without generating or charging",async()=>{
  const p=await legacy();expect(await workspace.credits(p.accountId)).toEqual({availableCredits:100});
  expect((await db.query("select id from ai_generation_jobs where user_id=$1",[p.accountId])).rows).toHaveLength(0);
 });
 it("provisions before starting the new creation conversation",async()=>{
  const p=await legacy();const repo=createPostgresDesignerRepository(db);
  await repo.create(p.accountId,{idempotencyKey:randomUUID(),template:{id:"shirt",title:"T shirt",productType:"服装",productId:null,storeId:null,storeName:null},attributes:{}});
  expect(await stored(p.accountId)).toHaveLength(1);
 });
 it("shares the same account and admin limits between creation and display",async()=>{
  const p=await legacy();await admin.user(p.accountId);await admin.mutate(actor.accountId,p.accountId,rule());
  await ai.admit(p.accountId,admission("product"));await ai.admit(p.accountId,admission("scene"));
  expect(await admin.user(p.accountId)).toMatchObject({quota:{available_credits:105,reserved_credits:2,active_count:2}});
  await expect(ai.admit(p.accountId,admission("scene"))).rejects.toMatchObject({code:"AI_ACTIVE_LIMIT_EXCEEDED"});
 });
 it("serializes simultaneous identity, admin, creation-read and budget initialization",async()=>{
  const p=await legacy();await Promise.all([accounts.ensureIdentity(p),admin.user(p.accountId),workspace.credits(p.accountId),ai.getBudget(p.accountId,"product","synthetic","local"),ai.getBudget(p.accountId,"scene","synthetic","local")]);
  expect(await stored(p.accountId)).toEqual([expect.objectContaining({available_credits:100,reserved_credits:0,quota_version:"1"})]);
 },15000);
 it("preserves existing expiry, balances, reserved credits and edited versions",async()=>{
  const p=await legacy();await ai.getBudget(p.accountId,"product","synthetic","local");
  await db.query("update ai_credit_accounts set available_credits=17,reserved_credits=3,lifetime_charged_credits=9,daily_limit=8,active_limit=2,quota_version=6,cycle_ends_at=now()-interval '1 day' where user_id=$1",[p.accountId]);
  const before=await stored(p.accountId);await accounts.ensureIdentity(p);await admin.user(p.accountId);expect(await workspace.credits(p.accountId)).toEqual({availableCredits:null});
  expect(await stored(p.accountId)).toEqual(before);
  await expect(ai.admit(p.accountId,admission("product"))).rejects.toMatchObject({code:"AI_CREDITS_EXPIRED"});
 });
 it("keeps suspended accounts manageable without permitting generation or quota edits",async()=>{
  const p=await legacy("suspended");expect(await admin.user(p.accountId)).toMatchObject({user:{account_status:"suspended"},quota:{available_credits:100}});
  await expect(admin.mutate(actor.accountId,p.accountId,rule())).rejects.toMatchObject({statusCode:409});
  await expect(workspace.credits(p.accountId)).rejects.toThrow();
 });
 it("does not grant consumer credits to independent store or platform identities",async()=>{
  for(const domain of ["store","platform"]){
   const id=randomUUID();await db.query("insert into profiles(id,account_domain,display_name) values($1,$2,'Management only')",[id,domain]);
   await expect(admin.user(id)).rejects.toMatchObject({statusCode:404});
   expect(await stored(id)).toHaveLength(0);
  }
 });
 it("does not provision when deletion commits while the credit insert waits",async()=>{
  const p=await legacy();let release!:()=>void,locked!:()=>void,started!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve;}),ready=new Promise<void>(resolve=>{locked=resolve;}),pending=new Promise<void>(resolve=>{started=resolve;});
  const transition=db.run(async tx=>{await tx.query("select id from profiles where id=$1 for update",[p.accountId]);await tx.query("update profiles set account_status='deletion_executing' where id=$1",[p.accountId]);locked();await held;});
  await ready;let pid=0;
  const provisioning=db.run(async tx=>{pid=Number((await tx.query("select pg_backend_pid() pid")).rows[0]!.pid);started();return ensureAiCreditAccount(tx,p.accountId);});
  try {
   await pending;let waiting=false;
   for(let i=0;i<100;i++){waiting=Boolean((await db.query("select cardinality(pg_blocking_pids($1))>0 blocked",[pid])).rows[0]!.blocked);if(waiting)break;await delay(10);}
   expect(waiting).toBe(true);
  } finally {release();}
  await transition;expect(await provisioning).toBeNull();expect(await stored(p.accountId)).toHaveLength(0);
 });
 it("never re-creates AI accounts for terminal identities",async()=>{
  for(const status of ["deleted","deletion_executing"]){const p=await legacy(status);await accounts.ensureIdentity(p);expect(await admin.user(p.accountId)).toMatchObject({quota:null});expect(await stored(p.accountId)).toHaveLength(0);}
 });
});
