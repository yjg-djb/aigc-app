import type { GenerationAttemptFence,GenerationJob } from "./ai-generation.ts";
import { privateResultError,privateResultId,validatePrivateResult,type PrivateResultDescriptor,type PrivateResultRecord } from "./ai-private-result.ts";
import { requireAgentScope } from "./creative-agent-submission.ts";
import { displayIntentOutputs,validateDisplaySubmission,type DisplaySubmission } from "./display-agent-submission.ts";
import { requirePrivateStorageIdentity } from "./ai-private-storage-identity.ts";
import { validateWearableSubmission } from "./wearable-submission.ts";
import { validateVehicleProductSubmission } from "./vehicle-product-submission.ts";

export type DisplayOutputKind="model_display"|"scene"|"poster";
export type DisplayResultReviewReason="AI_DISPLAY_PARTIAL_RESULT_REQUIRES_REVIEW"|"AI_DISPLAY_CONTENT_REVIEW_REQUIRED";
export interface DisplayResultSnapshot {readonly taskId:string;readonly taskVersion:number;readonly updatedAt:string;readonly result:unknown}
export interface DisplayAgentResultPort {
 readonly submissionScope:string|null;
 completedResult(submission:DisplaySubmission,signal:AbortSignal):Promise<DisplayResultSnapshot>;
}
export interface DisplayReviewedAsset extends PrivateResultDescriptor {
 readonly assetId:string;readonly kind:DisplayOutputKind;readonly qualityReviewId:string;
 readonly safetyReviewId:string;readonly safetyPolicy:string;
}
export interface DisplayResultManifest {
 readonly userId:string;readonly generationId:string;readonly projectId:string;readonly taskId:string;readonly taskVersion:number;
 readonly scopeHash:string;readonly requestFingerprint:string;readonly primaryAssetId:string;
 readonly assets:readonly DisplayReviewedAsset[];
}
export interface DisplayResultArtifact extends PrivateResultDescriptor {
 readonly assetId:string;readonly kind:DisplayOutputKind;readonly qualityReviewId:string;readonly bytes:Uint8Array;
}
export interface DisplayResultArtifacts {
 readonly primaryAssetId:string;readonly taskVersion:number;readonly assets:readonly DisplayResultArtifact[];
}
export interface DisplayResultArtifactPort {
 read(submission:DisplaySubmission,snapshot:DisplayResultSnapshot,signal:AbortSignal):Promise<DisplayResultArtifacts>;
}
export interface DisplayResultRepository {
 assertAttempt(fence:GenerationAttemptFence):Promise<void>;
 assertManifest(fence:GenerationAttemptFence):Promise<void>;
 markNeedsReview(fence:GenerationAttemptFence,reason:DisplayResultReviewReason):Promise<void>;
 findReview(userId:string,generationId:string):Promise<{readonly reason:DisplayResultReviewReason;readonly state:"needs_review"}|null>;
 prepare(fence:GenerationAttemptFence,manifest:DisplayResultManifest):Promise<DisplayResultManifest>;
 find(userId:string,generationId:string):Promise<DisplayResultManifest|null>;
 complete(fence:GenerationAttemptFence):Promise<GenerationJob>;
 acquire(userId:string,generationId:string,workerId:string,leaseSeconds:number):Promise<GenerationAttemptFence>;
 authorize(userId:string,generationId:string,assetId:string):Promise<PrivateResultRecord>;
}
export const displayResultError=(code="AI_DISPLAY_RESULT_INVALID",status=502):Error=>privateResultError(code,status);
function reference(value:unknown):string {
 if(typeof value!=="string"||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(value))throw displayResultError();return value;
}
export function captureDisplayManifest(input:DisplayResultManifest):DisplayResultManifest {
 const userId=privateResultId(input.userId),generationId=privateResultId(input.generationId);
 if(!Number.isSafeInteger(input.taskVersion)||input.taskVersion<3||!Array.isArray(input.assets)||input.assets.length<1||input.assets.length>3)throw displayResultError();
 const assets=input.assets.map(asset=>{
  const descriptor=validatePrivateResult(asset);requirePrivateStorageIdentity(descriptor.storageIdentity);
  if(descriptor.userId!==userId||descriptor.generationId!==generationId||!["model_display","scene","poster"].includes(asset.kind))throw displayResultError();
  return Object.freeze({...descriptor,assetId:privateResultId(asset.assetId),kind:asset.kind,qualityReviewId:privateResultId(asset.qualityReviewId),
   safetyReviewId:reference(asset.safetyReviewId),safetyPolicy:reference(asset.safetyPolicy)});
 }).sort((a,b)=>a.assetId.localeCompare(b.assetId));
 if(new Set(assets.map(a=>a.assetId)).size!==assets.length||new Set(assets.map(a=>a.kind)).size!==assets.length
  ||new Set(assets.map(a=>a.sha256)).size!==assets.length||new Set(assets.map(a=>a.expiresAt)).size!==1
  ||new Set(assets.map(a=>a.storageIdentity)).size!==1||!assets.some(a=>a.assetId===input.primaryAssetId))throw displayResultError();
 return Object.freeze({userId,generationId,projectId:privateResultId(input.projectId),taskId:privateResultId(input.taskId),taskVersion:input.taskVersion,
  scopeHash:requireAgentScope(input.scopeHash),requestFingerprint:requireAgentScope(input.requestFingerprint),primaryAssetId:privateResultId(input.primaryAssetId),assets:Object.freeze(assets)});
}
export function displaySubmissionOutputs(submission:DisplaySubmission):readonly DisplayOutputKind[]{
 const raw:unknown=JSON.parse(submission.intentJson);
 if(raw&&typeof raw==="object"&&"mode" in raw&&raw.mode==="wearable_v1"){
  validateWearableSubmission(submission,submission.userId);return ["model_display"];
 }
 if(raw&&typeof raw==="object"&&"mode" in raw&&raw.mode==="vehicle_product_v1"){
  validateVehicleProductSubmission(submission,submission.userId);return ["scene"];
 }
 return displayIntentOutputs(validateDisplaySubmission(submission,submission.userId));
}
export function assertDisplayResultBinding(manifest:DisplayResultManifest,submission:DisplaySubmission){
 const outputs=displaySubmissionOutputs(submission);
 if(submission.state!=="bound"||["userId","generationId","projectId","taskId","scopeHash","requestFingerprint"].some(key=>
  manifest[key as keyof DisplayResultManifest]!==submission[key as keyof DisplaySubmission])
  ||JSON.stringify(manifest.assets.map(a=>a.kind).sort())!==JSON.stringify([...outputs].sort()))throw displayResultError();
}
export function displayPrimary(manifest:DisplayResultManifest):DisplayReviewedAsset {
 const asset=manifest.assets.find(a=>a.assetId===manifest.primaryAssetId);if(!asset)throw displayResultError();return asset;
}
export const displayAssetPath=(generationId:string,assetId:string):string=>`/api/ai/display-results/${privateResultId(generationId)}/assets/${privateResultId(assetId)}/content`;
