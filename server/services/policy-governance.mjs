import crypto from "node:crypto";

import { configured } from "../config.mjs";
import { readLocalDb, supabaseRequest } from "../repositories/data.mjs";
import { isPolicyGovernanceSchemaUnavailable } from "./policy-governance-read-model.mjs";

const DECISION_WEIGHT = Object.freeze({ allow:0, monitor:1, review:2, block:3 });
const POLICY_SCOPES = new Set(["product", "content", "ai"]);
const POLICY_DECISIONS = new Set(Object.keys(DECISION_WEIGHT));
const MAX_POLICY_TEXT_LENGTH = 32768;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const PRODUCT_RIGHTS_SUCCESS_REASONS = new Set(["unbranded","verified_brand","active_license"]);
const PRODUCT_RIGHTS_ERRORS = Object.freeze({
  brand_not_active:{ message:"所选品牌尚未通过平台核验",code:"BRAND_NOT_ACTIVE" },
  brand_license_required:{ message:"当前店铺不是该品牌权利店铺，请绑定有效授权",code:"BRAND_LICENSE_REQUIRED" },
  ip_license_not_active:{ message:"所选 IP 授权当前不可用",code:"IP_LICENSE_NOT_ACTIVE" },
  ip_license_evidence_missing:{ message:"所选 IP 授权缺少私有凭证",code:"IP_LICENSE_EVIDENCE_MISSING" },
  ip_license_not_effective:{ message:"所选 IP 授权不属于当前店铺或不在有效期内",code:"IP_LICENSE_NOT_EFFECTIVE" },
  ip_license_brand_mismatch:{ message:"品牌与 IP 授权不匹配",code:"IP_LICENSE_BRAND_MISMATCH" },
  ip_license_category_mismatch:{ message:"所选 IP 授权不覆盖当前商品类目",code:"IP_LICENSE_CATEGORY_MISMATCH" },
});

function policyEnforcementError(message,statusCode,code) {
  return Object.assign(new Error(message),{ statusCode,code,expose:true });
}

function assertPolicyScope(scope) {
  if (!POLICY_SCOPES.has(scope)) {
    throw policyEnforcementError("规则适用范围不正确",400,"SENSITIVE_POLICY_SCOPE_INVALID");
  }
}

function assertPolicyTextLength(text) {
  if (text.length > MAX_POLICY_TEXT_LENGTH) {
    throw policyEnforcementError("待审核文本超过安全评估长度限制",413,"SENSITIVE_POLICY_TEXT_TOO_LARGE");
  }
}

function policyReadModelInvalid(message="策略执行数据库读模型返回无效数据") {
  return policyEnforcementError(message,503,"POLICY_ENFORCEMENT_READ_MODEL_INVALID");
}

function policySchemaUnavailable() {
  return policyEnforcementError("策略执行数据库读模型尚未就绪",503,"POLICY_ENFORCEMENT_SCHEMA_UNAVAILABLE");
}

function rpcRow(result) {
  return Array.isArray(result) ? result[0] : result;
}

function safeCount(value) {
  const count = typeof value === "string" && /^\d+$/u.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(count) || count < 0) throw policyReadModelInvalid();
  return count;
}

function localPolicyVersion(rules,scope) {
  const snapshot = (rules || [])
    .filter(rule => rule.status === "active" && rule.scopes?.includes(scope))
    .map(rule => [String(rule.id || ""),Number(rule.version || 1),normalizePolicyText(rule.normalized_term || rule.term),rule.match_mode,rule.decision])
    .sort((left,right) => left[0].localeCompare(right[0]));
  return crypto.createHash("md5").update(JSON.stringify(snapshot)).digest("hex");
}

export function normalizePolicyText(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLocaleLowerCase("zh-CN")
    .replace(/\s+/gu, " ")
    .trim();
}

