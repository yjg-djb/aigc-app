import crypto from "node:crypto";

import { requirePlatformPermission, requireStoreManager } from "../auth.mjs";
import { configured } from "../config.mjs";
import { readJsonBody, send } from "../http.mjs";
import { readLocalDb, supabaseRequest, writeLocalDb } from "../repositories/data.mjs";
import { normalizePolicyText } from "../services/policy-governance.mjs";
import {
  buildPolicyGovernanceSummary,
  isPolicyGovernanceSchemaUnavailable,
  normalizePolicyGovernanceCheckedAt,
  normalizePolicyGovernanceScope,
  paginatePolicyLicenses,
  policyGovernanceMatchesScope,
  policyGovernanceReadError,
  policyGovernanceRecord,
  policyGovernanceSummaryRecord,
} from "../services/policy-governance-read-model.mjs";
import {
  decodePlatformQueueCursor,
  encodePlatformQueueCursor,
  normalizePlatformQueuePageSize,
  paginatePlatformQueue,
} from "../services/platform-queue-pagination.mjs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const EVIDENCE_PATH_PATTERN = /^ip-license-evidence\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}){0,4}$/iu;
const RESOURCE_CONFIG = Object.freeze({
  brands:{ type:"brand",local:"brandRegistry",listRpc:"list_brand_registry_v1",detailRpc:"get_brand_registry_v1",cursorField:"updated_at",statuses:new Set(["pending","active","suspended","rejected"]) },
  licenses:{ type:"ip_license",local:"ipLicenseGrants",listRpc:"list_ip_license_grants_v1",detailRpc:"get_ip_license_grant_v1",cursorField:"expires_at",statuses:new Set(["draft","pending","active","expired","revoked","rejected"]) },
  rules:{ type:"sensitive_term",local:"sensitiveTermRules",listRpc:"list_sensitive_term_rules_v1",detailRpc:"get_sensitive_term_rule_v1",cursorField:"updated_at",statuses:new Set(["active","disabled"]) },
});

function httpError(message, statusCode = 400, code) {
  return Object.assign(new Error(message), { statusCode, code });
}

function stringList(value, maxItems = 20) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(item => String(item || "").trim()).filter(Boolean))].slice(0, maxItems);
}

function requiredText(value, label, maxLength) {
  const text = String(value || "").trim();
  if (!text || text.length > maxLength) throw httpError(`${label}不能为空且不能超过 ${maxLength} 个字符`);
  return text;
}

