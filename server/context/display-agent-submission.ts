import { createHash } from "node:crypto";
import { aiGenerationError,type GenerationAttemptFence } from "./ai-generation.ts";
import { requireCreativeAgentId } from "./creative-agent-task.ts";
import { requireAgentScope,type AgentSubmissionState } from "./creative-agent-submission.ts";
import { displayIdentityDigest,type DisplayAgentSelection } from "./display-agent-command.ts";
import { captureTryOnIntent, isTryOnIntent, type TryOnIntent } from "./display-try-on.ts";

export interface ConfirmedDisplayAgentIntent {
  readonly projectId:string;
  readonly selection:DisplayAgentSelection;
  readonly modelId:string|null;
  readonly vehicle?: Readonly<{id:string;sha256:string;revision:string}>;
}
export type DisplayAgentIntent = ConfirmedDisplayAgentIntent | TryOnIntent;
export const displayIntentOutputs = (intent: DisplayAgentIntent): DisplayAgentSelection["outputs"] => isTryOnIntent(intent) ? ["model_display"] : intent.selection.outputs;
export interface DisplaySubmissionCommand {
  readonly scopeHash:string;readonly idempotencyKey:string;readonly intentJson:string;
  readonly requestBody:string;readonly requestFingerprint:string;readonly designReferenceExpiresAt:string;
}
export interface DisplaySubmission extends DisplaySubmissionCommand {
  readonly generationId:string;readonly userId:string;readonly projectId:string;
  readonly state:AgentSubmissionState;readonly dispatchToken:string|null;readonly taskId:string|null;
}
/** Internal progress only. Upstream URLs and results cannot become App deliverables through this port. */
export interface DisplayAgentTask {
  readonly taskId:string;readonly taskVersion:number;
  readonly status:"queued"|"processing"|"completed"|"failed";
}
export interface DisplaySubmissionRepository {
  prepare(fence:GenerationAttemptFence,command:DisplaySubmissionCommand):Promise<DisplaySubmission>;
  claim(fence:GenerationAttemptFence,scopeHash:string):Promise<{submission:DisplaySubmission;dispatchToken:string|null}>;
  find(userId:string,generationId:string):Promise<DisplaySubmission|null>;
  bind(userId:string,generationId:string,token:string,taskId:string):Promise<DisplaySubmission>;
  markUnknown(userId:string,generationId:string,token:string):Promise<DisplaySubmission>;
}
export interface DisplayAgentPort {
  readonly submissionScope:string|null;
  preflightSubmission():Promise<void>;
  preflightVehicleTransfer?():Promise<void>;
  createTask(submission:DisplaySubmission):Promise<DisplayAgentTask>;
  findSubmission(submission:DisplaySubmission,signal?:AbortSignal):Promise<DisplayAgentTask|null>;
}
export function displaySubmissionError(code="AI_DISPLAY_SUBMISSION_CONFLICT",status=409):Error {
  return aiGenerationError("展示任务提交状态需要核对",status,code);
}
export function captureDisplayIntent(value:ConfirmedDisplayAgentIntent):ConfirmedDisplayAgentIntent;
export function captureDisplayIntent(value:TryOnIntent):TryOnIntent;
export function captureDisplayIntent(value:DisplayAgentIntent):DisplayAgentIntent;
export function captureDisplayIntent(value:DisplayAgentIntent):DisplayAgentIntent {
  if(isTryOnIntent(value))return captureTryOnIntent(value);
  const selection=value.selection,outputs=selection.outputs;
  if(!Number.isSafeInteger(selection.sourceTaskVersion)||selection.sourceTaskVersion<1
    ||!/^[a-f0-9]{64}$/u.test(selection.identityFingerprintSha256)||!Array.isArray(outputs)||outputs.length<1||outputs.length>3
    ||new Set(outputs).size!==outputs.length||outputs.some(item=>!["model_display","scene","poster"].includes(item))
    ||typeof selection.scene!=="string"||!selection.scene.trim()||Array.from(selection.scene).length>1000
    ||(selection.headline!==undefined&&(typeof selection.headline!=="string"||!selection.headline.trim()||Array.from(selection.headline).length>160)))throw displaySubmissionError();
  const modelId=value.modelId===null?null:requireCreativeAgentId(value.modelId,"模特素材");
  if(outputs.includes("model_display")!==(modelId!==null))throw displaySubmissionError();
  const vehicle=value.vehicle;
  if(vehicle!==undefined && (!vehicle||typeof vehicle!=="object"||Array.isArray(vehicle)
    ||Object.keys(vehicle).sort().join(",")!=="id,revision,sha256"||typeof vehicle.sha256!=="string"
    ||!/^[a-f0-9]{64}$/u.test(vehicle.sha256)||typeof vehicle.revision!=="string"
    ||!/^[A-Za-z0-9._:-]{1,120}$/u.test(vehicle.revision)||modelId!==null
    ||outputs.length!==1||outputs[0]!=="scene"))throw displaySubmissionError();
  return Object.freeze({projectId:requireCreativeAgentId(value.projectId,"项目"),selection:Object.freeze({
    confirmationId:requireCreativeAgentId(selection.confirmationId,"设计确认"),sourceTaskId:requireCreativeAgentId(selection.sourceTaskId,"来源任务"),
    sourceTaskVersion:selection.sourceTaskVersion,identityFingerprintSha256:selection.identityFingerprintSha256,
    outputs:Object.freeze([...outputs].sort()),scene:selection.scene,...(selection.headline===undefined?{}:{headline:selection.headline}),
  }),modelId,...(vehicle===undefined?{}:{vehicle:Object.freeze({id:requireCreativeAgentId(vehicle.id,"车辆素材"),sha256:vehicle.sha256,revision:vehicle.revision})})});
}
export const displayRequestFingerprint=(body:string):string=>createHash("sha256").update(body).digest("hex");
/** Validate the persisted dispatch bytes, without renewing their media references. */
export function validateDisplaySubmission(value:DisplaySubmissionCommand,userId:string):DisplayAgentIntent {
  try {
    requireAgentScope(value.scopeHash);requireCreativeAgentId(value.idempotencyKey,"提交键");
    if(typeof value.intentJson!=="string"||Buffer.byteLength(value.intentJson)>16384
      ||typeof value.requestBody!=="string"||Buffer.byteLength(value.requestBody)>512*1024)throw Error();
    const intent=captureDisplayIntent(JSON.parse(value.intentJson) as DisplayAgentIntent);
    if(JSON.stringify(intent)!==value.intentJson||displayRequestFingerprint(value.requestBody)!==value.requestFingerprint
      ||!Number.isFinite(Date.parse(value.designReferenceExpiresAt)))throw Error();
    const body=JSON.parse(value.requestBody) as Record<string,unknown>;
    if(isTryOnIntent(intent)){
      const options=body.options as Record<string,unknown>,tryOn=body.try_on as Record<string,unknown>;
      if(body.user_id!==userId||body.project_id!==intent.projectId||Object.keys(body).sort().join(",")!=="options,project_id,try_on,user_id"
        ||!options||Object.keys(options).sort().join(",")!=="auto_select_outputs,generate_model_display,generate_poster,generate_scene,max_auto_refine,scene_description"
        ||options.auto_select_outputs!==false||options.generate_model_display!==true||options.generate_scene!==false||options.generate_poster!==false
        ||options.max_auto_refine!==1||options.scene_description!==intent.scene||!tryOn
        ||!(Object.keys(tryOn).sort().join(",")==="garments,person" && !intent.items.some(item=>item.slot==="outerwear_bottom")
          || Object.keys(tryOn).sort().join(",")==="contract_version,garments,person" && tryOn.contract_version==="try_on_v2")
        ||!Array.isArray(tryOn.garments)||tryOn.garments.length!==intent.items.length)throw Error();
      const person=tryOn.person as Record<string,unknown>;
      if(!person||Object.keys(person).sort().join(",")!=="asset,content_sha256")throw Error();
      const ids=new Set<string>();
      for(const [index,raw] of [person,...tryOn.garments].entries()){
        const reference=raw as Record<string,unknown>,asset=reference.asset as Record<string,unknown>;
        if(!asset||Object.keys(asset).sort().join(",")!=="mime_type,url"||!/^[a-f0-9]{64}$/u.test(String(reference.content_sha256))
          ||!["image/png","image/jpeg","image/webp"].includes(String(asset.mime_type))||typeof asset.url!=="string"||asset.url.length>8192)throw Error();
        const url=new URL(asset.url);if(url.protocol!=="https:"||url.username||url.password||url.hash)throw Error();
        if(index>0){
          if(Object.keys(reference).some(key=>!["item_id","slot","asset","content_sha256","design_brief"].includes(key))
            ||reference.slot!==intent.items[index-1]!.slot)throw Error();
          const id=requireCreativeAgentId(reference.item_id,"搭配单品");if(ids.has(id))throw Error();ids.add(id);
          if(reference.design_brief!==undefined){const brief=reference.design_brief as Record<string,unknown>;displayIdentityDigest(JSON.stringify(brief.identity_fingerprint));}
        }
      }
      return intent;
    }
    const asset=body.design_asset as Record<string,unknown>,brief=body.design_brief as Record<string,unknown>,options=body.options as Record<string,unknown>;
    if(body.user_id!==userId||body.project_id!==intent.projectId||Object.keys(body).sort().join(",")!==(intent.vehicle?"design_asset,design_brief,options,project_id,user_id,vehicle_transfer":"design_asset,design_brief,options,project_id,user_id")
      ||displayIdentityDigest(JSON.stringify(brief.identity_fingerprint))!==intent.selection.identityFingerprintSha256
      ||options.auto_select_outputs!==false||options.generate_model_display!==intent.selection.outputs.includes("model_display")
      ||options.generate_scene!==intent.selection.outputs.includes("scene")||options.generate_poster!==intent.selection.outputs.includes("poster")
      ||options.scene_description!==intent.selection.scene||options.headline!==intent.selection.headline
      ||(typeof options.model_reference_url==="string")!==(intent.modelId!==null)
      ||!["image/png","image/jpeg","image/webp"].includes(String(asset.mime_type)))throw Error();
    let vehicleUrl:unknown;
    if(intent.vehicle){
      const vehicle=body.vehicle_transfer as Record<string,unknown>,ref=vehicle?.asset as Record<string,unknown>;
      const identity=brief?.identity_fingerprint as Record<string,unknown>;
      if(!vehicle||Object.keys(vehicle).sort().join(",")!=="asset,content_sha256,contract_version"
        ||vehicle.contract_version!=="vehicle_transfer_v1"||vehicle.content_sha256!==intent.vehicle.sha256
        ||!["category.vehicle_wrap.body_wrap","category.vehicle_wrap.window_film"].includes(String(identity?.specialist_skill_id))
        ||!ref||Object.keys(ref).sort().join(",")!=="mime_type,url"
        ||!["image/png","image/jpeg","image/webp"].includes(String(ref.mime_type)))throw Error();
      vehicleUrl=ref.url;
    }
    for(const raw of [asset.url,...(intent.modelId?[options.model_reference_url]:[]),...(intent.vehicle?[vehicleUrl]:[])]){
      if(typeof raw!=="string"||raw.length>8192)throw Error();
      const url=new URL(raw);if(url.protocol!=="https:"||url.username||url.password||url.hash)throw Error();
    }
    return intent;
  }catch{throw displaySubmissionError("AI_DISPLAY_STORED_COMMAND_INVALID");}
}
