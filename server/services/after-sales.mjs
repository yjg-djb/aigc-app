import crypto from "node:crypto";

export const AFTER_SALE_REQUEST_TYPES = new Set([
  "cancel_refund",
  "refund_only",
  "return_refund",
  "exchange",
  "reship",
]);

export const AFTER_SALE_STATUSES = new Set([
  "pending_merchant",
  "awaiting_consumer",
  "merchant_approved",
  "merchant_rejected",
  "pending_platform",
  "approved",
  "approved_pending_refund",
  "awaiting_consumer_return",
  "return_in_transit",
  "inspecting_return",
  "replacement_pending",
  "replacement_shipped",
  "refund_processing",
  "refund_failed",
  "refund_confirmed",
  "resolved",
  "rejected",
  "withdrawn",
]);

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MONETARY_REQUEST_TYPES = new Set(["cancel_refund", "refund_only", "return_refund"]);

function publicError(message, statusCode = 400, code = "AFTER_SALE_INVALID") {
  return Object.assign(new Error(message), { code, expose:true, statusCode });
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)).map(([key, item]) => [key, stableValue(item)]));
  }
  return value;
}

function fingerprint(value) {
  return crypto.createHash("sha256").update(JSON.stringify(stableValue(value))).digest("hex");
}

export function requireAfterSaleIdempotencyKey(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!UUID_PATTERN.test(normalized)) throw publicError("售后请求缺少有效幂等键", 400, "AFTER_SALE_IDEMPOTENCY_KEY_INVALID");
  return normalized;
}

export function requireAfterSaleResourceId(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!UUID_PATTERN.test(normalized)) throw publicError("售后申请标识无效", 400, "AFTER_SALE_ID_INVALID");
  return normalized;
}

export function afterSaleRequestFingerprint(input) {
  return fingerprint({
    evidence:input.evidence || {},
    fulfillmentId:String(input.fulfillmentId || ""),
    reason:String(input.reason || "").trim(),
    reasonCode:String(input.reasonCode || "other").trim(),
    requestType:String(input.requestType || ""),
  });
}

export function afterSaleActionFingerprint(input) {
  return fingerprint({
    action:String(input.action || ""),
    approvedAmount:input.approvedAmount == null ? null : Number(input.approvedAmount),
    evidence:input.evidence || {},
    logistics:input.logistics || {},
    note:String(input.note || "").trim(),
    refundReference:String(input.refundReference || "").trim(),
    requestId:String(input.requestId || ""),
    role:String(input.role || ""),
  });
}

export function normalizeAfterSaleRequestInput(input = {}) {
  const requestType = String(input.requestType || "").trim();
  const reason = String(input.reason || "").trim();
  const reasonCode = String(input.reasonCode || "other").trim().slice(0, 80) || "other";
  const evidence = input.evidence && typeof input.evidence === "object" && !Array.isArray(input.evidence)
    ? input.evidence
    : {};
  if (!AFTER_SALE_REQUEST_TYPES.has(requestType)) throw publicError("售后类型不正确");
  if (reason.length < 4 || reason.length > 1000) throw publicError("请填写 4 至 1000 字的售后原因");
  return { requestType, reason, reasonCode, evidence };
}

export function assertAfterSaleEligibility(fulfillmentStatus, requestType) {
  const status = String(fulfillmentStatus || "");
  if (["cancel_refund", "refund_only"].includes(requestType) && !["paid", "processing"].includes(status)) {
    throw publicError("仅待生产或生产中的履约单可申请取消或仅退款", 409, "AFTER_SALE_NOT_ELIGIBLE");
  }
  if (["return_refund", "exchange", "reship"].includes(requestType) && !["shipped", "completed"].includes(status)) {
    throw publicError("该售后类型仅适用于已发货或已完成的履约单", 409, "AFTER_SALE_NOT_ELIGIBLE");
  }
}

export function findLocalAfterSaleReplay(entries, actorId, idempotencyKey, requestFingerprint) {
  const existing = (entries || []).find(item => item.actor_id === actorId && item.idempotency_key === idempotencyKey);
  if (!existing) return null;
  if (existing.request_fingerprint !== requestFingerprint) {
    throw publicError("同一售后幂等键不能用于不同请求", 409, "AFTER_SALE_IDEMPOTENCY_CONFLICT");
  }
  return existing;
}

function requireActionNote(action, note) {
  const optional = new Set(["withdraw", "accept", "submit_return", "receive_return", "ship_replacement", "prepare_refund", "confirm_resolution"]);
  if (!optional.has(action) && note.length < 4) throw publicError("请填写至少 4 个字的处理说明");
  if (note.length > 1000) throw publicError("处理说明不能超过 1000 字");
}