function optionalHttpUrl(value) {
  const url = String(value || "").trim();
  if (!url) return null;
  if (url.length > 2048 || !/^https?:\/\//iu.test(url)) throw httpError("品牌标志地址必须是 HTTP 或 HTTPS 地址");
  return url;
}

function normalizePayload(collection, body) {
  if (collection === "brands") {
    const name = requiredText(body.name, "品牌名称", 120);
    const ownerStoreId = String(body.owner_store_id || "");
    if (!UUID_PATTERN.test(ownerStoreId)) throw httpError("品牌权利店铺不正确");
    return {
      name,
      normalized_name:normalizePolicyText(name),
      aliases:stringList(body.aliases),
      logo_url:optionalHttpUrl(body.logo_url),
      owner_entity_name:requiredText(body.owner_entity_name, "权利主体", 200),
      owner_store_id:ownerStoreId,
      status:"pending",
    };
  }
  if (collection === "licenses") {
    const startsAt = new Date(body.starts_at);
    const expiresAt = new Date(body.expires_at);
    const storeId = String(body.licensee_store_id || "");
    const brandId = String(body.brand_id || "");
    const evidencePath = String(body.evidence_object_path || "").trim();
    if (!UUID_PATTERN.test(storeId) || (brandId && !UUID_PATTERN.test(brandId))) throw httpError("授权品牌或被授权店铺不正确");
    if (!Number.isFinite(startsAt.getTime()) || !Number.isFinite(expiresAt.getTime()) || expiresAt <= startsAt) throw httpError("授权起止时间不正确");
    if (evidencePath && !EVIDENCE_PATH_PATTERN.test(evidencePath)) throw httpError("授权材料必须使用平台私有存储路径");
    return {
      brand_id:brandId || null,
      ip_name:requiredText(body.ip_name, "授权 IP 名称", 160),
      licensor_name:requiredText(body.licensor_name, "授权方", 200),
      licensee_store_id:storeId,
      territories:stringList(body.territories, 30),
      channels:stringList(body.channels, 20),
      category_ids:stringList(body.category_ids, 100).filter(item => UUID_PATTERN.test(item)),
      starts_at:startsAt.toISOString(),
      expires_at:expiresAt.toISOString(),
      status:"pending",
      evidence_object_path:evidencePath || null,
      license_reference:requiredText(body.license_reference, "授权编号", 120),
    };
  }
  const term = requiredText(body.term, "规则词", 120);
  const scopes = stringList(body.scopes, 3);
  if (!scopes.length || scopes.some(scope => !["product","content","ai"].includes(scope))) throw httpError("规则适用范围不正确");
  if (!["exact","contains"].includes(body.match_mode)) throw httpError("规则匹配方式不正确");
  if (!["monitor","review","block"].includes(body.decision)) throw httpError("规则处置方式不正确");
  return {
    term,
    normalized_term:normalizePolicyText(term),
    match_mode:body.match_mode,
    scopes,
    decision:body.decision,
    status:"active",
  };
}

async function loadPolicySummary(checkedAt) {
  if (!configured.database) {
    const db=await readLocalDb();
    return buildPolicyGovernanceSummary({
      brands:db.brandRegistry || [],licenses:db.ipLicenseGrants || [],rules:db.sensitiveTermRules || [],
    },checkedAt);
  }
  try {
    const rows=await supabaseRequest("rpc/get_policy_governance_summary_v1",{
      method:"POST",body:{ p_checked_at:checkedAt },
    });
    return policyGovernanceSummaryRecord(Array.isArray(rows) ? rows[0] : rows);
  } catch (error) {
    if (isPolicyGovernanceSchemaUnavailable(error)) {
      throw policyGovernanceReadError("治理汇总数据库读模型尚未就绪",503,"POLICY_GOVERNANCE_SCHEMA_UNAVAILABLE");
    }
    throw error;
  }
}

async function getDatabasePolicyResource(collection,resourceId) {
  const config=RESOURCE_CONFIG[collection];
  try {
    const rows=await supabaseRequest(`rpc/${config.detailRpc}`,{
      method:"POST",body:{ p_resource_id:resourceId },
    });
    const row=Array.isArray(rows) ? rows[0] : rows;
    if (!row) throw policyGovernanceReadError("治理资源不存在",503,"POLICY_GOVERNANCE_READ_MODEL_INVALID");
    return policyGovernanceRecord(collection,row);
  } catch (error) {
    if (isPolicyGovernanceSchemaUnavailable(error)) {
      throw policyGovernanceReadError("治理资源数据库读模型尚未就绪",503,"POLICY_GOVERNANCE_SCHEMA_UNAVAILABLE");
    }
    throw error;
  }
}

async function loadMerchantPolicyOptions(storeId,checkedAt) {
  if (configured.database) {
    try {
      const result=await supabaseRequest("rpc/get_merchant_policy_options_v1",{
        method:"POST",body:{ p_store_id:storeId,p_checked_at:checkedAt },
      });
      const payload=Array.isArray(result) ? result[0] : result;
      if (!payload || !Array.isArray(payload.brands) || !Array.isArray(payload.licenses)) {
        throw policyGovernanceReadError("商家治理选项数据不完整",503,"POLICY_GOVERNANCE_READ_MODEL_INVALID");
      }
      return {
        brands:payload.brands.map(row => policyGovernanceRecord("brands",row)),
        licenses:payload.licenses.map(row => policyGovernanceRecord("licenses",row)),
      };
    } catch (error) {
      if (isPolicyGovernanceSchemaUnavailable(error)) {
        throw policyGovernanceReadError("商家治理选项数据库读模型尚未就绪",503,"POLICY_GOVERNANCE_SCHEMA_UNAVAILABLE");
      }
      throw error;
    }
  }
  const db=await readLocalDb();
  return {
    brands:(db.brandRegistry || []).filter(item => item.status === "active").map(row => policyGovernanceRecord("brands",row)),
    licenses:(db.ipLicenseGrants || []).filter(item => item.licensee_store_id === storeId && item.status === "active" && item.evidence_object_path && Date.parse(item.starts_at) <= Date.parse(checkedAt) && Date.parse(item.expires_at) > Date.parse(checkedAt)).map(row => policyGovernanceRecord("licenses",row)),
  };
}

async function loadPolicyCollectionPage(collection,{ scope,checkedAt,cursor,limit,cursorScope }) {
  const config=RESOURCE_CONFIG[collection];
  if (configured.database) {
    const cursorArguments=collection === "licenses"
      ? { p_after_at:cursor?.at || null,p_after_id:cursor?.id || null }
      : { p_before_at:cursor?.at || null,p_before_id:cursor?.id || null };
    try {
      const rows=await supabaseRequest(`rpc/${config.listRpc}`,{
        method:"POST",
        body:{
          p_scope:scope,
          ...(collection === "licenses" ? { p_checked_at:checkedAt } : {}),
          ...cursorArguments,
          p_limit:limit + 1,
        },
      });
      const page=(rows || []).map(row => policyGovernanceRecord(collection,row));
      const hasMore=page.length > limit;
      const items=page.slice(0,limit);
      const last=hasMore ? items.at(-1) : null;
      return {
        items,has_more:hasMore,checked_at:checkedAt,
        next_cursor:last ? encodePlatformQueueCursor({
          scope:cursorScope,at:last[config.cursorField],id:last.id,
        }) : null,
      };
    } catch (error) {
      if (isPolicyGovernanceSchemaUnavailable(error)) {
        throw policyGovernanceReadError("治理列表数据库读模型尚未就绪",503,"POLICY_GOVERNANCE_SCHEMA_UNAVAILABLE");
      }
      throw error;
    }
  }
  const db=await readLocalDb();
  const scoped=(db[config.local] || [])
    .map(row => policyGovernanceRecord(collection,row))
    .filter(item => policyGovernanceMatchesScope(collection,item,scope,checkedAt));
  const page=collection === "licenses"
    ? paginatePolicyLicenses(scoped,{ cursor,limit })
    : paginatePlatformQueue(scoped,{ cursor,limit,getAt:item => item[config.cursorField] });
  return {
    items:page.items,has_more:page.hasMore,checked_at:checkedAt,
    next_cursor:page.last ? encodePlatformQueueCursor({
      scope:cursorScope,at:page.last[config.cursorField],id:page.last.id,
    }) : null,
  };
}

export async function handlePolicyGovernanceRoutes(req, res, url) {
  if (url.pathname === "/api/admin/policy-governance" && req.method === "GET") {
    await requirePlatformPermission(req, "platform.policy.read");
    const checkedAt=normalizePolicyGovernanceCheckedAt(url.searchParams.get("checked_at"));
    return send(res,200,{ summary:await loadPolicySummary(checkedAt) });
  }

  const collectionMatch=url.pathname.match(/^\/api\/admin\/policy-governance\/(brands|licenses|rules)$/u);
  if (collectionMatch && req.method === "GET") {
    await requirePlatformPermission(req,"platform.policy.read");
    const collection=collectionMatch[1];
    const scope=normalizePolicyGovernanceScope(collection,url.searchParams.get("scope"));
    const limit=normalizePlatformQueuePageSize(url.searchParams.get("limit"));
    const checkedAt=normalizePolicyGovernanceCheckedAt(url.searchParams.get("checked_at"));
    const cursorScope=`policy-governance:${collection}:${scope}:${checkedAt}`;
    const cursor=decodePlatformQueueCursor(url.searchParams.get("cursor"),cursorScope);
    return send(res,200,await loadPolicyCollectionPage(collection,{
      scope,checkedAt,cursor,limit,cursorScope,
    }));
  }

  if (url.pathname === "/api/merchant/policy-options" && req.method === "GET") {
    const { store } = await requireStoreManager(req);
    const checkedAt=normalizePolicyGovernanceCheckedAt(null);
    const data=await loadMerchantPolicyOptions(store.id,checkedAt);
    const licensedBrandIds=new Set(data.licenses.map(license => license.brand_id).filter(Boolean));
    return send(res, 200, {
      checked_at:checkedAt,
      brands:data.brands.filter(item => item.owner_store_id === store.id || licensedBrandIds.has(item.id)),
      licenses:data.licenses,
    });
  }

  if (collectionMatch && req.method === "POST") {
    const collection = collectionMatch[1], config = RESOURCE_CONFIG[collection];
    const { user:actor } = await requirePlatformPermission(req, "platform.policy.manage");
    const body = await readJsonBody(req);
    const payload = normalizePayload(collection, body);
    const reason = requiredText(body.reason, "创建说明", 500);
    if (reason.length < 4) throw httpError("创建说明至少需要 4 个字符");
    const sourceEventKey = String(body.idempotency_key || "").trim();
    if (sourceEventKey.length < 8 || sourceEventKey.length > 160) throw httpError("幂等键不正确");
    const id = String(body.resource_id || "").toLowerCase();
    if (!UUID_PATTERN.test(id)) throw httpError("治理资源 ID 不正确");
    if (configured.database) {
      const result = await supabaseRequest("rpc/create_policy_resource_idempotent", { method:"POST", body:{ p_resource_type:config.type,p_resource_id:id,p_actor_id:actor.id,p_payload:payload,p_reason:reason,p_source_event_key:sourceEventKey } });
      const resourceId = Array.isArray(result) ? result[0] : result;
      return send(res,201,await getDatabasePolicyResource(collection,resourceId));
    }
    const db = await readLocalDb();
    db[config.local] ||= []; db.policyGovernanceEvents ||= []; db.platformAdminAuditEvents ||= [];
    const replay = db.policyGovernanceEvents.find(item => item.source_event_key === sourceEventKey);
    if (replay) {
      if (replay.resource_type !== config.type) throw httpError("幂等键已用于其他治理操作",409,"POLICY_GOVERNANCE_IDEMPOTENCY_CONFLICT");
      const existing = db[config.local].find(item => item.id === replay.resource_id);
      return send(res,200,policyGovernanceRecord(collection,existing));
    }
    const now = new Date().toISOString();
    const record = { id, ...payload, created_by:actor.id, reviewed_by:null, reviewed_at:null, created_at:now, updated_at:now, ...(collection === "rules" ? { version:1,note:reason } : collection === "brands" ? { verification_note:reason } : { review_note:reason }) };
    db[config.local].unshift(record);
    db.policyGovernanceEvents.unshift({ id:crypto.randomUUID(),resource_type:config.type,resource_id:id,actor_id:actor.id,action:"create",from_status:null,to_status:record.status,reason,source_event_key:sourceEventKey,before_state:{},after_state:{status:record.status},created_at:now });
    db.platformAdminAuditEvents.unshift({ id:crypto.randomUUID(),actor_id:actor.id,permission:"platform.policy.manage",action:`${config.type}.create`,resource_type:config.type,resource_id:id,source_event_key:`${sourceEventKey}:audit`,reason,before_state:{},after_state:{status:record.status},metadata:{},created_at:now });
    await writeLocalDb(db);
    return send(res,201,policyGovernanceRecord(collection,record));
  }

  const transitionMatch = url.pathname.match(/^\/api\/admin\/policy-governance\/(brands|licenses|rules)\/([0-9a-f-]{36})\/status$/iu);
  if (transitionMatch && req.method === "PATCH") {
    const collection = transitionMatch[1], resourceId = transitionMatch[2].toLowerCase(), config = RESOURCE_CONFIG[collection];
    const { user:actor } = await requirePlatformPermission(req, "platform.policy.manage");
    const body = await readJsonBody(req), status = String(body.status || ""), reason = String(body.reason || "").trim(), sourceEventKey = String(body.idempotency_key || "").trim();
    if (!config.statuses.has(status) || reason.length < 4 || sourceEventKey.length < 8 || sourceEventKey.length > 160) throw httpError("治理状态、原因或幂等键不正确");
    if (configured.database) {
      await supabaseRequest("rpc/transition_policy_resource_idempotent", { method:"POST", body:{ p_resource_type:config.type,p_resource_id:resourceId,p_actor_id:actor.id,p_to_status:status,p_reason:reason,p_source_event_key:sourceEventKey } });
      return send(res,200,await getDatabasePolicyResource(collection,resourceId));
    }
    const db = await readLocalDb();
    db[config.local] ||= []; db.policyGovernanceEvents ||= []; db.platformAdminAuditEvents ||= [];
    const replay = db.policyGovernanceEvents.find(item => item.source_event_key === sourceEventKey);
    if (replay) {
      if (replay.resource_type !== config.type || replay.resource_id !== resourceId || replay.to_status !== status) {
        throw httpError("幂等键已用于其他治理操作",409,"POLICY_GOVERNANCE_IDEMPOTENCY_CONFLICT");
      }
      const existing = db[config.local].find(item => item.id === resourceId);
      return send(res,200,policyGovernanceRecord(collection,existing));
    }
    const index = db[config.local].findIndex(item => item.id === resourceId);
    if (index < 0) throw httpError("治理资源不存在",404);
    if (collection === "licenses" && status === "active" && (Date.parse(db[config.local][index].starts_at) > Date.now() || Date.parse(db[config.local][index].expires_at) <= Date.now() || !db[config.local][index].evidence_object_path)) throw httpError("授权尚未生效、已经过期或缺少私有凭证",409);
    const before = db[config.local][index], now = new Date().toISOString();
    const updated = { ...before,status,updated_at:now,reviewed_by:actor.id,reviewed_at:now,...(collection === "rules" ? { version:Number(before.version || 1) + 1 } : {}) };
    db[config.local][index] = updated;
    db.policyGovernanceEvents.unshift({ id:crypto.randomUUID(),resource_type:config.type,resource_id:resourceId,actor_id:actor.id,action:"status_transition",from_status:before.status,to_status:status,reason,source_event_key:sourceEventKey,before_state:{status:before.status},after_state:{status},created_at:now });
    db.platformAdminAuditEvents.unshift({ id:crypto.randomUUID(),actor_id:actor.id,permission:"platform.policy.manage",action:`${config.type}.status_transition`,resource_type:config.type,resource_id:resourceId,source_event_key:`${sourceEventKey}:audit`,reason,before_state:{status:before.status},after_state:{status},metadata:{},created_at:now });
    await writeLocalDb(db);
    return send(res,200,policyGovernanceRecord(collection,updated));
  }
  return false;
}
