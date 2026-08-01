const SCHEMA_ERROR_CODES=new Set(["PGRST202","PGRST204","PGRST205","42P01","42703","42883"]);
const BRAND_STATUSES=new Set(["pending","active","suspended","rejected"]);
const LICENSE_STATUSES=new Set(["draft","pending","active","expired","revoked","rejected"]);
const RULE_STATUSES=new Set(["active","disabled"]);
const MATCH_MODES=new Set(["exact","contains"]);
const RULE_SCOPES=new Set(["product","content","ai"]);
const DECISIONS=new Set(["monitor","review","block"]);
const COLLECTION_SCOPES=Object.freeze({
  brands:new Set(["all","pending","active","suspended","rejected"]),
  licenses:new Set(["all","effective","expiring","expired","draft","pending","revoked","rejected"]),
  rules:new Set(["all","active","disabled"]),
});

export function policyGovernanceReadError(message,statusCode,code) {
  return Object.assign(new Error(message),{ statusCode,code,expose:true });
}

export function isPolicyGovernanceSchemaUnavailable(cause) {
  const code=String(cause?.code || "");
  const message=String(cause?.message || "");
  return SCHEMA_ERROR_CODES.has(code)
    || (/policy_governance|brand_registry|ip_license|product_rights|sensitive_(?:term|policy)/i.test(message)
      && /does not exist|schema cache/i.test(message));
}

function text(value,maxLength,{ required=false }={}) {
  const normalized=String(value ?? "").trim();
  if (required && !normalized) {
    throw policyGovernanceReadError("治理读模型数据不完整",503,"POLICY_GOVERNANCE_READ_MODEL_INVALID");
  }
  return normalized.slice(0,maxLength) || null;
}

function timestamp(value,{ required=false }={}) {
  if (value === null || value === undefined || value === "") {
    if (required) throw policyGovernanceReadError("治理读模型时间不完整",503,"POLICY_GOVERNANCE_READ_MODEL_INVALID");
    return null;
  }
  const parsed=new Date(String(value));
  if (!Number.isFinite(parsed.getTime())) {
    throw policyGovernanceReadError("治理读模型时间不正确",503,"POLICY_GOVERNANCE_READ_MODEL_INVALID");
  }
  return parsed.toISOString();
}

function stringArray(value,allowed,maxItems,maxLength=120) {
  if (!Array.isArray(value) || value.length > maxItems) {
    throw policyGovernanceReadError("治理读模型列表字段不完整",503,"POLICY_GOVERNANCE_READ_MODEL_INVALID");
  }
  const items=[...new Set(value.map(item => String(item || "").trim()).filter(Boolean))]
    .map(item => item.slice(0,maxLength));
  if (allowed && items.some(item => !allowed.has(item))) {
    throw policyGovernanceReadError("治理读模型枚举不正确",503,"POLICY_GOVERNANCE_READ_MODEL_INVALID");
  }
  return items;
}

function count(value) {
  const parsed=typeof value === "string" && /^\d+$/u.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw policyGovernanceReadError("治理汇总数据不完整",503,"POLICY_GOVERNANCE_SUMMARY_INVALID");
  }
  return parsed;
}

export function normalizePolicyGovernanceScope(collection,value) {
  const scopes=COLLECTION_SCOPES[collection];
  const scope=String(value || "all");
  if (!scopes || !scopes.has(scope)) {
    throw policyGovernanceReadError("治理状态筛选不正确",400,"POLICY_GOVERNANCE_SCOPE_INVALID");
  }
  return scope;
}

export function normalizePolicyGovernanceCheckedAt(value,now=Date.now()) {
  if (value === null || value === undefined || value === "") return new Date(now).toISOString();
  const checkedAt=new Date(String(value));
  if (!Number.isFinite(checkedAt.getTime())) {
    throw policyGovernanceReadError("治理核对时间不正确",400,"POLICY_GOVERNANCE_CHECKED_AT_INVALID");
  }
  return checkedAt.toISOString();
}

export function policyGovernanceSummaryRecord(row) {
  if (!row || typeof row !== "object" || Array.isArray(row)) {
    throw policyGovernanceReadError("治理汇总数据不完整",503,"POLICY_GOVERNANCE_SUMMARY_INVALID");
  }
  return {
    checkedAt:timestamp(row.checked_at,{ required:true }),
    activeBrands:count(row.active_brands),
    pendingBrands:count(row.pending_brands),
    activeLicenses:count(row.active_licenses),
    expiringLicenses:count(row.expiring_licenses),
    activeRules:count(row.active_rules),
  };
}

export function buildPolicyGovernanceSummary({ brands,licenses,rules },checkedAt) {
  const checked=Date.parse(checkedAt);
  const warning=checked + 30 * 24 * 60 * 60 * 1000;
  return {
    checkedAt,
    activeBrands:(brands || []).filter(item => item.status === "active").length,
    pendingBrands:(brands || []).filter(item => item.status === "pending").length,
    activeLicenses:(licenses || []).filter(item => item.status === "active" && Date.parse(item.starts_at) <= checked && Date.parse(item.expires_at) > checked).length,
    expiringLicenses:(licenses || []).filter(item => item.status === "active" && Date.parse(item.expires_at) > checked && Date.parse(item.expires_at) <= warning).length,
    activeRules:(rules || []).filter(item => item.status === "active").length,
  };
}