function deadlineFrom(now, hours) {
  return new Date(new Date(now).getTime() + hours * 3_600_000).toISOString();
}

export function afterSaleDeadlineForStatus(status, now = new Date().toISOString()) {
  const hours = {
    pending_merchant:48,
    awaiting_consumer:72,
    pending_platform:48,
    awaiting_consumer_return:168,
    return_in_transit:168,
    inspecting_return:48,
    replacement_pending:72,
    approved_pending_refund:72,
    refund_processing:72,
    refund_failed:24,
  }[status];
  return hours ? deadlineFrom(now, hours) : null;
}

export function transitionAfterSaleRequest(current, input) {
  const role = String(input.role || "");
  const action = String(input.action || "");
  const note = String(input.note || "").trim();
  const evidence = input.evidence && typeof input.evidence === "object" && !Array.isArray(input.evidence)
    ? input.evidence
    : {};
  const logistics = input.logistics && typeof input.logistics === "object" && !Array.isArray(input.logistics)
    ? input.logistics
    : {};
  const trackingCarrier = String(logistics.trackingCarrier || "").trim();
  const trackingNo = String(logistics.trackingNo || "").trim();
  const returnAddress = String(logistics.returnAddress || "").trim();
  const refundReference = String(input.refundReference || "").trim();
  requireActionNote(action, note);

  if (role === "consumer" && input.actorId !== current.user_id) throw publicError("售后申请不存在或无权访问", 404, "AFTER_SALE_NOT_FOUND");
  if (role === "merchant" && input.storeId !== current.store_id) throw publicError("不能处理其他店铺的售后申请", 404, "AFTER_SALE_NOT_FOUND");
  if (!new Set(["consumer", "merchant", "platform"]).has(role)) throw publicError("售后操作角色不正确", 403, "AFTER_SALE_ROLE_INVALID");

  let nextStatus;
  if (role === "consumer" && action === "withdraw" && ["pending_merchant", "awaiting_consumer", "merchant_rejected", "pending_platform"].includes(current.status)) nextStatus = "withdrawn";
  if (role === "consumer" && action === "supplement" && current.status === "awaiting_consumer") nextStatus = "pending_merchant";
  if (role === "consumer" && action === "escalate" && current.status === "merchant_rejected") nextStatus = "pending_platform";
  if (role === "consumer" && action === "submit_return" && current.status === "awaiting_consumer_return") nextStatus = "return_in_transit";
  if (role === "consumer" && action === "confirm_resolution" && current.status === "replacement_shipped") nextStatus = "resolved";

  if (role === "merchant" && action === "request_evidence" && current.status === "pending_merchant") nextStatus = "awaiting_consumer";
  if (role === "merchant" && action === "reject" && current.status === "pending_merchant") nextStatus = "merchant_rejected";
  if (role === "merchant" && action === "accept" && current.status === "pending_merchant") {
    nextStatus = MONETARY_REQUEST_TYPES.has(current.request_type) ? "pending_platform" : "replacement_pending";
  }
  if (role === "merchant" && action === "complete" && ["merchant_approved", "approved"].includes(current.status)) nextStatus = "resolved";
  if (role === "merchant" && action === "receive_return" && current.status === "return_in_transit") nextStatus = "inspecting_return";
  if (role === "merchant" && action === "approve_inspection" && current.status === "inspecting_return") nextStatus = "approved_pending_refund";
  if (role === "merchant" && action === "reject_inspection" && current.status === "inspecting_return") nextStatus = "pending_platform";
  if (role === "merchant" && action === "ship_replacement" && current.status === "replacement_pending") nextStatus = "replacement_shipped";

  if (role === "platform" && action === "approve" && current.status === "pending_platform") {
    nextStatus = current.request_type === "return_refund"
      ? current.return_tracking_no ? "approved_pending_refund" : "awaiting_consumer_return"
      : MONETARY_REQUEST_TYPES.has(current.request_type) ? "approved_pending_refund" : "replacement_pending";
  }
  if (role === "platform" && action === "reject" && current.status === "pending_platform") nextStatus = "rejected";
  if (role === "platform" && action === "prepare_refund" && current.status === "approved_pending_refund") nextStatus = "refund_processing";
  if (role === "platform" && action === "fail_refund" && current.status === "refund_processing") nextStatus = "refund_failed";
  if (role === "platform" && action === "retry_refund" && current.status === "refund_failed") nextStatus = "refund_processing";
  if (role === "platform" && action === "confirm_refund" && current.status === "refund_processing") nextStatus = "refund_confirmed";

  if (!nextStatus) throw publicError("申请状态已变化，当前操作不可执行", 409, "AFTER_SALE_TRANSITION_CONFLICT");
  const now = input.now || new Date().toISOString();
  const approvedAmount = input.approvedAmount == null ? current.approved_amount : Number(input.approvedAmount);
  if (role === "platform" && action === "approve" && (!Number.isFinite(approvedAmount) || approvedAmount < 0 || approvedAmount > Number(current.requested_amount))) {
    throw publicError("批准金额必须在申请金额范围内");
  }
  if (role === "merchant" && action === "accept" && current.request_type === "return_refund" && returnAddress.length < 8) {
    throw publicError("退货退款受理时请填写完整退货地址、联系人和电话");
  }
  if (["submit_return", "ship_replacement"].includes(action) && (trackingCarrier.length < 2 || trackingNo.length < 5)) {
    throw publicError("请填写有效物流公司和运单号");
  }
  if (role === "platform" && action === "confirm_refund" && refundReference.length < 6) {
    throw publicError("确认实际退款时必须填写支付渠道流水或退款凭证号");
  }
  const dueAt = afterSaleDeadlineForStatus(nextStatus, now);
  const updated = {
    ...current,
    status:nextStatus,
    version:Number(current.version || 1) + 1,
    updated_at:now,
    ...(role === "consumer" && action === "supplement" ? { consumer_evidence:{ ...(current.consumer_evidence || {}), ...evidence } } : {}),
    ...(role === "merchant" ? { merchant_response:note || current.merchant_response || "", merchant_responded_at:now } : {}),
    ...(role === "platform" ? { platform_decision:note || current.platform_decision || "", platform_decided_at:now } : {}),
    ...(role === "platform" && action === "approve" ? { approved_amount:approvedAmount } : {}),
    ...(role === "merchant" && action === "accept" && returnAddress ? { return_address:{ detail:returnAddress } } : {}),
    ...(role === "consumer" && action === "submit_return" ? { return_tracking_carrier:trackingCarrier, return_tracking_no:trackingNo, return_shipped_at:now } : {}),
    ...(role === "merchant" && action === "receive_return" ? { return_received_at:now } : {}),
    ...(role === "merchant" && ["approve_inspection", "reject_inspection"].includes(action) ? { inspection_note:note, inspected_at:now } : {}),
    ...(role === "merchant" && action === "ship_replacement" ? { replacement_tracking_carrier:trackingCarrier, replacement_tracking_no:trackingNo, replacement_shipped_at:now } : {}),
    ...(role === "platform" && action === "prepare_refund" ? { refund_requested_at:now } : {}),
    ...(role === "platform" && action === "confirm_refund" ? { refund_reference:refundReference, refund_confirmed_at:now } : {}),
    response_due_at:dueAt,
    ...(nextStatus === "awaiting_consumer_return" ? { return_due_at:dueAt } : {}),
    ...(["approved_pending_refund", "refund_processing", "refund_failed"].includes(nextStatus) ? { refund_due_at:dueAt } : {}),
    ...(["refund_confirmed", "resolved", "rejected", "withdrawn"].includes(nextStatus) ? { resolved_at:now } : {}),
  };
  return {
    updated,
    event:{
      id:crypto.randomUUID(),
      request_id:current.id,
      actor_id:input.actorId,
      actor_role:role,
      action,
      from_status:current.status,
      to_status:nextStatus,
      note,
      evidence:{ ...evidence, ...(trackingCarrier ? { trackingCarrier, trackingNo } : {}), ...(returnAddress ? { returnAddress } : {}), ...(refundReference ? { refundReference } : {}) },
      created_at:now,
    },
    refundOperation:["prepare_refund", "retry_refund", "fail_refund", "confirm_refund"].includes(action) ? {
      action,
      amount:Number(updated.approved_amount ?? updated.requested_amount),
      reference:refundReference || null,
      status:action === "confirm_refund" ? "succeeded" : action === "fail_refund" ? "failed" : "processing",
    } : null,
  };
}

