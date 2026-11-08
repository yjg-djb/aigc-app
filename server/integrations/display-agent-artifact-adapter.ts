import { createHash } from "node:crypto";
import { privateResultId,validatePrivateResult } from "../context/ai-private-result.ts";
import { displayIntentOutputs, validateDisplaySubmission } from "../context/display-agent-submission.ts";
import { displayResultError,type DisplayResultArtifactPort,type DisplayOutputKind } from "../context/display-agent-result.ts";
import { downloadReviewedImage } from "./reviewed-image-download.ts";
import { isTryOnIntent } from "../context/display-try-on.ts";
import { displayIdentityDigest } from "../context/display-agent-command.ts";
import { validateWearableSubmission } from "../context/wearable-submission.ts";
import { verifyWearableArtifact } from "./wearable-artifact-review.ts";
import { validateVehicleProductSubmission } from "../context/vehicle-product-submission.ts";
import { verifyVehicleProductArtifact } from "./vehicle-product-artifact-review.ts";

function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))throw displayResultError();return value as Record<string,unknown>;}
function url(value:unknown):URL {
 if(typeof value!=="string"||value.length>8192)throw displayResultError();
 let parsed:URL;try{parsed=new URL(value);}catch{throw displayResultError();}
 if(parsed.protocol!=="https:"||parsed.username||parsed.password||parsed.hash)throw displayResultError();return parsed;
}
function tryOnSnapshot(submissionBody:string,result:Record<string,unknown>):{version:"try_on_v1"|"try_on_v2";garments:readonly Record<string,unknown>[]} {
 const expected=object(object(JSON.parse(submissionBody)).try_on),actual=object(result.try_on);
 const version=expected.contract_version??"try_on_v1";
 if((version!=="try_on_v1"&&version!=="try_on_v2")||actual.contract_version!==version||!Array.isArray(actual.garments)||!Array.isArray(expected.garments)||actual.garments.length!==expected.garments.length)throw displayResultError();
 const expectedReferences=[object(expected.person),...expected.garments.map(object)],actualReferences=[object(actual.person),...actual.garments.map(object)];
 for(const [index,reference] of expectedReferences.entries()){
  const received=actualReferences[index]!,asset=object(reference.asset),receivedAsset=object(received.asset);
  if(received.content_sha256!==reference.content_sha256||receivedAsset.url!==asset.url||receivedAsset.mime_type!==asset.mime_type)throw displayResultError();
  if(index>0){
   if(received.item_id!==reference.item_id||received.slot!==reference.slot)throw displayResultError();
   if(reference.design_brief){
    if(displayIdentityDigest(JSON.stringify(object(received.design_brief).identity_fingerprint))!==displayIdentityDigest(JSON.stringify(object(reference.design_brief).identity_fingerprint)))throw displayResultError();
   }else if(received.design_brief!==undefined&&received.design_brief!==null)throw displayResultError();
  }
 }
 return {version,garments:expected.garments.map(object)};
}
function tryOnReview(value:unknown,snapshot:ReturnType<typeof tryOnSnapshot>):void {
 const review=object(value);
 const {version,garments}=snapshot;
 if(version==="try_on_v2"&&(review.head_fully_visible!==true||review.feet_fully_visible!==true))throw displayResultError();
 if(review.person_count!==1||review.same_person!==true||review.person_reference_sufficient!==true||typeof review.person_consistency_score!=="number"
  ||review.person_consistency_score<0.8||review.person_consistency_score>1||!Array.isArray(review.garments)||review.garments.length!==garments.length)throw displayResultError();
 const checked=review.garments.map(object);
 if(new Set(checked.map(item=>item.item_id)).size!==garments.length)throw displayResultError();
 for(const garment of garments){
  const item=checked.find(candidate=>candidate.item_id===garment.item_id);
  if(!item||item.slot!==garment.slot||item.present!==true||item.correct_slot!==true||item.sufficiently_visible!==true||item.design_preserved!==true
   ||typeof item.fidelity_score!=="number"||item.fidelity_score<0.8||item.fidelity_score>1)throw displayResultError();
  if(garment.slot==="outerwear_bottom"){
   if(version!=="try_on_v2"||!Array.isArray(item.components)||item.components.length!==2)throw displayResultError();
   const components=item.components.map(object);
   if(new Set(components.map(part=>part.slot)).size!==2)throw displayResultError();
   for(const part of components){
    if((part.slot!=="outerwear"&&part.slot!=="bottom")||part.present!==true||part.correct_slot!==true||part.sufficiently_visible!==true||part.design_preserved!==true
      ||typeof part.fidelity_score!=="number"||part.fidelity_score<0.8||part.fidelity_score>1)throw displayResultError();
   }
  }
 }
}
/** Complete selected output sets only. Partial success requires explicit pricing/resolution. */
export function createDisplayAgentArtifactAdapter(options:{readonly allowedOrigins:readonly string[];readonly retentionMs:number;readonly fetcher?:typeof fetch}):DisplayResultArtifactPort {
 const retentionMs=options.retentionMs;
 if(!Number.isSafeInteger(retentionMs)||retentionMs<60000||retentionMs>86400000)throw displayResultError();
 const origins=new Set(options.allowedOrigins.map(value=>{const parsed=url(value);if(parsed.pathname!=="/"||parsed.search)throw displayResultError();return parsed.origin;}));
 return {async read(submission,snapshot,signal){
  signal.throwIfAborted();const raw:unknown=JSON.parse(submission.intentJson);
  const wearable=raw&&typeof raw==="object"&&"mode" in raw&&raw.mode==="wearable_v1"?validateWearableSubmission(submission,submission.userId):null;
  const vehicleProduct=raw&&typeof raw==="object"&&"mode" in raw&&raw.mode==="vehicle_product_v1"?validateVehicleProductSubmission(submission,submission.userId):null;
  const intent=wearable||vehicleProduct?null:validateDisplaySubmission(submission,submission.userId),outputs=wearable?["model_display"]:vehicleProduct?["scene"]:displayIntentOutputs(intent!);
  if(submission.state!=="bound"||snapshot.taskId!==submission.taskId||!Number.isSafeInteger(snapshot.taskVersion)||snapshot.taskVersion<3)throw displayResultError();
  const serialized=JSON.stringify(snapshot.result);if(typeof serialized!=="string"||Buffer.byteLength(serialized)>1048576)throw displayResultError();
  const result=object(JSON.parse(serialized)),assets=result.generated_assets,reviews=result.reviews;
  const tryOnGarments=intent&&isTryOnIntent(intent)?tryOnSnapshot(submission.requestBody,result):null;
  if(result.completion_state==="partial")throw displayResultError("AI_DISPLAY_PARTIAL_RESULT_REQUIRES_REVIEW",409);
  if(result.completion_state!=="complete"||!Array.isArray(assets)||assets.length!==outputs.length||!Array.isArray(reviews)||reviews.length!==assets.length
    ||!Array.isArray(result.failed_assets)||result.failed_assets.length!==0)throw displayResultError();
  const completedAt=Date.parse(snapshot.updatedAt);
  if(!Number.isFinite(completedAt)||completedAt>Date.now()||completedAt+retentionMs<=Date.now())throw displayResultError();
  const primaryAssetId=privateResultId(object(result.decision).primary_asset_id);
  const candidates=assets.map(value=>{
   const asset=object(value),assetId=privateResultId(asset.asset_id),parsed=url(asset.url);
   const matching=reviews.filter(review=>object(review).asset_id===assetId);if(matching.length!==1||!origins.has(parsed.origin))throw displayResultError();
   const review=object(matching[0]);
   if(tryOnGarments)tryOnReview(review.try_on,tryOnGarments);
   if(wearable)verifyWearableArtifact(wearable,submission.requestBody,result,review);
   if(vehicleProduct)verifyVehicleProductArtifact(vehicleProduct,submission.requestBody,result,review);
   if(intent&&!isTryOnIntent(intent)&&intent.vehicle){
    const proof=object(review.vehicle_transfer);
    if(Object.keys(proof).sort().join(",")!=="film_design_preserved,film_placement_valid,same_vehicle,vehicle_reference_sufficient"
      ||Object.values(proof).some(value=>value!==true))throw displayResultError();
   }
   if(!outputs.includes(asset.kind as DisplayOutputKind)||review.kind!==asset.kind||review.reviewed!==true||review.passed!==true
     ||review.core_design_preserved!==true||review.product_structure_valid!==true||review.presentation_intent_satisfied!==true
     ||review.content_sha256!==asset.content_sha256||review.reference_sha256!==createHash("sha256").update(String(asset.url)).digest("hex")
     ||!["score","aesthetic_coherence"].every(key=>typeof review[key]==="number"&&Number.isFinite(review[key])&&review[key]>=0&&review[key]<=1)
     ||!["scene_compliance_score","product_fidelity_score"].every(key=>typeof review[key]==="number"&&Number.isFinite(review[key])&&review[key]>=0.8&&review[key]<=1)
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
