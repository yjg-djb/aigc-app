import { assertAgentServiceAdmission, aiSubmissionHeaders, internalAiAdmission, type AiServiceAdmission } from "../candidates/ai-service-admission.ts";
import { createHash } from "node:crypto";
import { requireCreativeAgentId } from "../context/creative-agent-task.ts";
import { displaySubmissionError,type DisplayAgentPort,type DisplayAgentTask,type DisplaySubmission } from "../context/display-agent-submission.ts";
import { displaySubmissionOutputs } from "../context/display-agent-result.ts";
import { createCreativeAgentRequest } from "./creative-agent-http.ts";
import type { DisplayAgentResultPort } from "../context/display-agent-result.ts";

const object=(value:unknown):Record<string,unknown>=>value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:{};
const enabled=(value:unknown):boolean=>/^(1|true|yes)$/iu.test(String(value||"").trim());
const fail=(code:string,status=502):never=>{throw displaySubmissionError(code,status);};
function task(value:unknown,submission:DisplaySubmission):DisplayAgentTask {
  const row=object(value),request=object(row.request);
  if(request.user_id!==submission.userId||request.project_id!==submission.projectId
    ||!Number.isSafeInteger(row.task_version)||Number(row.task_version)<1
    ||!["queued","running","completed","failed"].includes(String(row.status)))return fail("AI_DISPLAY_RECEIPT_MISMATCH");
  const taskId=requireCreativeAgentId(row.task_id,"展示任务");
  if(submission.taskId!==null&&submission.taskId!==taskId)return fail("AI_DISPLAY_RECEIPT_MISMATCH");
  return Object.freeze({taskId,taskVersion:Number(row.task_version),status:row.status==="running"?"processing":row.status as "queued"|"completed"|"failed"});
}

