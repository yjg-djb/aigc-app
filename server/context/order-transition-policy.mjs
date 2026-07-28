const ADMIN_TRANSITIONS = {
  confirm_payment: { from:["pending_payment"], status:"paid", paymentStatus:"paid" },
  start_processing: { from:["paid"], status:"processing", paymentStatus:"paid" },
  ship: { from:["processing"], status:"shipped", paymentStatus:"paid" },
  complete: { from:["shipped"], status:"completed", paymentStatus:"paid" },
  cancel: { from:["pending_payment"], status:"cancelled", paymentStatus:"unpaid" },
  refund: { from:["paid", "processing", "shipped", "completed"], status:"refunded", paymentStatus:"refunded" },
};

const STORE_TRANSITIONS = {
  start_processing: { from:"paid", status:"processing" },
  ship: { from:"processing", status:"shipped" },
  complete: { from:"shipped", status:"completed" },
};

function transitionInput(input = {}) {
  return {
    action: String(input.action || ""),
    note: String(input.note || "").trim(),
    carrier: String(input.tracking_carrier || "").trim(),
    trackingNo: String(input.tracking_no || "").trim(),
  };
}

function assertShipping(action, carrier, trackingNo) {
  if (action === "ship" && (carrier.length < 2 || trackingNo.length < 5)) {
    throw Object.assign(new Error("发货时请填写物流公司和有效运单号"), { statusCode:400 });
  }
}

export function planAdminOrderTransition(current, input, actorId, now) {
  const { action, note, carrier, trackingNo } = transitionInput(input);
  const transition = Object.hasOwn(ADMIN_TRANSITIONS, action) ? ADMIN_TRANSITIONS[action] : null;
  if (!transition) throw Object.assign(new Error("订单处理动作不正确"), { statusCode:400 });
  if (["cancel", "refund"].includes(action) && note.length < 4) {
    throw Object.assign(new Error("取消或退款时请填写明确原因"), { statusCode:400 });
  }
  assertShipping(action, carrier, trackingNo);
  if (!transition.from.includes(current.status)) {
    throw Object.assign(new Error(`订单当前为“${current.status}”，不能执行该操作`), { statusCode:409 });
  }
  if (action === "start_processing" && current.payment_status !== "paid") {
    throw Object.assign(new Error("只有已付款订单可以开始生产"), { statusCode:409 });
  }
  const patch = {
    status: transition.status,
    payment_status: transition.paymentStatus,
    status_updated_by: actorId,
    admin_note: note || current.admin_note || "",
    updated_at: now,
  };
  if (action === "confirm_payment") patch.paid_at = now;
  if (action === "start_processing") patch.processing_at = now;
  if (action === "ship") Object.assign(patch, { shipped_at:now, tracking_carrier:carrier, tracking_no:trackingNo });
  if (action === "complete") patch.completed_at = now;
  if (action === "cancel") patch.cancelled_at = now;
  if (action === "refund") patch.refunded_at = now;
  return { action, carrier, note, patch, trackingNo, transition };
}

export function planStoreFulfillmentTransition(current, input, actorId, now) {
  const { action, note, carrier, trackingNo } = transitionInput(input);
  const transition = Object.hasOwn(STORE_TRANSITIONS, action) ? STORE_TRANSITIONS[action] : null;
  if (!transition) throw Object.assign(new Error("店铺订单处理动作不正确"), { statusCode:400 });
  assertShipping(action, carrier, trackingNo);
  if (current.status !== transition.from) {
    throw Object.assign(new Error("订单状态已变化，请刷新后重试"), { statusCode:409 });
  }
  const patch = {
    status: transition.status,
    merchant_note: note,
    ...(action === "start_processing" ? { processing_at:now } : {}),
    ...(action === "ship" ? { shipped_at:now, tracking_carrier:carrier, tracking_no:trackingNo } : {}),
    ...(action === "complete" ? { completed_at:now } : {}),
    status_updated_by: actorId,
    updated_at: now,
  };
  return { action, carrier, note, patch, trackingNo, transition };
}

export function assertAdminOrderStatus(status) {
  const allowed = ["all", "pending_payment", "paid", "processing", "shipped", "completed", "cancelled", "refunded"];
  if (!allowed.includes(status)) throw Object.assign(new Error("订单筛选状态不正确"), { statusCode:400 });
  return status;
}

export function assertStoreOrderStatus(status) {
  const allowed = ["all", "paid", "processing", "shipped", "completed", "cancelled", "refunded"];
  if (!allowed.includes(status)) throw Object.assign(new Error("店铺订单筛选状态不正确"), { statusCode:400 });
  return status;
}
