import { createHash } from "node:crypto";
import { privateResultId,validatePrivateResult } from "../context/ai-private-result.ts";
import { validateDisplaySubmission } from "../context/display-agent-submission.ts";
import { displayResultError,type DisplayResultArtifactPort,type DisplayOutputKind } from "../context/display-agent-result.ts";
import { downloadReviewedImage } from "./reviewed-image-download.ts";

function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))throw displayResultError();return value as Record<string,unknown>;}
function url(value:unknown):URL {
 if(typeof value!=="string"||value.length>8192)throw displayResultError();
 let parsed:URL;try{parsed=new URL(value);}catch{throw displayResultError();}
 if(parsed.protocol!=="https:"||parsed.username||parsed.password||parsed.hash)throw displayResultError();return parsed;
}
/** Complete selected output sets only. Partial success requires explicit pricing/resolution. */
export function createDisplayAgentArtifactAdapter(options:{readonly allowedOrigins:readonly string[];readonly retentionMs:number;readonly fetcher?:typeof fetch}):DisplayResultArtifactPort {
 const retentionMs=options.retentionMs;
 if(!Number.isSafeInteger(retentionMs)||retentionMs<60000||retentionMs>86400000)throw displayResultError();
 const origins=new Set(options.allowedOrigins.map(value=>{const parsed=url(value);if(parsed.pathname!=="/"||parsed.search)throw displayResultError();return parsed.origin;}));
 return {async read(submission,snapshot,signal){
  signal.throwIfAborted();const intent=validateDisplaySubmission(submission,submission.userId);
  if(submission.state!=="bound"||snapshot.taskId!==submission.taskId||!Number.isSafeInteger(snapshot.taskVersion)||snapshot.taskVersion<3)throw displayResultError();
  const serialized=JSON.stringify(snapshot.result);if(typeof serialized!=="string"||Buffer.byteLength(serialized)>1048576)throw displayResultError();
  const result=object(JSON.parse(serialized)),assets=result.generated_assets,reviews=result.reviews;
  if(result.completion_state==="partial")throw displayResultError("AI_DISPLAY_PARTIAL_RESULT_REQUIRES_REVIEW",409);
  if(result.completion_state!=="complete"||!Array.isArray(assets)||assets.length!==intent.selection.outputs.length||!Array.isArray(reviews)||reviews.length!==assets.length
    ||!Array.isArray(result.failed_assets)||result.failed_assets.length!==0)throw displayResultError();
  const completedAt=Date.parse(snapshot.updatedAt);
  if(!Number.isFinite(completedAt)||completedAt>Date.now()||completedAt+retentionMs<=Date.now())throw displayResultError();
  const primaryAssetId=privateResultId(object(result.decision).primary_asset_id);
  const candidates=assets.map(value=>{
   const asset=object(value),assetId=privateResultId(asset.asset_id),parsed=url(asset.url);
   const matching=reviews.filter(review=>object(review).asset_id===assetId);if(matching.length!==1||!origins.has(parsed.origin))throw displayResultError();
   const review=object(matching[0]);
   if(!intent.selection.outputs.includes(asset.kind as DisplayOutputKind)||review.kind!==asset.kind||review.reviewed!==true||review.passed!==true
     ||review.core_design_preserved!==true||review.product_structure_valid!==true||review.presentation_intent_satisfied!==true
     ||review.content_sha256!==asset.content_sha256||review.reference_sha256!==createHash("sha256").update(String(asset.url)).digest("hex")
     ||!["score","aesthetic_coherence","scene_compliance_score","product_fidelity_score"].every(key=>typeof review[key]==="number"&&review[key]>=0.8&&review[key]<=1)
     ||!Array.isArray(review.missing_requirements)||review.missing_requirements.length||!Array.isArray(review.violations)||review.violations.length)throw displayResultError();
   return {assetId,kind:asset.kind as DisplayOutputKind,qualityReviewId:privateResultId(review.review_id),url:parsed.toString(),
    ...validatePrivateResult({userId:submission.userId,generationId:submission.generationId,sha256:String(asset.content_sha256),byteLength:Number(asset.byte_length),
     contentType:asset.mime_type as "image/png"|"image/jpeg"|"image/webp",expiresAt:new Date(completedAt+retentionMs).toISOString()})};
  });
  if(new Set(candidates.map(a=>a.assetId)).size!==candidates.length||new Set(candidates.map(a=>a.kind)).size!==candidates.length
    ||new Set(candidates.map(a=>a.sha256)).size!==candidates.length||!candidates.some(a=>a.assetId===primaryAssetId))throw displayResultError();
  const downloaded=[];
  for(const candidate of candidates){
   signal.throwIfAborted();const {url:address,...descriptor}=candidate;
   const bytes=await downloadReviewedImage(address,descriptor,signal,options.fetcher??fetch);
   downloaded.push(Object.freeze({...descriptor,bytes}));
  }
  return {primaryAssetId,taskVersion:snapshot.taskVersion,assets:Object.freeze(downloaded)};
 }};
}
