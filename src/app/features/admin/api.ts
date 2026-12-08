import { apiRequest,apiRequestWithMetadata } from "../../services/httpClient";
import type { AuditEvent,PlatformAccess,PlatformOverview,PlatformPage,PolicyResource,PolicySummary,RoleAssignment,TakeoverPlan } from "./types";
export const getPlatformAccess=():Promise<PlatformAccess>=>apiRequest("/api/admin/access");
export const getPlatformOverview=():Promise<PlatformOverview>=>apiRequest("/api/admin/overview");
export const listPlatformRoles=():Promise<PlatformPage<RoleAssignment>>=>apiRequest("/api/admin/roles?scope=all&limit=40");
export const changePlatformRole=(body:Readonly<Record<string,unknown>>):Promise<RoleAssignment>=>apiRequest("/api/admin/roles",{method:"POST",body:JSON.stringify({...body,idempotency_key:crypto.randomUUID()})});
export const listTakeoverPlans=():Promise<PlatformPage<TakeoverPlan>>=>apiRequest("/api/admin/takeover-plans?scope=all&limit=20");
export const changeTakeoverPlan=(body:Readonly<Record<string,unknown>>):Promise<TakeoverPlan>=>apiRequest("/api/admin/takeover-plans",{method:"POST",body:JSON.stringify({...body,idempotency_key:crypto.randomUUID()})});
export const listAuditEvents = (filters: { permission?: string; action?: string; resourceType?: string; cursor?: string | null; limit?: number } = {}): Promise<PlatformPage<AuditEvent>> => {
  const params = new URLSearchParams({ limit: String(filters.limit ?? 40) });
  if (filters.permission) params.set("permission", filters.permission);
  if (filters.action) params.set("action", filters.action);
  if (filters.resourceType) params.set("resource_type", filters.resourceType);
  if (filters.cursor) params.set("cursor", filters.cursor);
  return apiRequest(`/api/admin/audit-events?${params.toString()}`);
};
export const getPolicySummary=():Promise<PolicySummary>=>apiRequest("/api/admin/policy-governance");
export const listPolicies=(collection:"brands"|"licenses"|"rules"):Promise<PlatformPage<PolicyResource>>=>apiRequest(`/api/admin/policy-governance/${collection}?scope=all&limit=40`);
export const createPolicyRule=(body:Readonly<Record<string,unknown>>):Promise<PolicyResource>=>apiRequest("/api/admin/policy-governance/rules",{method:"POST",body:JSON.stringify({...body,resource_id:crypto.randomUUID(),idempotency_key:crypto.randomUUID()})});
export const transitionPolicy=(collection:"brands"|"licenses"|"rules",id:string,status:string,reason:string):Promise<PolicyResource>=>apiRequest(`/api/admin/policy-governance/${collection}/${encodeURIComponent(id)}/status`,{method:"PATCH",body:JSON.stringify({status,reason,idempotency_key:crypto.randomUUID()})});
export const getExperienceSnapshot=():Promise<Record<string,unknown>>=>apiRequest("/api/admin/operations/experience");
export const getFunnelSnapshot=():Promise<Record<string,unknown>>=>apiRequest("/api/admin/operations/funnel?windowDays=30");
export const getAlertDelivery=():Promise<Record<string,unknown>>=>apiRequest("/api/admin/operations/alert-delivery?scope=all&limit=40");
export async function requeueAlertDelivery(jobId:string,expectedUpdatedAt:string,idempotencyKey:string):Promise<Record<string,unknown>>{const result=await apiRequestWithMetadata<Record<string,unknown>>(`/api/admin/operations/alert-delivery/jobs/${encodeURIComponent(jobId)}/requeue`,{method:"POST",headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify({reason:"Operator verified provider recovery",expected_updated_at:expectedUpdatedAt,idempotency_key:idempotencyKey})});if(result.idempotencyKey!==idempotencyKey||result.idempotencyReplayed===null)throw new Error("告警重排回执无效，请使用同一意图重试");return result.data;}
