import crypto from "node:crypto";

import { requestUser, requirePlatformPermission, requireStoreManager } from "../auth.mjs";
import { configured } from "../config.mjs";
import { readJsonBody, send } from "../http.mjs";
import { readLocalDb, supabaseRequest, writeLocalDb } from "../repositories/data.mjs";
import { appendLocalInventoryMovement } from "../services/inventory.mjs";
import { resolveRefundProviderState } from "../services/refund-provider.mjs";
import { dispatchConfiguredRefund } from "../services/refund-results.mjs";
import {
  afterSaleMessageFingerprint,
  assertLocalAfterSaleConversationAccess,
  assertLocalAfterSaleMessageRate,
  decodeAfterSaleMessageCursor,
  encodeAfterSaleMessageCursor,
  findLocalAfterSaleMessageReplay,
  markLocalAfterSaleConversationRead,
  normalizeAfterSaleConversationDatabaseError,
  normalizeAfterSaleMessageInput,
  paginateLocalAfterSaleMessages,
  publicAfterSaleMessage,
} from "../services/after-sale-conversations.mjs";
import {
  AFTER_SALE_STATUSES,
  afterSaleActionFingerprint,
  afterSaleDeadlineForStatus,
  afterSaleRequestFingerprint,
  assertAfterSaleEligibility,
  findLocalAfterSaleReplay,
  normalizeAfterSaleDatabaseError,
  normalizeAfterSaleRequestInput,
  projectAfterSaleRequest,
  requireAfterSaleIdempotencyKey,
  requireAfterSaleResourceId,
  transitionAfterSaleRequest,
} from "../services/after-sales.mjs";

const AFTER_SALE_SELECT = "*,after_sale_events(*),payment_refunds(*),orders(order_no,status),order_fulfillments(store_name,status,subtotal)";

function normalizeRequest(item) {
  if (!item) return item;
  const paymentRefunds = Array.isArray(item.payment_refunds) ? item.payment_refunds : item.payment_refunds ? [item.payment_refunds] : [];
  return {
    ...item,
    after_sale_events:[...(item.after_sale_events || [])].sort((left, right) => String(left.created_at || "").localeCompare(String(right.created_at || ""))),
    payment_refunds:paymentRefunds.sort((left, right) => String(right.updated_at || "").localeCompare(String(left.updated_at || ""))),
  };
}

function presentRequest(item, role) {
  return projectAfterSaleRequest(normalizeRequest(item), role);
}

function hydrateLocalRequest(db, item) {
  if (!item) return null;
  const order = (db.orders || []).find(candidate => candidate.id === item.order_id);
  const fulfillment = (db.orderFulfillments || []).find(candidate => candidate.id === item.fulfillment_id);
  return normalizeRequest({
    ...item,
    orders:order ? { order_no:order.order_no, status:order.status } : null,
    order_fulfillments:fulfillment ? {
      store_name:fulfillment.store_name,
      status:fulfillment.status,
      subtotal:fulfillment.subtotal,
    } : null,
    after_sale_events:(db.afterSaleEvents || []).filter(event => event.request_id === item.id),
    payment_refunds:(db.paymentRefunds || []).filter(refund => refund.after_sale_id === item.id),
  });
}

