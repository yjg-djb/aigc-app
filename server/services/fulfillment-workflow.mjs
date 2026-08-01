export const MERCHANT_FULFILLMENT_ACTIONS = [
  "mark_materials_ready",
  "start_processing",
  "start_quality_check",
  "mark_ready_to_ship",
  "ship",
  "complete",
];

export const PRODUCTION_STAGES = [
  "awaiting_materials",
  "materials_ready",
  "in_production",
  "quality_check",
  "ready_to_ship",
  "shipped",
  "completed",
  "cancelled",
  "refunded",
];

const MAX_BATCH_ITEMS = 100;

function workflowError(message, statusCode = 409, code = "FULFILLMENT_STATE_CONFLICT") {
  return Object.assign(new Error(message), { statusCode, code, expose:true });
}

export function normalizeProductionStage(fulfillment) {
  const stage = String(fulfillment?.production_stage || "");
  if (PRODUCTION_STAGES.includes(stage)) return stage;
  if (fulfillment?.status === "paid") return "awaiting_materials";
  if (fulfillment?.status === "processing") return "in_production";
  if (["shipped", "completed", "cancelled", "refunded"].includes(fulfillment?.status)) return fulfillment.status;
  return "awaiting_materials";
}

export function fulfillmentTransition(fulfillment, action, tracking = {}) {
  if (!MERCHANT_FULFILLMENT_ACTIONS.includes(action)) {
    throw workflowError("店铺订单处理动作不正确", 400, "INVALID_FULFILLMENT_ACTION");
  }
  const status = String(fulfillment?.status || "");
  const stage = normalizeProductionStage(fulfillment);
  if (action === "mark_materials_ready" && status === "paid" && stage === "awaiting_materials") {
    return { status:"processing", production_stage:"materials_ready", timestampField:"materials_ready_at" };
  }
  if (action === "start_processing" && (
    (status === "paid" && stage === "awaiting_materials")
    || (status === "processing" && stage === "materials_ready")
  )) {
    return { status:"processing", production_stage:"in_production", timestampField:"production_started_at" };
  }
  if (action === "start_quality_check" && status === "processing" && stage === "in_production") {
    return { status:"processing", production_stage:"quality_check", timestampField:"quality_check_started_at" };
  }
  if (action === "mark_ready_to_ship" && status === "processing" && stage === "quality_check") {
    return { status:"processing", production_stage:"ready_to_ship", timestampField:"ready_to_ship_at" };
  }
  if (action === "ship" && status === "processing" && stage === "ready_to_ship") {
    const carrier = String(tracking.tracking_carrier || "").trim();
    const trackingNo = String(tracking.tracking_no || "").trim();
    if (carrier.length < 2 || trackingNo.length < 5) {
      throw workflowError("发货时请填写物流公司和有效运单号", 400, "INVALID_TRACKING");
    }
    return { status:"shipped", production_stage:"shipped", timestampField:"shipped_at" };
  }
  if (action === "complete" && status === "shipped" && stage === "shipped") {
    return { status:"completed", production_stage:"completed", timestampField:"completed_at" };
  }
  throw workflowError("当前生产节点不能执行该操作，请刷新后重试");
}

export function applyLocalFulfillmentTransition(fulfillment, action, input, actorId, now) {
  const transition = fulfillmentTransition(fulfillment, action, input);
  const internalNote = input.internal_note === undefined
    ? fulfillment.merchant_note || ""
    : String(input.internal_note || "").trim().slice(0, 500);
  const consumerNote = input.consumer_note === undefined
    ? fulfillment.consumer_note || ""
    : String(input.consumer_note || "").trim().slice(0, 500);
  return {
    ...fulfillment,
    status:transition.status,
    production_stage:transition.production_stage,
    merchant_note:internalNote,
    consumer_note:consumerNote,
    ...(action === "ship" ? {
      tracking_carrier:String(input.tracking_carrier || "").trim(),
      tracking_no:String(input.tracking_no || "").trim(),
    } : {}),
    ...(transition.status === "processing" ? { processing_at:fulfillment.processing_at || now } : {}),
    [transition.timestampField]:fulfillment[transition.timestampField] || now,
    status_updated_by:actorId,
    updated_at:now,
  };
}

export function rollupOrderFulfillmentStatus(fulfillments, fallback = "paid") {
  if (fulfillments.every(item => item.status === "completed")) return "completed";
  if (fulfillments.every(item => ["shipped", "completed"].includes(item.status))) return "shipped";
  if (fulfillments.some(item => ["processing", "shipped", "completed"].includes(item.status))) return "processing";
  if (fulfillments.every(item => item.status === "paid")) return "paid";
  return fallback;
}

export function normalizeFulfillmentBatchInput(input) {
  const action = String(input?.action || "");
  if (!MERCHANT_FULFILLMENT_ACTIONS.includes(action)) {
    throw workflowError("批量履约动作不正确", 400, "INVALID_FULFILLMENT_ACTION");
  }
  if (!Array.isArray(input?.items) || input.items.length === 0 || input.items.length > MAX_BATCH_ITEMS) {
    throw workflowError(`每批请选择 1-${MAX_BATCH_ITEMS} 个店铺履约单`, 400, "INVALID_BATCH_SIZE");
  }
  const seen = new Set();
  const items = input.items.map(item => {
    const fulfillmentId = String(item?.fulfillment_id || "").trim();
    if (!fulfillmentId || seen.has(fulfillmentId)) {
      throw workflowError("批量履约单编号为空或重复", 400, "INVALID_BATCH_ITEM");
    }
    seen.add(fulfillmentId);
    return {
      fulfillment_id:fulfillmentId,
      tracking_carrier:String(item?.tracking_carrier || "").trim(),
      tracking_no:String(item?.tracking_no || "").trim(),
    };
  });
  return {
    action,
    items,
    internal_note:String(input?.internal_note || "").trim().slice(0, 500),
    consumer_note:String(input?.consumer_note || "").trim().slice(0, 500),
  };
}

export function preflightFulfillmentBatch(input, fulfillments) {
  const normalized = normalizeFulfillmentBatchInput(input);
  const byId = new Map((fulfillments || []).map(item => [String(item.id), item]));
  const rows = normalized.items.map(item => {
    const fulfillment = byId.get(item.fulfillment_id);
    if (!fulfillment) return { ...item, status:"failed", message:"订单不存在或不属于当前店铺" };
    try {
      const transition = fulfillmentTransition(fulfillment, normalized.action, item);
      return {
        ...item,
        order_no:fulfillment.orders?.order_no || fulfillment.order_no || fulfillment.id,
        status:"eligible",
        from_stage:normalizeProductionStage(fulfillment),
        to_stage:transition.production_stage,
      };
    } catch (error) {
      return {
        ...item,
        order_no:fulfillment.orders?.order_no || fulfillment.order_no || fulfillment.id,
        status:"failed",
        message:error?.message || "当前订单不能执行该操作",
      };
    }
  });
  return {
    ...normalized,
    total_items:rows.length,
    eligible_items:rows.filter(item => item.status === "eligible").length,
    failed_items:rows.filter(item => item.status === "failed").length,
    rows,
  };
}
