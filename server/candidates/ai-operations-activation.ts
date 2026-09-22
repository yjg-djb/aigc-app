import type { Database, QueryExecutor } from "../core/database.ts";
import { captureAiOperationsUpdate } from "../context/ai-operations.ts";
import { designerFingerprint } from "../context/designer-session.ts";
import { safetyHash, type SafetyReviewProvider } from "../context/agent-safety-review.ts";
import { privateResultId } from "../context/ai-private-result.ts";
import { createAgentSafetyReviewService } from "../orchestration/agent-safety-review-service.ts";
import { createPostgresSafetyReviewJournal } from "../storage/postgres/agent-safety-review-repository.ts";
import { verifyAiOperationsSchema } from "../storage/postgres/ai-operations-schema.ts";
import { installAiOperationsCandidate } from "./ai-operations-maintenance.ts";

export interface AiActivationPlan {
  maintenanceId: string; authorizationRef: string; deadline: string;
  dialogueScope: string; dialogueProvider: string; dialogueModel: string;
  modelScope: string; modelPolicy: string; reviewScope: string; probeId: string;
  probeSha256: string; probeBytes: number;
  limits: { dialogue_limit: number; image_limit: number; vision_limit: number; review_limit: number; alert_percent: number };
}
function requireValue(value: unknown, code: string): asserts value { if (!value) throw Error(code); }
function capture(input: AiActivationPlan) {
  // Detach the plan before any asynchronous host/database operation.
  const plan: AiActivationPlan = JSON.parse(JSON.stringify(input));
  privateResultId(plan.maintenanceId); privateResultId(plan.probeId);
  for (const key of ["authorizationRef","dialogueScope","dialogueProvider","dialogueModel","modelScope"] as const)
    requireValue(typeof plan[key] === "string" && /^[\w.:/-]{1,200}$/u.test(plan[key]), "AI_ACTIVATION_PLAN_INVALID");
  for (const key of ["modelPolicy","reviewScope","probeSha256"] as const)
    requireValue(typeof plan[key] === "string" && /^[a-f0-9]{64}$/u.test(plan[key]), "AI_ACTIVATION_PLAN_INVALID");
  requireValue(typeof plan.deadline === "string" && Number.isFinite(Date.parse(plan.deadline)), "AI_ACTIVATION_PLAN_INVALID");
  requireValue(Number.isSafeInteger(plan.probeBytes) && plan.probeBytes >= 16 && plan.probeBytes <= 7000000, "AI_ACTIVATION_PLAN_INVALID");
  captureAiOperationsUpdate({...plan.limits,enabled:true,expected_version:1,reason:"Maintenance activation",idempotency_key:plan.maintenanceId},plan.maintenanceId);
  requireValue(plan.limits.review_limit >= 1, "AI_ACTIVATION_REVIEW_BUDGET_REQUIRED");
  return plan;
}
const eventKey = (plan: AiActivationPlan, stage: string) => `ai-activation:${plan.maintenanceId}:${stage}`;
const acceptance = (plan: AiActivationPlan) => safetyHash(JSON.stringify({scopeHash:plan.reviewScope,probeId:plan.probeId}));
function bindings(plan: AiActivationPlan) {
  return [
    ["dialogue",plan.dialogueScope,designerFingerprint({provider:plan.dialogueProvider,model:plan.dialogueModel}),null],
    ["image",plan.modelScope,plan.modelPolicy,null], ["vision",plan.modelScope,plan.modelPolicy,null],
    ["review",plan.reviewScope,plan.reviewScope,acceptance(plan)],
  ];
}
async function transactionLock(tx: QueryExecutor) {
  await tx.query("set local lock_timeout='5s'"); await tx.query("set local statement_timeout='30s'");
  await tx.query("select pg_advisory_xact_lock(hashtextextended('ido-ai-operations-activation',0))");
  await verifyAiOperationsSchema(tx);
}
async function checkDeadline(tx: QueryExecutor, plan: AiActivationPlan, initial = false) {
  const row=(await tx.query("select $1::timestamptz > clock_timestamp() live,$1::timestamptz <= clock_timestamp()+interval '30 minutes' bounded",[plan.deadline])).rows[0];
  requireValue(row?.live && (!initial || row.bounded), "AI_ACTIVATION_WINDOW_CLOSED");
}
async function audit(tx: QueryExecutor, plan: AiActivationPlan, stage: string, before: unknown, after: unknown) {
  // A host maintenance operation is not a browser login by the platform owner.
  await tx.query(`insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
    values(null,'maintenance.ai.activate',$1,'ai_operations','global',$2,'Controlled AI service activation',$3::jsonb,$4::jsonb,$5::jsonb)`,
  [`ai.operations.${stage}`,eventKey(plan,stage),JSON.stringify(before),JSON.stringify(after),JSON.stringify({fingerprint:designerFingerprint(plan),plan,actorKind:"maintenance"})]);
}
async function prior(tx: QueryExecutor, plan: AiActivationPlan, stage: string) {
  const row=(await tx.query("select metadata,after_state from platform_admin_audit_events where source_event_key=$1",[eventKey(plan,stage)])).rows[0];
  if(row)requireValue((row.metadata as {fingerprint:string}).fingerprint===designerFingerprint(plan),"AI_ACTIVATION_INTENT_CONFLICT");
  return row;
}
async function settings(tx: QueryExecutor) {
  const row=(await tx.query("select * from ai_operations.settings where singleton=true for update")).rows[0];
  requireValue(row,"AI_ACTIVATION_SETTINGS_MISSING"); return row;
}
async function assertBound(tx: QueryExecutor, plan: AiActivationPlan) {
  const rows=(await tx.query("select capability,scope,policy_sha256,acceptance_data_id from ai_operations.bindings order by capability for share")).rows;
  const expected=bindings(plan).map(([capability,scope,policy_sha256,acceptance_data_id])=>({capability,scope,policy_sha256,acceptance_data_id})).sort((a,b)=>String(a.capability).localeCompare(String(b.capability)));
  requireValue(designerFingerprint(rows)===designerFingerprint(expected),"AI_ACTIVATION_BINDINGS_CHANGED");
}
async function prepare(database: Database, plan: AiActivationPlan) {
  return database.run(async tx=>{
    await checkDeadline(tx,plan,true);
    const scoped:Database={query:(sql,p)=>tx.query(sql,p),run:work=>work(tx),health:()=>database.health(),close:async()=>{throw Error("MAINTENANCE_CALLER_OWNS_DATABASE");}};
    await installAiOperationsCandidate(scoped);
    await transactionLock(tx);
    requireValue(!await prior(tx,plan,"activation-paused"),"AI_ACTIVATION_ALREADY_PAUSED");
    const before=await settings(tx),activated=await prior(tx,plan,"activated"),prepared=await prior(tx,plan,"activation-prepared");
    if(activated || prepared){
      await assertBound(tx,plan);
      const recorded=(activated ?? prepared)!.after_state as Record<string,unknown>;
      requireValue(before.version===recorded.version && before.enabled===recorded.enabled,"AI_ACTIVATION_SETTINGS_CHANGED");
      return activated ? "activated" : "prepared";
    }
    requireValue(before.enabled===false && before.version===1,"AI_ACTIVATION_PRISTINE_SETTINGS_REQUIRED");
    requireValue(!(await tx.query("select 1 from ai_operations.bindings union all select 1 from ai_operations.calls limit 1")).rows.length,"AI_ACTIVATION_PRISTINE_LEDGER_REQUIRED");
    requireValue((await tx.query("select 1 from ai_designer_allowances where id=$1 for share",[plan.dialogueScope])).rows.length===1,"AI_ACTIVATION_DIALOGUE_SCOPE_CHANGED");
    requireValue((await tx.query("select 1 from agent_model_allowances where id=$1 and policy_sha256=$2 and not revoked for share",[plan.modelScope,plan.modelPolicy])).rows.length===1,"AI_ACTIVATION_MODEL_SCOPE_CHANGED");
    requireValue((await tx.query("select 1 from ai_agent_safety_budgets where scope_hash=$1 for share",[plan.reviewScope])).rows.length===1,"AI_ACTIVATION_REVIEW_SCOPE_CHANGED");
    requireValue(!(await tx.query("select 1 from ai_agent_safety_reviews where data_id=$1",[acceptance(plan)])).rows.length,"AI_ACTIVATION_FRESH_PROBE_REQUIRED");
    for(const binding of bindings(plan))await tx.query("insert into ai_operations.bindings(capability,scope,policy_sha256,acceptance_data_id) values($1,$2,$3,$4)",binding);
    // While the business entry is closed, permit ONE activation review only.
    // No dialogue/image/vision capacity is made available before its real receipt.
    await tx.query("update ai_operations.settings set enabled=true,dialogue_limit=0,image_limit=0,vision_limit=0,review_limit=1,version=version+1,updated_at=clock_timestamp() where singleton=true");
    await audit(tx,plan,"activation-prepared",before,await settings(tx)); return "prepared";
  });
}

