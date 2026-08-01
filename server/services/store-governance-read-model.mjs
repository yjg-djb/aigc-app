const SCHEMA_ERROR_CODES=new Set(["PGRST202","PGRST204","PGRST205","42P01","42703","42883"]);
const UUID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const QUEUE_STATUSES=new Set(["pending","active","rejected","disabled"]);
const DETAIL_STATUSES=new Set(["draft",...QUEUE_STATUSES]);
const QUALIFICATION_STATES=new Set(["current","expiring","expired","missing"]);
const GOVERNANCE_ACTIONS=new Set(["approve","reject","disable","restore","qualification_update"]);

export function storeGovernanceReadError(message,statusCode,code) {
  return Object.assign(new Error(message),{ statusCode,code,expose:true });
}

export function isStoreGovernanceReadSchemaUnavailable(cause) {
  const code=String(cause?.code || "");
  const message=String(cause?.message || "");
  return SCHEMA_ERROR_CODES.has(code)
    || (/platform_store_governance|store governance/i.test(message) && /does not exist|schema cache/i.test(message));
}

export function requireDatabaseStoreGovernanceId(value) {
  const id=String(value || "");
  if (!UUID_PATTERN.test(id)) {
    throw storeGovernanceReadError("店铺标识不正确",400,"STORE_GOVERNANCE_ID_INVALID");
  }
  return id;
}

function text(value,maxLength,{ required=false }={}) {
  const normalized=String(value ?? "").trim();
  if (required && !normalized) {
    throw storeGovernanceReadError("商家治理数据不完整",503,"STORE_GOVERNANCE_READ_MODEL_INVALID");
  }
  return normalized.slice(0,maxLength) || null;
}

function timestamp(value,{ required=false }={}) {
  const parsed=new Date(String(value || ""));
  if (!Number.isFinite(parsed.getTime())) {
    if (required) throw storeGovernanceReadError("商家治理数据不完整",503,"STORE_GOVERNANCE_READ_MODEL_INVALID");
    return null;
  }
  return parsed.toISOString();
}

export function qualificationStateForStore(store,now=Date.now()) {
  const expiresAt=Date.parse(String(store?.qualification_expires_at || ""));
  if (!Number.isFinite(expiresAt)) return "missing";
  if (expiresAt <= now) return "expired";
  if (expiresAt <= now + 30 * 24 * 60 * 60 * 1000) return "expiring";
  return "current";
}

function applicationSummary(value) {
  const source=value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const categories=Array.isArray(source.product_categories)
    ? source.product_categories.map(item => text(item,80)).filter(Boolean).slice(0,20)
    : [];
  return {
    entity_type:["individual","company"].includes(source.entity_type) ? source.entity_type : undefined,
    entity_name:text(source.entity_name,160) || undefined,
    contact_name:text(source.contact_name,80) || undefined,
    contact_phone:text(source.contact_phone,64) || undefined,
    product_categories:categories,
  };
}

export function platformStoreGovernanceQueueRecord(row) {
  if (!row || typeof row !== "object" || Array.isArray(row) || !QUEUE_STATUSES.has(String(row.status || ""))) {
    throw storeGovernanceReadError("商家治理队列数据不完整",503,"STORE_GOVERNANCE_READ_MODEL_INVALID");
  }
  const qualificationState=String(row.qualification_state || qualificationStateForStore(row));
  if (!QUALIFICATION_STATES.has(qualificationState)) {
    throw storeGovernanceReadError("商家治理队列资质状态不正确",503,"STORE_GOVERNANCE_READ_MODEL_INVALID");
  }
  return {
    id:text(row.id,240,{ required:true }),
    name:text(row.name,160,{ required:true }),
    slug:text(row.slug,160,{ required:true }),
    store_type:["brand","creator","merchant"].includes(row.store_type) ? row.store_type : "merchant",
    logo_url:text(row.logo_url,2048),
    description:text(row.description,2000),
    status:String(row.status),
    submitted_at:timestamp(row.submitted_at),
    qualification_expires_at:timestamp(row.qualification_expires_at),
    qualification_state:qualificationState,
    updated_at:timestamp(row.updated_at || row.submitted_at || row.created_at,{ required:true }),
  };
}

export function platformStoreGovernanceDetailRecord(row) {
  if (!row || typeof row !== "object" || Array.isArray(row) || !DETAIL_STATUSES.has(String(row.status || ""))) {
    throw storeGovernanceReadError("商家治理详情数据不完整",503,"STORE_GOVERNANCE_READ_MODEL_INVALID");
  }
  return {
    id:text(row.id,240,{ required:true }),
    name:text(row.name,160,{ required:true }),
    slug:text(row.slug,160,{ required:true }),
    store_type:["brand","creator","merchant"].includes(row.store_type) ? row.store_type : "merchant",
    logo_url:text(row.logo_url,2048),
    description:text(row.description,2000),
    status:String(row.status),
    application:applicationSummary(row.application_summary || row.application),
    rejection_reason:text(row.rejection_reason,500),
    submitted_at:timestamp(row.submitted_at),
    reviewed_at:timestamp(row.reviewed_at),
    qualification_type:text(row.qualification_type,80),
    qualification_number:text(row.qualification_number,120),
    qualification_expires_at:timestamp(row.qualification_expires_at),
    qualification_verified_at:timestamp(row.qualification_verified_at),
    suspension_reason:text(row.suspension_reason,500),
    suspended_at:timestamp(row.suspended_at),
    restored_at:timestamp(row.restored_at),
    created_at:timestamp(row.created_at),
    updated_at:timestamp(row.updated_at || row.submitted_at || row.created_at,{ required:true }),
  };
}

export function platformStoreGovernanceEventRecord(row) {
  if (!row || typeof row !== "object" || Array.isArray(row) || !GOVERNANCE_ACTIONS.has(String(row.action || ""))) {
    throw storeGovernanceReadError("商家治理历史数据不完整",503,"STORE_GOVERNANCE_READ_MODEL_INVALID");
  }
  return {
    id:text(row.id,240,{ required:true }),
    store_id:text(row.store_id,240,{ required:true }),
    action:String(row.action),
    from_status:text(row.from_status,32,{ required:true }),
    to_status:text(row.to_status,32,{ required:true }),
    reason:text(row.reason,500),
    created_at:timestamp(row.created_at,{ required:true }),
  };
}
