import { createHash } from "node:crypto";
import { isUint8Array } from "node:util/types";
import type { GenerationAttemptFence } from "../context/ai-generation.ts";
import { privatePublicationFence } from "../context/ai-private-publication.ts";
import { privateResultKey,AI_PRIVATE_RESULT_MAX_BYTES,type PrivateResultStore } from "../context/ai-private-result.ts";
import { assertPrivateStorageIdentity,requirePrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import type { AgentPrivateReviewPort } from "../context/creative-agent-private-result.ts";
import { displayIntentOutputs, validateDisplaySubmission, type DisplaySubmissionRepository } from "../context/display-agent-submission.ts";
import { captureDisplayManifest,assertDisplayResultBinding,displayResultError,type DisplayAgentResultPort,type DisplayResultArtifactPort,type DisplayResultManifest,type DisplayResultRepository } from "../context/display-agent-result.ts";
import { partialDisplayFailure, rejectedAgentContent, type AgentFailureSink } from "../context/agent-app-failure.ts";
import type { OutputReviewSink } from "../context/agent-output-review.ts";
import { captureAgentPrivateBinding } from "../context/creative-agent-private-result.ts";

const sha=(bytes:Uint8Array):string=>createHash("sha256").update(bytes).digest("hex");
export function createDisplayAgentResultService(dependencies:{
 readonly submissions:Pick<DisplaySubmissionRepository,"find">;readonly agent:DisplayAgentResultPort;
 readonly artifacts:DisplayResultArtifactPort;readonly review:AgentPrivateReviewPort;
 readonly repository:DisplayResultRepository;readonly storage:PrivateResultStore;
 readonly onFailure?:AgentFailureSink;
 readonly onReviewUnavailable?:OutputReviewSink;
}){
 const {repository,storage}=dependencies,storageIdentity=requirePrivateStorageIdentity(storage.storageIdentity);
 async function bounded<T>(operation:(signal:AbortSignal)=>Promise<T>,external?:AbortSignal):Promise<T>{
  external?.throwIfAborted();const controller=new AbortController();let reject!:(error:unknown)=>void;
  const stopped=new Promise<never>((_resolve,no)=>{reject=no;});
  const stop=()=>{const error=displayResultError("AI_DISPLAY_RESULT_RECOVERY_REQUIRED",503);controller.abort(error);reject(error);};
  const timer=setTimeout(stop,60000);external?.addEventListener("abort",stop,{once:true});
  try{return await Promise.race([operation(controller.signal),stopped]);}finally{clearTimeout(timer);external?.removeEventListener("abort",stop);}
 }
 async function verifyObjects(manifest:DisplayResultManifest,fence:GenerationAttemptFence,signal:AbortSignal){
  if(manifest.userId!==fence.userId||manifest.generationId!==fence.generationId)throw displayResultError();
  for(const asset of manifest.assets){
   await repository.assertManifest(fence);signal.throwIfAborted();assertPrivateStorageIdentity(asset.storageIdentity,storageIdentity);
   assertPrivateStorageIdentity(storage.storageIdentity,storageIdentity);
   const bytes=await storage.read(privateResultKey(asset),{signal,maxBytes:AI_PRIVATE_RESULT_MAX_BYTES,storageIdentity});signal.throwIfAborted();
   if(!isUint8Array(bytes)||bytes.byteLength!==asset.byteLength||sha(bytes)!==asset.sha256)throw displayResultError("AI_DISPLAY_STORED_IMAGE_INVALID");
  }
 }
 return {
  async publish(value:GenerationAttemptFence,external?:AbortSignal){
   const fence=privatePublicationFence(value);
   let recordedFailure=false;
   external?.throwIfAborted();const pending=await repository.findReview(fence.userId,fence.generationId);external?.throwIfAborted();
   if(pending)throw displayResultError(pending.reason,409);
   await bounded(async signal=>{
    const stored=await repository.find(fence.userId,fence.generationId);signal.throwIfAborted();
    if(stored){await verifyObjects(captureDisplayManifest(stored),fence,signal);return;}
    await repository.assertAttempt(fence);signal.throwIfAborted();
    const submission=await dependencies.submissions.find(fence.userId,fence.generationId);signal.throwIfAborted();
    if(!submission||submission.userId!==fence.userId||submission.generationId!==fence.generationId||submission.scopeHash!==dependencies.agent.submissionScope)throw displayResultError();
    const snapshot=Object.freeze({...await dependencies.agent.completedResult(submission,signal)});signal.throwIfAborted();
    if(dependencies.onFailure){
     const failure=partialDisplayFailure(submission,snapshot);
     if(failure){await dependencies.onFailure(fence,failure);recordedFailure=true;throw displayResultError("AI_DISPLAY_PARTIAL_RESULT_REQUIRES_REVIEW",409);}
    }
    const received=await dependencies.artifacts.read(submission,snapshot,signal);signal.throwIfAborted();
    if(!Array.isArray(received.assets)||received.assets.length<1||received.assets.length>3||received.taskVersion!==snapshot.taskVersion)throw displayResultError();
    const result=Object.freeze({...received,assets:Object.freeze(received.assets.map(asset=>Object.freeze({...asset})))});
    const expected=displayIntentOutputs(validateDisplaySubmission(submission,submission.userId));
    if(result.assets.length!==expected.length||new Set(result.assets.map(asset=>asset.kind)).size!==expected.length
      ||result.assets.some(asset=>asset.userId!==fence.userId||asset.generationId!==fence.generationId||!expected.includes(asset.kind)))throw displayResultError();
    const reviewed=[],images=new Map<string,Uint8Array>();
    for(const asset of result.assets){
     if(!isUint8Array(asset.bytes)||asset.bytes.byteLength!==asset.byteLength||asset.byteLength>AI_PRIVATE_RESULT_MAX_BYTES)throw displayResultError();
     const bytes=Buffer.from(asset.bytes);if(sha(bytes)!==asset.sha256)throw displayResultError();
     await repository.assertAttempt(fence);signal.throwIfAborted();
     const metadata={assetId:asset.assetId,kind:asset.kind,qualityReviewId:asset.qualityReviewId,userId:asset.userId,generationId:asset.generationId,
      sha256:asset.sha256,byteLength:asset.byteLength,contentType:asset.contentType,expiresAt:asset.expiresAt};
     const reviewMetadata={...metadata,userId:fence.userId,generationId:fence.generationId,
      projectId:submission.projectId,taskId:submission.taskId!,scopeHash:submission.scopeHash,idempotencyKey:submission.idempotencyKey,
      requestFingerprint:submission.requestFingerprint,artifactId:asset.assetId,providerRequestId:snapshot.taskId};
     const checked=await dependencies.review.review(reviewMetadata,Buffer.from(bytes),signal);
     signal.throwIfAborted();
     if(checked.decision==="review"&&checked.sha256===asset.sha256&&dependencies.onReviewUnavailable){
      await dependencies.onReviewUnavailable(fence,reviewMetadata,checked,snapshot.taskVersion);recordedFailure=true;
     }
     if(dependencies.onFailure){
      const failure=rejectedAgentContent(captureAgentPrivateBinding(submission),snapshot.taskVersion,asset.assetId,asset.sha256,checked);
      if(failure){await dependencies.onFailure(fence,failure);recordedFailure=true;}
     }
     if(checked.decision!=="allow"||checked.sha256!==asset.sha256)throw displayResultError("AI_DISPLAY_CONTENT_REVIEW_REQUIRED",422);
     reviewed.push({...metadata,storageIdentity,safetyReviewId:checked.reviewId,safetyPolicy:checked.policyVersion});images.set(asset.assetId,bytes);
    }
    const manifest=captureDisplayManifest({userId:fence.userId,generationId:fence.generationId,projectId:submission.projectId,
     taskId:snapshot.taskId,taskVersion:result.taskVersion,scopeHash:submission.scopeHash,requestFingerprint:submission.requestFingerprint,primaryAssetId:result.primaryAssetId,assets:reviewed});
    assertDisplayResultBinding(manifest,submission);
    const prepared=await repository.prepare(fence,manifest);signal.throwIfAborted();
    if(JSON.stringify(captureDisplayManifest(prepared))!==JSON.stringify(manifest))throw displayResultError();
    // The whole immutable manifest commits before the first object write.
    for(const asset of manifest.assets){
     await repository.assertAttempt(fence);signal.throwIfAborted();
     assertPrivateStorageIdentity(storage.storageIdentity,storageIdentity);
     const receipt=await storage.write(asset,images.get(asset.assetId)!,{signal});signal.throwIfAborted();
     assertPrivateStorageIdentity(receipt.storageIdentity,storageIdentity);
     if(receipt.objectKey!==privateResultKey(asset)||privateResultKey(receipt)!==privateResultKey(asset)||receipt.byteLength!==asset.byteLength||receipt.expiresAt!==asset.expiresAt)throw displayResultError();
    }
    await verifyObjects(manifest,fence,signal);
   },external).catch(async (error:unknown)=>{
    if(!recordedFailure&&error&&typeof error==="object"&&"code" in error&&(error.code==="AI_DISPLAY_PARTIAL_RESULT_REQUIRES_REVIEW"||error.code==="AI_DISPLAY_CONTENT_REVIEW_REQUIRED")){
     try{await repository.markNeedsReview(fence,error.code);}catch(recording){throw new AggregateError([error,recording],"Display review recording failed",{cause:recording});}
    }
    throw error;
   });
   external?.throwIfAborted();
   // Await the atomic database acknowledgement; a client timeout cannot undo a settlement.
   return repository.complete(fence);
  },
  async resume(userId:string,generationId:string,workerId:string,leaseSeconds:number,external?:AbortSignal){
   const fence=await bounded(async signal=>{
    const claimed=privatePublicationFence(await repository.acquire(userId,generationId,workerId,leaseSeconds));signal.throwIfAborted();
    if(claimed.userId!==userId||claimed.generationId!==generationId||claimed.workerId!==workerId)throw displayResultError();
    const saved=await repository.find(userId,generationId);signal.throwIfAborted();if(!saved)throw displayResultError();
    await verifyObjects(captureDisplayManifest(saved),claimed,signal);return claimed;
   },external);
   external?.throwIfAborted();return repository.complete(fence);
  },
 };
}
