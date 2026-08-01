const CLIENT_EVENT_NAMES = new Set([
  "template_impression",
  "creation_started",
  "cart_item_added",
  "checkout_started",
]);

export const SERVER_EVENT_NAMES = new Set([
  "generation_succeeded",
  "order_created",
  "payment_confirmed",
  "repeat_purchase_confirmed",
]);

const ROUTE_GROUPS = new Set([
  "checkout",
  "create",
  "display",
  "home",
  "market",
  "order_detail",
  "product_detail",
  "profile",
  "unknown",
]);

const SOURCE_GROUPS = new Set([
  "cart",
  "catalog",
  "checkout",
  "creation",
  "discovery",
  "product_detail",
  "unknown",
]);

const MAX_BATCH_SIZE = 20;

function funnelError(message, code = "CONVERSION_FUNNEL_INVALID") {
  return Object.assign(new Error(message), {
    statusCode:400,
    code,
    expose:true,
  });
}

function count(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
}

function rate(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed * 10) / 10) : 0;
}

function object(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export function normalizeClientConversionBatch(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw funnelError("转化漏斗批次格式无效");
  }
  if (input.schema_version !== 1) {
    throw funnelError("转化漏斗版本无效", "CONVERSION_FUNNEL_VERSION_INVALID");
  }
  if (!Array.isArray(input.events) || input.events.length < 1 || input.events.length > MAX_BATCH_SIZE) {
    throw funnelError(`转化漏斗每批必须为 1–${MAX_BATCH_SIZE} 条`);
  }
  const events = input.events.map((candidate, index) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      throw funnelError(`第 ${index + 1} 条转化事件格式无效`);
    }
    if (!CLIENT_EVENT_NAMES.has(candidate.name)
      || !ROUTE_GROUPS.has(candidate.route_group)
      || !SOURCE_GROUPS.has(candidate.source_group)) {
      throw funnelError(`第 ${index + 1} 条转化事件分类无效`);
    }
    const quantity = Math.trunc(Number(candidate.quantity || 1));
    if (!Number.isFinite(quantity) || quantity < 1 || quantity > 50) {
      throw funnelError(`第 ${index + 1} 条转化事件数量无效`);
    }
    if (candidate.name !== "template_impression" && quantity !== 1) {
      throw funnelError(`第 ${index + 1} 条转化事件数量必须为 1`);
    }
    return {
      name:candidate.name,
      route_group:candidate.route_group,
      source_group:candidate.source_group,
      quantity,
    };
  });
  return { schema_version:1,events };
}

export function projectConversionFunnelSnapshot(value, deploymentScope) {
  const root = object(Array.isArray(value) ? value[0] : value);
  const creation = object(root.creation);
  const commerce = object(root.commerce);
  const checkedAt = new Date(root.checkedAt || root.checked_at || Date.now());
  const projected = {
    schemaVersion:1,
    checkedAt:Number.isFinite(checkedAt.getTime()) ? checkedAt.toISOString() : new Date().toISOString(),
    deploymentScope:String(root.deploymentScope || root.deployment_scope || deploymentScope || "default").slice(0,63),
    windowDays:Math.min(90, Math.max(1, count(root.windowDays || root.window_days || 30))),
    privacy:{
      consentRequired:true,
      identifiersStored:false,
      serverEventsVerified:true,
    },
    creation:{
      templateImpressions:count(creation.templateImpressions),
      creationStarted:count(creation.creationStarted),
      generationSucceeded:count(creation.generationSucceeded),
      startRatePercent:rate(creation.startRatePercent),
      generationSuccessRatePercent:rate(creation.generationSuccessRatePercent),
    },
    commerce:{
      cartItemsAdded:count(commerce.cartItemsAdded),
      checkoutStarted:count(commerce.checkoutStarted),
      ordersCreated:count(commerce.ordersCreated),
      paymentsConfirmed:count(commerce.paymentsConfirmed),
      repeatPurchasesConfirmed:count(commerce.repeatPurchasesConfirmed),
      orderRatePercent:rate(commerce.orderRatePercent),
      paymentRatePercent:rate(commerce.paymentRatePercent),
    },
  };
  const sampleCount = Object.values(projected.creation)
    .slice(0, 3)
    .reduce((sum, current) => sum + Number(current || 0), 0)
    + Object.values(projected.commerce)
      .slice(0, 5)
      .reduce((sum, current) => sum + Number(current || 0), 0);
  return {
    ...projected,
    status:sampleCount > 0 ? "observed" : "awaiting_data",
  };
}
