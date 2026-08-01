import { apiRequest } from "./client";
import type {
  BrandRegistryRecord,
  IpLicenseGrant,
  PolicyGovernanceCollection,
  PolicyGovernancePage,
  PolicyGovernanceResource,
  PolicyGovernanceResourceMap,
  PolicyGovernanceScope,
  PolicyGovernanceScopeMap,
  PolicyGovernanceSummary,
} from "./types";

export async function getPolicyGovernanceSummary(checkedAt?: string): Promise<PolicyGovernanceSummary> {
  const query=new URLSearchParams();
  if (checkedAt) query.set("checked_at",checkedAt);
  const response=await apiRequest<{summary:PolicyGovernanceSummary}>(`/api/admin/policy-governance${query.size ? `?${query}` : ""}`);
  return response.summary;
}

export function listPolicyGovernanceResources(
  collection:"brands",
  options:{scope:PolicyGovernanceScopeMap["brands"];cursor?:string | null;checkedAt?:string | null;limit?:number},
):Promise<PolicyGovernancePage<PolicyGovernanceResourceMap["brands"]>>;
export function listPolicyGovernanceResources(
  collection:"licenses",
  options:{scope:PolicyGovernanceScopeMap["licenses"];cursor?:string | null;checkedAt?:string | null;limit?:number},
):Promise<PolicyGovernancePage<PolicyGovernanceResourceMap["licenses"]>>;
export function listPolicyGovernanceResources(
  collection:"rules",
  options:{scope:PolicyGovernanceScopeMap["rules"];cursor?:string | null;checkedAt?:string | null;limit?:number},
):Promise<PolicyGovernancePage<PolicyGovernanceResourceMap["rules"]>>;
export function listPolicyGovernanceResources(
  collection:PolicyGovernanceCollection,
  options:{scope:PolicyGovernanceScope;cursor?:string | null;checkedAt?:string | null;limit?:number},
):Promise<PolicyGovernancePage<PolicyGovernanceResource>>;
export function listPolicyGovernanceResources(
  collection:PolicyGovernanceCollection,
  options:{scope:PolicyGovernanceScope;cursor?:string | null;checkedAt?:string | null;limit?:number},
):Promise<PolicyGovernancePage<PolicyGovernanceResource>> {
  const query=new URLSearchParams({ scope:options.scope,limit:String(options.limit ?? 20) });
  if (options.cursor) query.set("cursor",options.cursor);
  if (options.checkedAt) query.set("checked_at",options.checkedAt);
  return apiRequest<PolicyGovernancePage<PolicyGovernanceResource>>(`/api/admin/policy-governance/${collection}?${query}`);
}

export function createPolicyGovernanceResource<T>(collection: PolicyGovernanceCollection, input: Record<string, unknown>): Promise<T> {
  return apiRequest<T>(`/api/admin/policy-governance/${collection}`, {
    method:"POST",
    body:JSON.stringify({ ...input,resource_id:crypto.randomUUID(),idempotency_key:crypto.randomUUID() }),
  });
}

export function transitionPolicyGovernanceResource<T>(collection: PolicyGovernanceCollection, id: string, status: string, reason: string): Promise<T> {
  return apiRequest<T>(`/api/admin/policy-governance/${collection}/${encodeURIComponent(id)}/status`, {
    method:"PATCH",
    body:JSON.stringify({ status,reason,idempotency_key:crypto.randomUUID() }),
  });
}

export function getMerchantPolicyOptions(): Promise<{checked_at:string;brands:BrandRegistryRecord[];licenses:IpLicenseGrant[]}> {
  return apiRequest<{checked_at:string;brands:BrandRegistryRecord[];licenses:IpLicenseGrant[]}>("/api/merchant/policy-options");
}
