// @vitest-environment node
import { readFile } from "node:fs/promises";
import { statSync } from "node:fs";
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

import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
import { purchaseMaintenancePlanSha, runPurchaseMaintenance } from "../../ops/designer-orders/purchase-maintenance.ts";
import { readDesignerMaintenanceDatabaseIdentity } from "../../ops/designer-orders/maintenance-readback.ts";
import { createPurchaseMaintenanceChannel } from "../../ops/designer-orders/purchase-channel.ts";
import { readPurchaseMaintenancePassword } from "../../ops/designer-orders/purchase-input.ts";
const url=process.env.TEST_DATABASE_URL;
const suite=url?describe:describe.skip;
suite.sequential("purchase core with real Linux journal and PostgreSQL, synthetic host facts",()=>{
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
 it("commits all three overlays and persists completion over actual Python pipes",async()=>{
   const plan={executionId:"a".repeat(32),databaseIdentity:await readDesignerMaintenanceDatabaseIdentity(db),deliverySha256:"b".repeat(64),
     image:"sha256:"+"e".repeat(64),backupSha256:"d".repeat(64),configurationSha256:"f".repeat(64),restoreReceiptSha256:"d".repeat(64)};
   const root=resolve(".").replaceAll("\\","/");
   // Docker creates a missing bind-mount source as an empty directory and the channel then fails as PURCHASE_PRIVATE_INPUT_REFUSED.
   const fixture=`${root}/.tmp/business-release/expiry-runtime-20260921-v1/runtime/operations/deployment-common.py`;
   if(!(() => { try { return statSync(fixture).isFile(); } catch { return false; } })())throw Error("EXPIRY_RUNTIME_FIXTURE_REQUIRED: copy the verified expiry-runtime-20260921-v1 into .tmp/business-release/");
   const args=["run","--rm","-i","--network","none","--read-only","--user","0:0","--cap-drop","ALL","--security-opt","no-new-privileges","--tmpfs","/run:rw,mode=755",
     "--mount",`type=bind,source=${root}/ops/designer-orders,target=/work/ops/designer-orders,readonly`,
     "--mount",`type=bind,source=${root}/tests/ops,target=/work/tests/ops,readonly`,
     "--mount",`type=bind,source=${root}/.tmp/business-release/expiry-runtime-20260921-v1/runtime/operations/deployment-common.py,target=/fixture/deployment-common.py,readonly`,
     "--entrypoint","python3","sha256:738cd158bb519eaca684daf6745db44d7165995f579d38df403e36ef8f44fc84","-B","/work/tests/ops/purchase_channel_fixture.py","normal",JSON.stringify(plan)];
   const child=spawn("docker",args,{stdio:["pipe","pipe","pipe"]});const exited=once(child,"close");let diagnostic="";
   child.stderr.on("data",(chunk:Buffer)=>{diagnostic+=chunk.toString();});
   try{
     const sha=purchaseMaintenancePlanSha(plan),password=await readPurchaseMaintenancePassword(child.stdout,sha,30000);password.fill(0);
     const host=createPurchaseMaintenanceChannel(child.stdout,child.stdin,sha,30000);
     expect(await runPurchaseMaintenance(db,plan,host)).toEqual({status:"purchase-complete",recovered:false,admissionOpened:false,releaseReady:false,businessFlowsTested:false});
   }finally{child.stdin.destroy();await exited;}
   expect(child.exitCode).toBe(0);expect(diagnostic).toContain("ai-deployment-progress");
   expect(diagnostic).not.toContain("d".repeat(64));expect((await inspectDesignerPurchaseSchema(db)).ready).toBe(true);
 },45000);
});
