import { orderRequestFingerprint, requireIdempotencyKey } from "../order-idempotency.mjs";

export function createOrderService({ orderRepository }) {
  return {
    list(userId) {
      return orderRepository.listByUser(userId);
    },
    submit(userId, input = {}, rawIdempotencyKey) {
      if (!Array.isArray(input.items) || input.items.length === 0) {
        throw Object.assign(new Error("订单中没有商品"), { statusCode:400 });
      }
      return orderRepository.createPending({
        userId,
        input,
        idempotencyKey: requireIdempotencyKey(rawIdempotencyKey),
        idempotencyFingerprint: orderRequestFingerprint(input),
      });
    },
  };
}
