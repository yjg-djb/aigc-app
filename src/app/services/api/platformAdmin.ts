import { apiRequest } from "./client";
import type { PlatformAdminAccess, PlatformAdminOverview, PlatformAdminRole, PlatformAdminTakeoverEligibility, PlatformAdminTakeoverPlan, PlatformAuditEventPage, PlatformAuditFilters, PlatformRoleAssignment, PlatformRoleAssignmentPage, PlatformRoleAssignmentScope, PlatformTakeoverPlanPage, PlatformTakeoverPlanScope } from "./types";

export function getPlatformAdminAccess(): Promise<PlatformAdminAccess> {
  return apiRequest<PlatformAdminAccess>("/api/admin/access");
}

export function getPlatformAdminOverview(): Promise<PlatformAdminOverview> {
  return apiRequest<PlatformAdminOverview>("/api/admin/overview");
}

export function listPlatformRoleAssignments(options: {
  scope?: PlatformRoleAssignmentScope;
  cursor?: string;
  checkedAt?: string;
  limit?: number;
} = {}): Promise<PlatformRoleAssignmentPage> {
  const params=new URLSearchParams({
    scope:options.scope || "all",
    limit:String(options.limit || 20),
  });
  if (options.cursor) params.set("cursor",options.cursor);
  if (options.checkedAt) params.set("checked_at",options.checkedAt);
  return apiRequest<PlatformRoleAssignmentPage>(`/api/admin/roles?${params.toString()}`);
}

export function changePlatformRole(input: {
  action: "assign" | "revoke";
  user_id: string;
  role: PlatformAdminRole;
  reason: string;
  expires_at?: string | null;
  idempotency_key?: string;
}): Promise<PlatformRoleAssignment> {
  return apiRequest<PlatformRoleAssignment>("/api/admin/roles", {
    method:"POST",
    body:JSON.stringify({ ...input, idempotency_key:input.idempotency_key || crypto.randomUUID() }),
  });
}

export function listPlatformAuditEvents(filters: PlatformAuditFilters = {}): Promise<PlatformAuditEventPage> {
  const params = new URLSearchParams();
  if (filters.permission) params.set("permission",filters.permission);
  if (filters.action) params.set("action",filters.action);
  if (filters.resourceType) params.set("resource_type",filters.resourceType);
  if (filters.resourceId) params.set("resource_id",filters.resourceId);
  if (filters.actorId) params.set("actor_id",filters.actorId);
  if (filters.from) params.set("from",filters.from);
  if (filters.to) params.set("to",filters.to);
  if (filters.cursor) params.set("cursor",filters.cursor);
  params.set("limit",String(filters.limit || 40));
  return apiRequest<PlatformAuditEventPage>(`/api/admin/audit-events?${params.toString()}`);
}

export function listPlatformTakeoverPlans(options: {
  scope?: PlatformTakeoverPlanScope;
  cursor?: string;
  checkedAt?: string;
  limit?: number;
} = {}): Promise<PlatformTakeoverPlanPage> {
  const params=new URLSearchParams({ scope:options.scope || "all",limit:String(options.limit || 20) });
  if (options.cursor) params.set("cursor",options.cursor);
  if (options.checkedAt) params.set("checked_at",options.checkedAt);
  return apiRequest<PlatformTakeoverPlanPage>(`/api/admin/takeover-plans?${params.toString()}`);
}

export async function listTakeoverEligibility(): Promise<PlatformAdminTakeoverEligibility[]> {
  return (await apiRequest<{items:PlatformAdminTakeoverEligibility[]}>("/api/admin/takeover-eligibility")).items;
}

export function armPlatformTakeoverPlan(input:{candidate_user_id:string;reason:string;expires_at:string;activation_token:string;idempotency_key?:string}):Promise<PlatformAdminTakeoverPlan> {
  return apiRequest<PlatformAdminTakeoverPlan>("/api/admin/takeover-plans",{method:"POST",body:JSON.stringify({action:"arm",...input,idempotency_key:input.idempotency_key || crypto.randomUUID()})});
}

export function revokePlatformTakeoverPlan(input:{plan_id:string;reason:string;idempotency_key?:string}):Promise<PlatformAdminTakeoverPlan> {
  return apiRequest<PlatformAdminTakeoverPlan>("/api/admin/takeover-plans",{method:"POST",body:JSON.stringify({action:"revoke",...input,idempotency_key:input.idempotency_key || crypto.randomUUID()})});
}

export function activatePlatformTakeover(input:{activation_token:string;idempotency_key?:string}):Promise<{activated:boolean;plan:PlatformAdminTakeoverPlan}> {
  return apiRequest<{activated:boolean;plan:PlatformAdminTakeoverPlan}>("/api/admin/takeover-activate",{method:"POST",body:JSON.stringify({...input,idempotency_key:input.idempotency_key || crypto.randomUUID()})});
}
