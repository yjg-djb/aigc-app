import { createHash } from "node:crypto";
import { aiGenerationError } from "./ai-generation.ts";
import { requireCreativeAgentId } from "./creative-agent-task.ts";

const lists:Readonly<Record<string,number>>={locked_requirements:40,silhouette_locks:20,construction_locks:30,palette:20,materials:20,design_elements:30,placements:20,protected_zones:30,required_views:12,allowed_presentation_changes:20,forbidden_presentation_changes:30};
function invalid(code="AI_DISPLAY_COMMAND_INVALID"):Error{return aiGenerationError("展示设计需要重新确认",409,code);}
function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))throw invalid();return value as Record<string,unknown>;}
function text(value:unknown,max:number):string{if(typeof value!=="string"||!value.trim()||Array.from(value).length>max)throw invalid();return value;}
function https(value:unknown):string{
  const raw=text(value,8_192);let url:URL;try{url=new URL(raw);}catch{throw invalid();}
  if(url.protocol!=="https:"||url.username||url.password||url.hash)throw invalid();return raw;
}

// Input is the complete, already-normalized Python model_dump, not user intent.
// Its keys are ASCII and its values are strings/string arrays, so sorted JSON
// matches Python ensure_ascii=False, sort_keys=True, separators=(',', ':').
export function displayIdentityDigest(serialized:string):string {
  if(typeof serialized!=="string"||Buffer.byteLength(serialized)>128*1024)throw invalid();
  let value:Record<string,unknown>;try{value=object(JSON.parse(serialized));}catch{throw invalid();}
  const fields=["fingerprint_version","specialist_skill_id","product_form",...Object.keys(lists)].sort();
  if(Object.keys(value).length!==fields.length||fields.some(key=>!Object.hasOwn(value,key)))throw invalid();
  if(value.fingerprint_version!=="1.0")throw invalid("AI_DISPLAY_FINGERPRINT_VERSION_UNSUPPORTED");
  text(value.specialist_skill_id,180);text(value.product_form,120);
  for(const [key,max] of Object.entries(lists)){
    const values=value[key];if(!Array.isArray(values)||values.length>max)throw invalid();
    for(const item of values){if(typeof item!=="string"||Array.from(item).length>5_000)throw invalid();}
  }
  // Reject lone surrogates: Python UTF-8 encoding rejects these as well.
  const canonical=`{${fields.map(key=>`${JSON.stringify(key)}:${JSON.stringify(value[key])}`).join(",")}}`;
  for(const field of fields){
    const values=Array.isArray(value[field])?value[field]:[value[field]];
    for(const item of values as string[])if(/[\uD800-\uDFFF]/u.test(item))throw invalid();
  }
  return createHash("sha256").update(canonical).digest("hex");
}

export interface DisplayAgentSelection {
  readonly confirmationId:string;
  readonly sourceTaskId:string;
  readonly sourceTaskVersion:number;
  readonly identityFingerprintSha256:string;
  readonly outputs:readonly ("model_display"|"scene"|"poster")[];
  readonly scene:string;
  readonly headline?:string;
}

/** Compare immutable confirmation data while allowing its delivery URL to rotate.
 * No other metadata is dropped, including asset ID/hash, review flags or dates. */
export function displayConfirmationSnapshot(serialized:string):string {
  if(typeof serialized!=="string"||Buffer.byteLength(serialized)>512*1024)throw invalid();
  let record:Record<string,unknown>;try{record=object(JSON.parse(serialized));}catch{throw invalid();}
  const asset={...object(record.design_asset)};delete asset.url;delete asset.expires_at;
  return JSON.stringify({...record,design_asset:asset});
}

/** Internal preparation only. confirmedRecordJson must come from the server's
 * authorized confirmation repository, never from an HTTP request body.
 * Asset references must be resolved by an owned media service immediately before
 * dispatch. This encoder neither authorizes URLs nor sends an upstream request. */
