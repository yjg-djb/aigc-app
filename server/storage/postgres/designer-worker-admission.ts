import type {QueryExecutor} from "../../core/database.ts";
import {assessGenerationSafety} from "../../context/ai-generation.ts";
import {captureCreativeAgentCommand} from "../../context/creative-agent-task.ts";
import {designerError,designerFingerprint} from "../../context/designer-session.ts";
import {prepareDesignerContinuation} from "./designer-continuation-input.ts";

interface Intent {id:string;userId:string;sessionId:string;version:number;priceVersion:string;scopeHash:string}
const admissionFailures=new Set(["AI_OPERATIONS_PAUSED","AI_OPERATIONS_UNAVAILABLE","AI_OPERATIONS_MONTHLY_LIMIT",
  "AI_AGENT_DRAFT_UNAVAILABLE","AI_EXPERIENCE_LIMIT","AI_EXPERIENCE_RATE_LIMIT","AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED",
  "AI_DAILY_IDENTITY_QUOTA_EXCEEDED","AI_REAL_NAME_REQUIRED_FOR_QUOTA",
  "AI_ACTIVE_LIMIT_EXCEEDED","AI_DAILY_QUOTA_EXCEEDED","AI_CREDITS_EXPIRED","AI_CREDITS_INSUFFICIENT","AI_AGENT_APP_IDEMPOTENCY_CONFLICT"]);

function refusal(error:unknown) {
  const e=error as {code?:string;message?:string;statusCode?:number;detail?:string;details?:{retryAt?:string|null}};
  if(e?.code==="MATERIAL_NOT_AVAILABLE"&&e.statusCode===404)return {code:"AI_DESIGNER_REFERENCE_UNAVAILABLE",retry:null};
  if(e?.code==="P0001" && e.message && admissionFailures.has(e.message)){
    // The fixed funding function returns the same retry time as the original admission path.
    const details=e.detail && ["AI_EXPERIENCE_RATE_LIMIT","AI_EXPERIENCE_LIMIT"].includes(e.message)?JSON.parse(e.detail):null;
    return {code:e.message,retry:details?.retryAt??null};
  }
  if(typeof e?.code==="string" && /^AI_[A-Z0-9_]+$/u.test(e.code) &&
    ((e.statusCode!==undefined && e.statusCode>=400 && e.statusCode<500) || admissionFailures.has(e.code)))
    return {code:e.code,retry:e.details?.retryAt??null};
  return null;
}

export async function runDesignerContinuation(tx:QueryExecutor,candidate:{id:string;user_id:string;session_id:string},scope:string,generationEnabled:boolean) {
  const row=(await tx.query<{item:Intent|{terminal:true}|null}>("select ido_agent_runtime.designer_lock_intent($1,$2,$3,$4) item",
    [candidate.id,candidate.user_id,candidate.session_id,scope])).rows[0]?.item;
  if(!row)return false;
  if("terminal" in row)return true;
  const identity=[row.id,row.userId,row.sessionId,row.priceVersion,row.scopeHash];
  const close=async(code:string|null,design:object|null,retry:string|null)=>{
    const r=await tx.query<{ok:boolean}>("select ido_agent_runtime.designer_close_intent($1,$2,$3,$4,$5,$6,$7::jsonb,$8) ok",
      [...identity,code,design?JSON.stringify(design):null,retry]);
    if(r.rows[0]?.ok!==true)throw designerError("GENERATION_RECEIPT_UNKNOWN",503);
  };
  await tx.query("savepoint designer_generation_admission");
  try{
    const result=await prepareDesignerContinuation(tx,row);
    if(result.kind==="guidance")await close(null,result.design,null);
    else{
      if(!generationEnabled){
        await close("AI_DESIGNER_GENERATION_DISABLED",null,null);
        await tx.query("release savepoint designer_generation_admission");
        return true;
      }
      const {command,snapshot}=result;
      captureCreativeAgentCommand(row.userId,command.input.creative_agent);
      const safety=assessGenerationSafety(command.input);
      if(safety.decision!=="allow")throw Object.assign(Error("AI_AGENT_INPUT_REVIEW_REQUIRED"),{code:"AI_AGENT_INPUT_REVIEW_REQUIRED",statusCode:422});
      const entryHash=designerFingerprint({sessionId:row.sessionId,idempotencyKey:row.id,expectedVersion:row.version,expectedPriceVersion:row.priceVersion});
      const r=await tx.query<{ok:boolean}>("select ido_agent_runtime.designer_admit($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,$10::jsonb) ok",
        [...identity,JSON.stringify(command),JSON.stringify(snapshot),command.fingerprint,entryHash,JSON.stringify(safety)]);
      if(r.rows[0]?.ok!==true)throw designerError("GENERATION_RECEIPT_UNKNOWN",503);
    }
    await tx.query("release savepoint designer_generation_admission");
    return true;
  }catch(error){
    await tx.query("rollback to savepoint designer_generation_admission");
    const known=refusal(error);
    if(!known)throw error;
    await close(known.code,null,known.retry);
    return true;
  }
}
