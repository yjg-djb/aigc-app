import type { TestFetch } from "./fetch.ts";
import { randomUUID } from "node:crypto";
import { vi } from "vitest";
import { captureDisplayAgentCommand,displayIdentityDigest } from "../../server/context/display-agent-command.ts";
import { captureDisplayIntent,displayRequestFingerprint,type DisplaySubmission } from "../../server/context/display-agent-submission.ts";
import { createDisplayAgentStagingAdapter } from "../../server/integrations/display-agent-staging-adapter.ts";

export const displayManifest={contract_version:"1.0.0",release_scope:"pre_integration_only",real_user_traffic_allowed:false,
  presentation_submission_lookup:{version:"1.0.0",durable:true,request_digest:"sha256_raw_http_body"}};
export function displayWire(){
 const userId=randomUUID(),projectId=randomUUID(),generationId=randomUUID();
 const identity={fingerprint_version:"1.0",specialist_skill_id:"apparel.ski_apparel",product_form:"滑雪服",
  ...Object.fromEntries(["locked_requirements","silhouette_locks","construction_locks","palette","materials","design_elements","placements","protected_zones","required_views","allowed_presentation_changes","forbidden_presentation_changes"].map(key=>[key,[]]))};
 const intent=captureDisplayIntent({projectId,modelId:randomUUID(),selection:{confirmationId:randomUUID(),sourceTaskId:randomUUID(),sourceTaskVersion:3,
  identityFingerprintSha256:displayIdentityDigest(JSON.stringify(identity)),outputs:["model_display","scene"],scene:"雪地"}});
 const record={handle:{confirmation_id:intent.selection.confirmationId,source_task_id:intent.selection.sourceTaskId,source_task_version:3,identity_fingerprint_sha256:intent.selection.identityFingerprintSha256},
  design_asset:{asset_id:randomUUID(),url:"https://synthetic.invalid/design",mime_type:"image/png",expires_at:new Date(Date.now()+3600000).toISOString()},
  design_brief:{title:"滑雪服",user_request:"蓝色滑雪服",identity_fingerprint:identity},identity_fingerprint:identity,
  visual_review_passed:true,quality_gate_passed:true,confirmed_at:new Date(Date.now()-1000).toISOString()};
 const command=captureDisplayAgentCommand({userId,projectId,selection:intent.selection,confirmedRecordJson:JSON.stringify(record),modelReferenceUrl:"https://synthetic.invalid/model"});
 const submission:DisplaySubmission={generationId,userId,projectId,scopeHash:"a".repeat(64),idempotencyKey:generationId,intentJson:JSON.stringify(intent),
  requestBody:command.body,requestFingerprint:displayRequestFingerprint(command.body),designReferenceExpiresAt:command.designReferenceExpiresAt,
  state:"dispatching",dispatchToken:randomUUID(),taskId:null};
 return {submission,intent,record};
}
export function displayTransport(){
 const controls={loseReceipt:false,notFound:false,wrongDigest:false},taskId=randomUUID();
 let stored:{body:string;key:string}|null=null;
 const fetcher=vi.fn<TestFetch>(async(address,options)=>{
  const path=new URL(String(address)).pathname;
  if(path.endsWith("manifest"))return Response.json(displayManifest);
  if(options?.method==="POST"){
   stored={body:String(options.body),key:new Headers(options.headers).get("Idempotency-Key")!};
   if(controls.loseReceipt)throw Error("SYNTHETIC_LOST_RECEIPT");
   return Response.json({task_id:taskId,task_version:1,status:"queued",request:JSON.parse(stored.body)});
  }
  if(!stored||controls.notFound)return new Response(null,{status:404});
  const input=JSON.parse(stored.body) as Record<string,unknown>;
  return Response.json({user_id:input.user_id,project_id:input.project_id,idempotency_key:stored.key,operation:"presentation.create",
   request_sha256:controls.wrongDigest?"b".repeat(64):displayRequestFingerprint(stored.body),
   task:{task_id:taskId,task_version:3,status:"completed",request:input,result:{generated_assets:[{url:"https://synthetic.invalid/private-output"}]}}});
 });
 const environment={AI_ENGINE_ENABLED:"true",AI_ENGINE_BASE_URL:"https://display.synthetic.invalid/api/v1",AI_ENGINE_API_TOKEN:"synthetic-service-token-32-characters"};
 const agent=createDisplayAgentStagingAdapter(environment,fetcher);
 return {agent,fetcher,environment,controls,taskId};
}
