const SCHEMA_ERROR_CODES=new Set(["PGRST202","PGRST204","PGRST205","42P01","42703","42883"]);
const PLATFORM_ROLES=new Set([
  "super_admin","merchant_reviewer","catalog_reviewer","catalog_operator",
  "order_operator","finance_operator","content_moderator","ai_operator","auditor",
]);
const ROLE_SCOPES=new Set(["all","effective","expired","revoked"]);
const TAKEOVER_SCOPES=new Set(["all","available","expired","activated","revoked"]);
const TAKEOVER_STATUSES=new Set(["armed","activated","revoked"]);
const OPEN_AFTER_SALE_STATUSES=new Set([
  "pending_merchant","awaiting_consumer","merchant_approved","pending_platform",
  "approved","approved_pending_refund",
]);
const OPERATING_ORDER_STATUSES=new Set(["paid","processing","shipped"]);

export function platformAdminReadError(message,statusCode,code) {
  return Object.assign(new Error(message),{ statusCode,code,expose:true });
}

export function isPlatformAdminReadSchemaUnavailable(cause) {
  const code=String(cause?.code || "");
  const message=String(cause?.message || "");
  return SCHEMA_ERROR_CODES.has(code)
    || (/platform_(overview_metrics|admin_role_assignment|admin_takeover|takeover)/i.test(message) && /does not exist|schema cache/i.test(message));
}

function text(value,maxLength,{ required=false }={}) {
  const normalized=String(value ?? "").trim();
  if (required && !normalized) {
    throw platformAdminReadError("平台管理员读模型数据不完整",503,"PLATFORM_ADMIN_READ_MODEL_INVALID");
  }
  return normalized.slice(0,maxLength) || null;
}

function timestamp(value,{ required=false }={}) {
  if (value === null || value === undefined || value === "") {
    if (required) throw platformAdminReadError("平台管理员读模型数据不完整",503,"PLATFORM_ADMIN_READ_MODEL_INVALID");
    return null;
  }
  const parsed=new Date(String(value));
  if (!Number.isFinite(parsed.getTime())) {
    throw platformAdminReadError("平台管理员读模型时间不正确",503,"PLATFORM_ADMIN_READ_MODEL_INVALID");
  }
  return parsed.toISOString();
}

function count(value) {
  const parsed=typeof value === "string" && /^\d+$/u.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw platformAdminReadError("平台总览聚合数据不完整",503,"PLATFORM_OVERVIEW_READ_MODEL_INVALID");
  }
  return parsed;
}

export function buildPlatformOverviewFromCollections({ stores,products,orders,afterSales,adjustments,generations,contentReports },now=Date.now()) {
  const qualificationWindow=now + 30 * 24 * 60 * 60 * 1000;
  const qualificationExpiring=(stores || []).filter(item => {
    if (item.status !== "active" || !item.qualification_expires_at) return false;
    const expiresAt=Date.parse(item.qualification_expires_at);
    return Number.isFinite(expiresAt) && expiresAt >= now && expiresAt <= qualificationWindow;
  }).length;
  return {
    generatedAt:new Date(now).toISOString(),
    merchants:{
      pending:(stores || []).filter(item => item.status === "pending").length,
      active:(stores || []).filter(item => item.status === "active").length,
      disabled:(stores || []).filter(item => item.status === "disabled").length,
      qualificationExpiring,
    },
    catalog:{ pendingReview:(products || []).filter(item => item.status === "pending_review").length },
    orders:{ operating:(orders || []).filter(item => OPERATING_ORDER_STATUSES.has(item.status)).length },
    afterSales:{ open:(afterSales || []).filter(item => OPEN_AFTER_SALE_STATUSES.has(item.status)).length },
    finance:{ exceptions:(adjustments || []).filter(item => ["draft","pending_review"].includes(item.status)).length },
    content:{ pendingReports:(contentReports || []).filter(item => ["pending","under_review"].includes(item.status)).length },
    ai:{ failedJobs:(generations || []).filter(item => item.status === "failed").length },
  };
}

export function platformOverviewMetricsRecord(row) {
  if (!row || typeof row !== "object" || Array.isArray(row)) {
    throw platformAdminReadError("平台总览聚合数据不完整",503,"PLATFORM_OVERVIEW_READ_MODEL_INVALID");
  }
  return {
    generatedAt:timestamp(row.generated_at,{ required:true }),
    merchants:{
      pending:count(row.merchants_pending),
      active:count(row.merchants_active),
      disabled:count(row.merchants_disabled),
      qualificationExpiring:count(row.merchants_qualification_expiring),
    },
    catalog:{ pendingReview:count(row.catalog_pending_review) },
    orders:{ operating:count(row.orders_operating) },
    afterSales:{ open:count(row.after_sales_open) },
    finance:{ exceptions:count(row.finance_exceptions) },
    content:{ pendingReports:count(row.content_pending_reports) },
    ai:{ failedJobs:count(row.ai_failed_jobs) },
  };
}

export function normalizePlatformRoleAssignmentScope(value) {
  const scope=String(value || "all");
  if (!ROLE_SCOPES.has(scope)) {
    throw platformAdminReadError("管理员授权筛选不正确",400,"PLATFORM_ROLE_ASSIGNMENT_SCOPE_INVALID");
  }
  return scope;
}

