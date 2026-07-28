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
        const orderId = await supabaseRequest("rpc/create_order", { method:"POST", body:{
          p_items: input.items,
          p_idempotency_key: idempotencyKey,
          p_request_fingerprint: idempotencyFingerprint,
          p_address_id: input.addressId || null,
          p_note: input.note || "",
          p_user_id: userId,
        } });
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
  };
}
