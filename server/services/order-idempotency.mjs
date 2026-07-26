import crypto from "node:crypto";

const IDEMPOTENCY_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATABASE_CONFLICT_MESSAGE = "ORDER_IDEMPOTENCY_CONFLICT";

function publicError(message, statusCode, code) {
  return Object.assign(new Error(message), {
    statusCode,
    code,
    expose: true,
  });
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .filter(key => value[key] !== undefined)
      .map(key => [key, canonicalize(value[key])]),
  );
}

export function requireOrderIdempotencyKey(value) {
  const key = String(value || "").trim().toLowerCase();
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw publicError(
      "订单提交标识无效，请返回结算页后重试",
      400,
      "INVALID_ORDER_IDEMPOTENCY_KEY",
    );
  }
  return key;
}

export function orderRequestFingerprint({ items, addressId, note }) {
  const normalized = canonicalize({
    address_id: addressId || null,
    items: (items || []).map(item => ({
      customization: item?.customization || {},
      product_id: item?.product_id || null,
      quantity: item?.quantity ?? 1,
      variant_id: item?.variant_id || null,
    })),
    note: String(note || ""),
  });
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(normalized), "utf8")
    .digest("hex");
}

export function orderIdempotencyConflict() {
  return publicError(
    "本次结算内容已经变化，请返回购物车重新结算",
    409,
    DATABASE_CONFLICT_MESSAGE,
  );
}

export function normalizeOrderIdempotencyError(error) {
  if (String(error?.message || "").includes(DATABASE_CONFLICT_MESSAGE)) {
    return orderIdempotencyConflict();
  }
  return error;
}

export function findLocalIdempotentOrder(orders, userId, idempotencyKey, fingerprint) {
  const existing = (orders || []).find(order => (
    order.user_id === userId && order.idempotency_key === idempotencyKey
  ));
  if (!existing) return null;
  if (existing.checkout_request_fingerprint !== fingerprint) {
    throw orderIdempotencyConflict();
  }
  return existing;
}
