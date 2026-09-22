import type { Database } from '../core/database.ts';
import type { AiActivationPlan } from './ai-operations-activation.ts';
import { designerFingerprint } from '../context/designer-session.ts';
import { safetyHash, type SafetyDecision, type SafetyReviewProvider } from '../context/agent-safety-review.ts';

export interface ActivationReviewRequest {
  maintenanceId: string; activationFingerprint: string; dataId: string; scopeHash: string;
  inputSha256: string; sha256: string; policyVersion: string; dispatchToken: string;
}
export interface ActivationReviewReply extends SafetyDecision { dataId: string; scopeHash: string; moderationPosts: number }
const refuse=()=>Error('AI_ACTIVATION_REVIEW_BRIDGE_REFUSED');

/** Read after the domain journal has COMMITTED its reservation. This is also used
 * by the supervisor's independent readback before it releases provider credentials.
 * A reserved call or an old acceptance alone does not authorize dispatch. */
export async function readActivationReviewReservation(database: Database, input: AiActivationPlan, policyVersion: string): Promise<ActivationReviewRequest> {
  const plan:AiActivationPlan=JSON.parse(JSON.stringify(input));
  const activationFingerprint=designerFingerprint(plan);
  const dataId=safetyHash(JSON.stringify({scopeHash:plan.reviewScope,probeId:plan.probeId}));
  const inputSha256=safetyHash(JSON.stringify({probeId:plan.probeId,sha256:plan.probeSha256,byteLength:plan.probeBytes,contentType:'image/png'}));
  const rows=await database.query<{dispatch_token:string}>(`select r.dispatch_token from ai_agent_safety_reviews r
    join ai_operations.calls c on c.capability='review' and c.intent=r.data_id and c.fingerprint=r.input_sha256
      and c.scope=r.scope_hash and c.policy_sha256=r.scope_hash and c.settings_version=2
    join ai_operations.bindings b on b.capability=c.capability and b.scope=c.scope
      and b.policy_sha256=c.policy_sha256 and b.acceptance_data_id=r.data_id and c.reserved_at>=b.created_at
    join ai_operations.settings s on s.singleton=true and s.enabled and s.version=2
      and s.dialogue_limit=0 and s.image_limit=0 and s.vision_limit=0 and s.review_limit=1
    join platform_admin_audit_events a on a.source_event_key=$1 and a.permission='maintenance.ai.activate'
      and a.action='ai.operations.activation-prepared' and a.metadata->>'fingerprint'=$2
    where r.data_id=$3 and r.scope_hash=$4 and r.input_sha256=$5 and r.sha256=$6 and r.policy_version=$7
      and r.purpose='probe' and r.state='started' and r.decision is null and r.review_id is null
      and $8::timestamptz>clock_timestamp()
      and not exists(select 1 from platform_admin_audit_events where source_event_key in($9,$10))`,
  [`ai-activation:${plan.maintenanceId}:activation-prepared`,activationFingerprint,dataId,plan.reviewScope,inputSha256,
    plan.probeSha256,policyVersion,plan.deadline,`ai-activation:${plan.maintenanceId}:activation-paused`,`ai-activation:${plan.maintenanceId}:activated`]);
  const token=rows.rows[0]?.dispatch_token;
  if(rows.rows.length!==1 || !token || !/^[a-f0-9-]{36}$/u.test(token))throw refuse();
  return {maintenanceId:plan.maintenanceId,activationFingerprint,dataId,scopeHash:plan.reviewScope,inputSha256,
    sha256:plan.probeSha256,policyVersion,dispatchToken:token};
}

/** The DB worker remains in the network=none database namespace. Only this small
 * request crosses an inherited pipe; image bytes and DB credentials do not. */
export function createActivationReviewBridge(database: Database,input: AiActivationPlan,policyVersion: string,
  exchange:(request: ActivationReviewRequest, signal: AbortSignal)=>Promise<unknown>): SafetyReviewProvider {
  const plan:AiActivationPlan=JSON.parse(JSON.stringify(input));
  let used=false;
  return {scopeHash:plan.reviewScope,policyVersion,async review(dataId,bytes,signal){
    signal.throwIfAborted();
    if(used || dataId!==safetyHash(JSON.stringify({scopeHash:plan.reviewScope,probeId:plan.probeId}))
      || bytes.byteLength!==plan.probeBytes || safetyHash(bytes)!==plan.probeSha256)throw refuse();
    used=true;
    const request=await readActivationReviewReservation(database,plan,policyVersion);signal.throwIfAborted();
    const raw=await exchange(request,signal);signal.throwIfAborted();
    if(!raw || typeof raw!=='object' || Array.isArray(raw))throw refuse();
    const r=raw as Record<string,unknown>;
    if(Object.keys(r).sort().join(',')!=='dataId,decision,moderationPosts,policyVersion,reviewId,scopeHash,sha256'
      || r.dataId!==dataId || r.scopeHash!==plan.reviewScope || r.sha256!==plan.probeSha256
      || r.policyVersion!==policyVersion || r.moderationPosts!==1 || !['allow','review','block'].includes(String(r.decision))
      || typeof r.reviewId!=='string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(r.reviewId))throw refuse();
    if(designerFingerprint(await readActivationReviewReservation(database,plan,policyVersion))!==designerFingerprint(request))throw refuse();
    return {decision:r.decision as SafetyDecision['decision'],sha256:plan.probeSha256,policyVersion,reviewId:r.reviewId};
  }};
}