const PUBLIC_EVENT_SUMMARIES = Object.freeze({
  create:"售后申请已提交",
  withdraw:"买家已撤回申请",
  supplement:"买家已补充材料",
  escalate:"买家已申请平台复核",
  submit_return:"买家已提交退货物流",
  confirm_resolution:"买家已确认问题解决",
  request_evidence:"商家需要买家补充材料",
  reject:"处理方已提交未通过结论",
  accept:"商家已受理并提交处理意见",
  complete:"商家已确认处理完成",
  receive_return:"商家已确认收到退货",
  approve_inspection:"商家验货已通过",
  reject_inspection:"商家验货存在争议，转交平台复核",
  ship_replacement:"商家已发出换货或补发包裹",
  approve:"平台已批准申请",
  prepare_refund:"平台已登记退款处理",
  fail_refund:"本次退款处理未完成，平台将继续跟进",
  retry_refund:"平台已重新发起退款处理",
  confirm_refund:"支付渠道结果已确认",
});

function safeAfterSaleEvent(event) {
  return {
    id:String(event.id),
    request_id:String(event.request_id),
    actor_role:event.actor_role,
    action:String(event.action || ""),
    from_status:event.from_status || null,
    to_status:event.to_status,
    note:PUBLIC_EVENT_SUMMARIES[event.action] || "售后状态已更新",
    created_at:String(event.created_at),
  };
}

