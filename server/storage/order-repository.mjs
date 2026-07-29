import { buildPendingOrder } from "../context/order-policy.mjs";

export function createOrderRepository({
  createId,
  databaseConfigured,
  now,
  orderNumber,
  readLocalDb,
  supabaseRequest,
  withLocalOrderLock,
  writeLocalDb,
}) {
  return {
    async listByUser(userId) {
      if (databaseConfigured) {
        return await supabaseRequest("orders", {
          query: `?select=*,order_items(*),order_fulfillments(*)&user_id=eq.${encodeURIComponent(userId)}&order=created_at.desc`,
        }) || [];
      }
      return (await readLocalDb()).orders.filter(item => item.user_id === userId);
    },
    async createPending({ userId, input, idempotencyKey, idempotencyFingerprint }) {
      if (databaseConfigured) {
        let orderId;
        try {
          orderId = await supabaseRequest("rpc/create_order", { method:"POST", body:{
            p_items: input.items,
            p_idempotency_key: idempotencyKey,
            p_request_fingerprint: idempotencyFingerprint,
            p_address_id: input.addressId || null,
            p_note: input.note || "",
            p_user_id: userId,
          } });
        } catch (error) {
          if (error?.message === "该幂等键已用于不同的订单请求") error.statusCode = 409;
          throw error;
        }
        const rows = await supabaseRequest("orders", {
          query: `?select=*,order_items(*),order_fulfillments(*)&id=eq.${encodeURIComponent(orderId)}&limit=1`,
        });
        return { status:201, item:rows?.[0] || { id:orderId } };
      }

      return withLocalOrderLock(`${userId}:${idempotencyKey}`, async () => {
        const db = await readLocalDb();
        const existingOrder = db.orders.find(order => order.user_id === userId && order.idempotency_key === idempotencyKey);
        if (existingOrder) {
          if (existingOrder.idempotency_fingerprint !== idempotencyFingerprint) {
            throw Object.assign(new Error("该幂等键已用于不同的订单请求"), { statusCode:409 });
          }
          return { status:200, item:existingOrder };
        }

        const timestamp = now();
        const { inventoryAdjustments, order } = buildPendingOrder({
          addressId: input.addressId,
          createId,
          idempotencyFingerprint,
          idempotencyKey,
          items: input.items,
          note: input.note,
          now: timestamp,
          orderId: createId(),
          orderNumber: orderNumber(),
          products: db.products,
          stores: db.stores,
          userId,
          variants: db.productVariants,
        });
        for (const adjustment of inventoryAdjustments) {
          const variant = db.productVariants.find(candidate => String(candidate.id) === String(adjustment.variantId));
          if (variant) variant.stock = Number(variant.stock) - adjustment.quantity;
        }
        db.orders.unshift(order);
        db.orderFulfillments.unshift(...order.order_fulfillments);
        db.cartItems = db.cartItems.filter(cartItem => !(cartItem.user_id === userId && input.items.some(item =>
          String(item.product_id) === String(cartItem.product_id)
          && String(item.variant_id || "") === String(cartItem.variant_id || "")
        )));
        db.notifications.unshift({
          id: createId(),
          user_id: userId,
          type: "order",
          title: "订单已创建",
          body: "请完成支付以继续处理订单",
          data: { order_id:order.id },
          is_read: false,
          created_at: timestamp,
        });
        await writeLocalDb(db);
        return { status:201, item:order };
      });
    },
    async listAdmin(status) {
      if (databaseConfigured) {
        const statusQuery = status === "all" ? "" : `&status=eq.${encodeURIComponent(status)}`;
        return await supabaseRequest("orders", {
          query:`?select=*,order_items(*),order_fulfillments(*),addresses(recipient,phone,province,city,district,detail)${statusQuery}&order=created_at.desc&limit=200`,
        }) || [];
      }
      const db = await readLocalDb();
      return db.orders
        .filter(item => status === "all" || item.status === status)
        .map(item => ({ ...item, addresses:db.addresses.find(address => address.id === item.address_id) || null }))
        .sort((left, right) => String(right.created_at || "").localeCompare(String(left.created_at || "")));
    },
    async getAdminOrder(orderId) {
      if (databaseConfigured) {
        const rows = await supabaseRequest("orders", {
          query:`?select=*,order_items(*),order_fulfillments(*),addresses(recipient,phone,province,city,district,detail)&id=eq.${encodeURIComponent(orderId)}&limit=1`,
        });
        return rows?.[0] || null;
      }
      const db = await readLocalDb();
      const item = db.orders.find(order => order.id === orderId);
      return item ? { ...item, addresses:db.addresses.find(address => address.id === item.address_id) || null } : null;
    },
    async applyAdminTransition(current, plan, actorId) {
      if (databaseConfigured) {
        await supabaseRequest("rpc/transition_order", { method:"POST", body:{
          p_order_id: current.id,
          p_action: plan.action,
          p_actor_id: actorId,
          p_note: plan.note,
          p_tracking_carrier: plan.carrier || null,
          p_tracking_no: plan.trackingNo || null,
        } });
        const rows = await supabaseRequest("orders", {
          query:`?select=*,order_items(*),order_fulfillments(*),addresses(recipient,phone,province,city,district,detail)&id=eq.${encodeURIComponent(current.id)}&limit=1`,
        });
        if (!rows?.[0]) throw Object.assign(new Error("订单更新后无法读取，请刷新后重试"), { statusCode:409 });
        return rows[0];
      }
      const db = await readLocalDb();
      const index = db.orders.findIndex(order => order.id === current.id && order.status === current.status);
      if (index < 0) throw Object.assign(new Error("订单状态已变化，请刷新后重试"), { statusCode:409 });
      if (["cancel", "refund"].includes(plan.action)) {
        for (const item of current.order_items || []) {
          if (!item.variant_id || item.inventory_restored_at) continue;
          const variant = db.productVariants.find(candidate => String(candidate.id) === String(item.variant_id));
          if (variant) variant.stock = Number(variant.stock || 0) + Number(item.quantity || 0);
          item.inventory_restored_at = plan.patch.updated_at;
          item.inventory_restore_reason = plan.note;
        }
      }
      db.orders[index] = { ...db.orders[index], ...plan.patch };
      db.orderFulfillments = db.orderFulfillments.map(fulfillment => fulfillment.order_id === current.id ? {
        ...fulfillment,
        status: plan.transition.status,
        ...(plan.action === "start_processing" ? { processing_at:plan.patch.updated_at } : {}),
        ...(plan.action === "ship" ? { shipped_at:plan.patch.updated_at, tracking_carrier:plan.carrier, tracking_no:plan.trackingNo } : {}),
        ...(plan.action === "complete" ? { completed_at:plan.patch.updated_at } : {}),
        ...(plan.action === "cancel" ? { cancelled_at:plan.patch.updated_at } : {}),
        ...(plan.action === "refund" ? { refunded_at:plan.patch.updated_at } : {}),
        status_updated_by: actorId,
        updated_at: plan.patch.updated_at,
      } : fulfillment);
      await writeLocalDb(db);
      const updated = db.orders[index];
      return {
        ...updated,
        order_items: updated.order_items || current.order_items || [],
        order_fulfillments: updated.order_fulfillments || current.order_fulfillments || [],
        addresses: updated.addresses || current.addresses || null,
      };
    },
    async listStoreFulfillments(storeId, status) {
      if (databaseConfigured) {
        const statusQuery = status === "all"
          ? "&status=in.(paid,processing,shipped,completed,cancelled,refunded)"
          : `&status=eq.${encodeURIComponent(status)}`;
        return await supabaseRequest("order_fulfillments", {
          query:`?select=*,orders!inner(id,order_no,user_id,address_id,note,currency,payment_status,created_at,addresses(recipient,phone,province,city,district,detail)),order_items(*)&store_id=eq.${encodeURIComponent(storeId)}${statusQuery}&order=updated_at.desc&limit=200`,
        }) || [];
      }
      const db = await readLocalDb();
      return db.orderFulfillments
        .filter(item => item.store_id === storeId && item.status !== "pending_payment" && (status === "all" || item.status === status))
        .map(item => {
          const order = db.orders.find(orderItem => orderItem.id === item.order_id);
          return {
            ...item,
            orders: order ? { ...order, addresses:db.addresses.find(address => address.id === order.address_id) || null } : null,
            order_items: (order?.order_items || []).filter(orderItem => orderItem.fulfillment_id === item.id || orderItem.store_id === storeId),
          };
        })
        .sort((left, right) => String(right.updated_at || "").localeCompare(String(left.updated_at || "")));
    },
    async getStoreFulfillment(storeId, fulfillmentId) {
      if (databaseConfigured) {
        const rows = await supabaseRequest("order_fulfillments", {
          query:`?select=*,orders!inner(id,order_no,user_id,note,payment_status,created_at,addresses(recipient,phone,province,city,district,detail)),order_items(*)&id=eq.${encodeURIComponent(fulfillmentId)}&store_id=eq.${encodeURIComponent(storeId)}&limit=1`,
        });
        return rows?.[0] || null;
      }
      const db = await readLocalDb();
      const fulfillment = db.orderFulfillments.find(item => item.id === fulfillmentId && item.store_id === storeId);
      if (!fulfillment) return null;
      const order = db.orders.find(item => item.id === fulfillment.order_id);
      return {
        ...fulfillment,
        orders: order ? { ...order, addresses:db.addresses.find(address => address.id === order.address_id) || null } : null,
        order_items: (order?.order_items || []).filter(item => item.fulfillment_id === fulfillment.id || item.store_id === storeId),
      };
    },
    async applyStoreTransition(current, plan, actorId, storeId) {
      if (databaseConfigured) {
        await supabaseRequest("rpc/transition_store_fulfillment", { method:"POST", body:{
          p_fulfillment_id: current.id,
          p_store_id: storeId,
          p_actor_id: actorId,
          p_action: plan.action,
          p_note: plan.note,
          p_tracking_carrier: plan.carrier || null,
          p_tracking_no: plan.trackingNo || null,
        } });
        return await this.getStoreFulfillment(storeId, current.id) || current;
      }
      const db = await readLocalDb();
      const index = db.orderFulfillments.findIndex(item => item.id === current.id && item.store_id === storeId);
      if (index < 0) throw Object.assign(new Error("店铺订单不存在"), { statusCode:404 });
      if (db.orderFulfillments[index].status !== current.status) {
        throw Object.assign(new Error("订单状态已变化，请刷新后重试"), { statusCode:409 });
      }
      db.orderFulfillments[index] = { ...db.orderFulfillments[index], ...plan.patch };
      const parentIndex = db.orders.findIndex(order => order.id === current.order_id);
      if (parentIndex >= 0) {
        const siblings = db.orderFulfillments.filter(item => item.order_id === current.order_id);
        const parentStatus = siblings.every(item => item.status === "completed") ? "completed"
          : siblings.every(item => ["shipped", "completed"].includes(item.status)) ? "shipped"
          : siblings.some(item => ["processing", "shipped", "completed"].includes(item.status)) ? "processing"
          : "paid";
        db.orders[parentIndex] = { ...db.orders[parentIndex], status:parentStatus, updated_at:plan.patch.updated_at };
      }
      await writeLocalDb(db);
      return db.orderFulfillments[index];
    },
  };
}
