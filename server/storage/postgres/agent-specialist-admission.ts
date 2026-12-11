import type {Database,QueryExecutor} from "../../core/database.ts";
import {agentAppError,type AgentAppCommand,type AgentAppPolicy} from "../../context/agent-app-task.ts";
import {assessGenerationSafety} from "../../context/ai-generation.ts";
import {formatAiQuotaBlockMessage} from "../../context/trust-governance.ts";
import {isAgentSchedulerDatabase,isIsolatedAgentDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {readSpecialistLibrary} from "./agent-specialist-read.ts";
import {recordConsumerAiQuotaAlertBestEffort} from "./trust-governance-guards.ts";

export function isSpecialistWeb(db:Database) {
  return isIsolatedAgentDatabase(db) && !isAgentSchedulerDatabase(db);
}
const statusFor:Record<string,number>={
  AI_AGENT_APP_UNAVAILABLE:404,AI_TRY_ON_INPUT_INVALID:400,AI_AGENT_DRAFT_UNAVAILABLE:404,
  AI_TRY_ON_SOURCE_UNAVAILABLE:404,AI_AGENT_APP_IDEMPOTENCY_CONFLICT:409,AI_AGENT_APP_PRICE_CHANGED:409,
  AI_WEARABLE_ANCHOR_CHANGED:409,AI_DISPLAY_VEHICLE_UNAVAILABLE:409,AI_AGENT_INPUT_REVIEW_REQUIRED:422,
  AI_OPERATIONS_PAUSED:503,AI_OPERATIONS_UNAVAILABLE:503,AI_OPERATIONS_MONTHLY_LIMIT:429,
  AI_EXPERIENCE_RATE_LIMIT:429,AI_EXPERIENCE_LIMIT:409,
  AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED:429,AI_DAILY_IDENTITY_QUOTA_EXCEEDED:429,AI_REAL_NAME_REQUIRED_FOR_QUOTA:429,
  AI_DAILY_QUOTA_EXCEEDED:409,AI_ACTIVE_LIMIT_EXCEEDED:409,
  AI_CREDITS_EXPIRED:409,AI_CREDITS_INSUFFICIENT:409,ACCOUNT_ACCESS_DISABLED:403,
};
export async function admitSpecialist(db:Database,user:string,command:AgentAppCommand,policy:AgentAppPolicy,draft:boolean,
  collect:(tx:QueryExecutor)=>Promise<readonly string[]>){
  const wire=JSON.stringify(["display",command.projectId,command.expectedPriceVersion,command.input]);
  const safety=assessGenerationSafety(command.input);
  try {
    return await readSpecialistLibrary(db,user,async tx=>{
      // Serialize before checking for a replay. Revoked inputs never revive an already accepted task.
      await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",["ai-generation:"+command.id]);
      const exists=(await tx.query<{present:boolean}>("select ido_agent_runtime.specialist_exists($1) present",[command.id])).rows[0]?.present;
      if(!exists && safety.decision!=="allow")throw agentAppError("AI_AGENT_INPUT_REVIEW_REQUIRED",422);
      const snapshots=exists?[]:await collect(tx);
      const result=await tx.query<{replayed:boolean}>("select ido_agent_runtime.specialist_admit($1,$2,$3,$4::text[],$5::jsonb,$6,$7::jsonb) replayed",
        [command.id,wire,policy.scopeHash,snapshots,JSON.stringify(safety),draft,JSON.stringify(policy)]);
      const replayed=result.rows[0]?.replayed;
      if(typeof replayed!=="boolean")throw Error("AI_SPECIALIST_RECEIPT_MISSING");
      return {id:command.id,replayed};
    });
  }catch(e){
    const err = e as {code?:string;message?:string;detail?:string};
    if(e instanceof Error && err.code==="P0001" && Object.hasOwn(statusFor,e.message)){
      if(e.message==="AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED"||e.message==="AI_DAILY_IDENTITY_QUOTA_EXCEEDED"||e.message==="AI_REAL_NAME_REQUIRED_FOR_QUOTA"){
        await recordConsumerAiQuotaAlertBestEffort(db, user, { hitLimit: true });
        let details: Record<string,unknown> | undefined;
        if(err.detail){
          try { details = JSON.parse(err.detail) as Record<string,unknown>; } catch { details = undefined; }
        }
        const message = formatAiQuotaBlockMessage({
          requires_real_name_for_quota: e.message === "AI_REAL_NAME_REQUIRED_FOR_QUOTA" || details?.requires_real_name_for_quota === true,
          can_upgrade_by_real_name: details?.can_upgrade_by_real_name === true,
          is_buyer: details?.is_buyer === true,
          risk_degraded: details?.risk_degraded === true,
          daily_limit: typeof details?.daily_limit === "number" ? details.daily_limit : typeof details?.monthly_limit === "number" ? details.monthly_limit : null,
          verified_daily_limit: typeof details?.verified_daily_limit === "number" ? details.verified_daily_limit : typeof details?.verified_monthly_limit === "number" ? details.verified_monthly_limit : null,
        });
        throw Object.assign(new Error(message), { statusCode: 429, code: e.message, expose: true, ...(details ? { details } : {}) });
      }
      const mapped = agentAppError(e.message,statusFor[e.message]);
      if(err.detail && (e.message==="AI_EXPERIENCE_LIMIT" || e.message==="AI_EXPERIENCE_RATE_LIMIT")){
        try {
          const details = JSON.parse(err.detail) as Record<string,unknown>;
          throw Object.assign(mapped,{details});
        } catch (parseErr) {
          if(parseErr===mapped) throw parseErr;
        }
      }
      throw mapped;
    }
    throw e;
  }
}