function applyLocalRefundOperation(db, request, operation, { actorId, idempotencyKey, note, now }) {
  if (!operation) return;
  db.paymentRefunds ||= [];
  db.paymentRefundEvents ||= [];
  const existingIndex = db.paymentRefunds.findIndex(item => item.after_sale_id === request.id);
  const existing = existingIndex >= 0 ? db.paymentRefunds[existingIndex] : null;
  const orderIndex = (db.orders || []).findIndex(item => item.id === request.order_id);
  const order = orderIndex >= 0 ? db.orders[orderIndex] : null;
  const refund = {
    ...(existing || {}),
    id:existing?.id || crypto.randomUUID(),
    refund_no:existing?.refund_no || `RF${now.replace(/\D/g, "").slice(0, 17)}${crypto.randomBytes(2).toString("hex").toUpperCase()}`,
    after_sale_id:request.id,
    order_id:request.order_id,
    payment_id:existing?.payment_id || null,
    provider:"manual",
    provider_refund_id:operation.reference || existing?.provider_refund_id || null,
    amount:Number(operation.amount || 0),
    currency:order?.currency || existing?.currency || "CNY",
    status:operation.status,
    attempt_count:operation.action === "retry_refund" ? Number(existing?.attempt_count || 1) + 1 : Number(existing?.attempt_count || 1),
    failure_code:null,
    failure_message:operation.action === "fail_refund" ? note : null,
    requested_by:existing?.requested_by || actorId,
    requested_at:existing?.requested_at || now,
    completed_at:operation.status === "succeeded" ? now : null,
    created_at:existing?.created_at || now,
    updated_at:now,
  };
  if (existingIndex >= 0) db.paymentRefunds[existingIndex] = refund;
  else db.paymentRefunds.unshift(refund);
  db.paymentRefundEvents.push({
    id:crypto.randomUUID(),
    refund_id:refund.id,
    after_sale_id:request.id,
    source_event_key:`${actorId}:${idempotencyKey}`,
    event_type:{ prepare_refund:"prepared", retry_refund:"retry_requested", fail_refund:"failed", confirm_refund:"succeeded" }[operation.action],
    provider:"manual",
    provider_event_id:operation.reference,
    signature_verified:false,
    payload_hash:crypto.createHash("sha256").update(JSON.stringify({ action:operation.action, note, reference:operation.reference })).digest("hex"),
    metadata:{ note, actor_role:"platform" },
    occurred_at:now,
    received_at:now,
  });
  if (operation.action !== "confirm_refund" || !order) return;
  order.metadata = {
    ...(order.metadata || {}),
    confirmed_refund_total:Number(order.metadata?.confirmed_refund_total || 0) + Number(operation.amount || 0),
  };
  if (Number(operation.amount || 0) < Number(request.requested_amount || 0)) return;
  for (const item of order.order_items || []) {
    if (item.fulfillment_id !== request.fulfillment_id || !item.variant_id || item.inventory_restored_at) continue;
    const variant = (db.productVariants || []).find(candidate => String(candidate.id) === String(item.variant_id));
    if (variant) {
      const previousStock = Number(variant.stock || 0);
      variant.stock = previousStock + Number(item.quantity || 0);
      appendLocalInventoryMovement(db, {
        variant,
        product:(db.products || []).find(candidate => String(candidate.id) === String(item.product_id)),
        previousStock,
        newStock:variant.stock,
        source:"after_sale_refund",
        reason:`售后单 ${request.request_no} 全额退款恢复库存`,
        referenceType:"after_sale",
        referenceId:request.id,
        createdBy:actorId,
      });
    }
    item.inventory_restored_at = now;
    item.inventory_restore_reason = `售后单 ${request.request_no} 全额退款`;
  }
  const fulfillmentIndex = (db.orderFulfillments || []).findIndex(item => item.id === request.fulfillment_id);
  if (fulfillmentIndex >= 0) db.orderFulfillments[fulfillmentIndex] = {
    ...db.orderFulfillments[fulfillmentIndex], status:"refunded", refunded_at:db.orderFulfillments[fulfillmentIndex].refunded_at || now,
    status_updated_by:actorId, updated_at:now,
  };
  const siblings = (db.orderFulfillments || []).filter(item => item.order_id === request.order_id);
  if (siblings.length && siblings.every(item => item.status === "refunded")) {
    db.orders[orderIndex] = { ...order, status:"refunded", payment_status:"refunded", refunded_at:order.refunded_at || now, status_updated_by:actorId, updated_at:now };
    db.payments = (db.payments || []).map(payment => payment.order_id === request.order_id && payment.status === "succeeded"
      ? { ...payment, status:"refunded", updated_at:now } : payment);
  }
}

function requireStatusFilter(url) {
  const status = url.searchParams.get("status") || "all";
  if (status !== "all" && !AFTER_SALE_STATUSES.has(status)) {
    throw Object.assign(new Error("售后状态筛选不正确"), { statusCode:400, code:"AFTER_SALE_STATUS_INVALID" });
  }
  return status;
}

