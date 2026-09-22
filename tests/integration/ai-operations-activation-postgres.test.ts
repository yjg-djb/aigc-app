// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { tryOnAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { activateAiOperationsCandidate, pauseAiOperationsActivation, type AiActivationPlan } from "../../server/candidates/ai-operations-activation.ts";
import { safetyHash, type SafetyReviewProvider } from "../../server/context/agent-safety-review.ts";
import { createActivationReviewBridge, readActivationReviewReservation } from '../../server/candidates/ai-operations-review-bridge.ts';

const url=process.env.AI_OPERATIONS_TEST_DATABASE_URL;
if(url!==undefined && url!=="postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app")throw Error("ISOLATED_AI_OPERATIONS_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("host-only activation with real PostgreSQL and explicitly synthetic review provider",()=>{
  let admin:Database,db:Database,name:string,plan:AiActivationPlan,posts:number;
  const bytes=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0,0,0,0,0]);
  const scope="c".repeat(64),policy="a".repeat(64),signal=()=>AbortSignal.timeout(15000);
  const closedHost=async()=>{}; // Host target/lock/backup verification is a separate Linux acceptance boundary.
  const provider=(decision:"allow"|"block"="allow"):SafetyReviewProvider=>({scopeHash:scope,policyVersion:"synthetic-policy",
    async review(){posts++;return {decision,sha256:safetyHash(bytes),reviewId:"synthetic-review",policyVersion:"synthetic-policy"};}});
  beforeEach(async()=>{
    posts=0;name=`ai_ops_activation_${randomUUID().replaceAll("-","")}`;
    admin=createPostgresDatabase({connectionString:url!});await admin.query(`create database ${name}`);
    const connection=new URL(url!);connection.pathname=`/${name}`;db=createPostgresDatabase({connectionString:connection.toString()});
    await applyPostgresMigrations(db,tryOnAppRuntimeMigrations);
    await db.query(await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql","utf8"));
    await db.query(await readFile("ido-ai-engine/backend/migrations/0005_model_invocation_allowances.sql","utf8"));
    await applyPostgresMigrations(db,designerOrderIntentsMigrations);
    await db.query("insert into ai_designer_allowances(id,maximum_calls,expires_at,daily_user_limit,used_calls) values('old-dialogue',30,'2020-01-01',30,7)");
    await db.query("insert into agent_model_allowances(id,policy_sha256,image_limit,vision_limit,image_used,vision_used,expires_at) values('old-model',$1,30,30,8,7,'2020-01-01')",[policy]);
    await db.query("insert into ai_agent_safety_budgets(scope_hash,max_calls) values($1,18)",[scope]);
    plan={maintenanceId:randomUUID(),authorizationRef:"synthetic-test-only",deadline:new Date(Date.now()+600000).toISOString(),
      dialogueScope:"old-dialogue",dialogueProvider:"synthetic",dialogueModel:"test-model",modelScope:"old-model",modelPolicy:policy,
      reviewScope:scope,probeId:randomUUID(),probeSha256:safetyHash(bytes),probeBytes:bytes.length,
      limits:{dialogue_limit:10000,image_limit:1000,vision_limit:5000,review_limit:5000,alert_percent:80}};
  },30000);
  afterEach(async()=>{await db?.close();if(admin){await admin.query(`drop database if exists ${name}`);await admin.close();}});
  const state=async()=> (await db.query("select enabled,dialogue_limit,image_limit,vision_limit,review_limit,version from ai_operations.settings")).rows[0];
  it("enables only one review before acceptance, then commits configured limits without rewriting trial records; replay does not call provider",async()=>{
    const oldDialogue=(await db.query("select * from ai_designer_allowances")).rows,oldModel=(await db.query("select * from agent_model_allowances")).rows;
    const actual=provider(),checking:SafetyReviewProvider={...actual,async review(...args){
      expect(await state()).toEqual({enabled:true,dialogue_limit:0,image_limit:0,vision_limit:0,review_limit:1,version:2});
      await expect(db.query("select ai_operations.reserve('image','old-model',$1,'unexpected',$1)",[policy])).rejects.toThrow("AI_OPERATIONS_MONTHLY_LIMIT");
      return actual.review(...args);
    }};
    expect(await activateAiOperationsCandidate(db,plan,checking,bytes,closedHost,signal())).toMatchObject({status:"activated"});
    expect(await activateAiOperationsCandidate(db,plan,checking,bytes,closedHost,signal())).toMatchObject({status:"activated"});
    expect(posts).toBe(1);expect(await state()).toEqual({enabled:true,dialogue_limit:10000,image_limit:1000,vision_limit:5000,review_limit:5000,version:3});
    expect((await db.query("select * from ai_designer_allowances")).rows).toEqual(oldDialogue);
    expect((await db.query("select * from agent_model_allowances")).rows).toEqual(oldModel);
    expect((await db.query("select capability from ai_operations.calls")).rows).toEqual([{capability:"review"}]);
    expect((await db.query("select actor_id,action from platform_admin_audit_events where permission='maintenance.ai.activate' order by created_at,id")).rows)
      .toEqual([{actor_id:null,action:"ai.operations.activation-prepared"},{actor_id:null,action:"ai.operations.activated"}]);
    await expect(activateAiOperationsCandidate(db,{...plan,limits:{...plan.limits,image_limit:2000}},checking,bytes,closedHost,signal())).rejects.toThrow("AI_ACTIVATION_INTENT_CONFLICT");
    expect((await state())?.image_limit).toBe(1000);
  });
  it("pauses an uncertain paid result and refuses a second provider call or a fresh intent over its ledger",async()=>{
    const uncertain={...provider(),async review(){posts++;throw Error("synthetic lost provider reply");}};
    await expect(activateAiOperationsCandidate(db,plan,uncertain,bytes,closedHost,signal())).rejects.toMatchObject({code:"AI_SAFETY_RESPONSE_UNKNOWN"});
    expect((await state())?.enabled).toBe(false);
    await expect(activateAiOperationsCandidate(db,plan,provider(),bytes,closedHost,signal())).rejects.toThrow("AI_ACTIVATION_ALREADY_PAUSED");
    await expect(activateAiOperationsCandidate(db,{...plan,maintenanceId:randomUUID()},provider(),bytes,closedHost,signal())).rejects.toThrow("AI_ACTIVATION_PRISTINE_SETTINGS_REQUIRED");
    await pauseAiOperationsActivation(db,plan);expect(posts).toBe(1);
    expect((await db.query("select state from ai_agent_safety_reviews")).rows).toEqual([{state:"uncertain"}]);
    expect((await db.query("select count(*)::int n from ai_operations.calls")).rows[0]?.n).toBe(1);
  });
  it("closes if host authority is lost after accepted review",async()=>{
    let checks=0;
    await expect(activateAiOperationsCandidate(db,plan,provider(),bytes,async()=>{if(++checks===3)throw Error("synthetic host lease lost");},signal())).rejects.toThrow("synthetic host lease lost");
    expect((await state())?.enabled).toBe(false);expect(posts).toBe(1);
    expect((await db.query("select count(*)::int n from platform_admin_audit_events where action='ai.operations.activated'")).rows[0]?.n).toBe(0);
  });
  it("rejects changed model authority and an expired maintenance window without a paid call",async()=>{
    await db.query("update agent_model_allowances set revoked=true");
    await expect(activateAiOperationsCandidate(db,plan,provider(),bytes,closedHost,signal())).rejects.toThrow("AI_ACTIVATION_MODEL_SCOPE_CHANGED");
    expect((await db.query("select to_regnamespace('ai_operations') is null absent")).rows[0]?.absent).toBe(true);
    await expect(activateAiOperationsCandidate(db,{...plan,deadline:"2020-01-01T00:00:00Z"},provider(),bytes,closedHost,signal())).rejects.toThrow("AI_ACTIVATION_WINDOW_CLOSED");
    expect(posts).toBe(0);expect((await db.query("select to_regnamespace('ai_operations') is null absent")).rows[0]?.absent).toBe(true);
  });
  it("does not reopen a rejected image on retry",async()=>{
    await expect(activateAiOperationsCandidate(db,plan,provider("block"),bytes,closedHost,signal())).rejects.toThrow("AI_ACTIVATION_REVIEW_NOT_ACCEPTED");
    expect((await state())?.enabled).toBe(false);
    await expect(activateAiOperationsCandidate(db,plan,provider(),bytes,closedHost,signal())).rejects.toThrow("AI_ACTIVATION_ALREADY_PAUSED");
    expect(posts).toBe(1);
  });
  it('crosses the review bridge only after a committed matching reservation, then records the actual reply',async()=>{
    const bridge=createActivationReviewBridge(db,plan,'synthetic-policy',async request=>{
      // Independent supervisor readback sees committed rows, not a client claim.
      expect(await readActivationReviewReservation(db,plan,'synthetic-policy')).toEqual(request);
      expect(request.sha256).toBe(safetyHash(bytes));
      expect(request.activationFingerprint).toMatch(/^[a-f0-9]{64}$/u);
      return {...await provider().review(request.dataId,bytes,signal()),dataId:request.dataId,scopeHash:scope,moderationPosts:1};
    });
    await activateAiOperationsCandidate(db,plan,bridge,bytes,closedHost,signal());
    expect(posts).toBe(1);
    expect((await state())?.enabled).toBe(true);
    expect((await db.query("select state,decision,review_id from ai_agent_safety_reviews")).rows)
      .toEqual([{state:'completed',decision:'allow',review_id:'synthetic-review'}]);
    await expect(readActivationReviewReservation(db,plan,'synthetic-policy')).rejects.toThrow('AI_ACTIVATION_REVIEW_BRIDGE_REFUSED');
  });
  it('rejects a mismatched pipe reply and pauses without fabricating acceptance',async()=>{
    const bridge=createActivationReviewBridge(db,plan,'synthetic-policy',async request=>{
      posts++;return {dataId:request.dataId,scopeHash:scope,moderationPosts:1,decision:'allow',sha256:'f'.repeat(64),
        policyVersion:'synthetic-policy',reviewId:'synthetic-review'};
    });
    await expect(activateAiOperationsCandidate(db,plan,bridge,bytes,closedHost,signal())).rejects.toMatchObject({code:'AI_SAFETY_RESPONSE_UNKNOWN'});
    expect((await state())?.enabled).toBe(false);expect(posts).toBe(1);
    expect((await db.query('select state,review_id from ai_agent_safety_reviews')).rows).toEqual([{state:'uncertain',review_id:null}]);
  });
});