export function matchSensitiveRules(text, rules, scope) {
  assertPolicyScope(scope);
  const normalizedText = normalizePolicyText(text);
  assertPolicyTextLength(normalizedText);
  const hits = (rules || []).filter(rule => {
    if (rule.status !== "active" || !rule.scopes?.includes(scope)) return false;
    const term = normalizePolicyText(rule.normalized_term || rule.term);
    return term && (rule.match_mode === "exact" ? normalizedText === term : normalizedText.includes(term));
  }).sort((left,right) => (
    (DECISION_WEIGHT[right.decision] || 0) - (DECISION_WEIGHT[left.decision] || 0)
    || String(left.id).localeCompare(String(right.id))
  ));
  const decision = hits.reduce((current, rule) => (
    DECISION_WEIGHT[rule.decision] > DECISION_WEIGHT[current] ? rule.decision : current
  ), "allow");
  return {
    decision,
    ruleIds:hits.slice(0,100).map(rule => rule.id),
    matchedCount:hits.length,
    ruleIdsTruncated:hits.length > 100,
    policyVersion:localPolicyVersion(rules,scope),
  };
}

export async function evaluateSensitivePolicy({ scope, text }) {
  assertPolicyScope(scope);
  const normalizedText = normalizePolicyText(text);
  assertPolicyTextLength(normalizedText);
  if (!configured.database) {
    return matchSensitiveRules(normalizedText,(await readLocalDb()).sensitiveTermRules || [],scope);
  }
  try {
    const result = await supabaseRequest("rpc/evaluate_sensitive_policy_v1",{
      method:"POST",
      body:{ p_scope:scope,p_normalized_text:normalizedText },
    });
    return sensitivePolicyAssessmentRecord(rpcRow(result));
  } catch (error) {
    if (isPolicyGovernanceSchemaUnavailable(error)) throw policySchemaUnavailable();
    throw error;
  }
}

export function sensitivePolicyAssessmentRecord(row) {
  if (!row || typeof row !== "object" || Array.isArray(row)
    || !POLICY_DECISIONS.has(String(row.decision || ""))
    || !Array.isArray(row.rule_ids) || row.rule_ids.length > 100
    || row.rule_ids.some(id => !UUID_PATTERN.test(String(id || "")))
    || typeof row.rule_ids_truncated !== "boolean"
    || !/^[0-9a-f]{32}$/u.test(String(row.policy_version || ""))) {
    throw policyReadModelInvalid();
  }
  const matchedCount = safeCount(row.matched_count);
  const ruleIds = [...new Set(row.rule_ids.map(String))];
  if (ruleIds.length !== row.rule_ids.length
    || (!row.rule_ids_truncated && matchedCount !== ruleIds.length)
    || (row.rule_ids_truncated && (matchedCount <= ruleIds.length || ruleIds.length !== 100))
    || (matchedCount === 0) !== (row.decision === "allow")) {
    throw policyReadModelInvalid();
  }
  return {
    decision:String(row.decision),
    ruleIds,
    matchedCount,
    ruleIdsTruncated:row.rule_ids_truncated,
    policyVersion:String(row.policy_version),
  };
}

export function assertPolicyAllowsSubmission(assessment) {
  if (assessment.decision !== "block") return assessment;
  throw Object.assign(new Error("内容命中平台禁止规则，请修改后再提交"), {
    statusCode:422,
    code:"SENSITIVE_POLICY_BLOCKED",
  });
}

export async function assertProductRightsEligibility(product, storeId) {
  if (!product.brand_id && !product.ip_license_id) return { eligible:true, reason:"unbranded" };
  const checkedAt = new Date().toISOString();
  if (configured.database) {
    try {
      const result = await supabaseRequest("rpc/evaluate_product_rights_v1",{
        method:"POST",
        body:{
          p_store_id:storeId,
          p_brand_id:product.brand_id || null,
          p_license_id:product.ip_license_id || null,
          p_category_id:product.category_id || null,
          p_checked_at:checkedAt,
        },
      });
      const assessment = productRightsAssessmentRecord(rpcRow(result),{ product,checkedAt });
      if (!assessment.eligible) throwProductRightsError(assessment.reason);
      return assessment;
    } catch (error) {
      if (isPolicyGovernanceSchemaUnavailable(error)) throw policySchemaUnavailable();
      throw error;
    }
  }
  const db = await readLocalDb();
  return validateProductRights(
    product,
    storeId,
    (db.brandRegistry || []).find(item => item.id === product.brand_id),
    (db.ipLicenseGrants || []).find(item => item.id === product.ip_license_id),
    Date.parse(checkedAt),
  );
}