async function selectDatabaseRequest(requestId, scopeQuery) {
  const rows = await supabaseRequest("after_sale_requests", {
    query:`?select=${AFTER_SALE_SELECT}&id=eq.${encodeURIComponent(requestId)}${scopeQuery}&limit=1`,
  });
  return normalizeRequest(rows?.[0] || null);
}

function localNotification(db, userId, title, request, status, {
  body = null,
  sourceEventKey = null,
  targetConsumer = false,
} = {}) {
  if (!userId) return;
  db.notifications ||= [];
  if (sourceEventKey && db.notifications.some(item => item.source_event_key === sourceEventKey)) return;
  db.notifications.unshift({
    id:crypto.randomUUID(),
    user_id:userId,
    type:"after_sale",
    category:"order",
    title,
    body:body || `售后单 ${request.request_no} 状态已变为 ${status}`,
    data:{
      after_sale_id:request.id,
      status,
      ...(targetConsumer ? {
        target_type:"order",
        order_id:request.order_id,
      } : {}),
    },
    is_read:false,
    source_event_key:sourceEventKey,
    created_at:new Date().toISOString(),
    read_at:null,
  });
}

async function createRequest(req, res) {
  const user = await requestUser(req);
  const body = await readJsonBody(req);
  const fulfillmentId = requireAfterSaleResourceId(body.fulfillmentId);
  const input = normalizeAfterSaleRequestInput(body);
  const idempotencyKey = requireAfterSaleIdempotencyKey(body.idempotencyKey);
  const requestFingerprint = afterSaleRequestFingerprint({ ...input, fulfillmentId });

  if (configured.database) {
    let requestId;
    try {
      requestId = await supabaseRequest("rpc/create_after_sale_request_idempotent", {
        method:"POST",
        body:{
          p_user_id:user.id,
          p_fulfillment_id:fulfillmentId,
          p_request_type:input.requestType,
          p_reason_code:input.reasonCode,
          p_reason:input.reason,
          p_evidence:input.evidence,
          p_idempotency_key:idempotencyKey,
          p_request_fingerprint:requestFingerprint,
        },
      });
    } catch (error) {
      throw normalizeAfterSaleDatabaseError(error);
    }
    const item = await selectDatabaseRequest(requestId, `&user_id=eq.${encodeURIComponent(user.id)}`);
    if (!item) throw Object.assign(new Error("售后申请创建后无法读取"), { statusCode:409 });
    return send(res, 201, projectAfterSaleRequest(item, "consumer"));
  }

  const db = await readLocalDb();
  const replay = findLocalAfterSaleReplay(db.afterSaleIdempotency, user.id, idempotencyKey, requestFingerprint);
  if (replay) {
    return send(
      res,
      200,
      projectAfterSaleRequest(
        hydrateLocalRequest(db, (db.afterSaleRequests || []).find(item => item.id === replay.request_id)),
        "consumer",
      ),
    );
  }
  const fulfillment = (db.orderFulfillments || []).find(item => item.id === fulfillmentId);
  const order = fulfillment && (db.orders || []).find(item => item.id === fulfillment.order_id && item.user_id === user.id);
  if (!fulfillment || !order) throw Object.assign(new Error("售后申请不存在或无权访问"), { statusCode:404, code:"AFTER_SALE_NOT_FOUND" });
  if ((db.afterSaleRequests || []).some(item => item.fulfillment_id === fulfillmentId && !["refund_confirmed", "resolved", "rejected", "withdrawn"].includes(item.status))) {
    throw Object.assign(new Error("该店铺履约单已有进行中的售后申请"), { statusCode:409, code:"AFTER_SALE_ACTIVE_EXISTS" });
  }
  assertAfterSaleEligibility(fulfillment.status, input.requestType);
  const now = new Date().toISOString();
  const request = {
    id:crypto.randomUUID(),
    request_no:`AS${now.replace(/\D/g, "").slice(0, 17)}${crypto.randomBytes(2).toString("hex").toUpperCase()}`,
    order_id:order.id,
    fulfillment_id:fulfillment.id,
    order_item_id:null,
    user_id:user.id,
    store_id:fulfillment.store_id,
    request_type:input.requestType,
    status:"pending_merchant",
    reason_code:input.reasonCode,
    reason:input.reason,
    requested_amount:Number(fulfillment.subtotal || 0),
    approved_amount:null,
    consumer_evidence:input.evidence,
    merchant_response:"",
    platform_decision:"",
    version:1,
    merchant_responded_at:null,
    platform_decided_at:null,
    return_address:{},
    return_tracking_carrier:null,
    return_tracking_no:null,
    return_shipped_at:null,
    return_received_at:null,
    inspection_note:"",
    inspected_at:null,
    replacement_tracking_carrier:null,
    replacement_tracking_no:null,
    replacement_shipped_at:null,
    response_due_at:afterSaleDeadlineForStatus("pending_merchant", now),
    return_due_at:null,
    refund_due_at:null,
    refund_requested_at:null,
    refund_reference:null,
    refund_confirmed_at:null,
    resolved_at:null,
    created_at:now,
    updated_at:now,
  };
  db.afterSaleRequests ||= [];
  db.afterSaleEvents ||= [];
  db.afterSaleIdempotency ||= [];
  db.afterSaleRequests.unshift(request);
  db.afterSaleEvents.push({
    id:crypto.randomUUID(), request_id:request.id, actor_id:user.id, actor_role:"consumer",
    action:"create", from_status:null, to_status:"pending_merchant", note:input.reason,
    evidence:input.evidence, created_at:now,
  });
  db.afterSaleIdempotency.push({ actor_id:user.id, idempotency_key:idempotencyKey, request_fingerprint:requestFingerprint, request_id:request.id, created_at:now });
  const storeOwner = (db.stores || []).find(store => store.id === fulfillment.store_id)?.owner_id;
  localNotification(db, storeOwner, "收到新的售后申请", request, request.status);
  await writeLocalDb(db);
  return send(res, 201, projectAfterSaleRequest(hydrateLocalRequest(db, request), "consumer"));
}

