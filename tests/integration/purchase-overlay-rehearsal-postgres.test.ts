// @vitest-environment node
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { managementAppRuntimeMigrations, tryOnAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { installDesignerPurchaseVersionCandidate } from "../../server/candidates/designer-purchase-version-migrations.ts";
import { installDesignerDeliveryJobsCandidate } from "../../server/candidates/designer-delivery-jobs-migrations.ts";
import { installDesignerOrderDeliveriesCandidate } from "../../server/candidates/designer-order-deliveries-migrations.ts";
import { installDesignerOrderIntentsCandidate } from "../../server/candidates/designer-order-intents-migrations.ts";
import { installSavedWorkRetentionSchema } from "../../server/storage/postgres/saved-work-retention-schema.ts";
import { inspectDesignerPurchaseSchema } from "../../server/candidates/designer-purchase-schema-check.ts";
import { rehearsePurchaseOverlays, type PurchaseRehearsalIdentity } from "../../ops/designer-orders/rehearse-purchase-overlays.ts";

const url=process.env.TEST_DATABASE_URL;
const suite=url?describe:describe.skip;
suite.sequential("disposable purchase overlay rehearsal PostgreSQL",()=>{
 let db:Database, target:PurchaseRehearsalIdentity;
 beforeAll(async()=>{
   const parsed=new URL(url!);
   if(parsed.hostname!=="127.0.0.1"||parsed.port!=="56437"||!/^\/purchase_overlay_rehearsal_[a-f0-9]{32}$/u.test(parsed.pathname))throw Error("ISOLATED_LOCAL_DATABASE_REQUIRED");
   db=createPostgresDatabase({connectionString:url!,maxConnections:2});
   await applyPostgresMigrations(db,tryOnAppRuntimeMigrations);
   await db.query(await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql","utf8"));
   await applyPostgresMigrations(db,managementAppRuntimeMigrations);
   await installDesignerPurchaseVersionCandidate(db);await installDesignerDeliveryJobsCandidate(db);
   await installDesignerOrderDeliveriesCandidate(db);await installDesignerOrderIntentsCandidate(db);
   await installSavedWorkRetentionSchema(db);
   target=(await db.query<{name:string;system:string;oid:string}>("select current_database() name,system_identifier::text system,(select oid::text from pg_database where datname=current_database()) oid from pg_control_system()")).rows[0]!;
 },60000);
 afterAll(async()=>{await db?.close();});
 async function evidence(){return(await db.query(`select
   (select jsonb_agg(row_to_json(m) order by id) from app_schema_migrations m) ledger,
   (select jsonb_agg(jsonb_build_array(proname,prosrc,prosecdef,proconfig) order by proname) from pg_proc where pronamespace='public'::regnamespace and proname in ('guard_designer_purchase_version','guard_designer_delivery_job','guard_designer_order_delivery','guard_designer_order_intent')) guards,
   (select count(*)::integer from orders) orders,(select count(*)::integer from designer_order_intents) intents,
   (select jsonb_agg(jsonb_build_array(n,to_regnamespace(n) is null) order by n) from unnest(array['saved_work_purchase','designer_cart','designer_order_invalidation']) n) absence,
   (select count(*)::integer from pg_attribute where attrelid='designer_order_intents'::regclass and attnum>0 and not attisdropped) columns`)).rows[0];}
 function proxy(run:Database["run"]):Database{return{query:(sql,values)=>db.query(sql,values),run,health:()=>db.health(),close:async()=>{throw Error("OWNED_BY_TEST");}};}
 function bound(tx:QueryExecutor):Database{return proxy(work=>work(tx));}

 it("installs all three inside one transaction, rolls back and can repeat without changing baseline",async()=>{
   const before=await evidence(),first=await rehearsePurchaseOverlays(db,target);
   expect(first).toMatchObject({status:"rehearsed_and_rolled_back",verifiedInsideTransaction:true,catalogRestorationVerified:true,committed:false,releaseReady:false,businessFlowsTested:false});
   expect(first.installOrder).toEqual(["saved_work_purchase","designer_cart","designer_order_invalidation"]);
   expect(await evidence()).toEqual(before);
   expect(await rehearsePurchaseOverlays(db,target)).toEqual(first);
   const report=await inspectDesignerPurchaseSchema(db);expect(report.ready).toBe(false);
   expect(report.checks.map(row=>row.status)).toEqual(["verified","verified","absent","absent","absent"]);
 });
 it.each(["name","system","oid"] as const)("refuses a different database %s before DDL",async field=>{
   const before=await evidence();
   const wrong={...target,[field]:field==="name"?"purchase_overlay_rehearsal_"+"0".repeat(32):"0"};
   await expect(rehearsePurchaseOverlays(db,wrong)).rejects.toThrow("TARGET_MISMATCH");expect(await evidence()).toEqual(before);
 });
 it("rejects the staging database name before opening a transaction",async()=>{
   let called=false;const wrapped=proxy(async()=>{called=true;throw Error("UNEXPECTED_TRANSACTION");});
   await expect(rehearsePurchaseOverlays(wrapped,{...target,name:"ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867"})).rejects.toThrow("DISPOSABLE_TARGET_REQUIRED");expect(called).toBe(false);
 });
 it.each(["create schema designer_cart","create schema designer_order_invalidation"])("rolls back earlier extensions when later DDL fails at %s",async needle=>{
   const before=await evidence();
   const wrapped=proxy(work=>db.run(tx=>work({query:async(sql,values)=>{if(sql.includes(needle))await tx.query("select 1/0");return tx.query(sql,values);}})));
   await expect(rehearsePurchaseOverlays(wrapped,target)).rejects.toThrow();expect(await evidence()).toEqual(before);
 });
 it("refuses partial existing installation without trying to repair it",async()=>{
   const before=await evidence(),rollback=Error("TEST_ROLLBACK");
   await expect(db.run(async tx=>{
     await tx.query("create schema designer_cart");
     await expect(rehearsePurchaseOverlays(bound(tx),target)).rejects.toThrow("ABSENT_OVERLAYS_REQUIRED");throw rollback;
   })).rejects.toBe(rollback);expect(await evidence()).toEqual(before);
 });
 it("does not report success when the rollback response is lost",async()=>{
   const before=await evidence();const wrapped=proxy(async work=>{
     try{return await db.run(work);}catch{throw Error("ROLLBACK_REPLY_LOST");}
   });
   await expect(rehearsePurchaseOverlays(wrapped,target)).rejects.toThrow("ROLLBACK_REPLY_LOST");expect(await evidence()).toEqual(before);
 });
 it("does not report restoration when the post-rollback read is unavailable",async()=>{
   let calls=0;const wrapped=proxy(work=>{if(++calls===2)throw Error("POST_ROLLBACK_READ_FAILED");return db.run(work);});
   await expect(rehearsePurchaseOverlays(wrapped,target)).rejects.toThrow("POST_ROLLBACK_READ_FAILED");
 });
});