export function productRightsAssessmentRecord(row,{ product={},checkedAt }={}) {
  const reason = String(row?.reason || "");
  const normalizedCheckedAt = new Date(String(row?.checked_at || ""));
  const expectedCheckedAt = new Date(String(checkedAt || ""));
  const reasonIsSuccess = PRODUCT_RIGHTS_SUCCESS_REASONS.has(reason);
  if (!row || typeof row !== "object" || Array.isArray(row)
    || typeof row.eligible !== "boolean"
    || (!reasonIsSuccess && !PRODUCT_RIGHTS_ERRORS[reason])
    || row.eligible !== reasonIsSuccess
    || !Number.isFinite(normalizedCheckedAt.getTime())
    || !Number.isFinite(expectedCheckedAt.getTime())
    || normalizedCheckedAt.toISOString() !== expectedCheckedAt.toISOString()
    || (reason === "unbranded" && (product.brand_id || product.ip_license_id))
    || (reason === "verified_brand" && (!product.brand_id || product.ip_license_id))
    || (reason === "active_license" && !product.ip_license_id)) {
    throw policyReadModelInvalid("商品权利资格数据库读模型返回无效数据");
  }
  return { eligible:row.eligible,reason,checkedAt:normalizedCheckedAt.toISOString() };
}

function throwProductRightsError(reason) {
  const definition = PRODUCT_RIGHTS_ERRORS[reason];
  if (!definition) throw policyReadModelInvalid("商品权利资格数据库读模型返回未知结论");
  throw Object.assign(new Error(definition.message),{ statusCode:409,code:definition.code });
}

export function validateProductRights(product, storeId, brand, license, now = Date.now()) {
  if (product.brand_id && (!brand || brand.status !== "active")) {
    throw Object.assign(new Error("所选品牌尚未通过平台核验"), { statusCode:409, code:"BRAND_NOT_ACTIVE" });
  }
  if (product.brand_id && brand.owner_store_id !== storeId && !product.ip_license_id) {
    throw Object.assign(new Error("当前店铺不是该品牌权利店铺，请绑定有效授权"), { statusCode:409, code:"BRAND_LICENSE_REQUIRED" });
  }
  if (!product.ip_license_id) return { eligible:true, reason:"verified_brand" };
  if (!license || license.status !== "active") {
    throw Object.assign(new Error("所选 IP 授权当前不可用"), { statusCode:409, code:"IP_LICENSE_NOT_ACTIVE" });
  }
  if (!license.evidence_object_path) {
    throw Object.assign(new Error("所选 IP 授权缺少私有凭证"), { statusCode:409, code:"IP_LICENSE_EVIDENCE_MISSING" });
  }
  if (license.licensee_store_id !== storeId || Date.parse(license.starts_at) > now || Date.parse(license.expires_at) <= now) {
    throw Object.assign(new Error("所选 IP 授权不属于当前店铺或不在有效期内"), { statusCode:409, code:"IP_LICENSE_NOT_EFFECTIVE" });
  }
  if (product.brand_id && license.brand_id && license.brand_id !== product.brand_id) {
    throw Object.assign(new Error("品牌与 IP 授权不匹配"), { statusCode:409, code:"IP_LICENSE_BRAND_MISMATCH" });
  }
  if (license.category_ids?.length && (!product.category_id || !license.category_ids.includes(product.category_id))) {
    throw Object.assign(new Error("所选 IP 授权不覆盖当前商品类目"), { statusCode:409, code:"IP_LICENSE_CATEGORY_MISMATCH" });
  }
  return { eligible:true, reason:"active_license" };
}

export function hasCurrentProductRights(product, brand, license, now = Date.now()) {
  try {
    validateProductRights(product, product.store_id, brand, license, now);
    return true;
  } catch {
    return false;
  }
}

export function productPolicyText(product = {}) {
  return [
    product.name,
    product.category,
    product.description,
    ...Object.values(product.catalog_attributes || {}),
    ...Object.values(product.metadata || {}),
  ].filter(value => ["string", "number"].includes(typeof value)).join("\n");
}