async function transitionRequest(req, res, requestId, role) {
  const body = await readJsonBody(req);
  const action = String(body.action || "").trim();
  const note = String(body.note || "").trim();
  const evidence = body.evidence && typeof body.evidence === "object" && !Array.isArray(body.evidence) ? body.evidence : {};
  const logistics = body.logistics && typeof body.logistics === "object" && !Array.isArray(body.logistics) ? body.logistics : {};
  const refundReference = String(body.refundReference || "").trim();
  const approvedAmount = body.approvedAmount == null || body.approvedAmount === "" ? null : Number(body.approvedAmount);
  const idempotencyKey = requireAfterSaleIdempotencyKey(body.idempotencyKey);
  let actor;
  let store = null;
  if (role === "consumer") actor = await requestUser(req);
  if (role === "merchant") ({ user:actor, store } = await requireStoreManager(req));
  if (role === "platform") ({ user:actor } = await requirePlatformPermission(req, "platform.after_sales.manage"));
  const refundProviderState = resolveRefundProviderState();
  const shouldDispatchLiveRefund = role === "platform"
    && ["prepare_refund", "retry_refund"].includes(action)
    && refundProviderState.configured;
  if (role === "platform" && action === "confirm_refund" && refundProviderState.configured) {
    throw Object.assign(new Error("真实退款渠道已启用，请等待已验签 Webhook 或渠道 API 结果，不能人工确认成功"), {
      statusCode:409,
      code:"REFUND_MANUAL_CONFIRMATION_DISABLED",
    });
  }
  if (shouldDispatchLiveRefund && !configured.database) {
    throw Object.assign(new Error("真实退款只允许在事务数据库模式运行"), {
      statusCode:503,
      code:"REFUND_DURABLE_DATABASE_REQUIRED",
    });
  }
  const requestFingerprint = afterSaleActionFingerprint({ requestId, role, action, note, evidence, logistics, refundReference, approvedAmount });

  if (configured.database) {
    try {
      await supabaseRequest("rpc/transition_after_sale_operation_idempotent", {
        method:"POST",
        body:{
          p_request_id:requestId,
          p_actor_id:actor.id,
          p_actor_role:role,
          p_store_id:store?.id || null,
          p_action:action,
          p_note:note,
          p_payload:{ evidence, logistics, approvedAmount, refundReference },
          p_idempotency_key:idempotencyKey,
          p_request_fingerprint:requestFingerprint,
        },
      });
    } catch (error) {
      throw normalizeAfterSaleDatabaseError(error);
    }
    if (shouldDispatchLiveRefund) await dispatchConfiguredRefund(requestId);
    const scopeQuery = role === "consumer" ? `&user_id=eq.${encodeURIComponent(actor.id)}`
      : role === "merchant" ? `&store_id=eq.${encodeURIComponent(store.id)}` : "";
    const item = await selectDatabaseRequest(requestId, scopeQuery);
    if (!item) throw Object.assign(new Error("售后申请不存在或无权访问"), { statusCode:404, code:"AFTER_SALE_NOT_FOUND" });
    return send(res, 200, projectAfterSaleRequest(item, role));
  }

  const db = await readLocalDb();
  const replay = findLocalAfterSaleReplay(db.afterSaleIdempotency, actor.id, idempotencyKey, requestFingerprint);
  const index = (db.afterSaleRequests || []).findIndex(item => item.id === requestId);
  if (index < 0) throw Object.assign(new Error("售后申请不存在或无权访问"), { statusCode:404, code:"AFTER_SALE_NOT_FOUND" });
  if (replay) {
    return send(res, 200, projectAfterSaleRequest(hydrateLocalRequest(db, db.afterSaleRequests[index]), role));
  }
  const { updated, event, refundOperation } = transitionAfterSaleRequest(db.afterSaleRequests[index], {
    action,
    actorId:actor.id,
    approvedAmount,
    evidence,
    logistics,
    note,
    refundReference,
    role,
    storeId:store?.id || null,
  });
  db.afterSaleRequests[index] = updated;
  db.afterSaleEvents ||= [];
  db.afterSaleEvents.push(event);
  applyLocalRefundOperation(db, updated, refundOperation, { actorId:actor.id, idempotencyKey, note, now:event.created_at });
  db.afterSaleIdempotency ||= [];
  db.afterSaleIdempotency.push({ actor_id:actor.id, idempotency_key:idempotencyKey, request_fingerprint:requestFingerprint, request_id:requestId, created_at:event.created_at });
  if (role === "consumer") {
    const storeOwner = (db.stores || []).find(item => item.id === updated.store_id)?.owner_id;
    localNotification(db, storeOwner, "售后申请已更新", updated, updated.status);
  } else {
    localNotification(db, updated.user_id, "售后进度已更新", updated, updated.status, {
      targetConsumer:true,
    });
  }
  await writeLocalDb(db);
  return send(res, 200, projectAfterSaleRequest(hydrateLocalRequest(db, updated), role));
}

