import crypto from "node:crypto";
import { requestUserId, requirePlatformPermission, requireStoreManager } from "../auth.mjs";
import { configured, PRESENTATION_DEMO_ENABLED } from "../config.mjs";
import { normalizeQuantity, pathId, readJsonBody, send } from "../http.mjs";
import { readLocalDb, supabaseRequest, writeLocalDb } from "../repositories/data.mjs";
import {
  findLocalIdempotentOrder,
  findLocalIdempotentOrderAction,
  normalizeOrderActionIdempotencyError,
  normalizeOrderIdempotencyError,
  orderActionRequestFingerprint,
  orderRequestFingerprint,
  requireOrderActionIdempotencyKey,
  requireOrderIdempotencyKey,
} from "../services/order-idempotency.mjs";
import {
  buildOwnedOrderQuery,
  CONSUMER_ORDER_SELECT,
  findOwnedLocalOrder,
  privateOrderNotFoundError,
  requireOrderResourceId,
  sanitizeConsumerOrder,
} from "../services/order-access.mjs";
import { appendLocalInventoryMovement } from "../services/inventory.mjs";
import { isStoreQualificationCurrent } from "../services/store-qualification.mjs";
import {
  normalizeCheckoutPreflightInput,
  normalizeCheckoutOrderItems,
  preflightLocalCheckout,
  isProductCommerceSchemaError,
  stableLocalPriceVersion,
} from "../services/checkout-consistency.mjs";
import {
  applyLocalFulfillmentTransition,
  normalizeFulfillmentBatchInput,
  normalizeProductionStage,
  preflightFulfillmentBatch,
  rollupOrderFulfillmentStatus,
} from "../services/fulfillment-workflow.mjs";
import { recordTrustedConversionEvent } from "../services/conversion-funnel-store.mjs";
import { apiLogger } from "../observability.mjs";

const MERCHANT_FULFILLMENT_SELECT = "*,orders!inner(id,order_no,user_id,address_id,note,currency,payment_status,created_at,addresses(recipient,phone,province,city,district,detail)),order_items(*)";
const DATABASE_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

async function recordOrderConversion(eventName, userId, orderId) {
  try {
    return await recordTrustedConversionEvent({
      eventName,
      userId,
      sourceId:orderId,
      sourceType:"order",
    });
  } catch (error) {
    apiLogger.warn("order_conversion_funnel_persistence_failed", {
      event_name:eventName,
      error_code:error?.code || "unknown",
    });
    return false;
  }
}

async function recordPaymentConversions(userId, orderId) {
  const analyticsEnabled=await recordOrderConversion("payment_confirmed", userId, orderId);
  if (!configured.database || !analyticsEnabled) return;
  const paidOrders = await supabaseRequest("orders", {
    query:`?select=id&user_id=eq.${encodeURIComponent(userId)}&payment_status=eq.paid&order=paid_at.desc.nullslast&limit=2`,
  });
  if ((paidOrders || []).length > 1) {
    await recordOrderConversion("repeat_purchase_confirmed", userId, orderId);
  }
}

function derivedActionUuid(idempotencyKey, fulfillmentId, action) {
  const hex = crypto.createHash("sha256").update(`${idempotencyKey}:${fulfillmentId}:${action}`).digest("hex").slice(0, 32).split("");
  hex[12] = "4";
  hex[16] = "8";
  return `${hex.slice(0, 8).join("")}-${hex.slice(8, 12).join("")}-${hex.slice(12, 16).join("")}-${hex.slice(16, 20).join("")}-${hex.slice(20).join("")}`;
}

function fulfillmentBatchFingerprint(storeId, input) {
  return orderActionRequestFingerprint({
    scope:"store_fulfillment_batch",
    targetId:storeId,
    storeId,
    action:input.action,
    internalNote:input.internal_note,
    consumerNote:input.consumer_note,
    note:JSON.stringify([...input.items].sort((left, right) => left.fulfillment_id.localeCompare(right.fulfillment_id))),
  });
}

function taskStatus(succeeded, failed) {
  if (succeeded && failed) return "partial";
  if (succeeded) return "completed";
  return "failed";
}

function localMerchantFulfillmentView(db, item, storeId) {
  const order = db.orders.find(candidate => candidate.id === item.order_id);
  return {
    ...item,
    orders:order ? { ...order, addresses:db.addresses.find(address => address.id === order.address_id) || null } : null,
    order_items:(order?.order_items || []).filter(orderItem => orderItem.fulfillment_id === item.id || orderItem.store_id === storeId),
  };
}

function localConsumerOrderView(db, order) {
  return sanitizeConsumerOrder({
    ...order,
    order_fulfillments:db.orderFulfillments.filter(item => item.order_id === order.id),
  });
}

