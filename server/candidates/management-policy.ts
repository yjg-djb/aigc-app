import type {Database} from "../core/database.ts";
import {governanceError,type PlatformGovernanceRepository,type PolicyCollection} from "../context/platform-governance.ts";

export function policyOperations(db:Database):Pick<PlatformGovernanceRepository,"createPolicy"|"transitionPolicy"> {
  async function change(command:string,collection:PolicyCollection,target:string,input:object,fp:string) {
    const type={brands:"brand",licenses:"ip_license",rules:"sensitive_term"}[collection];
    const row=(await db.query<{outcome:string;item:Record<string,unknown>|null}>(
      "select * from ido_management_ops.change_policy($1,$2,$3,$4::jsonb,$5)",[command,type,target,input,fp])).rows[0];
    if(row?.outcome==="ok" && row.item){
      const {payload,...fields}=row.item;
      for(const key of ["created_at","updated_at","reviewed_at"])if(fields[key])fields[key]=new Date(String(fields[key])).toISOString();
      return {...(payload && typeof payload==="object"?payload:{}),...fields};
    }
    switch(row?.outcome){
      case "denied":throw governanceError("当前管理账号没有这项权限",403,"PLATFORM_PERMISSION_DENIED");
      case "invalid":throw governanceError("治理状态、原因或幂等键无效");
      case "missing":throw governanceError("治理资源不存在",404);
      case "conflict":throw governanceError("治理操作幂等冲突",409,"POLICY_GOVERNANCE_IDEMPOTENCY_CONFLICT");
      case "evidence":throw governanceError("授权未生效、已过期或缺少私有凭证",409,"POLICY_LICENSE_NOT_ACTIVATABLE");
      default:throw governanceError("治理资源保存失败",500,"POLICY_WRITE_FAILED");
    }
  }
  return {
    createPolicy(_actor,collection,input,fp){return change("create",collection,input.resourceId,input,fp);},
    transitionPolicy(_actor,collection,id,input,fp){return change("status_transition",collection,id,input,fp);},
  };
}
