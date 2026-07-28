import { buildPendingOrder } from "../../context/order-policy.mjs";

export function createMemoryCatalogRepository(initialProducts = []) {
  const products = structuredClone(initialProducts);
  return {
    listActive() {
      return products.filter(product => product.status === "active");
    },
    findById(productId) {
      return products.find(product => String(product.id) === String(productId)) || null;
    },
  };
}

export function createMemoryCreationRepository(initialItems = []) {
  const items = structuredClone(initialItems);
  return {
    listByUser(userId) {
      return items.filter(item => item.user_id === userId);
    },
    save(record) {
      items.unshift(structuredClone(record));
      return structuredClone(record);
    },
  };
}

export function createMemoryCartRepository(initialItems = []) {
  let items = structuredClone(initialItems);
  return {
    listByUser(userId) {
      return items.filter(item => item.user_id === userId);
    },
    upsert(record) {
      const index = items.findIndex(item => item.user_id === record.user_id
        && item.product_id === record.product_id
        && (item.variant_id || null) === record.variant_id);
      if (index >= 0) items[index] = { ...items[index], ...record, id:items[index].id };
      else items.unshift(structuredClone(record));
      return { status:index >= 0 ? 200 : 201, item:structuredClone(index >= 0 ? items[index] : record) };
    },
    update(userId, itemId, patch) {
      const index = items.findIndex(item => item.user_id === userId && item.id === itemId);
      if (index < 0) throw Object.assign(new Error("购物车商品不存在"), { statusCode:404 });
      items[index] = { ...items[index], ...patch };
      return structuredClone(items[index]);
    },
    remove(userId, itemId) {
      items = items.filter(item => !(item.user_id === userId && item.id === itemId));
    },
    removeProduct(userId, productId) {
      items = items.filter(item => !(item.user_id === userId && String(item.product_id) === String(productId)));
    },
  };
}

export function createMemoryOrderRepository({
  createId,
  initialOrders = [],
  now,
  orderNumber,
  products = [],
  stores = [],
  variants = [],
}) {
  const orders = structuredClone(initialOrders);
  const inventory = structuredClone(variants);
  return {
    listByUser(userId) {
      return structuredClone(orders.filter(order => order.user_id === userId));
    },
    async createPending({ userId, input, idempotencyKey, idempotencyFingerprint }) {
      const existing = orders.find(order => order.user_id === userId && order.idempotency_key === idempotencyKey);
      if (existing) {
        if (existing.idempotency_fingerprint !== idempotencyFingerprint) {
          throw Object.assign(new Error("该幂等键已用于不同的订单请求"), { statusCode:409 });
        }
        return { status:200, item:structuredClone(existing) };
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
        products,
        stores,
        userId,
        variants: inventory,
      });
      for (const adjustment of inventoryAdjustments) {
        const variant = inventory.find(candidate => String(candidate.id) === String(adjustment.variantId));
        if (variant) variant.stock = Number(variant.stock) - adjustment.quantity;
      }
      orders.unshift(structuredClone(order));
      return { status:201, item:structuredClone(order) };
    },
    inventory() {
      return structuredClone(inventory);
    },
  };
}
