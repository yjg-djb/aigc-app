import crypto from "node:crypto";

const PROVIDERS = {
  wechat_pay:{
    adapterAvailable:false,
    requirements:["WECHAT_PAY_MERCHANT_ID", "WECHAT_PAY_PRIVATE_KEY", "WECHAT_PAY_API_V3_KEY"],
  },
  alipay:{
    adapterAvailable:false,
    requirements:["ALIPAY_APP_ID", "ALIPAY_PRIVATE_KEY", "ALIPAY_PUBLIC_KEY"],
  },
  stripe:{
    adapterAvailable:true,
    requirements:["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"],
  },
};

const STRIPE_REFUND_EVENT_TYPES = new Set([
  "refund.created",
  "refund.updated",
  "refund.failed",
  "charge.refund.updated",
]);

function refundProviderError(message, code, statusCode = 400, retryable = false) {
  return Object.assign(new Error(message), { code, statusCode, retryable });
}

function safeText(value, maximum = 240) {
  return String(value || "").trim().slice(0, maximum);
}

export function resolveRefundProviderState(env = process.env) {
  const provider = String(env.PAYMENT_REFUND_PROVIDER || "manual").trim().toLowerCase();
  if (provider === "manual") {
    return {
      provider,
      mode:"manual",
      configured:false,
      adapter_available:false,
      message:"尚未接入自动退款渠道，成功结果必须由平台凭真实渠道凭证确认。",
    };
  }

  const definition = PROVIDERS[provider];
  if (!definition) {
    return {
      provider,
      mode:"unsupported",
      configured:false,
      adapter_available:false,
      message:"当前退款渠道标识不受支持。",
    };
  }

  const missing = definition.requirements.filter(name => !String(env[name] || "").trim());
  const configured = definition.adapterAvailable && missing.length === 0;
  return {
    provider,
    mode:definition.adapterAvailable ? "live" : "adapter_pending",
    configured,
    adapter_available:definition.adapterAvailable,
    message:!definition.adapterAvailable
      ? "该渠道尚未完成官方接口适配，填入密钥也不会启用自动退款。"
      : missing.length === 0
        ? "退款 API 与 Webhook 验签配置已就绪。"
        : "退款渠道配置尚未完成。",
  };
}

export function assertRefundProviderConfigured(env = process.env) {
  const state = resolveRefundProviderState(env);
  if (!state.configured) {
    throw refundProviderError(state.message, "REFUND_PROVIDER_NOT_CONFIGURED", 503);
  }
  return state;
}

export function toStripeMinorUnits(amount, currency = "CNY") {
  const normalizedAmount = Number(amount);
  const normalizedCurrency = safeText(currency, 3).toUpperCase();
  if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) {
    throw refundProviderError("退款金额必须大于 0", "REFUND_AMOUNT_INVALID");
  }
  if (normalizedCurrency !== "CNY") {
    throw refundProviderError("当前 Stripe 退款适配器仅允许 CNY 账本", "REFUND_CURRENCY_UNSUPPORTED");
  }
  const minorUnits = Math.round(normalizedAmount * 100);
  if (!Number.isSafeInteger(minorUnits) || minorUnits <= 0) {
    throw refundProviderError("退款金额无法转换为最小货币单位", "REFUND_AMOUNT_INVALID");
  }
  return minorUnits;
}

export function normalizeStripeRefundStatus(status, eventType = "") {
  if (eventType === "refund.failed" || ["failed", "canceled"].includes(status)) return "failed";
  if (status === "succeeded") return "succeeded";
  return "processing";
}

export async function createStripeRefund({
  refund,
  payment,
  env = process.env,
  fetchImpl = fetch,
}) {
  const state = assertRefundProviderConfigured(env);
  if (state.provider !== "stripe") {
    throw refundProviderError("当前配置不是 Stripe 退款渠道", "REFUND_PROVIDER_MISMATCH", 409);
  }
  if (String(payment?.provider || "").toLowerCase() !== "stripe") {
    throw refundProviderError("原支付记录不属于 Stripe，禁止跨渠道退款", "REFUND_PAYMENT_PROVIDER_MISMATCH", 409);
  }
  const providerPaymentId = safeText(payment?.provider_payment_id, 255);
  if (!/^(pi|ch)_[A-Za-z0-9_]+$/u.test(providerPaymentId)) {
    throw refundProviderError("Stripe 原支付流水号不正确", "REFUND_PAYMENT_REFERENCE_INVALID", 409);
  }

  const form = new URLSearchParams();
  form.set(providerPaymentId.startsWith("pi_") ? "payment_intent" : "charge", providerPaymentId);
  form.set("amount", String(toStripeMinorUnits(refund?.amount, refund?.currency)));
  form.set("reason", "requested_by_customer");
  form.set("metadata[ido_refund_id]", safeText(refund?.id, 100));
  form.set("metadata[ido_refund_no]", safeText(refund?.refund_no, 100));
  form.set("metadata[ido_after_sale_id]", safeText(refund?.after_sale_id, 100));

  const response = await fetchImpl("https://api.stripe.com/v1/refunds", {
    method:"POST",
    headers:{
      Authorization:`Bearer ${env.STRIPE_SECRET_KEY}`,
      "Content-Type":"application/x-www-form-urlencoded",
      "Idempotency-Key":`ido-refund-${safeText(refund?.id, 100)}`,
    },
    body:form.toString(),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const retryable = response.status === 429 || response.status >= 500;
    throw refundProviderError(
      safeText(payload?.error?.message) || `Stripe 退款请求失败 (${response.status})`,
      safeText(payload?.error?.code || payload?.error?.type, 100) || "STRIPE_REFUND_FAILED",
      response.status >= 400 && response.status < 500 ? 409 : 502,
      retryable,
    );
  }
  if (!/^re_[A-Za-z0-9_]+$/u.test(String(payload?.id || ""))) {
    throw refundProviderError("Stripe 退款响应缺少有效退款编号", "STRIPE_REFUND_RESPONSE_INVALID", 502, true);
  }
  return {
    provider:"stripe",
    providerRefundId:String(payload.id),
    providerEventId:`api:${payload.id}:${safeText(payload.status, 40) || "unknown"}`,
    status:normalizeStripeRefundStatus(payload.status),
    failureCode:safeText(payload.failure_reason, 100) || null,
    failureMessage:safeText(payload.failure_reason) || null,
    occurredAt:new Date().toISOString(),
    metadata:{
      request_id:response.headers?.get?.("request-id") || response.headers?.get?.("stripe-request-id") || null,
      stripe_status:safeText(payload.status, 40) || null,
    },
  };
}

function parseStripeSignature(signatureHeader) {
  const values = new Map();
  for (const part of String(signatureHeader || "").split(",")) {
    const separator = part.indexOf("=");
    if (separator <= 0) continue;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!values.has(key)) values.set(key, []);
    values.get(key).push(value);
  }
  return { timestamp:Number(values.get("t")?.[0]), signatures:values.get("v1") || [] };
}

