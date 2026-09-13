import type { IdentityPrincipal } from "../context/account.ts";
import { managementAccountError, type ManagementAccountRepository, type ManagementDomain } from "../context/management-account.ts";
import { requireGovernanceUuid, type PlatformGovernanceRepository } from "../context/platform-governance.ts";
import { createPlatformAuthorizer } from "./platform-authorizer.ts";
export function createManagementAccountService(repository: ManagementAccountRepository, platform: PlatformGovernanceRepository, issuers: Record<ManagementDomain,string>) {
  const {authorize}=createPlatformAuthorizer(platform);
  const domain=(value:unknown):ManagementDomain=>{if(value!=="store"&&value!=="platform")throw managementAccountError("请选择店铺账号或平台账号",400);return value;};
  const body=(value:unknown)=>value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:{};
  const reason=(value:unknown)=>{const text=String(value??"").trim();if(text.length<4||text.length>500)throw managementAccountError("请填写 4 至 500 字的操作原因",400);return text;};
  return {
    async list(p:IdentityPrincipal,q:URLSearchParams){await authorize(p,"platform.roles.read");return repository.list(domain(q.get("domain")),q.get("cursor")?requireGovernanceUuid(q.get("cursor"),"分页游标"):null);},
    async register(p:IdentityPrincipal,value:unknown,header:unknown){await authorize(p,"platform.roles.manage");const b=body(value),d=domain(b.domain),key=requireGovernanceUuid(b.idempotency_key,"幂等键"),subject=String(b.subject??"").trim(),displayName=String(b.display_name??"").trim(),issuer=issuers[d];
      if(header!==key||!issuer||subject.length<1||subject.length>255||displayName.length<1||displayName.length>40||[...subject].some(character=>character.charCodeAt(0)<32))throw managementAccountError("管理身份信息无效或身份服务未配置",400);
      if(d==="platform"&&b.store_id)throw managementAccountError("平台账号不能绑定为店铺账号",400);
      return repository.register(p.accountId,{domain:d,issuer,subject,displayName,storeId:d==="store"?requireGovernanceUuid(b.store_id,"店铺"):null,key,reason:reason(b.reason)});
    },
    async setStatus(p:IdentityPrincipal,id:string,value:unknown,header:unknown){await authorize(p,"platform.roles.manage");const b=body(value),key=requireGovernanceUuid(b.idempotency_key,"幂等键");
      if(header!==key||!["active","suspended"].includes(String(b.status))||typeof b.expected_version!=="number"||!Number.isSafeInteger(b.expected_version)||b.expected_version<1)throw managementAccountError("账号状态或版本无效",400);
      return repository.setStatus(p.accountId,requireGovernanceUuid(id,"账号"),b.status as "active"|"suspended",b.expected_version,reason(b.reason),key);
    },
  };
}
