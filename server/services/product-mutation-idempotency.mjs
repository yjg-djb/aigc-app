import crypto from "node:crypto";

import { isPolicyGovernanceSchemaUnavailable } from "./policy-governance-read-model.mjs";

const IDEMPOTENCY_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATABASE_CONFLICT_MESSAGE = "PRODUCT_MUTATION_IDEMPOTENCY_CONFLICT";
const DATABASE_STATE_CONFLICT_MESSAGE = "PRODUCT_MUTATION_STATE_CONFLICT";
const POLICY_WRITE_ERRORS = Object.freeze({
  POLICY_SNAPSHOT_CHANGED:{ message:"平台策略已更新，请重新核对后提交",statusCode:409 },
  SENSITIVE_POLICY_BLOCKED:{ message:"内容命中平台禁止规则，请修改后再提交",statusCode:422 },
  BRAND_NOT_ACTIVE:{ message:"所选品牌尚未通过平台核验",statusCode:409 },
  BRAND_LICENSE_REQUIRED:{ message:"当前店铺不是该品牌权利店铺，请绑定有效授权",statusCode:409 },
  IP_LICENSE_NOT_ACTIVE:{ message:"所选 IP 授权当前不可用",statusCode:409 },
  IP_LICENSE_EVIDENCE_MISSING:{ message:"所选 IP 授权缺少私有凭证",statusCode:409 },
  IP_LICENSE_NOT_EFFECTIVE:{ message:"所选 IP 授权不属于当前店铺或不在有效期内",statusCode:409 },
  IP_LICENSE_BRAND_MISMATCH:{ message:"品牌与 IP 授权不匹配",statusCode:409 },
  IP_LICENSE_CATEGORY_MISMATCH:{ message:"所选 IP 授权不覆盖当前商品类目",statusCode:409 },
});

function publicError(message, statusCode, code) {
  return Object.assign(new Error(message), {
    statusCode,
    code,
    expose:true,
  });
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .filter(key => key !== "idempotency_key" && value[key] !== undefined)
      .map(key => [key, canonicalize(value[key])]),
  );
}

export function requireProductMutationIdempotencyKey(value) {
  const key = String(value || "").trim().toLowerCase();
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw publicError(
      "商品操作标识无效，请保持当前内容并重新提交",
      400,
      "INVALID_PRODUCT_MUTATION_IDEMPOTENCY_KEY",
    );
  }
  return key;
}

export function productMutationRequestFingerprint({
  action,
  storeId,
  productId = null,
  payload,
}) {
  const normalized = canonicalize({
    action:String(action || ""),
    payload:payload || {},
    product_id:productId,
    store_id:storeId,
  });
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(normalized), "utf8")
    .digest("hex");
}

export function productMutationIdempotencyConflict() {
  return publicError(
    "该商品操作标识已用于其他内容，请刷新商品列表后重试",
    409,
    DATABASE_CONFLICT_MESSAGE,
  );
}

export function productMutationStateConflict() {
  return publicError(
    "商品内容或状态已变化，请刷新后重试",
    409,
    DATABASE_STATE_CONFLICT_MESSAGE,
  );
}

export function normalizeProductMutationError(error) {
  const message = String(error?.message || "");
  if (isPolicyGovernanceSchemaUnavailable(error)) {
    return publicError("策略执行数据库正在升级，请稍后重试",503,"POLICY_ENFORCEMENT_SCHEMA_UNAVAILABLE");
  }
  const policyCode = Object.keys(POLICY_WRITE_ERRORS).find(code => message.includes(code));
  if (policyCode) {
    const definition = POLICY_WRITE_ERRORS[policyCode];
    return publicError(definition.message,definition.statusCode,policyCode);
  }
  if (message.includes(DATABASE_CONFLICT_MESSAGE)) {
    return productMutationIdempotencyConflict();
  }
  if (message.includes(DATABASE_STATE_CONFLICT_MESSAGE)) {
    return productMutationStateConflict();
  }
  return error;
}

export function findLocalProductMutationReplay(
  records,
  { actorId, storeId, action, idempotencyKey, fingerprint },
) {
  const existing = (records || []).find(record => (
    record.actor_id === actorId
    && record.action === action
    && record.idempotency_key === idempotencyKey
  ));
  if (!existing) return null;
  if (
    existing.store_id !== storeId
    || existing.request_fingerprint !== fingerprint
  ) {
    throw productMutationIdempotencyConflict();
  }
  return existing.response_payload;
}

export function createLocalProductMutationReceipt({
  actorId,
  storeId,
  action,
  idempotencyKey,
  fingerprint,
  productId,
  responsePayload,
}) {
  return {
    actor_id:actorId,
    store_id:storeId,
    action,
    idempotency_key:idempotencyKey,
    request_fingerprint:fingerprint,
    product_id:productId,
    response_payload:responsePayload,
    created_at:new Date().toISOString(),
  };
}