async function conversationActor(req, role, { write = false } = {}) {
  if (role === "consumer") {
    return { actor:await requestUser(req), store:null };
  }
  if (role === "merchant") {
    const { user, store } = await requireStoreManager(req);
    return { actor:user, store };
  }
  const { user } = await requirePlatformPermission(
    req,
    write ? "platform.after_sales.manage" : "platform.after_sales.read",
  );
  return { actor:user, store:null };
}

function conversationLimit(url) {
  const parsed = Number(url.searchParams.get("limit") || 30);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw Object.assign(new Error("售后消息分页数量无效"), {
      statusCode:400,
      code:"AFTER_SALE_MESSAGE_LIMIT_INVALID",
      expose:true,
    });
  }
  return Math.min(parsed, 50);
}

async function listConversation(req, res, url, requestId, role) {
  const { actor, store } = await conversationActor(req, role);
  const limit = conversationLimit(url);
  const cursor = decodeAfterSaleMessageCursor(url.searchParams.get("cursor"));
  let rows;
  let unreadCount;

  if (configured.database) {
    try {
      const result = await supabaseRequest("rpc/list_after_sale_conversation", {
        method:"POST",
        body:{
          p_request_id:requestId,
          p_actor_id:actor.id,
          p_actor_role:role,
          p_store_id:store?.id || null,
          p_before_at:cursor?.at || null,
          p_before_id:cursor?.id || null,
          p_limit:limit,
        },
      });
      const payload = Array.isArray(result) ? result[0] : result;
      rows = Array.isArray(payload?.items) ? payload.items : [];
      unreadCount = Number(payload?.unread_count || 0);
    } catch (error) {
      throw normalizeAfterSaleConversationDatabaseError(error);
    }
  } else {
    const db = await readLocalDb();
    assertLocalAfterSaleConversationAccess(db, requestId, {
      actorId:actor.id,
      role,
      storeId:store?.id || null,
    });
    const page = paginateLocalAfterSaleMessages(db.afterSaleMessages, {
      actorId:actor.id,
      cursor,
      limit,
      reads:db.afterSaleMessageReads,
      requestId,
      role,
    });
    rows = page.items;
    unreadCount = page.unreadCount;
  }

  const hasMore = rows.length > limit;
  const pageRows = rows.slice(0, limit);
  return send(res, 200, {
    items:pageRows.map(publicAfterSaleMessage),
    next_cursor:hasMore ? encodeAfterSaleMessageCursor(pageRows.at(-1)) : null,
    unread_count:unreadCount,
  });
}

