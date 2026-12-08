import type {Database} from "../core/database.ts";
import type {ExperienceSnapshot,ExperiencePolicy,PolicyRevision,ExperienceCommand} from "../../shared/ai-experience-policy.ts";
import {normalizeExperiencePolicy} from "../../shared/ai-experience-policy.ts";
import {governanceError,governanceFingerprint} from "../context/platform-governance.ts";
import {experiencePolicyChecksum} from "../storage/postgres/ai-experience-policy-schema.ts";
import {experienceRuntimeChecksum} from "../storage/postgres/ai-experience-runtime-schema.ts";

type Release={version:number;policy:ExperiencePolicy;created_at:string;effective_at:string;actor:string;reason:string;restored_from:number|null};
type StoredState={revision:number;draft:ExperiencePolicy|null;checked:string;runtimeChecksum:string|null;policyChecksum:string;
  active:Release|null;scheduled:Release|null;history:Release[]};
function release(row:Release):PolicyRevision{
  return {version:row.version,policy:normalizeExperiencePolicy(row.policy) as ExperiencePolicy,createdAt:new Date(row.created_at).toISOString(),
    effectiveAt:new Date(row.effective_at).toISOString(),actor:row.actor,reason:row.reason,restoredFrom:row.restored_from};
}
export async function readManagementExperiencePolicy(db:Database):Promise<ExperienceSnapshot>{
  const row=(await db.query<{state:StoredState|null}>("select ido_management_ops.experience_state() state")).rows[0]?.state;
  if(!row)throw governanceError("创作与展示规则配置尚未部署",503,"EXPERIENCE_POLICY_SCHEMA_REQUIRED");
  if(row.policyChecksum!==experiencePolicyChecksum())throw governanceError("创作与展示规则配置版本不符",503,"EXPERIENCE_POLICY_SCHEMA_MISMATCH");
  if(row.runtimeChecksum!==null && row.runtimeChecksum!==experienceRuntimeChecksum())throw Error("EXPERIENCE_RUNTIME_SCHEMA_MISMATCH");
  return {revision:row.revision,draft:normalizeExperiencePolicy(row.draft) as ExperiencePolicy|null,current:row.active && release(row.active),
    scheduled:row.scheduled && release(row.scheduled),history:row.history.map(release),checkedAt:new Date(row.checked).toISOString(),
    application:row.runtimeChecksum===null?"configuration_only":"generation_runtime"};
}
export async function writeManagementExperiencePolicy(db:Database,command:ExperienceCommand):Promise<{replayed:boolean;snapshot:ExperienceSnapshot}>{
  await readManagementExperiencePolicy(db);
  type Result={error:string}|{replayed:boolean;snapshot:ExperienceSnapshot};
  const result=(await db.query<{result:Result}>("select ido_management_ops.experience_change($1::jsonb,$2) result",
    [JSON.stringify(command),governanceFingerprint(command)])).rows[0]?.result;
  if(!result)throw governanceError("规则配置缺失",503);
  if(!("error" in result))return result;
  switch(result.error){
    case "purchase":case "forbidden":throw governanceError("当前岗位仅可办理已授权的免费规则操作，购买赠送设置沿用现值",403);
    case "conflict":throw governanceError("同一请求不能更改内容",409,"EXPERIENCE_POLICY_INTENT_CONFLICT");
    case "stale":throw governanceError("规则已被其他管理员修改，请刷新",409,"EXPERIENCE_POLICY_VERSION_CONFLICT");
    case "missing":throw governanceError("没有可恢复的版本",404);
    case "draft":throw governanceError("请先保存草稿再发布",409);
    case "scheduled":throw governanceError("已有定时发布，请先取消或等待生效",409);
    case "no_schedule":throw governanceError("没有待生效的定时发布，请刷新",409);
    case "time":throw governanceError("定时发布须在 1 分钟至 90 天内");
    case "admission":throw governanceError("额度数据库版本不符",409,"AI_EXPERIENCE_ADMISSION_MIGRATION_REQUIRED");
    case "invalid":throw governanceError("免费规则或请求参数无效");
    default:throw governanceError("规则保存结果无法确认",503);
  }
}