export function captureDisplayAgentCommand(options:{
  readonly userId:string;readonly projectId:string;readonly selection:DisplayAgentSelection;
  readonly confirmedRecordJson:string;readonly modelReferenceUrl?:string;readonly now?:number;
  readonly vehicleReference?:Readonly<{url:string;sha256:string;mimeType:"image/png"|"image/jpeg"|"image/webp"}>;
}):Readonly<{body:string;confirmationId:string;sourceTaskId:string;sourceTaskVersion:number;identityFingerprintSha256:string;designReferenceExpiresAt:string}> {
  const userId=requireCreativeAgentId(options.userId,"用户"),projectId=requireCreativeAgentId(options.projectId,"项目");
  if(typeof options.confirmedRecordJson!=="string"||Buffer.byteLength(options.confirmedRecordJson)>512*1024)throw invalid();
  let record:Record<string,unknown>;try{record=object(JSON.parse(options.confirmedRecordJson));}catch{throw invalid();}
  const handle=object(record.handle),selection=options.selection;
  const confirmationId=requireCreativeAgentId(selection.confirmationId,"设计确认"),sourceTaskId=requireCreativeAgentId(selection.sourceTaskId,"来源任务");
  if(!Number.isSafeInteger(selection.sourceTaskVersion)||selection.sourceTaskVersion<1
    ||handle.confirmation_id!==confirmationId||handle.source_task_id!==sourceTaskId||handle.source_task_version!==selection.sourceTaskVersion)throw invalid("AI_DISPLAY_DESIGN_VERSION_CONFLICT");
  const digest=displayIdentityDigest(JSON.stringify(record.identity_fingerprint));
  const brief=object(record.design_brief);
  if(digest!==handle.identity_fingerprint_sha256||digest!==selection.identityFingerprintSha256
    ||displayIdentityDigest(JSON.stringify(brief.identity_fingerprint))!==digest)throw invalid("AI_DISPLAY_IDENTITY_MISMATCH");
  if(record.visual_review_passed!==true||record.quality_gate_passed!==true)throw invalid("AI_DISPLAY_DESIGN_REVIEW_REQUIRED");
  text(brief.title,160);text(brief.user_request,5_000);
  const asset=object(record.design_asset),now=options.now??Date.now();
  requireCreativeAgentId(asset.asset_id,"设计资产");
  const confirmedAt=typeof record.confirmed_at==="string"?Date.parse(record.confirmed_at):NaN;
  const expiry=typeof asset.expires_at==="string"?Date.parse(asset.expires_at):NaN;
  if(!Number.isFinite(now)||!Number.isFinite(confirmedAt)||confirmedAt>now||!Number.isFinite(expiry)||expiry<=now)throw invalid("AI_DISPLAY_DESIGN_EXPIRED");
  if(!["image/png","image/jpeg","image/webp"].includes(String(asset.mime_type)))throw invalid();
  const outputs=selection.outputs;
  if(!Array.isArray(outputs)||outputs.length<1||outputs.length>3||new Set(outputs).size!==outputs.length
    ||outputs.some(item=>!["model_display","scene","poster"].includes(item)))throw invalid();
  const model=options.modelReferenceUrl===undefined?undefined:https(options.modelReferenceUrl);
  if(outputs.includes("model_display")&&!model)throw invalid("AI_DISPLAY_MODEL_REQUIRED");
  if(!outputs.includes("model_display")&&model)throw invalid();
  const vehicle=options.vehicleReference;
  if(vehicle && (!/^[a-f0-9]{64}$/u.test(vehicle.sha256)
    ||!["image/png","image/jpeg","image/webp"].includes(vehicle.mimeType)
    ||model!==undefined||outputs.length!==1||outputs[0]!=="scene"
    ||!["category.vehicle_wrap.body_wrap","category.vehicle_wrap.window_film"].includes(String(object(record.identity_fingerprint).specialist_skill_id))))throw invalid();
  const body=JSON.stringify({user_id:userId,project_id:projectId,
    design_asset:{url:https(asset.url),mime_type:asset.mime_type},design_brief:brief,
    ...(vehicle===undefined?{}:{vehicle_transfer:{contract_version:"vehicle_transfer_v1",asset:{url:https(vehicle.url),mime_type:vehicle.mimeType},content_sha256:vehicle.sha256}}),
    options:{auto_select_outputs:false,generate_model_display:outputs.includes("model_display"),generate_scene:outputs.includes("scene"),generate_poster:outputs.includes("poster"),
      scene_description:text(selection.scene,1_000),...(selection.headline===undefined?{}:{headline:text(selection.headline,160)}),
      ...(model===undefined?{}:{model_reference_url:model})}});
  if(Buffer.byteLength(body)>512*1024)throw invalid();
  return Object.freeze({body,confirmationId,sourceTaskId,sourceTaskVersion:selection.sourceTaskVersion,identityFingerprintSha256:digest,designReferenceExpiresAt:new Date(expiry).toISOString()});
}
