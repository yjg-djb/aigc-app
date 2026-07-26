import crypto from "node:crypto";
import { requestUserId, requirePlatformAdmin, requireStoreManager } from "../auth.mjs";
import { configured } from "../config.mjs";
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
        query: `?select=*,orders!inner(id,order_no,user_id,address_id,note,currency,payment_status,created_at,addresses(recipient,phone,province,city,district,detail)),order_items(*)&store_id=eq.${encodeURIComponent(store.id)}${statusQuery}&order=updated_at.desc&limit=200`,
      });
    } else {
      const db = await readLocalDb();
      items = db.orderFulfillments
        .filter(item => item.store_id === store.id && item.status !== "pending_payment" && (status === "all" || item.status === status))
        .map(item => {
          const order = db.orders.find(orderItem => orderItem.id === item.order_id);
          return {
            ...item,
            orders: order ? { ...order, addresses: db.addresses.find(address => address.id === order.address_id) || null } : null,
            order_items: (order?.order_items || []).filter(orderItem => orderItem.fulfillment_id === item.id || orderItem.store_id === store.id),
          };
        })
        .sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
    }
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname.startsWith("/api/merchant/orders/") && req.method === "PATCH") {
    const { user, store } = await requireStoreManager(req);
    const fulfillmentId = pathId(url.pathname, "/api/merchant/orders/");
    const body = await readJsonBody(req);
    const action = String(body.action || "");
    const note = String(body.note || "").trim();
    const carrier = String(body.tracking_carrier || "").trim();
    const trackingNo = String(body.tracking_no || "").trim();
    const transitions = {
      start_processing: { from:"paid", status:"processing" },
      ship: { from:"processing", status:"shipped" },
      complete: { from:"shipped", status:"completed" },
    };
    const transition = Object.hasOwn(transitions, action) ? transitions[action] : null;
    if (!transition) throw Object.assign(new Error("店铺订单处理动作不正确"), { statusCode: 400 });
    if (action === "ship" && (carrier.length < 2 || trackingNo.length < 5)) throw Object.assign(new Error("发货时请填写物流公司和有效运单号"), { statusCode: 400 });
    const idempotencyKey = requireOrderActionIdempotencyKey(body.idempotencyKey);
    const requestFingerprint = orderActionRequestFingerprint({
      scope: "store_fulfillment",
      targetId: fulfillmentId,
      storeId: store.id,
      action,
      note,
      trackingCarrier: carrier,
      trackingNo,
    });
  
    if (configured.database) {
      const currentRows = await supabaseRequest("order_fulfillments", {
        query: `?select=*,orders!inner(id,order_no,user_id,note,payment_status,created_at,addresses(recipient,phone,province,city,district,detail)),order_items(*)&id=eq.${encodeURIComponent(fulfillmentId)}&store_id=eq.${encodeURIComponent(store.id)}&limit=1`,
      });
      const current = currentRows?.[0];
      if (!current) throw Object.assign(new Error("店铺订单不存在"), { statusCode: 404 });
      try {
        await supabaseRequest("rpc/transition_store_fulfillment_idempotent", { method:"POST", body: {
          p_fulfillment_id: fulfillmentId,
          p_store_id: store.id,
          p_actor_id: user.id,
          p_action: action,
          p_idempotency_key: idempotencyKey,
          p_request_fingerprint: requestFingerprint,
          p_note: note,
          p_tracking_carrier: carrier || null,
          p_tracking_no: trackingNo || null,
        } });
      } catch (error) {
        throw normalizeOrderActionIdempotencyError(error);
      }
      const updatedRows = await supabaseRequest("order_fulfillments", {
        query: `?select=*,orders!inner(id,order_no,user_id,note,payment_status,created_at,addresses(recipient,phone,province,city,district,detail)),order_items(*)&id=eq.${encodeURIComponent(fulfillmentId)}&store_id=eq.${encodeURIComponent(store.id)}&limit=1`,
      });
      const updated = updatedRows?.[0];
      return send(res, 200, updated || current);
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
    if (current.status !== transition.from) throw Object.assign(new Error("订单状态已变化，请刷新后重试"), { statusCode: 409 });
    const now = new Date().toISOString();
    db.orderFulfillments[index] = {
      ...current,
      status: transition.status,
      merchant_note: note,
      ...(action === "start_processing" ? { processing_at:now } : {}),
      ...(action === "ship" ? { shipped_at:now, tracking_carrier:carrier, tracking_no:trackingNo } : {}),
      ...(action === "complete" ? { completed_at:now } : {}),
      status_updated_by: user.id,
      updated_at: now,
    };
    const parentIndex = db.orders.findIndex(order => order.id === current.order_id);
    if (parentIndex >= 0) {
      const siblings = db.orderFulfillments.filter(item => item.order_id === current.order_id).map(item => item.id === fulfillmentId ? db.orderFulfillments[index] : item);
      const parentStatus = siblings.every(item => item.status === "completed") ? "completed"
        : siblings.every(item => ["shipped", "completed"].includes(item.status)) ? "shipped"
        : siblings.some(item => ["processing", "shipped", "completed"].includes(item.status)) ? "processing"
        : "paid";
      db.orders[parentIndex] = { ...db.orders[parentIndex], status:parentStatus, updated_at:now };
    }
    db.orderActionIdempotency ||= [];
    db.orderActionIdempotency.push({
      actor_id: user.id,
      idempotency_key: idempotencyKey,
      request_fingerprint: requestFingerprint,
      fulfillment_id: fulfillmentId,
      created_at: now,
    });
    await writeLocalDb(db);
    return send(res, 200, db.orderFulfillments[index]);
  }
  if (url.pathname === "/api/admin/orders" && req.method === "GET") {
    await requirePlatformAdmin(req);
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
    const admin = await requirePlatformAdmin(req);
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
          if (variant) variant.stock = Number(variant.stock || 0) + Number(item.quantity || 0);
          item.inventory_restored_at = now;
          item.inventory_restore_reason = note;
        }
      }
      db.orders[index] = { ...db.orders[index], ...patch };
      updated = db.orders[index];
      db.orderFulfillments = db.orderFulfillments.map(fulfillment => fulfillment.order_id === orderId ? {
        ...fulfillment,
        status: transition.status,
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
    return send(res, 200, { ...updated, order_items:updated.order_items || current.order_items || [], order_fulfillments:updated.order_fulfillments || current.order_fulfillments || [], addresses:updated.addresses || current.addresses || null });
  }
  if (url.pathname === "/api/orders" && req.method === "GET") {
    const userId = await requestUserId(req);
    const items = configured.database
      ? await supabaseRequest("orders", { query: `?select=*,order_items(*),order_fulfillments(*)&user_id=eq.${userId}&order=created_at.desc` })
      : (await readLocalDb()).orders.filter(item => item.user_id === userId);
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname === "/api/orders" && req.method === "POST") {
    const userId = await requestUserId(req);
    const body = await readJsonBody(req);
    if (!Array.isArray(body.items) || body.items.length === 0) return send(res, 400, { message: "订单中没有商品" });
    const idempotencyKey = requireOrderIdempotencyKey(body.idempotencyKey);
    const requestFingerprint = orderRequestFingerprint({
      items: body.items,
      addressId: body.addressId,
      note: body.note,
    });
    if (configured.database) {
      let orderId;
      try {
        orderId = await supabaseRequest("rpc/create_order", { method: "POST", body: {
          p_items: body.items,
          p_idempotency_key: idempotencyKey,
          p_request_fingerprint: requestFingerprint,
          p_address_id: body.addressId || null,
          p_note: body.note || "",
          p_user_id: userId,
        } });
      } catch (error) {
        throw normalizeOrderIdempotencyError(error);
      }
      const rows = await supabaseRequest("orders", { query: `?select=*,order_items(*),order_fulfillments(*)&id=eq.${orderId}&limit=1` });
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
    const orderItems = body.items.map(item => {
      const product = db.products.find(productItem => String(productItem.id) === String(item.product_id) && productItem.status === "active");
      if (!product) throw Object.assign(new Error("订单中的商品不存在或已下架"), { statusCode: 400 });
      const quantity = normalizeQuantity(item.quantity);
      const variants = db.productVariants.filter(variantItem => String(variantItem.product_id) === String(product.id));
      if (variants.length && !item.variant_id) throw Object.assign(new Error("订单商品尚未选择规格"), { statusCode: 400 });
      const variant = item.variant_id ? variants.find(variantItem => String(variantItem.id) === String(item.variant_id)) : null;
      if (item.variant_id && !variant) throw Object.assign(new Error("订单中的商品规格不存在或已失效"), { statusCode: 400 });
      if (variant && Number(variant.stock) < quantity) throw Object.assign(new Error("当前规格库存不足"), { statusCode: 409 });
      if (variant) variant.stock = Number(variant.stock) - quantity;
      const unitPrice = Number(variant?.price ?? product.base_price ?? 0);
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
        status:"pending_payment", subtotal:item.line_total, merchant_note:"", created_at:now, updated_at:now,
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
    db.cartItems = db.cartItems.filter(cartItem => !(cartItem.user_id === userId && body.items.some(item =>
      String(item.product_id) === String(cartItem.product_id)
      && String(item.variant_id || "") === String(cartItem.variant_id || "")
    )));
    db.notifications.unshift({ id: crypto.randomUUID(), user_id: userId, type: "order", title: "订单已创建", body: "请完成支付以继续处理订单", data: { order_id: order.id }, is_read: false, created_at: now });
    await writeLocalDb(db);
    return send(res, 201, order);
  }
  if (url.pathname === "/api/notifications" && req.method === "GET") {
    const userId = await requestUserId(req);
    const items = configured.database
      ? await supabaseRequest("notifications", { query: `?select=*&user_id=eq.${userId}&order=created_at.desc&limit=100` })
      : (await readLocalDb()).notifications.filter(item => item.user_id === userId);
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname === "/api/notifications/read" && req.method === "PATCH") {
    const userId = await requestUserId(req);
    const body = await readJsonBody(req);
    if (configured.database) {
      const query = body.ids?.length ? `?user_id=eq.${userId}&id=in.(${body.ids.join(",")})` : `?user_id=eq.${userId}&is_read=eq.false`;
      await supabaseRequest("notifications", { method: "PATCH", query, body: { is_read: true }, prefer: "return=minimal" });
    } else {
      const db = await readLocalDb();
      const ids = new Set(body.ids || []);
      db.notifications = db.notifications.map(item => item.user_id === userId && (!ids.size || ids.has(item.id)) ? { ...item, is_read: true } : item);
      await writeLocalDb(db);
    }
    return send(res, 200, { ok: true });
  }
  return false;
}