async function appendConversationMessage(req, res, requestId, role) {
  const { actor, store } = await conversationActor(req, role, { write:true });
  const body = await readJsonBody(req);
  const input = normalizeAfterSaleMessageInput(body, { requestId, role });
  const idempotencyKey = requireAfterSaleIdempotencyKey(body.idempotencyKey);
  const requestFingerprint = afterSaleMessageFingerprint({
    ...input,
    requestId,
    role,
  });

  if (configured.database) {
    let messageId;
    try {
      messageId = await supabaseRequest("rpc/append_after_sale_message_idempotent", {
        method:"POST",
        body:{
          p_request_id:requestId,
          p_actor_id:actor.id,
          p_actor_role:role,
          p_store_id:store?.id || null,
          p_audience:input.audience,
          p_body:input.body,
          p_attachment_refs:input.attachments,
          p_idempotency_key:idempotencyKey,
          p_request_fingerprint:requestFingerprint,
        },
      });
      const rows = await supabaseRequest("after_sale_messages", {
        query:`?id=eq.${encodeURIComponent(messageId)}&select=id,request_id,sender_role,audience,body,attachment_refs,created_at&limit=1`,
      });
      const message = rows?.[0];
      if (!message) throw Object.assign(new Error("售后消息发送后无法读取"), { statusCode:409 });
      return send(res, 201, publicAfterSaleMessage(message));
    } catch (error) {
      throw normalizeAfterSaleConversationDatabaseError(error);
    }
  }

  const db = await readLocalDb();
  const request = assertLocalAfterSaleConversationAccess(db, requestId, {
    actorId:actor.id,
    role,
    storeId:store?.id || null,
  });
  db.afterSaleMessageIdempotency ||= [];
  db.afterSaleMessages ||= [];
  const replay = findLocalAfterSaleMessageReplay(
    db.afterSaleMessageIdempotency,
    actor.id,
    idempotencyKey,
    requestId,
    requestFingerprint,
  );
  if (replay) {
    const message = db.afterSaleMessages.find(item => item.id === replay.message_id);
    if (!message) throw Object.assign(new Error("售后消息回放记录已失效"), { statusCode:409 });
    return send(res, 200, publicAfterSaleMessage(message));
  }
  const now = new Date().toISOString();
  assertLocalAfterSaleMessageRate(db.afterSaleMessages, actor.id, now);
  const message = {
    id:crypto.randomUUID(),
    request_id:requestId,
    sender_id:actor.id,
    sender_role:role,
    audience:input.audience,
    body:input.body,
    attachment_refs:input.attachments,
    source_event_key:`${actor.id}:${idempotencyKey}`,
    created_at:now,
  };
  db.afterSaleMessages.unshift(message);
  db.afterSaleMessageIdempotency.push({
    actor_id:actor.id,
    idempotency_key:idempotencyKey,
    request_id:requestId,
    message_id:message.id,
    request_fingerprint:requestFingerprint,
    created_at:now,
  });
  const requestIndex = db.afterSaleRequests.findIndex(item => item.id === requestId);
  if (requestIndex >= 0) db.afterSaleRequests[requestIndex] = { ...request, updated_at:now };
  if (role === "consumer") {
    const storeOwner = (db.stores || []).find(item => item.id === request.store_id)?.owner_id;
    localNotification(db, storeOwner, "买家发送了售后消息", request, request.status, {
      body:`售后单 ${request.request_no} 有一条新消息，请进入店铺售后队列查看。`,
      sourceEventKey:`after-sale-message:${message.id}:merchant`,
    });
  } else if (input.audience === "participants") {
    localNotification(db, request.user_id, "售后有一条新回复", request, request.status, {
      body:`售后单 ${request.request_no} 已收到新回复，打开订单查看。`,
      sourceEventKey:`after-sale-message:${message.id}:consumer`,
      targetConsumer:true,
    });
  }
  await writeLocalDb(db);
  return send(res, 201, publicAfterSaleMessage(message));
}