/** Explicit pre-integration adapter for the independent PresentationAgent API. */
export function createDisplayAgentStagingAdapter(environment:NodeJS.ProcessEnv=process.env,fetcher:typeof fetch=fetch,admission:AiServiceAdmission=internalAiAdmission):DisplayAgentPort&DisplayAgentResultPort&{preflightWearableDisplay():Promise<void>;preflightVehicleProduct():Promise<void>} {
  if(enabled(environment.AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED))fail("AI_ENGINE_TRAFFIC_GATE_INVALID",500);
  if(!enabled(environment.AI_ENGINE_ENABLED))return {submissionScope:null,
    async preflightSubmission(){fail("AI_ENGINE_DISABLED",503);},async preflightWearableDisplay(){fail("AI_ENGINE_DISABLED",503);},async preflightVehicleProduct(){fail("AI_ENGINE_DISABLED",503);},async createTask(){return fail("AI_ENGINE_DISABLED",503);},async findSubmission(){return fail("AI_ENGINE_DISABLED",503);},async completedResult(){return fail("AI_ENGINE_DISABLED",503);}};
  const contractVersion=String(environment.AI_ENGINE_CONTRACT_VERSION||"1.0.0"),releaseScope=String(environment.AI_ENGINE_RELEASE_SCOPE||"pre_integration_only");
  const token=String(environment.AI_ENGINE_API_TOKEN||"").trim();
  let base:URL;try{base=new URL(String(environment.AI_ENGINE_BASE_URL||""));}catch{return fail("AI_ENGINE_CONFIGURATION_INVALID",500);}
  if(base.protocol!=="https:"||base.search||base.hash||base.username||base.password||token.length<32
    ||releaseScope!=="pre_integration_only")return fail("AI_ENGINE_CONFIGURATION_INVALID",500);
  const baseUrl=base.toString().replace(/\/$/u,"");
  const submissionScope=createHash("sha256").update(JSON.stringify({baseUrl,contractVersion,releaseScope,operation:"presentation.create"})).digest("hex");
  const request=createCreativeAgentRequest({baseUrl,token,fetcher,timeoutMs:Math.max(1000,Math.min(60000,Number(environment.AI_ENGINE_TIMEOUT_MS)||15000))});
  async function readManifest(signal?:AbortSignal,forSubmission=true){
    const manifest=object(await request("/mobile-contract/manifest",{signal})),lookup=object(manifest.presentation_submission_lookup);
    if(manifest.contract_version!==contractVersion||manifest.release_scope!==releaseScope
      ||lookup.version!=="1.0.0"||lookup.durable!==true||lookup.request_digest!=="sha256_raw_http_body")fail("AI_ENGINE_CONTRACT_MISMATCH");
    assertAgentServiceAdmission(manifest,admission,forSubmission);
    return manifest;
  }
  async function preflightSubmission(signal?:AbortSignal){await readManifest(signal);}
  async function preflightWearableDisplay(){
    await readManifest();
    const wearable=object(await request("/mobile-contract/wearable-display"));
    if(wearable.version!=="wearable_display_v1"||wearable.available!==true)fail("AI_WEARABLE_UNAVAILABLE",503);
  }
  async function preflightVehicleTransfer(){
    const manifest=await readManifest(),vehicle=object(manifest.vehicle_transfer);
    if(vehicle.version!=="vehicle_transfer_v1"||vehicle.available!==true)fail("AI_DISPLAY_VEHICLE_UNAVAILABLE",503);
  }
  async function preflightVehicleProduct(){
    await preflightVehicleTransfer();
    const vehicle=object(await request("/mobile-contract/vehicle-catalog-film"));
    if(vehicle.version!=="vehicle_catalog_film_v1"||vehicle.available!==true)fail("AI_VEHICLE_PRODUCT_UNAVAILABLE",503);
  }
  async function readSubmission(submission:DisplaySubmission,signal?:AbortSignal):Promise<Record<string,unknown>|null>{
    displaySubmissionOutputs(submission);
    if(submission.scopeHash!==submissionScope)fail("AI_DISPLAY_SCOPE_CONFLICT");
    signal?.throwIfAborted();await readManifest(signal,false);
    let response:unknown;
    try{response=await request(`/presentations/submissions/${encodeURIComponent(submission.idempotencyKey)}?${new URLSearchParams({user_id:submission.userId,project_id:submission.projectId})}`,{signal});}
    catch(error){signal?.throwIfAborted();if(error&&typeof error==="object"&&"code" in error&&error.code==="AI_ENGINE_TASK_NOT_FOUND")return null;throw error;}
    const row=object(response);
    if(row.operation!=="presentation.create"||row.user_id!==submission.userId||row.project_id!==submission.projectId
      ||row.idempotency_key!==submission.idempotencyKey||row.request_sha256!==submission.requestFingerprint)fail("AI_DISPLAY_RECEIPT_MISMATCH");
    task(row.task,submission);
    return object(row.task);
  }
  async function findSubmission(submission:DisplaySubmission,signal?:AbortSignal):Promise<DisplayAgentTask|null>{
    const row=await readSubmission(submission,signal);return row?task(row,submission):null;
  }
  return {submissionScope,preflightSubmission,preflightVehicleTransfer,preflightWearableDisplay,preflightVehicleProduct,
    async createTask(submission){
      displaySubmissionOutputs(submission);
      if(submission.scopeHash!==submissionScope)fail("AI_DISPLAY_SCOPE_CONFLICT");
      if(submission.state!=="dispatching"||!submission.dispatchToken||Date.parse(submission.designReferenceExpiresAt)<=Date.now())fail("AI_DISPLAY_DISPATCH_INVALID");
      await preflightSubmission();
      if(JSON.parse(submission.intentJson).mode==="wearable_v1")await preflightWearableDisplay();
      if(JSON.parse(submission.intentJson).mode==="vehicle_product_v1")await preflightVehicleProduct();
      if(Date.parse(submission.designReferenceExpiresAt)<=Date.now())fail("AI_DISPLAY_DISPATCH_INVALID");
      const created=task(await request("/presentations",{method:"POST",headers:{"Idempotency-Key":submission.idempotencyKey,...aiSubmissionHeaders(admission)},body:submission.requestBody}),submission);
      // The POST response alone has no digest. Bind only after the durable scoped
      // record confirms that these exact HTTP bytes created this exact task.
      const found=await findSubmission(submission);
      if(!found||found.taskId!==created.taskId||found.taskVersion<created.taskVersion)return fail("AI_DISPLAY_RECEIPT_MISMATCH");
      return found;
    },findSubmission,
    async completedResult(submission,signal){
      if(submission.state!=="bound"||!submission.taskId)fail("AI_DISPLAY_RESULT_BINDING_REQUIRED");
      const row=await readSubmission(submission,signal);
      if(!row||row.status!=="completed"||Number(row.task_version)<3||typeof row.updated_at!=="string"
        ||!Number.isFinite(Date.parse(row.updated_at)))return fail("AI_DISPLAY_RESULT_NOT_READY");
      return {taskId:submission.taskId!,taskVersion:Number(row.task_version),updatedAt:row.updated_at,result:row.result};
    }};
}