function signatureMatches(expectedHex, candidateHex) {
  if (!/^[0-9a-f]{64}$/iu.test(candidateHex)) return false;
  const expected = Buffer.from(expectedHex, "hex");
  const candidate = Buffer.from(candidateHex, "hex");
  return expected.length === candidate.length && crypto.timingSafeEqual(expected, candidate);
}

export function verifyStripeWebhook({
  rawBody,
  signatureHeader,
  env = process.env,
  nowSeconds = Math.floor(Date.now() / 1000),
  toleranceSeconds = 300,
}) {
  if (String(env.PAYMENT_REFUND_PROVIDER || "manual").trim().toLowerCase() !== "stripe") {
    throw refundProviderError("当前配置不是 Stripe Webhook", "REFUND_PROVIDER_MISMATCH", 409);
  }
  if (!String(env.STRIPE_WEBHOOK_SECRET || "").trim()) {
    throw refundProviderError("Stripe Webhook 验签密钥尚未配置", "REFUND_PROVIDER_NOT_CONFIGURED", 503);
  }
  const payloadText = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : String(rawBody || "");
  const { timestamp, signatures } = parseStripeSignature(signatureHeader);
  if (!Number.isSafeInteger(timestamp) || !signatures.length) {
    throw refundProviderError("Stripe Webhook 签名头不完整", "STRIPE_WEBHOOK_SIGNATURE_INVALID", 400);
  }
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) {
    throw refundProviderError("Stripe Webhook 时间戳已过期", "STRIPE_WEBHOOK_TIMESTAMP_EXPIRED", 400);
  }
  const expected = crypto
    .createHmac("sha256", env.STRIPE_WEBHOOK_SECRET)
    .update(`${timestamp}.${payloadText}`, "utf8")
    .digest("hex");
  if (!signatures.some(signature => signatureMatches(expected, signature))) {
    throw refundProviderError("Stripe Webhook 签名验证失败", "STRIPE_WEBHOOK_SIGNATURE_INVALID", 400);
  }

  let event;
  try {
    event = JSON.parse(payloadText);
  } catch {
    throw refundProviderError("Stripe Webhook 不是有效 JSON", "STRIPE_WEBHOOK_PAYLOAD_INVALID", 400);
  }
  const eventId = safeText(event?.id, 255);
  const eventType = safeText(event?.type, 100);
  if (!/^evt_[A-Za-z0-9_]+$/u.test(eventId)) {
    throw refundProviderError("Stripe Webhook 缺少有效事件编号", "STRIPE_WEBHOOK_PAYLOAD_INVALID", 400);
  }
  if (!STRIPE_REFUND_EVENT_TYPES.has(eventType)) {
    return { ignored:true, provider:"stripe", providerEventId:eventId, eventType };
  }
  const object = event?.data?.object || {};
  const providerRefundId = safeText(object.id, 255);
  if (!/^re_[A-Za-z0-9_]+$/u.test(providerRefundId)) {
    throw refundProviderError("Stripe Webhook 缺少有效退款编号", "STRIPE_WEBHOOK_PAYLOAD_INVALID", 400);
  }
  return {
    ignored:false,
    provider:"stripe",
    providerEventId:eventId,
    providerRefundId,
    refundId:safeText(object?.metadata?.ido_refund_id, 100) || null,
    status:normalizeStripeRefundStatus(object.status, eventType),
    failureCode:safeText(object.failure_reason, 100) || null,
    failureMessage:safeText(object.failure_reason) || null,
    occurredAt:Number.isFinite(Number(event.created))
      ? new Date(Number(event.created) * 1000).toISOString()
      : new Date().toISOString(),
    payloadHash:crypto.createHash("sha256").update(payloadText).digest("hex"),
    metadata:{ event_type:eventType, livemode:Boolean(event.livemode) },
  };
}
