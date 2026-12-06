// @vitest-environment node
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { mkdtemp, readFile, rm, symlink, unlink } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { aiExperienceReleaseMigrations } from "../../server/candidates/ai-experience-release-migrations.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { installCreativeMaterialSchema } from "../../server/storage/postgres/creative-material-migration.ts";
import { installOutputReviewSchema } from "../../server/storage/postgres/agent-output-review-schema.ts";
import { installContentMutationReceiptSchema, restoreLegacyReceiptGuard, selectIsolatedReceiptGuard } from "../../server/storage/postgres/content-mutation-receipt-schema.ts";
import { installContentRecommendationSchema } from "../../server/storage/postgres/content-recommendation-schema.ts";
import { installViewingHistorySchema } from "../../server/storage/postgres/viewing-history-schema.ts";
import { installContentViewerBlocksSchema } from "../../server/storage/postgres/content-viewer-blocks-schema.ts";
import { installOrderReviewsSchema } from "../../server/storage/postgres/order-reviews-schema.ts";
import { installDeletionRuntime, uninstallDeletionRuntime } from "../../server/storage/postgres/account-deletion-runtime-schema.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import { checkRestrictedAgentResources } from "../fixtures/limited-agent-resources.ts";
import { checkPublicCatalog } from "../fixtures/limited-public-catalog.ts";
import { checkManagementBooks } from "../fixtures/limited-management-books.ts";
import { checkLimitedDraftReviewPaths } from "../fixtures/limited-drafts-reviews.ts";
import { contentFingerprint } from "../../server/context/content-community.ts";