export function brandRegistryRecord(row) {
  if (!row || typeof row !== "object" || Array.isArray(row) || !BRAND_STATUSES.has(String(row.status || ""))) {
    throw policyGovernanceReadError("品牌治理数据不完整",503,"BRAND_REGISTRY_READ_MODEL_INVALID");
  }
  return {
    id:text(row.id,240,{ required:true }),
    name:text(row.name,120,{ required:true }),
    aliases:stringArray(row.aliases || [],null,20),
    logo_url:text(row.logo_url,2048),
    owner_entity_name:text(row.owner_entity_name,200,{ required:true }),
    owner_store_id:text(row.owner_store_id,240,{ required:true }),
    status:String(row.status),
    verification_note:text(row.verification_note,500),
    created_at:timestamp(row.created_at,{ required:true }),
    updated_at:timestamp(row.updated_at,{ required:true }),
  };
}

export function ipLicenseGrantRecord(row) {
  if (!row || typeof row !== "object" || Array.isArray(row) || !LICENSE_STATUSES.has(String(row.status || ""))) {
    throw policyGovernanceReadError("IP 授权数据不完整",503,"IP_LICENSE_READ_MODEL_INVALID");
  }
  return {
    id:text(row.id,240,{ required:true }),
    brand_id:text(row.brand_id,240),
    ip_name:text(row.ip_name,160,{ required:true }),
    licensor_name:text(row.licensor_name,200,{ required:true }),
    licensee_store_id:text(row.licensee_store_id,240,{ required:true }),
    territories:stringArray(row.territories || [],null,30),
    channels:stringArray(row.channels || [],null,20),
    category_ids:stringArray(row.category_ids || [],null,100,240),
    starts_at:timestamp(row.starts_at,{ required:true }),
    expires_at:timestamp(row.expires_at,{ required:true }),
    status:String(row.status),
    evidence_attached:Boolean(row.evidence_attached ?? row.evidence_object_path),
    license_reference:text(row.license_reference,120,{ required:true }),
    review_note:text(row.review_note,500),
    created_at:timestamp(row.created_at,{ required:true }),
    updated_at:timestamp(row.updated_at,{ required:true }),
  };
}

export function sensitiveTermRuleRecord(row) {
  if (!row || typeof row !== "object" || Array.isArray(row)
    || !RULE_STATUSES.has(String(row.status || ""))
    || !MATCH_MODES.has(String(row.match_mode || ""))
    || !DECISIONS.has(String(row.decision || ""))) {
    throw policyGovernanceReadError("敏感词规则数据不完整",503,"SENSITIVE_TERM_RULE_READ_MODEL_INVALID");
  }
  const version=Number(row.version);
  if (!Number.isSafeInteger(version) || version < 1) {
    throw policyGovernanceReadError("敏感词规则版本不正确",503,"SENSITIVE_TERM_RULE_READ_MODEL_INVALID");
  }
  return {
    id:text(row.id,240,{ required:true }),
    term:text(row.term,120,{ required:true }),
    match_mode:String(row.match_mode),
    scopes:stringArray(row.scopes,RULE_SCOPES,3),
    decision:String(row.decision),
    status:String(row.status),
    note:text(row.note,500),
    version,
    created_at:timestamp(row.created_at,{ required:true }),
    updated_at:timestamp(row.updated_at,{ required:true }),
  };
}

export function policyGovernanceRecord(collection,row) {
  if (collection === "brands") return brandRegistryRecord(row);
  if (collection === "licenses") return ipLicenseGrantRecord(row);
  if (collection === "rules") return sensitiveTermRuleRecord(row);
  throw policyGovernanceReadError("治理资源类型不正确",400,"POLICY_GOVERNANCE_COLLECTION_INVALID");
}

export function policyGovernanceMatchesScope(collection,item,scope,checkedAt) {
  if (scope === "all") return true;
  if (collection === "brands" || collection === "rules") return item.status === scope;
  const checked=Date.parse(checkedAt);
  const expires=Date.parse(item.expires_at);
  const starts=Date.parse(item.starts_at);
  if (scope === "effective") return item.status === "active" && starts <= checked && expires > checked;
  if (scope === "expiring") return item.status === "active" && expires > checked && expires <= checked + 30 * 24 * 60 * 60 * 1000;
  if (scope === "expired") return item.status === "expired" || (item.status === "active" && expires <= checked);
  return item.status === scope;
}

export function paginatePolicyLicenses(items,{ cursor=null,limit }) {
  const rows=[...(items || [])].sort((left,right) => (
    String(left.expires_at).localeCompare(String(right.expires_at))
    || String(left.id).localeCompare(String(right.id))
  ));
  const after=cursor ? rows.filter(item => (
    item.expires_at > cursor.at || (item.expires_at === cursor.at && item.id > cursor.id)
  )) : rows;
  const page=after.slice(0,limit + 1);
  const hasMore=page.length > limit;
  const visible=page.slice(0,limit);
  return { items:visible,hasMore,last:hasMore && visible.length ? visible.at(-1) : null };
}