function maskedRefundReference(value) {
  const normalized = String(value || "").trim();
  if (!normalized) return null;
  return `•••• ${normalized.slice(-4).toUpperCase()}`;
}

export function publicRefundReceipt(refund) {
  if (!refund) return null;
  return {
    receipt_no:String(refund.refund_no || ""),
    status:["processing", "succeeded", "failed"].includes(refund.status)
      ? refund.status
      : "processing",
    amount:Number(refund.amount || 0),
    currency:String(refund.currency || "CNY"),
    channel_label:String(refund.provider || "manual") === "manual" ? "人工退款" : "原支付渠道",
    reference_masked:maskedRefundReference(refund.provider_refund_id || refund.refund_no),
    requested_at:String(refund.requested_at || refund.created_at || refund.updated_at),
    completed_at:refund.completed_at ? String(refund.completed_at) : null,
    updated_at:String(refund.updated_at || refund.requested_at || refund.created_at),
    failure_summary:refund.status === "failed"
      ? "退款暂未完成，平台已保留失败记录并会继续处理。"
      : null,
  };
}

export function projectAfterSaleRequest(item, role) {
  if (!item) return item;
  const paymentRefunds = Array.isArray(item.payment_refunds)
    ? item.payment_refunds
    : item.payment_refunds ? [item.payment_refunds] : [];
  const refundReceipt = publicRefundReceipt(paymentRefunds[0]);
  if (role === "platform") {
    return { ...item, refund_receipt:refundReceipt };
  }
  const {
    payment_refunds:paymentRefundsInternal,
    refund_reference:refundReferenceInternal,
    platform_decision:platformDecisionInternal,
    ...safe
  } = item;
  void paymentRefundsInternal;
  void refundReferenceInternal;
  void platformDecisionInternal;
  if (role === "merchant") {
    return {
      ...safe,
      after_sale_events:(item.after_sale_events || []).map(event => (
        event.actor_role === "platform"
          ? safeAfterSaleEvent(event)
          : { ...event, actor_id:undefined, evidence:undefined }
      )),
      refund_receipt:refundReceipt,
    };
  }
  const {
    consumer_evidence:consumerEvidenceInternal,
    inspection_note:inspectionNoteInternal,
    merchant_response:merchantResponseInternal,
    ...consumerSafe
  } = safe;
  void consumerEvidenceInternal;
  void inspectionNoteInternal;
  void merchantResponseInternal;
  return {
    ...consumerSafe,
    after_sale_events:(item.after_sale_events || []).map(safeAfterSaleEvent),
    refund_receipt:refundReceipt,
  };
}

export function normalizeAfterSaleDatabaseError(error) {
  const message = String(error?.message || "");
  const mappings = [
    ["AFTER_SALE_IDEMPOTENCY_CONFLICT", "同一售后幂等键不能用于不同请求", 409],
    ["AFTER_SALE_NOT_FOUND", "售后申请不存在或无权访问", 404],
    ["AFTER_SALE_NOT_ELIGIBLE", "当前履约状态不支持该售后类型", 409],
    ["AFTER_SALE_TRANSITION_CONFLICT", "申请状态已变化，当前操作不可执行", 409],
    ["AFTER_SALE_ACTIVE_EXISTS", "该店铺履约单已有进行中的售后申请", 409],
    ["AFTER_SALE_LOGISTICS_INVALID", "请补充完整的退换货物流信息", 400],
    ["AFTER_SALE_REFUND_REFERENCE_REQUIRED", "确认实际退款时必须填写支付渠道流水或退款凭证号", 400],
  ];
  const match = mappings.find(([code]) => message.includes(code));
  if (!match) return error;
  return publicError(match[1], match[2], match[0]);
}
