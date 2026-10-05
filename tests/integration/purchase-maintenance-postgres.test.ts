// @vitest-environment node
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { managementAppRuntimeMigrations, tryOnAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { installDesignerPurchaseVersionCandidate } from "../../server/candidates/designer-purchase-version-migrations.ts";
import { installDesignerDeliveryJobsCandidate } from "../../server/candidates/designer-delivery-jobs-migrations.ts";
import { installDesignerOrderDeliveriesCandidate } from "../../server/candidates/designer-order-deliveries-migrations.ts";
import { installDesignerOrderIntentsCandidate } from "../../server/candidates/designer-order-intents-migrations.ts";
import { installSavedWorkRetentionSchema } from "../../server/storage/postgres/saved-work-retention-schema.ts";
import { inspectDesignerPurchaseSchema } from "../../server/candidates/designer-purchase-schema-check.ts";

import { purchaseMaintenancePlanSha, readPurchaseMaintenanceOutcome, runPurchaseMaintenance,
 type PurchaseMaintenancePlan, type PurchaseMaintenanceHost, type PurchaseMaintenanceEvidence, type PurchaseMaintenanceJournal } from "../../ops/designer-orders/purchase-maintenance.ts";
import { designerMigrationPlanSha } from "../../ops/designer-orders/maintenance-migration.ts";
import { readDesignerMaintenanceDatabaseIdentity } from "../../ops/designer-orders/maintenance-readback.ts";
const url=process.env.TEST_DATABASE_URL;
const suite=url?describe:describe.skip;
suite.sequential("purchase maintenance with synthetic host evidence PostgreSQL",()=>{
 let db:Database;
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
 },60000);
 afterAll(async()=>{await db?.close();});
 async function evidence(){return(await db.query(`select
   (select jsonb_agg(row_to_json(m) order by id) from app_schema_migrations m) ledger,
   (select jsonb_agg(jsonb_build_array(proname,prosrc,prosecdef,proconfig) order by proname) from pg_proc where pronamespace='public'::regnamespace and proname in ('guard_designer_purchase_version','guard_designer_delivery_job','guard_designer_order_delivery','guard_designer_order_intent')) guards,
   (select count(*)::integer from orders) orders,(select count(*)::integer from designer_order_intents) intents,
   (select jsonb_agg(jsonb_build_array(n,to_regnamespace(n) is null) order by n) from unnest(array['saved_work_purchase','designer_cart','designer_order_invalidation']) n) absence,
   (select count(*)::integer from pg_attribute where attrelid='designer_order_intents'::regclass and attnum>0 and not attisdropped) columns`)).rows[0];}
 function proxy(run:Database["run"]):Database{return{query:(sql,values)=>db.query(sql,values),run,health:()=>db.health(),close:async()=>{throw Error("OWNED_BY_TEST");}};}

 async function fixture(){
   const plan:PurchaseMaintenancePlan={executionId:"a".repeat(32),databaseIdentity:await readDesignerMaintenanceDatabaseIdentity(db),
     deliverySha256:"b".repeat(64),image:"sha256:"+"c".repeat(64),backupSha256:"d".repeat(64),configurationSha256:"e".repeat(64),restoreReceiptSha256:"f".repeat(64)};
   const receipt:PurchaseMaintenanceEvidence={planSha256:purchaseMaintenancePlanSha(plan),databaseIdentity:plan.databaseIdentity,
     backupSha256:plan.backupSha256,configurationSha256:plan.configurationSha256,restoreReceiptSha256:plan.restoreReceiptSha256,
     leaseHeld:true,windowValid:true,admissionClosed:true,allWritersStopped:true,backupAfterStop:true,backupRestoreVerified:true,previousWorkerReaped:true};
   const state:{journal:PurchaseMaintenanceJournal|null;held:boolean;inspections:number;rejectIntent:boolean;rejectComplete:boolean}={journal:null,held:false,inspections:0,rejectIntent:false,rejectComplete:false};
   const host:PurchaseMaintenanceHost={
     async withExclusiveLease(work){expect(state.held).toBe(false);state.held=true;try{return await work();}finally{state.held=false;}},
     async inspect(){expect(state.held).toBe(true);state.inspections++;return {...receipt};},
     async readJournal(){expect(state.held).toBe(true);return state.journal;},
     async compareAndSetJournal(before,after){expect(state.held).toBe(true);expect(state.journal).toEqual(before);
       if(after.stage==="purchase-intent"&&state.rejectIntent)throw Error("INTENT_DURABILITY_FAILED");
       if(after.stage==="purchase-complete"&&state.rejectComplete)throw Error("COMPLETE_DURABILITY_FAILED");
       state.journal={...after};}
   };
   return {plan,receipt,state,host};
 }
 it("binds every plan field and a different operation domain",async()=>{
   const {plan}=await fixture(),sha=purchaseMaintenancePlanSha(plan);
   expect(sha).not.toBe(designerMigrationPlanSha(plan));
   for(const key of Object.keys(plan) as (keyof PurchaseMaintenancePlan)[]){
     const changed=key==="image"?"sha256:"+"0".repeat(64):"0".repeat(key==="executionId"?32:64);
     expect(purchaseMaintenancePlanSha({...plan,[key]:changed})).not.toBe(sha);
   }
   expect(()=>purchaseMaintenancePlanSha({...plan,restoreReceiptSha256:""})).toThrow("PLAN_INVALID");
 });
 it.each(["leaseHeld","windowValid","admissionClosed","allWritersStopped","backupAfterStop","backupRestoreVerified","previousWorkerReaped"] as const)("refuses missing %s before journal or DDL",async field=>{
   const f=await fixture(),before=await evidence();f.receipt[field]=false;
   await expect(runPurchaseMaintenance(db,f.plan,f.host)).rejects.toThrow("EVIDENCE_REQUIRED");
   expect(f.state.journal).toBeNull();expect(await evidence()).toEqual(before);expect(f.state.held).toBe(false);
 });
 it.each(["planSha256","databaseIdentity","backupSha256","configurationSha256","restoreReceiptSha256"] as const)("refuses mismatched %s receipt",async field=>{
   const f=await fixture();f.receipt[field]="0".repeat(64);
   await expect(runPurchaseMaintenance(db,f.plan,f.host)).rejects.toThrow("EVIDENCE_REQUIRED");expect(f.state.journal).toBeNull();
 });
 it("checks actual database identity even when synthetic host receipt matches the wrong plan",async()=>{
   const f=await fixture();f.plan.databaseIdentity="0".repeat(64);f.receipt.databaseIdentity=f.plan.databaseIdentity;f.receipt.planSha256=purchaseMaintenancePlanSha(f.plan);
   await expect(runPurchaseMaintenance(db,f.plan,f.host)).rejects.toThrow("DATABASE_IDENTITY_MISMATCH");expect(f.state.journal).toBeNull();
 });
 it("refuses another operation journal",async()=>{
   const f=await fixture();f.state.journal={planSha256:designerMigrationPlanSha(f.plan),stage:"purchase-intent"};
   await expect(runPurchaseMaintenance(db,f.plan,f.host)).rejects.toThrow("JOURNAL_CONFLICT");
 });
 it("does not install if the durable intent cannot be written",async()=>{
   const f=await fixture(),before=await evidence();f.state.rejectIntent=true;
   await expect(runPurchaseMaintenance(db,f.plan,f.host)).rejects.toThrow("INTENT_DURABILITY_FAILED");expect(await evidence()).toEqual(before);
 });
 it("does not trust a completed journal with absent schemas",async()=>{
   const f=await fixture();f.state.journal={planSha256:f.receipt.planSha256,stage:"purchase-complete"};
   await expect(runPurchaseMaintenance(db,f.plan,f.host)).rejects.toThrow("COMPLETED_STATE_MISMATCH");
 });
 it.each(["create schema designer_cart","create schema designer_order_invalidation"])("retains intent and rolls back earlier DDL on %s failure",async needle=>{
   const f=await fixture(),before=await evidence();
   const wrapped=proxy(work=>db.run(tx=>work({query:async(sql,values)=>{if(sql.includes(needle))await tx.query("select 1/0");return tx.query(sql,values);}})));
   await expect(runPurchaseMaintenance(wrapped,f.plan,f.host)).rejects.toThrow();
   expect(f.state.journal?.stage).toBe("purchase-intent");expect(await evidence()).toEqual(before);
   expect((await readPurchaseMaintenanceOutcome(db,f.plan.databaseIdentity)).state).toBe("source");
 });
 it("rolls back the whole install if host evidence expires just before commit",async()=>{
   const f=await fixture(),before=await evidence(),inspect=f.host.inspect;
   f.host.inspect=async()=>{const value=await inspect();return {...value,windowValid:f.state.inspections!==5};};
   await expect(runPurchaseMaintenance(db,f.plan,f.host)).rejects.toThrow("EVIDENCE_REQUIRED");
   expect(f.state.inspections).toBe(5);expect(f.state.journal?.stage).toBe("purchase-intent");expect(await evidence()).toEqual(before);
 });
 it("refuses a partial schema without filling in the remaining extensions",async()=>{
   const f=await fixture();await db.query("create schema designer_cart");
   try{await expect(runPurchaseMaintenance(db,f.plan,f.host)).rejects.toThrow("PARTIAL_STATE");expect(f.state.journal).toBeNull();}
   finally{await db.query("drop schema designer_cart");}
 });
 it("keeps intent after a lost COMMIT reply and recovers only by verified target readback",async()=>{
   const f=await fixture();let transactions=0;
   f.state.journal={planSha256:f.receipt.planSha256,stage:"purchase-intent"};
   const wrapped=proxy(async work=>{const current=++transactions,result=await db.run(work);if(current===2)throw Error("COMMIT_REPLY_LOST");return result;});
   await expect(runPurchaseMaintenance(wrapped,f.plan,f.host)).rejects.toThrow("COMMIT_REPLY_LOST");
   expect(f.state.journal?.stage).toBe("purchase-intent");expect(f.state.held).toBe(false);
   expect((await inspectDesignerPurchaseSchema(db)).ready).toBe(true);
   expect((await readPurchaseMaintenanceOutcome(db,f.plan.databaseIdentity)).state).toBe("target");
   // Read-only wrapper proves retries do not issue DDL, including repeat-complete.
   let ddlAttempts=0;
   const readonly=proxy(work=>db.run(async tx=>{await tx.query("set transaction read only");return work({query:(sql,values)=>{
     if(/^\s*(create|alter|insert|update|delete|drop)\b/iu.test(sql)){ddlAttempts++;throw Error("RECOVERY_DDL_FORBIDDEN");}return tx.query(sql,values);
   }});}));
   f.receipt.previousWorkerReaped=false;
   await expect(runPurchaseMaintenance(readonly,f.plan,f.host)).rejects.toThrow("EVIDENCE_REQUIRED");
   f.receipt.previousWorkerReaped=true;f.state.rejectComplete=true;
   await expect(runPurchaseMaintenance(readonly,f.plan,f.host)).rejects.toThrow("COMPLETE_DURABILITY_FAILED");
   expect(f.state.journal?.stage).toBe("purchase-intent");f.state.rejectComplete=false;
   expect(await runPurchaseMaintenance(readonly,f.plan,f.host)).toEqual({status:"purchase-complete",recovered:true,admissionOpened:false,releaseReady:false,businessFlowsTested:false});
   expect(f.state.journal?.stage).toBe("purchase-complete");
   expect((await runPurchaseMaintenance(readonly,f.plan,f.host)).recovered).toBe(true);expect(ddlAttempts).toBe(0);
   const foreign=await fixture();await expect(runPurchaseMaintenance(readonly,foreign.plan,foreign.host)).rejects.toThrow("UNOWNED_TARGET");
   expect(foreign.state.journal).toBeNull();
 });
 it("does not complete a recovery if its final target readback is unavailable",async()=>{
   const f=await fixture();f.state.journal={planSha256:f.receipt.planSha256,stage:"purchase-intent"};let calls=0;
   const wrapped=proxy(work=>{if(++calls===2)throw Error("READBACK_UNAVAILABLE");return db.run(work);});
   await expect(runPurchaseMaintenance(wrapped,f.plan,f.host)).rejects.toThrow("READBACK_UNAVAILABLE");
   expect(f.state.journal.stage).toBe("purchase-intent");expect(f.state.held).toBe(false);
 });
 it("rejects structure drift even with a completed journal",async()=>{
   const f=await fixture();f.state.journal={planSha256:f.receipt.planSha256,stage:"purchase-complete"};
   await db.query("alter table designer_cart.items disable row level security");
   try{await expect(runPurchaseMaintenance(db,f.plan,f.host)).rejects.toThrow();expect(f.state.journal.stage).toBe("purchase-complete");}
   finally{await db.query("alter table designer_cart.items enable row level security");}
 });

});