async function markConversationRead(req, res, requestId, role) {
  const { actor, store } = await conversationActor(req, role);
  const body = await readJsonBody(req);
  const lastMessageId = requireAfterSaleResourceId(body.lastMessageId);
  let unreadCount;
  if (configured.database) {
    try {
      unreadCount = await supabaseRequest("rpc/mark_after_sale_conversation_read", {
        method:"POST",
        body:{
          p_request_id:requestId,
          p_actor_id:actor.id,
          p_actor_role:role,
          p_store_id:store?.id || null,
          p_last_message_id:lastMessageId,
        },
      });
    } catch (error) {
      throw normalizeAfterSaleConversationDatabaseError(error);
    }
  } else {
    const db = await readLocalDb();
    assertLocalAfterSaleConversationAccess(db, requestId, {
      actorId:actor.id,
      role,
      storeId:store?.id || null,
    });
    unreadCount = markLocalAfterSaleConversationRead(db, {
      actorId:actor.id,
      messageId:lastMessageId,
      requestId,
      role,
    });
    const now = new Date().toISOString();
    db.notifications = (db.notifications || []).map(item => (
      item.user_id === actor.id
      && item.type === "after_sale"
      && item.data?.after_sale_id === requestId
      && !item.is_read
        ? { ...item, is_read:true, read_at:now }
        : item
    ));
    await writeLocalDb(db);
  }
  return send(res, 200, { unread_count:Number(unreadCount || 0) });
}

function conversationRoute(pathname) {
  const routes = [
    ["consumer", /^\/api\/after-sales\/([^/]+)\/messages$/],
    ["merchant", /^\/api\/merchant\/after-sales\/([^/]+)\/messages$/],
    ["platform", /^\/api\/admin\/after-sales\/([^/]+)\/messages$/],
  ];
  for (const [role, pattern] of routes) {
    const match = pathname.match(pattern);
    if (match) return { requestId:requireAfterSaleResourceId(decodeURIComponent(match[1])), role };
  }
  return null;
}

function conversationReadRoute(pathname) {
  const routes = [
    ["consumer", /^\/api\/after-sales\/([^/]+)\/messages\/read$/],
    ["merchant", /^\/api\/merchant\/after-sales\/([^/]+)\/messages\/read$/],
    ["platform", /^\/api\/admin\/after-sales\/([^/]+)\/messages\/read$/],
  ];
  for (const [role, pattern] of routes) {
    const match = pathname.match(pattern);
    if (match) return { requestId:requireAfterSaleResourceId(decodeURIComponent(match[1])), role };
  }
  return null;
}