export async function handleOrderRoutes(req, res, url) {
  if (url.pathname === "/api/merchant/orders" && req.method === "GET") {
    const { store } = await requireStoreManager(req);
    const status = url.searchParams.get("status") || "all";
    const allowedStatuses = ["all", "paid", "processing", "shipped", "completed", "cancelled", "refunded"];
    if (!allowedStatuses.includes(status)) throw Object.assign(new Error("店铺订单筛选状态不正确"), { statusCode: 400 });
    let items;
    if (configured.database) {
      const statusQuery = status === "all"
        ? "&status=in.(paid,processing,shipped,completed,cancelled,refunded)"
        : `&status=eq.${encodeURIComponent(status)}`;
      items = await supabaseRequest("order_fulfillments", {
        query: `?select=${MERCHANT_FULFILLMENT_SELECT}&store_id=eq.${encodeURIComponent(store.id)}${statusQuery}&order=updated_at.desc&limit=200`,
      });
    } else {
      const db = await readLocalDb();
      items = db.orderFulfillments
        .filter(item => item.store_id === store.id && item.status !== "pending_payment" && (status === "all" || item.status === status))
        .map(item => localMerchantFulfillmentView(db, item, store.id))
        .sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
    }
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname === "/api/merchant/orders/batch/preflight" && req.method === "POST") {
    const { store } = await requireStoreManager(req);
    const input = normalizeFulfillmentBatchInput(await readJsonBody(req));
    let fulfillments;
    if (configured.database) {
      if (!input.items.every(item => DATABASE_UUID_PATTERN.test(item.fulfillment_id))) {
        throw Object.assign(new Error("批量履约单编号不正确"), { statusCode:400 });
      }
      fulfillments = await supabaseRequest("order_fulfillments", {
        query:`?select=${MERCHANT_FULFILLMENT_SELECT}&store_id=eq.${encodeURIComponent(store.id)}&id=in.(${input.items.map(item => item.fulfillment_id).join(",")})`,
      });
    } else {
      const db = await readLocalDb();
      fulfillments = db.orderFulfillments
        .filter(item => item.store_id === store.id && input.items.some(inputItem => inputItem.fulfillment_id === item.id))
        .map(item => localMerchantFulfillmentView(db, item, store.id));
    }
    return send(res, 200, preflightFulfillmentBatch(input, fulfillments));
  }
  if (url.pathname === "/api/merchant/orders/batch" && req.method === "POST") {
    const { user, store } = await requireStoreManager(req);
    const body = await readJsonBody(req);
    const input = normalizeFulfillmentBatchInput(body);
    const idempotencyKey = requireOrderActionIdempotencyKey(body.idempotencyKey);
    const requestFingerprint = fulfillmentBatchFingerprint(store.id, input);
    const now = new Date().toISOString();
    let fulfillments;
    if (configured.database) {
      if (!input.items.every(item => DATABASE_UUID_PATTERN.test(item.fulfillment_id))) {
        throw Object.assign(new Error("批量履约单编号不正确"), { statusCode:400 });
      }
      const existingTasks = await supabaseRequest("merchant_fulfillment_tasks", {
        query:`?select=*,merchant_fulfillment_task_items(*)&store_id=eq.${encodeURIComponent(store.id)}&idempotency_key=eq.${idempotencyKey}&limit=1`,
      });
      if (existingTasks?.[0]) {
        if (existingTasks[0].request_fingerprint !== requestFingerprint) {
          throw normalizeOrderActionIdempotencyError(new Error("ORDER_ACTION_IDEMPOTENCY_CONFLICT"));
        }
        if (existingTasks[0].status !== "running") return send(res, 200, existingTasks[0]);
        const replayItems = existingTasks[0].merchant_fulfillment_task_items || [];
        let replaySucceeded = replayItems.filter(item => item.status === "succeeded").length;
        let replayFailed = replayItems.filter(item => ["failed", "skipped"].includes(item.status)).length;
        for (const taskItem of replayItems.filter(item => item.status === "pending")) {
          const tracking = input.items.find(item => item.fulfillment_id === taskItem.fulfillment_id);
          try {
            const itemIdempotencyKey = derivedActionUuid(idempotencyKey, taskItem.fulfillment_id, input.action);
            const itemFingerprint = orderActionRequestFingerprint({
              scope:"store_fulfillment_batch_item",targetId:taskItem.fulfillment_id,storeId:store.id,action:input.action,
              internalNote:input.internal_note,consumerNote:input.consumer_note,
              trackingCarrier:tracking?.tracking_carrier,trackingNo:tracking?.tracking_no,
            });
            await supabaseRequest("rpc/transition_store_fulfillment_stage_idempotent", { method:"POST", body:{
              p_fulfillment_id:taskItem.fulfillment_id,p_store_id:store.id,p_actor_id:user.id,p_action:input.action,
              p_idempotency_key:itemIdempotencyKey,p_request_fingerprint:itemFingerprint,
              p_internal_note:input.internal_note,p_consumer_note:input.consumer_note,
              p_tracking_carrier:tracking?.tracking_carrier || null,p_tracking_no:tracking?.tracking_no || null,
            } });
            replaySucceeded += 1;
            await supabaseRequest("merchant_fulfillment_task_items", { method:"PATCH", query:`?id=eq.${taskItem.id}`, body:{
              status:"succeeded",result:{ production_stage:taskItem.to_stage },completed_at:new Date().toISOString(),
            } });
          } catch (error) {
            replayFailed += 1;
            const normalizedError = normalizeOrderActionIdempotencyError(error);
            await supabaseRequest("merchant_fulfillment_task_items", { method:"PATCH", query:`?id=eq.${taskItem.id}`, body:{
              status:"failed",error_code:normalizedError.code || "EXECUTION_FAILED",error_message:normalizedError.message,completed_at:new Date().toISOString(),
            } });
          }
        }
        await supabaseRequest("merchant_fulfillment_tasks", { method:"PATCH", query:`?id=eq.${existingTasks[0].id}`, body:{
          status:taskStatus(replaySucceeded, replayFailed),succeeded_items:replaySucceeded,failed_items:replayFailed,completed_at:new Date().toISOString(),
        } });
        const replayedTasks = await supabaseRequest("merchant_fulfillment_tasks", {
          query:`?select=*,merchant_fulfillment_task_items(*)&id=eq.${existingTasks[0].id}&limit=1`,
        });
        return send(res, 200, replayedTasks?.[0] || { ...existingTasks[0], status:taskStatus(replaySucceeded, replayFailed), succeeded_items:replaySucceeded, failed_items:replayFailed });
      }
      fulfillments = await supabaseRequest("order_fulfillments", {
        query:`?select=${MERCHANT_FULFILLMENT_SELECT}&store_id=eq.${encodeURIComponent(store.id)}&id=in.(${input.items.map(item => item.fulfillment_id).join(",")})`,
      });
      const preflight = preflightFulfillmentBatch(input, fulfillments);
      const taskId = crypto.randomUUID();
      let taskRows;
      try {
        taskRows = await supabaseRequest("merchant_fulfillment_tasks", { method:"POST", body:{
          id:taskId,
          task_no:`FT${Date.now()}${crypto.randomInt(100, 999)}`,
          store_id:store.id,
          created_by:user.id,
          action:input.action,
          status:"running",
          input,
          total_items:preflight.total_items,
          succeeded_items:0,
          failed_items:0,
          idempotency_key:idempotencyKey,
          request_fingerprint:requestFingerprint,
          created_at:now,
        } } );
      } catch (error) {
        if (error?.code !== "23505") throw error;
        const concurrentTasks = await supabaseRequest("merchant_fulfillment_tasks", {
          query:`?select=*,merchant_fulfillment_task_items(*)&store_id=eq.${encodeURIComponent(store.id)}&idempotency_key=eq.${idempotencyKey}&limit=1`,
        });
        if (!concurrentTasks?.[0] || concurrentTasks[0].request_fingerprint !== requestFingerprint) {
          throw normalizeOrderActionIdempotencyError(new Error("ORDER_ACTION_IDEMPOTENCY_CONFLICT"));
        }
        return send(res, 200, concurrentTasks[0]);
      }
      const task = taskRows?.[0];
      if (!task) throw Object.assign(new Error("批量履约任务创建失败"), { statusCode:409 });
      const taskItems = preflight.rows.map(row => ({
        id:crypto.randomUUID(),
        task_id:task.id,
        fulfillment_id:row.fulfillment_id,
        order_no:row.order_no || row.fulfillment_id,
        status:row.status === "eligible" ? "pending" : "skipped",
        from_stage:row.from_stage || null,
        to_stage:row.to_stage || null,
        error_code:row.status === "failed" ? "PREFLIGHT_FAILED" : null,
        error_message:row.message || null,
        created_at:now,
        completed_at:row.status === "failed" ? now : null,
      }));
      await supabaseRequest("merchant_fulfillment_task_items", { method:"POST", body:taskItems });
      let succeeded = 0;
      let failed = preflight.failed_items;
      for (const row of preflight.rows.filter(item => item.status === "eligible")) {
        const taskItem = taskItems.find(item => item.fulfillment_id === row.fulfillment_id);
        const tracking = input.items.find(item => item.fulfillment_id === row.fulfillment_id);
        try {
          const itemIdempotencyKey = derivedActionUuid(idempotencyKey, row.fulfillment_id, input.action);
          const itemFingerprint = orderActionRequestFingerprint({
            scope:"store_fulfillment_batch_item",
            targetId:row.fulfillment_id,
            storeId:store.id,
            action:input.action,
            internalNote:input.internal_note,
            consumerNote:input.consumer_note,
            trackingCarrier:tracking?.tracking_carrier,
            trackingNo:tracking?.tracking_no,
          });
          await supabaseRequest("rpc/transition_store_fulfillment_stage_idempotent", { method:"POST", body:{
            p_fulfillment_id:row.fulfillment_id,
            p_store_id:store.id,
            p_actor_id:user.id,
            p_action:input.action,
            p_idempotency_key:itemIdempotencyKey,
            p_request_fingerprint:itemFingerprint,
            p_internal_note:input.internal_note,
            p_consumer_note:input.consumer_note,
            p_tracking_carrier:tracking?.tracking_carrier || null,
            p_tracking_no:tracking?.tracking_no || null,
          } });
          succeeded += 1;
          await supabaseRequest("merchant_fulfillment_task_items", { method:"PATCH", query:`?id=eq.${taskItem.id}`, body:{
            status:"succeeded",result:{ production_stage:row.to_stage },completed_at:new Date().toISOString(),
          } });
        } catch (error) {
          failed += 1;
          const normalizedError = normalizeOrderActionIdempotencyError(error);
          await supabaseRequest("merchant_fulfillment_task_items", { method:"PATCH", query:`?id=eq.${taskItem.id}`, body:{
            status:"failed",error_code:normalizedError.code || "EXECUTION_FAILED",error_message:normalizedError.message,completed_at:new Date().toISOString(),
          } });
        }
      }
      await supabaseRequest("merchant_fulfillment_tasks", { method:"PATCH", query:`?id=eq.${task.id}`, body:{
        status:taskStatus(succeeded, failed),succeeded_items:succeeded,failed_items:failed,completed_at:new Date().toISOString(),
      } });
      const completedTasks = await supabaseRequest("merchant_fulfillment_tasks", {
        query:`?select=*,merchant_fulfillment_task_items(*)&id=eq.${task.id}&limit=1`,
      });
      return send(res, 200, completedTasks?.[0] || { ...task, status:taskStatus(succeeded, failed), succeeded_items:succeeded, failed_items:failed });
    }

    const db = await readLocalDb();
    db.merchantFulfillmentTasks ||= [];
    db.merchantFulfillmentTaskItems ||= [];
    const existing = db.merchantFulfillmentTasks.find(item => item.store_id === store.id && item.idempotency_key === idempotencyKey);
    if (existing) {
      if (existing.request_fingerprint !== requestFingerprint) {
        throw normalizeOrderActionIdempotencyError(new Error("ORDER_ACTION_IDEMPOTENCY_CONFLICT"));
      }
      return send(res, 200, { ...existing, merchant_fulfillment_task_items:db.merchantFulfillmentTaskItems.filter(item => item.task_id === existing.id) });
    }
    fulfillments = db.orderFulfillments
      .filter(item => item.store_id === store.id && input.items.some(inputItem => inputItem.fulfillment_id === item.id))
      .map(item => localMerchantFulfillmentView(db, item, store.id));
    const preflight = preflightFulfillmentBatch(input, fulfillments);
    const task = {
      id:crypto.randomUUID(),task_no:`FT${Date.now()}`,store_id:store.id,created_by:user.id,action:input.action,
      status:"running",input,total_items:preflight.total_items,succeeded_items:0,failed_items:0,
      idempotency_key:idempotencyKey,request_fingerprint:requestFingerprint,created_at:now,completed_at:null,
    };
    const taskItems = preflight.rows.map(row => ({
      id:crypto.randomUUID(),task_id:task.id,fulfillment_id:row.fulfillment_id,order_no:row.order_no || row.fulfillment_id,
      status:row.status === "eligible" ? "pending" : "skipped",from_stage:row.from_stage || null,to_stage:row.to_stage || null,
      error_code:row.status === "failed" ? "PREFLIGHT_FAILED" : null,error_message:row.message || null,result:{},created_at:now,
      completed_at:row.status === "failed" ? now : null,
    }));
    let succeeded = 0;
    let failed = preflight.failed_items;
    db.fulfillmentProductionEvents ||= [];
    db.fulfillmentNotes ||= [];
    db.orderActionIdempotency ||= [];
    for (const row of preflight.rows.filter(item => item.status === "eligible")) {
      const index = db.orderFulfillments.findIndex(item => item.id === row.fulfillment_id && item.store_id === store.id);
      const taskItem = taskItems.find(item => item.fulfillment_id === row.fulfillment_id);
      const tracking = input.items.find(item => item.fulfillment_id === row.fulfillment_id) || {};
      try {
        const before = db.orderFulfillments[index];
        const completedAt = new Date().toISOString();
        const updated = applyLocalFulfillmentTransition(before, input.action, {
          ...tracking,internal_note:input.internal_note,consumer_note:input.consumer_note,
        }, user.id, completedAt);
        db.orderFulfillments[index] = updated;
        db.fulfillmentProductionEvents.push({
          id:crypto.randomUUID(),fulfillment_id:updated.id,order_id:updated.order_id,store_id:store.id,actor_id:user.id,
          action:input.action,from_status:before.status,to_status:updated.status,from_stage:normalizeProductionStage(before),
          to_stage:updated.production_stage,source_event_key:`${user.id}:${derivedActionUuid(idempotencyKey, updated.id, input.action)}:stage`,created_at:completedAt,
        });
        if (input.consumer_note && input.consumer_note !== (before.consumer_note || "")) db.fulfillmentNotes.push({
          id:crypto.randomUUID(),fulfillment_id:updated.id,order_id:updated.order_id,store_id:store.id,actor_id:user.id,
          actor_role:"merchant",audience:"consumer",body:input.consumer_note,
          source_event_key:`${user.id}:${derivedActionUuid(idempotencyKey, updated.id, input.action)}:consumer`,created_at:completedAt,
        });
        if (input.internal_note && input.internal_note !== (before.merchant_note || "")) db.fulfillmentNotes.push({
          id:crypto.randomUUID(),fulfillment_id:updated.id,order_id:updated.order_id,store_id:store.id,actor_id:user.id,
          actor_role:"merchant",audience:"merchant_internal",body:input.internal_note,
          source_event_key:`${user.id}:${derivedActionUuid(idempotencyKey, updated.id, input.action)}:merchant`,created_at:completedAt,
        });
        const parent = db.orders.find(item => item.id === updated.order_id);
        if (parent) db.notifications.unshift({
          id:crypto.randomUUID(),user_id:parent.user_id,type:"order_status",
          title:input.action === "ship" ? "店铺订单已发货" : input.action === "complete" ? "店铺订单已完成" : "制作进度已更新",
          body:input.consumer_note || `${store.name}：${updated.production_stage}`,
          data:{ order_id:parent.id,fulfillment_id:updated.id,status:updated.status,production_stage:updated.production_stage },is_read:false,created_at:completedAt,
        });
        succeeded += 1;
        Object.assign(taskItem, { status:"succeeded",result:{ production_stage:updated.production_stage },completed_at:completedAt });
      } catch (error) {
        failed += 1;
        Object.assign(taskItem, { status:"failed",error_code:error.code || "EXECUTION_FAILED",error_message:error.message,completed_at:new Date().toISOString() });
      }
    }
    for (const orderId of new Set(preflight.rows.map(row => db.orderFulfillments.find(item => item.id === row.fulfillment_id)?.order_id).filter(Boolean))) {
      const parentIndex = db.orders.findIndex(order => order.id === orderId);
      if (parentIndex >= 0) {
        const siblings = db.orderFulfillments.filter(item => item.order_id === orderId);
        db.orders[parentIndex] = { ...db.orders[parentIndex], status:rollupOrderFulfillmentStatus(siblings, db.orders[parentIndex].status), updated_at:new Date().toISOString() };
      }
    }
    Object.assign(task, { status:taskStatus(succeeded, failed),succeeded_items:succeeded,failed_items:failed,completed_at:new Date().toISOString() });
    db.merchantFulfillmentTasks.unshift(task);
    db.merchantFulfillmentTaskItems.unshift(...taskItems);
    await writeLocalDb(db);
    return send(res, 200, { ...task, merchant_fulfillment_task_items:taskItems });
  }
  if (url.pathname.startsWith("/api/merchant/orders/") && req.method === "PATCH") {
    const { user, store } = await requireStoreManager(req);
    const fulfillmentId = pathId(url.pathname, "/api/merchant/orders/");
    const body = await readJsonBody(req);
    const action = String(body.action || "");
    const internalNote = String(body.internal_note ?? body.note ?? "").trim().slice(0, 500);
    const consumerNote = String(body.consumer_note || "").trim().slice(0, 500);
    const carrier = String(body.tracking_carrier || "").trim();
    const trackingNo = String(body.tracking_no || "").trim();
    const idempotencyKey = requireOrderActionIdempotencyKey(body.idempotencyKey);
    const requestFingerprint = orderActionRequestFingerprint({
      scope: "store_fulfillment",
      targetId: fulfillmentId,
      storeId: store.id,
      action,
      internalNote,
      consumerNote,
      trackingCarrier: carrier,
      trackingNo,
    });

    if (configured.database) {
      const currentRows = await supabaseRequest("order_fulfillments", {
        query:`?select=${MERCHANT_FULFILLMENT_SELECT}&id=eq.${encodeURIComponent(fulfillmentId)}&store_id=eq.${encodeURIComponent(store.id)}&limit=1`,
      });
      const current = currentRows?.[0];
      if (!current) throw Object.assign(new Error("店铺订单不存在"), { statusCode: 404 });
      try {
        await supabaseRequest("rpc/transition_store_fulfillment_stage_idempotent", { method:"POST", body:{
          p_fulfillment_id:fulfillmentId,
          p_store_id:store.id,
          p_actor_id:user.id,
          p_action:action,
          p_idempotency_key:idempotencyKey,
          p_request_fingerprint:requestFingerprint,
          p_internal_note:internalNote,
          p_consumer_note:consumerNote,
          p_tracking_carrier:carrier || null,
          p_tracking_no:trackingNo || null,
        } });
      } catch (error) {
        throw normalizeOrderActionIdempotencyError(error);
      }
      const updatedRows = await supabaseRequest("order_fulfillments", {
        query:`?select=${MERCHANT_FULFILLMENT_SELECT}&id=eq.${encodeURIComponent(fulfillmentId)}&store_id=eq.${encodeURIComponent(store.id)}&limit=1`,
      });
      return send(res, 200, updatedRows?.[0] || current);
    }

    const db = await readLocalDb();
    const index = db.orderFulfillments.findIndex(item => item.id === fulfillmentId && item.store_id === store.id);
    if (index < 0) throw Object.assign(new Error("店铺订单不存在"), { statusCode: 404 });
    const current = db.orderFulfillments[index];
    const replay = findLocalIdempotentOrderAction(
      db.orderActionIdempotency,
      user.id,
      idempotencyKey,
      requestFingerprint,
    );
    if (replay) return send(res, 200, current);
    const now = new Date().toISOString();
    const updated = applyLocalFulfillmentTransition(current, action, {
      internal_note:internalNote,
      consumer_note:consumerNote,
      tracking_carrier:carrier,
      tracking_no:trackingNo,
    }, user.id, now);
    db.orderFulfillments[index] = updated;
    const parentIndex = db.orders.findIndex(order => order.id === current.order_id);
    if (parentIndex >= 0) {
      const siblings = db.orderFulfillments.filter(item => item.order_id === current.order_id);
      db.orders[parentIndex] = { ...db.orders[parentIndex], status:rollupOrderFulfillmentStatus(siblings, db.orders[parentIndex].status), updated_at:now };
    }
    db.orderActionIdempotency ||= [];
    db.fulfillmentProductionEvents ||= [];
    db.fulfillmentNotes ||= [];
    db.orderActionIdempotency.push({
      actor_id: user.id,
      idempotency_key: idempotencyKey,
      request_fingerprint: requestFingerprint,
      fulfillment_id: fulfillmentId,
      created_at: now,
    });
    db.fulfillmentProductionEvents.push({
      id:crypto.randomUUID(),fulfillment_id:fulfillmentId,order_id:current.order_id,store_id:store.id,actor_id:user.id,
      action,from_status:current.status,to_status:updated.status,from_stage:normalizeProductionStage(current),to_stage:updated.production_stage,
      source_event_key:`${user.id}:${idempotencyKey}:stage`,created_at:now,
    });
    if (consumerNote && consumerNote !== (current.consumer_note || "")) db.fulfillmentNotes.push({
      id:crypto.randomUUID(),fulfillment_id:fulfillmentId,order_id:current.order_id,store_id:store.id,actor_id:user.id,
      actor_role:"merchant",audience:"consumer",body:consumerNote,source_event_key:`${user.id}:${idempotencyKey}:consumer`,created_at:now,
    });
    if (internalNote && internalNote !== (current.merchant_note || "")) db.fulfillmentNotes.push({
      id:crypto.randomUUID(),fulfillment_id:fulfillmentId,order_id:current.order_id,store_id:store.id,actor_id:user.id,
      actor_role:"merchant",audience:"merchant_internal",body:internalNote,source_event_key:`${user.id}:${idempotencyKey}:merchant`,created_at:now,
    });
    const parent = db.orders[parentIndex];
    if (parent) db.notifications.unshift({
      id:crypto.randomUUID(),user_id:parent.user_id,type:"order_status",
      title:action === "ship" ? "店铺订单已发货" : action === "complete" ? "店铺订单已完成" : "制作进度已更新",
      body:consumerNote || `${store.name}：${updated.production_stage}`,data:{ order_id:parent.id,fulfillment_id:fulfillmentId,status:updated.status,production_stage:updated.production_stage },
      is_read:false,created_at:now,
    });
    await writeLocalDb(db);
    return send(res, 200, localMerchantFulfillmentView(db, updated, store.id));
  }
  if (url.pathname === "/api/admin/orders" && req.method === "GET") {
    await requirePlatformPermission(req, "platform.orders.read");
    const status = url.searchParams.get("status") || "all";
    const allowedStatuses = ["all", "pending_payment", "paid", "processing", "shipped", "completed", "cancelled", "refunded"];
    if (!allowedStatuses.includes(status)) throw Object.assign(new Error("订单筛选状态不正确"), { statusCode: 400 });
    const statusQuery = status === "all" ? "" : `&status=eq.${encodeURIComponent(status)}`;
    let items;
    if (configured.database) {
      items = await supabaseRequest("orders", {
        query: `?select=*,order_items(*),order_fulfillments(*),addresses(recipient,phone,province,city,district,detail)${statusQuery}&order=created_at.desc&limit=200`,
      });
    } else {
      const db = await readLocalDb();
      items = db.orders
        .filter(item => status === "all" || item.status === status)
        .map(item => ({ ...item, addresses: db.addresses.find(address => address.id === item.address_id) || null }))
        .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
    }
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname.startsWith("/api/admin/orders/") && req.method === "PATCH") {
    const { user:admin } = await requirePlatformPermission(req, "platform.orders.manage");
    const orderId = pathId(url.pathname, "/api/admin/orders/");
    const body = await readJsonBody(req);
    const action = String(body.action || "");
    const note = String(body.note || "").trim();
    const carrier = String(body.tracking_carrier || "").trim();
    const trackingNo = String(body.tracking_no || "").trim();
    const transitions = {
      confirm_payment: { from:["pending_payment"], status:"paid", payment_status:"paid" },
      start_processing: { from:["paid"], status:"processing", payment_status:"paid" },
      ship: { from:["processing"], status:"shipped", payment_status:"paid" },
      complete: { from:["shipped"], status:"completed", payment_status:"paid" },
      cancel: { from:["pending_payment"], status:"cancelled", payment_status:"unpaid" },
      refund: { from:["paid", "processing", "shipped", "completed"], status:"refunded", payment_status:"refunded" },
    };
    const transition = Object.hasOwn(transitions, action) ? transitions[action] : null;
    if (!transition) throw Object.assign(new Error("订单处理动作不正确"), { statusCode: 400 });
    if (["cancel", "refund"].includes(action) && note.length < 4) throw Object.assign(new Error("取消或退款时请填写明确原因"), { statusCode: 400 });
    if (action === "ship" && (carrier.length < 2 || trackingNo.length < 5)) throw Object.assign(new Error("发货时请填写物流公司和有效运单号"), { statusCode: 400 });
    const idempotencyKey = requireOrderActionIdempotencyKey(body.idempotencyKey);
    const requestFingerprint = orderActionRequestFingerprint({
      scope: "platform_order",
      targetId: orderId,
      action,
      note,
      trackingCarrier: carrier,
      trackingNo,
    });
  
    const currentItems = configured.database
      ? await supabaseRequest("orders", { query: `?select=*,order_items(*),order_fulfillments(*),addresses(recipient,phone,province,city,district,detail)&id=eq.${encodeURIComponent(orderId)}&limit=1` })
      : [];
    let db = null;
    let current = currentItems?.[0];
    if (!configured.database) {
      db = await readLocalDb();
      const item = db.orders.find(order => order.id === orderId);
      current = item ? { ...item, addresses: db.addresses.find(address => address.id === item.address_id) || null } : null;
    }
    if (!current) throw Object.assign(new Error("订单不存在"), { statusCode: 404 });
    if (!configured.database) {
      const replay = findLocalIdempotentOrderAction(
        db.orderActionIdempotency,
        admin.id,
        idempotencyKey,
        requestFingerprint,
      );
      if (replay) return send(res, 200, current);
      if (!transition.from.includes(current.status)) throw Object.assign(new Error(`订单当前为“${current.status}”，不能执行该操作`), { statusCode: 409 });
      if (action === "start_processing" && current.payment_status !== "paid") throw Object.assign(new Error("只有已付款订单可以开始生产"), { statusCode: 409 });
    }
  
    const now = new Date().toISOString();
    const patch = {
      status: transition.status,
      payment_status: transition.payment_status,
      status_updated_by: admin.id,
      admin_note: note || current.admin_note || "",
      updated_at: now,
    };
    if (action === "confirm_payment") patch.paid_at = now;
    if (action === "start_processing") patch.processing_at = now;
    if (action === "ship") {
      patch.shipped_at = now;
      patch.tracking_carrier = carrier;
      patch.tracking_no = trackingNo;
    }
    if (action === "complete") patch.completed_at = now;
    if (action === "cancel") patch.cancelled_at = now;
    if (action === "refund") patch.refunded_at = now;
  
    let updated;
    if (configured.database) {
      try {
        await supabaseRequest("rpc/transition_order_idempotent", { method:"POST", body: {
          p_order_id: orderId,
          p_action: action,
          p_actor_id: admin.id,
          p_idempotency_key: idempotencyKey,
          p_request_fingerprint: requestFingerprint,
          p_note: note,
          p_tracking_carrier: carrier || null,
          p_tracking_no: trackingNo || null,
        } });
      } catch (error) {
        throw normalizeOrderActionIdempotencyError(error);
      }
      const rows = await supabaseRequest("orders", {
        query: `?select=*,order_items(*),order_fulfillments(*),addresses(recipient,phone,province,city,district,detail)&id=eq.${encodeURIComponent(orderId)}&limit=1`,
      });
      if (!rows?.[0]) throw Object.assign(new Error("订单更新后无法读取，请刷新后重试"), { statusCode: 409 });
      updated = rows[0];
    } else {
      const index = db.orders.findIndex(order => order.id === orderId && order.status === current.status);
      if (index < 0) throw Object.assign(new Error("订单状态已变化，请刷新后重试"), { statusCode: 409 });
      if (["cancel", "refund"].includes(action)) {
        for (const item of current.order_items || []) {
          if (!item.variant_id || item.inventory_restored_at) continue;
          const variant = db.productVariants.find(candidate => String(candidate.id) === String(item.variant_id));
          if (variant) {
            const product = db.products.find(candidate => String(candidate.id) === String(item.product_id));
            const previousStock = Number(variant.stock || 0);
            variant.stock = previousStock + Number(item.quantity || 0);
            appendLocalInventoryMovement(db, {
              variant,
              product,
              previousStock,
              newStock:variant.stock,
              source:"order_restore",
              reason:note || (action === "refund" ? "订单退款恢复库存" : "订单取消恢复库存"),
              referenceType:"order",
              referenceId:orderId,
              createdBy:admin.id,
            });
          }
          item.inventory_restored_at = now;
          item.inventory_restore_reason = note;
        }
      }
      db.orders[index] = { ...db.orders[index], ...patch };
      updated = db.orders[index];
      db.orderFulfillments = db.orderFulfillments.map(fulfillment => fulfillment.order_id === orderId ? {
        ...fulfillment,
        status: transition.status,
        production_stage:action === "confirm_payment" ? "awaiting_materials"
          : action === "start_processing" ? "in_production"
            : action === "ship" ? "shipped"
              : action === "complete" ? "completed"
                : action === "cancel" ? "cancelled"
                  : action === "refund" ? "refunded"
                    : fulfillment.production_stage,
        ...(action === "start_processing" ? { processing_at:now } : {}),
        ...(action === "ship" ? { shipped_at:now, tracking_carrier:carrier, tracking_no:trackingNo } : {}),
        ...(action === "complete" ? { completed_at:now } : {}),
        ...(action === "cancel" ? { cancelled_at:now } : {}),
        ...(action === "refund" ? { refunded_at:now } : {}),
        status_updated_by: admin.id,
        updated_at: now,
      } : fulfillment);
      db.notifications.unshift({ id:crypto.randomUUID(), user_id:current.user_id, type:"order_status", title:action === "ship" ? "订单已发货" : action === "refund" ? "订单已退款" : action === "cancel" ? "订单已取消" : "订单状态已更新", body:action === "ship" ? `${carrier} · ${trackingNo}` : note || `订单 ${current.order_no} 已更新为 ${transition.status}`, data:{ order_id:current.id, status:transition.status }, is_read:false, created_at:now });
      db.orderActionIdempotency ||= [];
      db.orderActionIdempotency.push({
        actor_id: admin.id,
        idempotency_key: idempotencyKey,
        request_fingerprint: requestFingerprint,
        order_id: orderId,
        created_at: now,
      });
      await writeLocalDb(db);
    }
    if (action === "confirm_payment") {
      await recordPaymentConversions(current.user_id, orderId).catch(error => {
        apiLogger.warn("payment_conversion_funnel_persistence_failed", {
          error_code:error?.code || "unknown",
        });
      });
    }
    return send(res, 200, { ...updated, order_items:updated.order_items || current.order_items || [], order_fulfillments:updated.order_fulfillments || current.order_fulfillments || [], addresses:updated.addresses || current.addresses || null });
  }
  if (url.pathname === "/api/orders/preflight" && req.method === "POST") {
    const userId = await requestUserId(req);
    const items = normalizeCheckoutPreflightInput(await readJsonBody(req));
    let result;
    if (configured.database) {
      try {
        result = await supabaseRequest("rpc/preflight_checkout", {
          method:"POST",
          body:{ p_items:items, p_user_id:userId },
        });
      } catch (error) {
        if (!isProductCommerceSchemaError(error)) throw error;
        if (!(PRESENTATION_DEMO_ENABLED && req.headers["x-zdy-presentation-demo"] === "1")) throw error;
        result = preflightLocalCheckout(await readLocalDb(), items);
      }
    } else {
      result = preflightLocalCheckout(await readLocalDb(), items);
    }
    return send(res, 200, result);
  }
  if (url.pathname === "/api/orders" && req.method === "GET") {
    const userId = await requestUserId(req);
    let items;
    if (configured.database) {
      items = await supabaseRequest("orders", { query:`?select=${CONSUMER_ORDER_SELECT}&user_id=eq.${encodeURIComponent(userId)}&order=created_at.desc` });
    } else {
      const db = await readLocalDb();
      items = db.orders.filter(item => item.user_id === userId).map(item => localConsumerOrderView(db, item));
    }
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname.startsWith("/api/orders/") && req.method === "GET") {
    const userId = await requestUserId(req);
    const orderId = requireOrderResourceId(pathId(url.pathname, "/api/orders/"));
    let order;
    if (configured.database) {
      const rows = await supabaseRequest("orders", {
        query: buildOwnedOrderQuery(orderId, userId),
      });
      order = rows?.[0] ?? null;
    } else {
      const db = await readLocalDb();
      const owned = findOwnedLocalOrder(db.orders, orderId, userId);
      order = owned ? localConsumerOrderView(db, owned) : null;
    }
    if (!order) throw privateOrderNotFoundError();
    return send(res, 200, order);
  }
  if (url.pathname === "/api/orders" && req.method === "POST") {
    const userId = await requestUserId(req);
    const body = await readJsonBody(req);
    if (!Array.isArray(body.items) || body.items.length === 0) return send(res, 400, { message: "订单中没有商品" });
    const checkoutItems = normalizeCheckoutOrderItems(body.items);
    const idempotencyKey = requireOrderIdempotencyKey(body.idempotencyKey);
    const requestFingerprint = orderRequestFingerprint({
      items: checkoutItems,
      addressId: body.addressId,
      note: body.note,
    });
    if (configured.database) {
      let orderId;
      try {
        orderId = await supabaseRequest("rpc/create_order", { method: "POST", body: {
          p_items: checkoutItems,
          p_idempotency_key: idempotencyKey,
          p_request_fingerprint: requestFingerprint,
          p_address_id: body.addressId || null,
          p_note: body.note || "",
          p_user_id: userId,
        } });
      } catch (error) {
        throw normalizeOrderIdempotencyError(error);
      }
      const rows = await supabaseRequest("orders", { query:`?select=${CONSUMER_ORDER_SELECT}&id=eq.${orderId}&limit=1` });
      await recordOrderConversion("order_created", userId, orderId);
      return send(res, 201, rows?.[0] || { id: orderId });
    }
    const db = await readLocalDb();
    const existingOrder = findLocalIdempotentOrder(
      db.orders,
      userId,
      idempotencyKey,
      requestFingerprint,
    );
    if (existingOrder) return send(res, 200, existingOrder);
    const orderId = crypto.randomUUID();
    const now = new Date().toISOString();
    const orderItems = checkoutItems.map(item => {
      const product = db.products.find(productItem => String(productItem.id) === String(item.product_id) && productItem.status === "active");
      if (!product) throw Object.assign(new Error("订单中的商品不存在或已下架"), { statusCode: 400 });
      if (product.store_id && !isStoreQualificationCurrent(db.stores.find(store => store.id === product.store_id))) {
        throw Object.assign(new Error("商家资质已过期，当前商品暂不可购买"), { statusCode:409, code:"STORE_QUALIFICATION_EXPIRED" });
      }
      const quantity = normalizeQuantity(item.quantity);
      const variants = db.productVariants.filter(variantItem => String(variantItem.product_id) === String(product.id));
      if (variants.length && !item.variant_id) throw Object.assign(new Error("订单商品尚未选择规格"), { statusCode: 400 });
      const variant = item.variant_id ? variants.find(variantItem => String(variantItem.id) === String(item.variant_id)) : null;
      if (item.variant_id && !variant) throw Object.assign(new Error("订单中的商品规格不存在或已失效"), { statusCode: 400 });
      if (variant && Number(variant.stock) < quantity) throw Object.assign(new Error("当前规格库存不足"), { statusCode: 409 });
      const unitPrice = Number(variant?.price ?? product.base_price ?? 0);
      const currentPriceVersion = (variant || product).price_version
        || stableLocalPriceVersion(variant || product, unitPrice);
      if (!item.expected_price_version || item.expected_price_version !== currentPriceVersion) {
        throw Object.assign(new Error("商品价格已变化，请重新确认结算信息"), {
          statusCode:409,
          code:"CHECKOUT_PRICE_CHANGED",
          expose:true,
        });
      }
      if (variant) {
        const previousStock = Number(variant.stock);
        variant.stock = previousStock - quantity;
        appendLocalInventoryMovement(db, {
          variant,
          product,
          previousStock,
          newStock:variant.stock,
          source:"order_checkout",
          reason:"订单创建扣减库存",
          referenceType:"order",
          referenceId:orderId,
          createdBy:userId,
        });
      }
      return { id: crypto.randomUUID(), order_id:orderId, product_id: product.id, variant_id: variant?.id || null, store_id:product.store_id || "local-demo-store", product_name: product.name, product_image: product.cover_url, sku: variant?.sku || product.sku, unit_price: unitPrice, quantity, customization: item.customization || {}, line_total: unitPrice * quantity };
    });
    const subtotal = orderItems.reduce((sum, item) => sum + item.line_total, 0);
    const fulfillmentByStore = new Map();
    for (const item of orderItems) {
      const existing = fulfillmentByStore.get(item.store_id);
      if (existing) existing.subtotal += item.line_total;
      else fulfillmentByStore.set(item.store_id, {
        id:crypto.randomUUID(), order_id:orderId, store_id:item.store_id,
        store_name:db.stores.find(store => store.id === item.store_id)?.name || "本地演示店铺",
        status:"pending_payment", production_stage:"awaiting_materials", subtotal:item.line_total,
        merchant_note:"", consumer_note:"", created_at:now, updated_at:now,
      });
    }
    const orderFulfillments = [...fulfillmentByStore.values()];
    for (const item of orderItems) item.fulfillment_id = orderFulfillments.find(fulfillment => fulfillment.store_id === item.store_id)?.id || null;
    const order = {
      id: orderId,
      order_no: `OD${Date.now()}`,
      user_id: userId,
      address_id: body.addressId || null,
      idempotency_key: idempotencyKey,
      checkout_request_fingerprint: requestFingerprint,
      status: "pending_payment",
      payment_status: "unpaid",
      currency: "CNY",
      subtotal,
      shipping_fee: 0,
      discount: 0,
      total: subtotal,
      note: body.note || "",
      created_at: now,
      updated_at: now,
      order_items: orderItems,
      order_fulfillments: orderFulfillments,
    };
    db.orders.unshift(order);
    db.orderFulfillments.unshift(...orderFulfillments);
    db.cartItems = db.cartItems.filter(cartItem => !(cartItem.user_id === userId && checkoutItems.some(item =>
      String(item.product_id) === String(cartItem.product_id)
      && String(item.variant_id || "") === String(cartItem.variant_id || "")
    )));
    db.notifications.unshift({ id: crypto.randomUUID(), user_id: userId, type: "order", title: "订单已创建", body: "请完成支付以继续处理订单", data: { order_id: order.id }, is_read: false, created_at: now });
    await writeLocalDb(db);
    return send(res, 201, sanitizeConsumerOrder(order));
  }
  return false;
}
