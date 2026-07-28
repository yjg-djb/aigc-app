import { normalizeQuantity } from "./commerce-policy.mjs";

export function buildPendingOrder({
  addressId,
  createId,
  idempotencyFingerprint,
  idempotencyKey,
  items,
  note,
  now,
  orderId,
  orderNumber,
  products,
  stores,
  userId,
  variants,
}) {
  const inventoryAdjustments = [];
  const orderItems = items.map(item => {
    const product = products.find(candidate => String(candidate.id) === String(item.product_id) && candidate.status === "active");
    if (!product) throw Object.assign(new Error("订单中的商品不存在或已下架"), { statusCode:400 });
    const quantity = normalizeQuantity(item.quantity);
    const productVariants = variants.filter(candidate => String(candidate.product_id) === String(product.id));
    if (productVariants.length && !item.variant_id) {
      throw Object.assign(new Error("订单商品尚未选择规格"), { statusCode:400 });
    }
    const variant = item.variant_id
      ? productVariants.find(candidate => String(candidate.id) === String(item.variant_id))
      : null;
    if (item.variant_id && !variant) {
      throw Object.assign(new Error("订单中的商品规格不存在或已失效"), { statusCode:400 });
    }
    if (variant && Number(variant.stock) < quantity) {
      throw Object.assign(new Error("当前规格库存不足"), { statusCode:409 });
    }
    if (variant) inventoryAdjustments.push({ variantId:variant.id, quantity });
    const unitPrice = Number(variant?.price ?? product.base_price ?? 0);
    return {
      id: createId(),
      order_id: orderId,
      product_id: product.id,
      variant_id: variant?.id || null,
      store_id: product.store_id || "local-demo-store",
      product_name: product.name,
      product_image: product.cover_url,
      sku: variant?.sku || product.sku,
      unit_price: unitPrice,
      quantity,
      customization: item.customization || {},
      line_total: unitPrice * quantity,
    };
  });

  const subtotal = orderItems.reduce((sum, item) => sum + item.line_total, 0);
  const fulfillmentByStore = new Map();
  for (const item of orderItems) {
    const existing = fulfillmentByStore.get(item.store_id);
    if (existing) existing.subtotal += item.line_total;
    else fulfillmentByStore.set(item.store_id, {
      id: createId(),
      order_id: orderId,
      store_id: item.store_id,
      store_name: stores.find(store => store.id === item.store_id)?.name || "本地演示店铺",
      status: "pending_payment",
      subtotal: item.line_total,
      merchant_note: "",
      created_at: now,
      updated_at: now,
    });
  }
  const fulfillments = [...fulfillmentByStore.values()];
  for (const item of orderItems) {
    item.fulfillment_id = fulfillments.find(fulfillment => fulfillment.store_id === item.store_id)?.id || null;
  }

  return {
    inventoryAdjustments,
    order: {
      id: orderId,
      order_no: orderNumber,
      user_id: userId,
      address_id: addressId || null,
      idempotency_key: idempotencyKey,
      idempotency_fingerprint: idempotencyFingerprint,
      status: "pending_payment",
      payment_status: "unpaid",
      currency: "CNY",
      subtotal,
      shipping_fee: 0,
      discount: 0,
      total: subtotal,
      note: note || "",
      created_at: now,
      updated_at: now,
      order_items: orderItems,
      order_fulfillments: fulfillments,
    },
  };
}