export async function handleAfterSaleRoutes(req, res, url) {
  const messageRoute = conversationRoute(url.pathname);
  if (messageRoute && req.method === "GET") {
    return listConversation(req, res, url, messageRoute.requestId, messageRoute.role);
  }
  if (messageRoute && req.method === "POST") {
    return appendConversationMessage(req, res, messageRoute.requestId, messageRoute.role);
  }
  const readRoute = conversationReadRoute(url.pathname);
  if (readRoute && req.method === "PATCH") {
    return markConversationRead(req, res, readRoute.requestId, readRoute.role);
  }
  if (url.pathname === "/api/after-sales" && req.method === "GET") {
    const user = await requestUser(req);
    const orderId = url.searchParams.get("orderId");
    const orderQuery = orderId ? `&order_id=eq.${encodeURIComponent(requireAfterSaleResourceId(orderId))}` : "";
    const items = configured.database
      ? await supabaseRequest("after_sale_requests", { query:`?select=${AFTER_SALE_SELECT}&user_id=eq.${encodeURIComponent(user.id)}${orderQuery}&order=updated_at.desc&limit=100` })
      : (await readLocalDb());
    if (configured.database) return send(res, 200, { items:(items || []).map(item => presentRequest(item, "consumer")) });
    return send(res, 200, { items:(items.afterSaleRequests || []).filter(item => item.user_id === user.id && (!orderId || item.order_id === orderId)).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at))).map(item => projectAfterSaleRequest(hydrateLocalRequest(items, item), "consumer")) });
  }
  if (url.pathname === "/api/after-sales" && req.method === "POST") return createRequest(req, res);

  const consumerAction = url.pathname.match(/^\/api\/after-sales\/([^/]+)\/actions$/);
  if (consumerAction && req.method === "POST") return transitionRequest(req, res, requireAfterSaleResourceId(decodeURIComponent(consumerAction[1])), "consumer");

  if (url.pathname === "/api/merchant/after-sales" && req.method === "GET") {
    const { store } = await requireStoreManager(req);
    const status = requireStatusFilter(url);
    if (configured.database) {
      const statusQuery = status === "all" ? "" : `&status=eq.${encodeURIComponent(status)}`;
      const items = await supabaseRequest("after_sale_requests", { query:`?select=${AFTER_SALE_SELECT}&store_id=eq.${encodeURIComponent(store.id)}${statusQuery}&order=updated_at.desc&limit=200` });
      return send(res, 200, { items:(items || []).map(item => presentRequest(item, "merchant")) });
    }
    const db = await readLocalDb();
    return send(res, 200, { items:(db.afterSaleRequests || []).filter(item => item.store_id === store.id && (status === "all" || item.status === status)).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at))).map(item => projectAfterSaleRequest(hydrateLocalRequest(db, item), "merchant")) });
  }
  const merchantAction = url.pathname.match(/^\/api\/merchant\/after-sales\/([^/]+)\/actions$/);
  if (merchantAction && req.method === "POST") return transitionRequest(req, res, requireAfterSaleResourceId(decodeURIComponent(merchantAction[1])), "merchant");

  if (url.pathname === "/api/admin/after-sales" && req.method === "GET") {
    await requirePlatformPermission(req, "platform.after_sales.read");
    const status = requireStatusFilter(url);
    if (configured.database) {
      const statusQuery = status === "all" ? "" : `&status=eq.${encodeURIComponent(status)}`;
      const items = await supabaseRequest("after_sale_requests", { query:`?select=${AFTER_SALE_SELECT}${statusQuery ? `&${statusQuery.slice(1)}` : ""}&order=updated_at.desc&limit=200` });
      return send(res, 200, { items:(items || []).map(item => presentRequest(item, "platform")) });
    }
    const db = await readLocalDb();
    return send(res, 200, { items:(db.afterSaleRequests || []).filter(item => status === "all" || item.status === status).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at))).map(item => projectAfterSaleRequest(hydrateLocalRequest(db, item), "platform")) });
  }
  const platformAction = url.pathname.match(/^\/api\/admin\/after-sales\/([^/]+)\/actions$/);
  if (platformAction && req.method === "POST") return transitionRequest(req, res, requireAfterSaleResourceId(decodeURIComponent(platformAction[1])), "platform");
  return false;
}