export function normalizePlatformRoleAssignmentCheckedAt(value,now=Date.now()) {
  if (value === null || value === undefined || value === "") return new Date(now).toISOString();
  const checkedAt=new Date(String(value));
  if (!Number.isFinite(checkedAt.getTime())) {
    throw platformAdminReadError("管理员授权核对时间不正确",400,"PLATFORM_ROLE_ASSIGNMENT_CHECKED_AT_INVALID");
  }
  return checkedAt.toISOString();
}

export function platformRoleAssignmentMatchesScope(item,scope,checkedAt) {
  const checked=Date.parse(checkedAt);
  const expires=item.expires_at ? Date.parse(item.expires_at) : Number.POSITIVE_INFINITY;
  if (scope === "effective") return item.status === "active" && expires > checked;
  if (scope === "expired") return item.status === "active" && expires <= checked;
  if (scope === "revoked") return item.status === "revoked";
  return true;
}

export function platformRoleAssignmentRecord(row) {
  if (!row || typeof row !== "object" || Array.isArray(row)
    || !PLATFORM_ROLES.has(String(row.role || ""))
    || !["active","revoked"].includes(String(row.status || ""))) {
    throw platformAdminReadError("管理员授权数据不完整",503,"PLATFORM_ROLE_ASSIGNMENT_READ_MODEL_INVALID");
  }
  const rawProfile=row.profile_summary ?? row.profiles;
  const profile=rawProfile && typeof rawProfile === "object" && !Array.isArray(rawProfile)
    ? {
        display_name:text(rawProfile.display_name,80),
        avatar_url:text(rawProfile.avatar_url,2048),
      }
    : null;
  return {
    id:text(row.id,240,{ required:true }),
    user_id:text(row.user_id,240,{ required:true }),
    role:String(row.role),
    status:String(row.status),
    reason:text(row.reason,500) || "",
    expires_at:timestamp(row.expires_at),
    created_at:timestamp(row.created_at,{ required:true }),
    revoked_at:timestamp(row.revoked_at),
    profiles:profile,
  };
}

export function normalizePlatformTakeoverScope(value) {
  const scope=String(value || "all");
  if (!TAKEOVER_SCOPES.has(scope)) {
    throw platformAdminReadError("备用接管筛选不正确",400,"PLATFORM_TAKEOVER_SCOPE_INVALID");
  }
  return scope;
}

export function normalizePlatformTakeoverCheckedAt(value,now=Date.now()) {
  if (value === null || value === undefined || value === "") return new Date(now).toISOString();
  const checkedAt=new Date(String(value));
  if (!Number.isFinite(checkedAt.getTime())) {
    throw platformAdminReadError("备用接管核对时间不正确",400,"PLATFORM_TAKEOVER_CHECKED_AT_INVALID");
  }
  return checkedAt.toISOString();
}

export function platformTakeoverPlanMatchesScope(item,scope,checkedAt) {
  const checked=Date.parse(checkedAt);
  const expires=Date.parse(item.expires_at);
  if (scope === "available") return item.status === "armed" && expires > checked;
  if (scope === "expired") return item.status === "armed" && expires <= checked;
  if (scope === "activated") return item.status === "activated";
  if (scope === "revoked") return item.status === "revoked";
  return true;
}

function takeoverBaseRecord(row,{ candidateRequired }) {
  if (!row || typeof row !== "object" || Array.isArray(row)
    || !TAKEOVER_STATUSES.has(String(row.status || ""))
    || !/^[A-Za-z0-9_-]{4}$/u.test(String(row.token_last4 || ""))) {
    throw platformAdminReadError("备用接管计划数据不完整",503,"PLATFORM_TAKEOVER_READ_MODEL_INVALID");
  }
  const candidateUserId=text(row.candidate_user_id,240,{ required:candidateRequired });
  const record={
    id:text(row.id,240,{ required:true }),
    status:String(row.status),
    token_last4:String(row.token_last4),
    reason:text(row.reason,500) || "",
    expires_at:timestamp(row.expires_at,{ required:true }),
    created_at:timestamp(row.created_at,{ required:true }),
  };
  return candidateRequired ? { candidate_user_id:candidateUserId,...record } : record;
}

export function platformTakeoverPlanRecord(row) {
  const record=takeoverBaseRecord(row,{ candidateRequired:true });
  const rawProfile=row.profile_summary ?? row.profiles;
  const profile=rawProfile && typeof rawProfile === "object" && !Array.isArray(rawProfile)
    ? {
        display_name:text(rawProfile.display_name,80),
        avatar_url:text(rawProfile.avatar_url,2048),
      }
    : null;
  return {
    ...record,
    activated_at:timestamp(row.activated_at),
    revoked_at:timestamp(row.revoked_at),
    profiles:profile,
  };
}

export function platformTakeoverEligibilityRecord(row,checkedAt) {
  const record=takeoverBaseRecord(row,{ candidateRequired:false });
  if (record.status !== "armed" || Date.parse(record.expires_at) <= Date.parse(checkedAt)) {
    throw platformAdminReadError("备用接管资格数据已失效",503,"PLATFORM_TAKEOVER_ELIGIBILITY_INVALID");
  }
  return record;
}