/** Host-only operation. The caller owns the verified target, exclusive maintenance
 * lock, closed business entry, stopped writers and verified encrypted dual backup.
 * This callback must recheck those real host conditions; no HTTP route calls this.
 * No service start, external upload or business opening is performed here. */
export async function activateAiOperationsCandidate(database: Database, input: AiActivationPlan, provider: SafetyReviewProvider,
  received: Uint8Array, assertHostClosed: () => Promise<void>, signal: AbortSignal) {
  const plan=capture(input),bytes=Buffer.from(received);
  requireValue(provider.scopeHash===plan.reviewScope && bytes.length===plan.probeBytes && safetyHash(bytes)===plan.probeSha256,"AI_ACTIVATION_INPUT_CHANGED");
  signal.throwIfAborted(); await assertHostClosed();
  let owned=false;
  try {
    const state=await prepare(database,plan); owned=true;
    const service=createAgentSafetyReviewService(createPostgresSafetyReviewJournal(database,true),provider,{maxCalls:1,acceptanceId:acceptance(plan)});
    if(state!=="activated"){
      await assertHostClosed(); signal.throwIfAborted();
      await database.run(tx=>checkDeadline(tx,plan));
      const remaining=Date.parse(plan.deadline)-Date.now(); requireValue(remaining>0,"AI_ACTIVATION_WINDOW_CLOSED");
      const bounded=AbortSignal.any([signal,AbortSignal.timeout(Math.min(90_000,remaining))]);
      const result=await service.probe(plan.probeId,bytes,"image/png",bounded);
      requireValue(result.decision==="allow" && result.dataId===acceptance(plan),"AI_ACTIVATION_REVIEW_NOT_ACCEPTED");
    }
    await service.preflight(signal); await assertHostClosed(); signal.throwIfAborted();
    await database.run(async tx=>{
      await transactionLock(tx); await checkDeadline(tx,plan); await assertBound(tx,plan);
      requireValue(!await prior(tx,plan,"activation-paused"),"AI_ACTIVATION_ALREADY_PAUSED");
      const before=await settings(tx),done=await prior(tx,plan,"activated"),prepared=await prior(tx,plan,"activation-prepared");
      const recorded=(done ?? prepared)?.after_state as Record<string,unknown> | undefined;
      requireValue(recorded && before.version===recorded.version && before.enabled===true,"AI_ACTIVATION_SETTINGS_CHANGED");
      if(done)return;
      const limits=plan.limits;
      await tx.query(`update ai_operations.settings set dialogue_limit=$1,image_limit=$2,vision_limit=$3,review_limit=$4,
        alert_percent=$5,version=version+1,updated_at=clock_timestamp() where singleton=true`,
      [limits.dialogue_limit,limits.image_limit,limits.vision_limit,limits.review_limit,limits.alert_percent]);
      await audit(tx,plan,"activated",before,await settings(tx));
    });
    return {status:"activated",acceptanceId:acceptance(plan),paidRetriesAllowed:false};
  } catch(error) {
    if(owned)await pauseAiOperationsActivation(database,plan);
    throw error;
  }
}

/** Cleanup can pause this intent after its deadline, but cannot re-enable it. */
export async function pauseAiOperationsActivation(database: Database,input: AiActivationPlan) {
  const plan=capture(input);
  await database.run(async tx=>{
    await transactionLock(tx);
    if(await prior(tx,plan,"activation-paused"))return;
    const prepared=await prior(tx,plan,"activation-prepared"); if(!prepared)return;
    await assertBound(tx,plan);
    const before=await settings(tx);
    const done=await prior(tx,plan,"activated"),recorded=(done ?? prepared).after_state as Record<string,unknown>;
    requireValue(before.version===recorded.version,"AI_ACTIVATION_SETTINGS_CHANGED");
    await tx.query("update ai_operations.settings set enabled=false,version=version+1,updated_at=clock_timestamp() where singleton=true");
    await audit(tx,plan,"activation-paused",before,await settings(tx));
  });
}
