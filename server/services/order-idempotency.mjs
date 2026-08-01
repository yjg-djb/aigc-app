import crypto from "node:crypto";

const IDEMPOTENCY_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATABASE_CONFLICT_MESSAGE = "ORDER_IDEMPOTENCY_CONFLICT";
const ACTION_DATABASE_CONFLICT_MESSAGE = "ORDER_ACTION_IDEMPOTENCY_CONFLICT";
const CHECKOUT_DATABASE_ERRORS = {
  CHECKOUT_PRICE_CHANGED:"商品价格已变化，请重新确认结算信息",
  CHECKOUT_STOCK_SHORTAGE:"所选规格库存不足，请调整数量后重试",
  CHECKOUT_VARIANT_UNAVAILABLE:"所选规格已失效，请重新选择",
  CHECKOUT_VARIANT_REQUIRED:"请先选择商品规格",
  CHECKOUT_PRODUCT_UNAVAILABLE:"商品已下架或商家当前不可交易",
};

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

export function requireOrderActionIdempotencyKey(value) {
  const key = String(value || "").trim().toLowerCase();
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw publicError(
      "订单操作标识无效，请刷新页面后重试",
      400,
      "INVALID_ORDER_ACTION_IDEMPOTENCY_KEY",
    );
  }
  return key;
}

export function orderRequestFingerprint({ items, addressId, note }) {
  const normalized = canonicalize({
    address_id: addressId || null,
    items: (items || []).map(item => ({
      customization: item?.customization || {},
      expected_price_version: item?.expected_price_version || null,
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

export function orderActionRequestFingerprint({
  scope,
  targetId,
  storeId,
  action,
  note,
  internalNote,
  consumerNote,
  trackingCarrier,
  trackingNo,
}) {
  const normalized = canonicalize({
    action: String(action || ""),
    consumer_note: consumerNote === undefined ? undefined : String(consumerNote || ""),
    internal_note: internalNote === undefined ? undefined : String(internalNote || ""),
    note: String(note || ""),
    scope: String(scope || ""),
    store_id: storeId || null,
    target_id: targetId || null,
    tracking_carrier: trackingCarrier || null,
    tracking_no: trackingNo || null,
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
  const message = String(error?.message || "");
  if (message.includes(DATABASE_CONFLICT_MESSAGE)) {
    return orderIdempotencyConflict();
  }
  for (const [code, publicMessage] of Object.entries(CHECKOUT_DATABASE_ERRORS)) {
    if (message.includes(code)) return publicError(publicMessage, 409, code);
  }
  return error;
}

export function normalizeOrderActionIdempotencyError(error) {
  if (String(error?.message || "").includes(ACTION_DATABASE_CONFLICT_MESSAGE)) {
    return publicError(
      "该操作标识已用于其他内容，请刷新订单后重试",
      409,
      ACTION_DATABASE_CONFLICT_MESSAGE,
    );
  }
  if (error?.code === "P0001") {
    return publicError(
      "订单状态已变化，请刷新后重试",
      409,
      "ORDER_ACTION_STATE_CONFLICT",
    );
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

export function findLocalIdempotentOrderAction(
  records,
  actorId,
  idempotencyKey,
  fingerprint,
) {
  const existing = (records || []).find(record => (
    record.actor_id === actorId && record.idempotency_key === idempotencyKey
  ));
  if (!existing) return null;
  if (existing.request_fingerprint !== fingerprint) {
    throw normalizeOrderActionIdempotencyError(
      new Error(ACTION_DATABASE_CONFLICT_MESSAGE),
    );
  }
  return existing;
}