const base=process.env.DELETION_RUNTIME_PG_URL;
const suite=base===undefined?describe.skip:describe;
const id=randomUUID().replaceAll("-","");
const dbName="isolated_deletion_"+id,webName="deletion_web_"+id,workerName="deletion_worker_"+id,agentName="deletion_identity_"+id;
const rollbackDrafts: Array<{user:string;key:string;creation:string}> = [];
const draft={product_id:null,title:"Draft",payload:{story:"same private example"}};
const contentRole="deletion_content_"+id,managementRole="deletion_books_"+id,payRole="deletion_payment_"+id;
let shopData: Awaited<ReturnType<typeof checkLimitedDraftReviewPaths>>;
const password=randomUUID().replaceAll("-","");
let admin:Database,owner:Database,web:Database,worker:Database,agent:Database;
const author=randomUUID(),other=randomUUID(),spare=randomUUID(),issuer="https://id.synthetic.invalid/realms/test",release="d".repeat(40);
let req:string,work:string,createdDisplayRole=false;
function connection(name:string,user?:string){
  const url=new URL(base!);if(url.hostname!=="127.0.0.1")throw Error("LOOPBACK_REQUIRED");
  url.pathname="/"+name;if(user){url.username=user;url.password=password;}
  return createPostgresDatabase({connectionString:url.href});
}
async function scalar(db:Database,sql:string,args:readonly unknown[]=[]){
  return (await db.query<{result:unknown}>(sql,args)).rows[0]?.result;
}
suite.sequential("isolated deletion database roles",()=>{
  beforeAll(async()=>{
    admin=connection("postgres");
    await admin.query(`create database "${dbName}"`);
    for(const role of [webName,workerName,agentName,contentRole,managementRole,payRole])await admin.query(`create role "${role}" login nosuperuser nobypassrls nocreatedb nocreaterole password '${password}'`);
    owner=connection(dbName);web=connection(dbName,webName);worker=connection(dbName,workerName);agent=connection(dbName,agentName);
    if(await scalar(admin,"select exists(select 1 from pg_roles where rolname='ido_display_source_eraser_v1') result"))throw Error("FRESH_ISOLATED_POSTGRES_REQUIRED");
    for(const filename of ["0002_creative_profiles.sql","0003_durable_creative_tasks.sql","0005_model_invocation_allowances.sql"]) {
      await owner.query((await readFile("ido-ai-engine/backend/migrations/"+filename,"utf8")).replaceAll("\r\n","\n"));
    }
    await applyPostgresMigrations(owner,designerOrderIntentsMigrations);
    await installDesignerGenerationSchema(owner);await installCreativeMaterialSchema(owner);await installOutputReviewSchema(owner);
    await applyPostgresMigrations(owner,aiExperienceReleaseMigrations);
    createdDisplayRole=true;
    await owner.query(await readFile("ops/mobile-candidate/mobile-phone-auth.sql","utf8"));
    await owner.query("create table mobile_auth.native_login_reservations(quota_key text not null,reserved_at timestamptz not null)");
    await installContentMutationReceiptSchema(owner);await installContentRecommendationSchema(owner,{grantRole:webName});
    await installViewingHistorySchema(owner);await installOrderReviewsSchema(owner,{grantRole:webName});
    await installContentViewerBlocksSchema(owner,{grantRole:webName});
    await installDeletionRuntime(owner,dbName,webName,workerName,agentName);
    await installDeletionRuntime(owner,dbName,webName,workerName,agentName);
    await owner.query(`grant select on public.profiles,public.account_deletion_requests,public.content_publication_events to "${webName}";
      grant update(account_status) on public.profiles to "${webName}";
      grant insert(user_id,subject_hash,requested_at,scheduled_for,status),update(status,version,cancelled_at,updated_at,scheduled_for) on public.account_deletion_requests to "${webName}";
      grant select,insert on public.creation_projects,public.content_creation_events to "${webName}";
      grant update(title) on public.creation_projects to "${webName}";
      grant usage on schema content_mutation_receipts to "${webName}";
      grant select on content_mutation_receipts.schema_version to "${webName}";
      grant select,insert on content_mutation_receipts.receipts to "${webName}"`);
    const app=createPostgresContentRepository(owner);
    for(const uid of [author,other,spare]){
      await app.ensurePrincipal({accountId:uid,subject:uid,issuer,email:null,displayName:"Draft author",avatarUrl:null,role:"consumer",assuranceLevel:"aal1",authenticationMethods:[]});
      const key=randomUUID();
      const saved=await app.saveCreation(uid,draft,key,contentFingerprint(draft));
      if(uid===author)work=String(saved.item.id);
      else rollbackDrafts.push({user:uid,key,creation:String(saved.item.id)});
    }
  },120000);
  afterAll(async()=>{
    await Promise.all([owner?.close(),web?.close(),worker?.close(),agent?.close()]);
    if(admin){await admin.query(`drop database if exists "${dbName}"`);for(const role of [webName,workerName,agentName,contentRole,managementRole,payRole])await admin.query(`drop role if exists "${role}"`);if(createdDisplayRole)await admin.query("drop role ido_display_source_eraser_v1");await admin.query("drop role if exists ido_consumer_write_owner,ido_consumer_sync_owner");await admin.close();}
  });
  it("exposes only worker capabilities and read-only Web heartbeat",async()=>{
    expect(await scalar(worker,"select account_deletion_runtime.ready() result")).toBe(true);
    expect((await web.query("select * from account_deletion_runtime.health()")).rows).toHaveLength(0);
    await worker.query("select account_deletion_runtime.report_health($1,$2,true)",[release,issuer]);
    expect((await web.query("select * from account_deletion_runtime.health()")).rows[0]).toMatchObject({release_sha:release,issuer,healthy:true});
    for(const db of [web,worker]){
      expect((await db.query("select current_user as name,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb from pg_roles where rolname=current_user")).rows[0])
        .toMatchObject({name:db===web?webName:workerName,rolsuper:false,rolbypassrls:false,rolcreaterole:false,rolcreatedb:false});
      await expect(db.query("select * from account_deletion_runtime.erasure_permits")).rejects.toMatchObject({code:"42501"});
    }
    await expect(web.query("select account_deletion_runtime.claim()")).rejects.toMatchObject({code:"42501"});
    await expect(web.query("select account_deletion_runtime.report_health($1,$2,true)",[release,issuer])).rejects.toMatchObject({code:"42501"});
    await expect(worker.query("select * from public.profiles")).rejects.toMatchObject({code:"42501"});
    await expect(worker.query("select * from account_deletion_runtime.health()")).rejects.toMatchObject({code:"42501"});
    await expect(worker.query("update public.account_deletion_requests set status='completed' where false")).rejects.toMatchObject({code:"42501"});
    await expect(worker.query("select account_deletion_runtime.erase($1,$2)",[randomUUID(),author])).rejects.toThrow("ACCOUNT_DELETION_STATE_CHANGED");
    expect(await scalar(worker,"select account_deletion_runtime.claim() result")).toEqual({kind:"none"});
  });
  it("opens the real 0149 agent resource factory on verified metadata without granting global queue or erasure",async()=>{
    const url=new URL(base!);url.pathname="/"+dbName;url.username=webName;url.password=password;
    await checkRestrictedAgentResources(owner,web,worker,url.href,dbName,webName,workerName,agentName,spare,issuer,release);
    await worker.query("select account_deletion_runtime.report_health($1,$2,false)",[release,issuer]);
  });
  it("isolates verified-phone storage and expiry from Web and from deletion SQL",async()=>{
    await expect(agent.query("select account_deletion_runtime.claim()")).rejects.toMatchObject({code:"42501"});
    await expect(agent.query("select id from public.profiles limit 0")).rejects.toMatchObject({code:"42501"});
    await expect(worker.query("select account_deletion_runtime.prune_auth()")).rejects.toMatchObject({code:"42501"});
    const phone="+8613900000000",challenge="a".repeat(43);
    await agent.query("insert into mobile_auth.sms_challenges(id,phone,digest,binding,expires_at,attempts_left) values($1,$2,repeat('a',64),repeat('b',43),now()-interval '1 minute',5)",[challenge,phone]);
    await expect(agent.query("update mobile_auth.sms_challenges set phone=phone where id=$1",[challenge])).rejects.toMatchObject({code:"42501"});
    await agent.query("update mobile_auth.sms_challenges set attempts_left=attempts_left-1 where id=$1",[challenge]);
    expect(await scalar(agent,"select account_deletion_runtime.prune_auth() result")).toMatchObject({acquired:true,challenges:1,loginReservations:0});
  });
  it("enforces the full cooling period even for caller-supplied times and protects the admitted identity",async()=>{
    const backdate=await web.run(async tx=>{
      await tx.query("select set_config('app.account_id',$1,true)",[spare]);
      const r=(await tx.query<{id:string;valid:boolean}>(`insert into public.account_deletion_requests(user_id,subject_hash,requested_at,scheduled_for)
        values($1::uuid,encode(sha256(convert_to($1::text,'UTF8')),'hex'),now()-interval '20 days',now()-interval '13 days')
        returning id,requested_at>=transaction_timestamp() and scheduled_for=requested_at+interval '7 days' valid`,[spare])).rows[0]!;
      await tx.query("update public.profiles set account_status='deletion_scheduled' where id=$1",[spare]);
      return r;
    });
    expect(backdate.valid).toBe(true);
    async function rejected(statement:string){
      return web.run(async tx=>{await tx.query("select set_config('app.account_id',$1,true)",[spare]);return tx.query(statement,[backdate.id]);});
    }
    await expect(rejected("update public.account_deletion_requests set scheduled_for=now() where id=$1")).rejects.toThrow("ACCOUNT_DELETION_INVALID_TRANSITION");
    await expect(rejected("update public.account_deletion_requests set status='executing' where id=$1")).rejects.toThrow("ACCOUNT_DELETION_INVALID_TRANSITION");
    await expect(web.query("update public.profiles set identity_subject=$1 where id=$2",[other,spare])).rejects.toMatchObject({code:"42501"});
    expect(await scalar(worker,"select account_deletion_runtime.claim() result")).toEqual({kind:"none"});
    await expect(agent.query("select * from account_deletion_runtime.identity_for_removal($1,$2)",[backdate.id,spare])).rejects.toThrow("ACCOUNT_DELETION_IDENTITY_REQUEST_INVALID");
    await web.run(async tx=>{
      await tx.query("select set_config('app.account_id',$1,true)",[spare]);
      await tx.query("update public.account_deletion_requests set status='cancelled',version=version+1 where id=$1",[backdate.id]);
      await tx.query("update public.profiles set account_status='active' where id=$1",[spare]);
    });
  });
  it("claims only a due account, preserves rollback and proves project receipts and the journal outcome",async()=>{
    await owner.query("update public.profiles set account_status='deletion_scheduled' where id=$1",[author]);
    req=String(await scalar(owner,`insert into public.account_deletion_requests(user_id,subject_hash,status,requested_at,scheduled_for)
      values($1,encode(sha256(convert_to($1::uuid::text,'UTF8')),'hex'),'scheduled',now(), now()+interval '7 days') returning id as result`,[author]));
    expect(await scalar(worker,"select account_deletion_runtime.claim() result")).toEqual({kind:"none"});
    await owner.query("update public.account_deletion_requests set requested_at=now()-interval '8 days',scheduled_for=now()-interval '1 day' where id=$1",[req]);
    expect(await scalar(worker,"select account_deletion_runtime.claim() result")).toMatchObject({kind:"execute",requestId:req,userId:author,identityIssuer:issuer,identitySubject:author});
    expect(await scalar(worker,"select account_deletion_runtime.inspect($1,$2) result",[req,author])).toBeNull();
    await expect(worker.query("select account_deletion_runtime.erase($1,$2)",[req,other])).rejects.toThrow("ACCOUNT_DELETION_STATE_CHANGED");
    await expect(worker.query("select account_deletion_runtime.erase($1,$2)",[req,author])).rejects.toThrow("ACCOUNT_DELETION_STATE_CHANGED");
    for(const unauthorized of [web,worker]){
      await expect(unauthorized.query("select * from account_deletion_runtime.identity_for_removal($1,$2)",[req,author])).rejects.toMatchObject({code:"42501"});
      await expect(unauthorized.query("select account_deletion_runtime.identity_removed($1,$2,'removed')",[req,author])).rejects.toMatchObject({code:"42501"});
      await expect(unauthorized.query("select id from mobile_auth.sms_challenges limit 0")).rejects.toMatchObject({code:"42501"});
    }
    await expect(agent.query("select * from account_deletion_runtime.identity_for_removal($1,$2)",[req,other])).rejects.toThrow("ACCOUNT_DELETION_IDENTITY_REQUEST_INVALID");
    expect((await agent.query("select * from account_deletion_runtime.identity_for_removal($1,$2)",[req,author])).rows).toEqual([{issuer,subject:author}]);
    await expect(agent.query("select account_deletion_runtime.identity_removed($1,$2,'unlinked')",[req,author])).rejects.toThrow("ACCOUNT_DELETION_IDENTITY_OUTCOME_INVALID");
    await agent.query("select account_deletion_runtime.identity_removed($1,$2,'removed')",[req,author]);
    await owner.query(`create function public.synthetic_completion_failure() returns trigger language plpgsql as $$begin
      if new.event_type='deletion.completed' then raise exception 'SYNTHETIC_COMPLETION_FAILED';end if;return new;end$$;
      create trigger synthetic_failure before insert on public.account_security_events for each row execute function public.synthetic_completion_failure()`);
    await expect(worker.query("select account_deletion_runtime.erase($1,$2)",[req,author])).rejects.toThrow("SYNTHETIC_COMPLETION_FAILED");
    expect(await scalar(owner,"select count(*)::int result from content_mutation_receipts.receipts where creation_id=$1",[work])).toBe(1);
    expect(await scalar(owner,"select count(*)::int result from account_deletion_runtime.erasure_permits")).toBe(0);
    expect(await scalar(owner,"select status result from account_deletion_requests where id=$1",[req])).toBe("executing");
    await owner.query("drop trigger synthetic_failure on public.account_security_events; drop function public.synthetic_completion_failure()");
    const counts=await scalar(worker,"select account_deletion_runtime.erase($1,$2) result",[req,author]);
    expect(counts).toMatchObject({"public.content_creation_events":1,"display.wearableItems":0,"display.jobs":0});
    expect(await scalar(owner,"select count(*)::int result from content_mutation_receipts.receipts where owner_id=$1",[author])).toBe(0);
    expect(await scalar(owner,"select count(*)::int result from content_mutation_receipts.receipts where owner_id=$1",[other])).toBe(1);
    expect(await scalar(owner,"select account_status result from public.profiles where id=$1",[author])).toBe("deleted");
    expect(await scalar(worker,"select account_deletion_runtime.inspect($1,$2) result",[req,author])).toMatchObject({counts,completedAt:expect.any(String)});
    expect(await scalar(worker,"select account_deletion_runtime.claim() result")).toEqual({kind:"none"});
  });
  it("rejects liberal grants and refuses rollback while a worker reports healthy",async()=>{
    await worker.query("select account_deletion_runtime.report_health($1,$2,true)",[release,issuer]);
    expect(await scalar(web,"select healthy and checked_at>=now()-interval '45 seconds' result from account_deletion_runtime.health()")).toBe(true);
    await expect(uninstallDeletionRuntime(owner,dbName,webName,workerName,agentName)).rejects.toThrow("ACCOUNT_DELETION_ROLLBACK_NOT_QUIESCENT");
    await owner.query(`grant update(phone) on mobile_auth.sms_challenges to "${agentName}"`);
    try { await expect(installDeletionRuntime(owner,dbName,webName,workerName,agentName)).rejects.toThrow("ACCOUNT_DELETION_RUNTIME_PRIVILEGES"); }
    finally { await owner.query(`revoke update(phone) on mobile_auth.sms_challenges from "${agentName}"`); }
    await owner.query("create function public.unexpected_grant() returns integer language sql security definer as 'select 1'");
    try { await expect(installDeletionRuntime(owner,dbName,webName,workerName,agentName)).rejects.toThrow("ACCOUNT_DELETION_RUNTIME_PRIVILEGES"); }
    finally { await owner.query("drop function public.unexpected_grant()"); }
    await owner.query(`grant execute on function account_deletion_runtime.erase(uuid,uuid) to "${webName}"`);
    try { await expect(installDeletionRuntime(owner,dbName,webName,workerName,agentName)).rejects.toThrow("ACCOUNT_DELETION_RUNTIME_PRIVILEGES"); }
    finally {await owner.query(`revoke execute on function account_deletion_runtime.erase(uuid,uuid) from "${webName}"`);}
  });
  it("fails closed when the guard is returned to the verified V2",async()=>{
    await expect(restoreLegacyReceiptGuard(owner,dbName)).rejects.toThrow("ACCOUNT_DELETION_REMOVE_RUNTIME_FIRST");
    await owner.run(tx=>selectIsolatedReceiptGuard(tx,false));
    await expect(worker.query("select account_deletion_runtime.ready()")).rejects.toThrow("ACCOUNT_DELETION_RUNTIME_DRIFT");
    expect(await scalar(owner,"select version result from content_mutation_receipts.schema_version")).toBe(2);
    await worker.query("select account_deletion_runtime.report_health($1,$2,false)",[release,issuer]);
    await uninstallDeletionRuntime(owner,dbName,webName,workerName,agentName);
    expect(await scalar(owner,"select to_regnamespace('account_deletion_runtime')::text result")).toBeNull();
  });
  it("restores original receipt data for the actual 5b8f22741 client, supporting replay and new writes",async()=>{
    const before=(await owner.query("select to_jsonb(r) as receipt from content_mutation_receipts.receipts r order by source_event_key")).rows;
    expect(before).toHaveLength(2);
    await restoreLegacyReceiptGuard(owner,dbName);
    expect((await owner.query("select to_jsonb(r) as receipt from content_mutation_receipts.receipts r order by source_event_key")).rows).toEqual(before);
    expect(await scalar(owner,"select checksum result from content_mutation_receipts.schema_version where version=1")).toBe("6f1efcea97949bc1e886bf66cd4470cd57aaab1654457518e9bb8b2ba489fedc");
    const dir=await mkdtemp(join(tmpdir(),"ido-v1-"));
    try {
      const archive=join(dir,"server.tar");
      execFileSync("git",["archive","--format=tar","--output",archive,"5b8f22741c25ff07b4ed0a75aa5667d47695ba01","server","shared","package.json"]);
      execFileSync("tar",["-xf",archive,"-C",dir]);
      await symlink(resolve("node_modules"),join(dir,"node_modules"),process.platform==="win32"?"junction":"dir");
      const url=new URL(base!);url.pathname="/"+dbName;url.username=webName;url.password=password;
      const script=`
        import assert from 'node:assert/strict';
        import { randomUUID } from 'node:crypto';
        import { createPostgresDatabase } from './server/storage/postgres/database.ts';
        import { createPostgresContentRepository } from './server/storage/postgres/content-community-repository.ts';
        import { verifyContentMutationReceiptSchema } from './server/storage/postgres/content-mutation-receipt-schema.ts';
        import { contentFingerprint } from './server/context/content-community.ts';
        const db=createPostgresDatabase({connectionString:process.env.LEGACY_PG});
        try {
          const repo=createPostgresContentRepository(db),input=JSON.parse(process.env.LEGACY_DRAFT);
          await db.run(tx=>verifyContentMutationReceiptSchema(tx));
          for(const {user,key,creation} of JSON.parse(process.env.LEGACY_CASES)){
            assert.ok((await repo.listCreations(user,null,20)).items.some(row=>row.id===creation));
            const original=await repo.saveCreation(user,input,key,contentFingerprint(input));
            assert.equal(original.replayed,true);assert.equal(original.item.id,creation);
            const fresh=await repo.saveCreation(user,input,randomUUID(),contentFingerprint(input));
            assert.equal(fresh.replayed,false);assert.notEqual(fresh.item.id,creation);
          }
        } finally {await db.close()}
      `;
      execFileSync(process.execPath,["--disable-warning=ExperimentalWarning","--input-type=module","--eval",script],
        {cwd:dir,env:{...process.env,LEGACY_PG:url.href,LEGACY_DRAFT:JSON.stringify(draft),LEGACY_CASES:JSON.stringify(rollbackDrafts)},timeout:30000});
      expect(await scalar(owner,"select count(*)::integer result from content_mutation_receipts.receipts")).toBe(4);
    } finally {
      await unlink(join(dir,"node_modules")).catch((error:NodeJS.ErrnoException)=>{if(error.code!=="ENOENT")throw error;});
      await rm(dir,{recursive:true,force:true});
    }
  },60000);
  it("uses the minimum consumer rights for private second saves and scoped order review writes",async()=>{
    const client=connection(dbName,contentRole);
    const prior=process.env.WEB_CONSUMER_IDENTITY_SYNC;
    process.env.WEB_CONSUMER_IDENTITY_SYNC="restricted-v1";
    try {
      await installContentMutationReceiptSchema(owner);
      shopData=await checkLimitedDraftReviewPaths(owner,client,dbName,contentRole,workerName,agentName);
    } finally {
      if(prior===undefined)delete process.env.WEB_CONSUMER_IDENTITY_SYNC;
      else process.env.WEB_CONSUMER_IDENTITY_SYNC=prior;
      await client.close();
    }
  },60000);
  it("serves the signed-in and anonymous marketplace without disclosing private products, license evidence or undiscoverable creators",async()=>{
    const client=connection(dbName,contentRole);
    try {await checkPublicCatalog(owner,client,shopData,dbName,contentRole);} finally {await client.close();}
  });
  it("preserves registered merchant and platform authority on real signed HTTP reads and fixed settlement posting",async()=>{
    const manager=connection(dbName,managementRole),payment=connection(dbName,payRole);
    try {await checkManagementBooks(owner,shopData,manager,payment,dbName,contentRole,managementRole,payRole);}
    finally {await Promise.all([manager.close(),payment.close()]);}
  },60000);
});
