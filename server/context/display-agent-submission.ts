import { createHash } from "node:crypto";
import { aiGenerationError,type GenerationAttemptFence } from "./ai-generation.ts";
import { requireCreativeAgentId } from "./creative-agent-task.ts";
import { requireAgentScope,type AgentSubmissionState } from "./creative-agent-submission.ts";
import { displayIdentityDigest,type DisplayAgentSelection } from "./display-agent-command.ts";

export interface DisplayAgentIntent {
  readonly projectId:string;
  readonly selection:DisplayAgentSelection;
  readonly modelId:string|null;
}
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
  createTask(submission:DisplaySubmission):Promise<DisplayAgentTask>;
  findSubmission(submission:DisplaySubmission,signal?:AbortSignal):Promise<DisplayAgentTask|null>;
}
export function displaySubmissionError(code="AI_DISPLAY_SUBMISSION_CONFLICT",status=409):Error {
  return aiGenerationError("展示任务提交状态需要核对",status,code);
}
export function captureDisplayIntent(value:DisplayAgentIntent):DisplayAgentIntent {
  const selection=value.selection,outputs=selection.outputs;
  if(!Number.isSafeInteger(selection.sourceTaskVersion)||selection.sourceTaskVersion<1
    ||!/^[a-f0-9]{64}$/u.test(selection.identityFingerprintSha256)||!Array.isArray(outputs)||outputs.length<1||outputs.length>3
    ||new Set(outputs).size!==outputs.length||outputs.some(item=>!["model_display","scene","poster"].includes(item))
    ||typeof selection.scene!=="string"||!selection.scene.trim()||Array.from(selection.scene).length>1000
    ||(selection.headline!==undefined&&(typeof selection.headline!=="string"||!selection.headline.trim()||Array.from(selection.headline).length>160)))throw displaySubmissionError();
  const modelId=value.modelId===null?null:requireCreativeAgentId(value.modelId,"模特素材");
  if(outputs.includes("model_display")!==(modelId!==null))throw displaySubmissionError();
  return Object.freeze({projectId:requireCreativeAgentId(value.projectId,"项目"),selection:Object.freeze({
    confirmationId:requireCreativeAgentId(selection.confirmationId,"设计确认"),sourceTaskId:requireCreativeAgentId(selection.sourceTaskId,"来源任务"),
    sourceTaskVersion:selection.sourceTaskVersion,identityFingerprintSha256:selection.identityFingerprintSha256,
    outputs:Object.freeze([...outputs].sort()),scene:selection.scene,...(selection.headline===undefined?{}:{headline:selection.headline}),
  }),modelId});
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
    const asset=body.design_asset as Record<string,unknown>,brief=body.design_brief as Record<string,unknown>,options=body.options as Record<string,unknown>;
    if(body.user_id!==userId||body.project_id!==intent.projectId||Object.keys(body).sort().join(",")!=="design_asset,design_brief,options,project_id,user_id"
      ||displayIdentityDigest(JSON.stringify(brief.identity_fingerprint))!==intent.selection.identityFingerprintSha256
      ||options.auto_select_outputs!==false||options.generate_model_display!==intent.selection.outputs.includes("model_display")
      ||options.generate_scene!==intent.selection.outputs.includes("scene")||options.generate_poster!==intent.selection.outputs.includes("poster")
      ||options.scene_description!==intent.selection.scene||options.headline!==intent.selection.headline
      ||(typeof options.model_reference_url==="string")!==(intent.modelId!==null)
      ||!["image/png","image/jpeg","image/webp"].includes(String(asset.mime_type)))throw Error();
    for(const raw of [asset.url,...(intent.modelId?[options.model_reference_url]:[])]){
      if(typeof raw!=="string"||raw.length>8192)throw Error();
      const url=new URL(raw);if(url.protocol!=="https:"||url.username||url.password||url.hash)throw Error();
    }
    return intent;
  }catch{throw displaySubmissionError("AI_DISPLAY_STORED_COMMAND_INVALID");}
}
