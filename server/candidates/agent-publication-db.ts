import type {Database} from "../core/database.ts";
import type {GenerationAttemptFence} from "../context/ai-generation.ts";
import {captureAgentPrivateReceipt,type AgentPrivateReceipt} from "../context/creative-agent-private-result.ts";
import {captureDisplayManifest,type DisplayResultManifest} from "../context/display-agent-result.ts";
import type {PrivatePublication} from "../context/ai-private-publication.ts";
import {validatePrivateResult,privateResultError} from "../context/ai-private-result.ts";
import {outputReviewBinding} from "../context/agent-output-review.ts";
import {generationJobFromRow} from "../storage/postgres/ai-generation-repository.ts";
import {agentExecutionLease} from "./agent-execution-lease.ts";

export function publicationLease(fence:GenerationAttemptFence){
  const lease=agentExecutionLease(fence.userId,fence.generationId);
  if(lease[4]!==fence.workerId || lease[5]!==fence.attemptCount)throw privateResultError("AI_PRIVATE_PUBLICATION_CONFLICT",409);
  return lease;
}
export async function originalPublication(db:Database,fence:GenerationAttemptFence):Promise<PrivatePublication>{
  const rows=await db.query("select * from ido_agent_output.original($1,$2,$3,$4,$5,$6)",publicationLease(fence));
  const r=rows.rows[0];if(!r)throw privateResultError("AI_PRIVATE_PUBLICATION_CONFLICT",409);
  return {...validatePrivateResult({userId:fence.userId,generationId:fence.generationId,storageIdentity:String(r.storage_identity),sha256:String(r.sha256),
    byteLength:Number(r.byte_length),contentType:r.content_type as PrivatePublication["contentType"],expiresAt:new Date(r.expires_at as string).toISOString()}),
    attemptCount:Number(r.attempt_count),provider:String(r.provider),model:String(r.model)};
}
export async function registerCreativeReceipt(db:Database,fence:GenerationAttemptFence,receipt:AgentPrivateReceipt,storage?:string){
  const bindings=[JSON.stringify(outputReviewBinding(receipt))];
  const rows=await db.query("select ido_agent_output.prepare($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9) receipt",
    [...publicationLease(fence),JSON.stringify(receipt),JSON.stringify(bindings),storage]);
  return captureAgentPrivateReceipt(rows.rows[0]?.receipt);
}
export async function registerManifest(db:Database,fence:GenerationAttemptFence,manifest:DisplayResultManifest){
  const bindings=manifest.assets.map(asset=>JSON.stringify(outputReviewBinding({...asset,userId:fence.userId,generationId:fence.generationId,projectId:manifest.projectId,
    taskId:manifest.taskId,scopeHash:manifest.scopeHash,idempotencyKey:fence.generationId,requestFingerprint:manifest.requestFingerprint,artifactId:asset.assetId,providerRequestId:manifest.taskId})));
  const rows=await db.query<{manifest:DisplayResultManifest}>("select ido_agent_output.prepare($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9) manifest",
    [...publicationLease(fence),JSON.stringify(manifest),JSON.stringify(bindings),manifest.assets[0]!.storageIdentity]);
  if(!rows.rows[0])throw privateResultError();return captureDisplayManifest(rows.rows[0].manifest);
}
export async function finishPublication(db:Database,fence:GenerationAttemptFence){
  const result=await db.query("select * from ido_agent_output.finish($1,$2,$3,$4,$5,$6)",publicationLease(fence));
  if(!result.rows[0])throw privateResultError();return generationJobFromRow(result.rows[0]);
}
