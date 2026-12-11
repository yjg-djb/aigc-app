import type {QueryExecutor} from "../../core/database.ts";
import {agentAppError} from "../../context/agent-app-task.ts";
import {assessGenerationSafety} from "../../context/ai-generation.ts";
import {captureDesignerGenerate,designerError,designerFingerprint} from "../../context/designer-session.ts";
import {formatAiQuotaBlockMessage} from "../../context/trust-governance.ts";
import {compileDesignerInput,type DesignerInputSource} from "./designer-continuation-input.ts";

const refusalStatus:Readonly<Record<string,number>>={
  AI_DESIGNER_NOT_FOUND:404,AI_DESIGNER_INPUT_INVALID:400,AI_DESIGNER_VERSION_CONFLICT:409,
  AI_DESIGNER_CONCEPT_NOT_FOUND:409,AI_DESIGNER_GENERATION_PENDING:409,AI_DESIGNER_DESIGN_NOT_READY:409,
  AI_DESIGNER_IDEMPOTENCY_CONFLICT:409,AI_AGENT_APP_PRICE_CHANGED:409,AI_AGENT_APP_IDEMPOTENCY_CONFLICT:409,
  AI_AGENT_DRAFT_UNAVAILABLE:409,AI_CREDIT_ACCOUNT_UNAVAILABLE:409,ACCOUNT_ACCESS_DISABLED:403,
  AI_CREDITS_EXPIRED:429,AI_CREDITS_INSUFFICIENT:429,AI_ACTIVE_LIMIT_EXCEEDED:429,AI_DAILY_QUOTA_EXCEEDED:429,
  AI_OPERATIONS_PAUSED:503,AI_OPERATIONS_UNAVAILABLE:503,AI_OPERATIONS_MONTHLY_LIMIT:429,
  AI_EXPERIENCE_LIMIT:429,AI_EXPERIENCE_RATE_LIMIT:429,
  AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED:429,AI_DAILY_IDENTITY_QUOTA_EXCEEDED:429,AI_REAL_NAME_REQUIRED_FOR_QUOTA:429,
};
type Context = {state:"replayed"|"guidance"}|{state:"new";source:DesignerInputSource};

export async function generateForConsumer(tx:QueryExecutor,user:string,sessionId:string,input:ReturnType<typeof captureDesignerGenerate>,enabled:boolean){
  const fingerprint=designerFingerprint({sessionId,...input});
  const args=[sessionId,input.idempotencyKey,input.expectedVersion,input.expectedPriceVersion,input.conceptId??null,fingerprint];
  try{
    const current=(await tx.query<{context:Context}>("select ido_designer_web.generation_context($1,$2,$3,$4,$5,$6) context",args)).rows[0]?.context;
    if(current?.state==="replayed")return {id:input.idempotencyKey,replayed:true};
    if(current?.state==="guidance")return {guidanceRequired:true as const,replayed:true};
    if(current?.state!=="new"||current.source.owner!==user||current.source.id!==sessionId||current.source.version!==input.expectedVersion)
      throw designerError("GENERATION_RECEIPT_UNKNOWN",503);
    const decision=compileDesignerInput(current.source,user,input);
    let command:string|null=null,snapshot:string|null=null,safety:string|null=null,guidance:string|null=null;
    if(decision.kind==="guidance"){
      guidance=JSON.stringify(decision.design);
    }else{
      if(!enabled)throw designerError("GENERATION_DISABLED",503);
      const assessment=assessGenerationSafety(decision.command.input);
      if(assessment.decision!=="allow")throw agentAppError("AI_AGENT_INPUT_REVIEW_REQUIRED",422);
      command=JSON.stringify(decision.command);snapshot=JSON.stringify(decision.snapshot);safety=JSON.stringify(assessment);
    }
    const state=(await tx.query<{state:string}>("select ido_designer_web.confirm_generation($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10::jsonb) state",
      [...args,command,snapshot,safety,guidance])).rows[0]?.state;
    if(state==="updated-guidance"||state==="guidance")return {guidanceRequired:true as const,replayed:state==="guidance"};
    if(state!=="created"&&state!=="replayed")throw designerError("GENERATION_RECEIPT_UNKNOWN",503);
    return {id:input.idempotencyKey,replayed:state==="replayed"};
  }catch(error){
    const e=error as {code?:string;message?:string;detail?:string};
    const status=e.message?refusalStatus[e.message]:undefined;
    if(e.code!=="P0001"||!e.message||status===undefined)throw error;
    const cause=agentAppError(e.message,status);
    if(e.detail&&(e.message==="AI_EXPERIENCE_LIMIT"||e.message==="AI_EXPERIENCE_RATE_LIMIT")){
      const details=JSON.parse(e.detail) as {retryAt:string|null;resetsAt:string|null};
      throw Object.assign(cause,{retryable:true,details});
    }
    if(e.message==="AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED"||e.message==="AI_DAILY_IDENTITY_QUOTA_EXCEEDED"||e.message==="AI_REAL_NAME_REQUIRED_FOR_QUOTA"){
      let details:Record<string,unknown>|undefined;
      if(e.detail){try{details=JSON.parse(e.detail) as Record<string,unknown>;}catch{details=undefined;}}
      const message=formatAiQuotaBlockMessage({
        requires_real_name_for_quota:e.message==="AI_REAL_NAME_REQUIRED_FOR_QUOTA"||details?.requires_real_name_for_quota===true,
        can_upgrade_by_real_name:details?.can_upgrade_by_real_name===true,
        is_buyer:details?.is_buyer===true,
        risk_degraded:details?.risk_degraded===true,
        daily_limit:typeof details?.daily_limit==="number"?details.daily_limit:typeof details?.monthly_limit==="number"?details.monthly_limit:null,
        verified_daily_limit:typeof details?.verified_daily_limit==="number"?details.verified_daily_limit:typeof details?.verified_monthly_limit==="number"?details.verified_monthly_limit:null,
      });
      throw Object.assign(cause,{message,retryable:false,...(details?{details}:{})});
    }
    throw cause;
  }
}
