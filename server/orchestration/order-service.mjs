import { orderRequestFingerprint, requireIdempotencyKey } from "../context/order-idempotency.mjs";
import {
  assertAdminOrderStatus,
  assertStoreOrderStatus,
  planAdminOrderTransition,
  planStoreFulfillmentTransition,
} from "../context/order-transition-policy.mjs";

export function createOrderService({ createId, notificationRepository, now, orderRepository }) {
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
    listAdmin(status = "all") {
      return orderRepository.listAdmin(assertAdminOrderStatus(status));
    },
    async transitionAdmin(admin, orderId, input) {
      const current = await orderRepository.getAdminOrder(orderId);
      if (!current) throw Object.assign(new Error("订单不存在"), { statusCode:404 });
      const plan = planAdminOrderTransition(current, input, admin.id, now());
      const updated = await orderRepository.applyAdminTransition(current, plan, admin.id);
      await notificationRepository.save({
        id: createId(),
        user_id: current.user_id,
        type: "order_status",
        title: plan.action === "ship" ? "订单已发货" : plan.action === "refund" ? "订单已退款" : plan.action === "cancel" ? "订单已取消" : "订单状态已更新",
        body: plan.action === "ship" ? `${plan.carrier} · ${plan.trackingNo}` : plan.note || `订单 ${current.order_no} 已更新为 ${plan.transition.status}`,
        data: { order_id:current.id, status:plan.transition.status },
        is_read: false,
        created_at: plan.patch.updated_at,
      });
      return updated;
    },
    listStore(store, status = "all") {
      return orderRepository.listStoreFulfillments(store.id, assertStoreOrderStatus(status));
    },
    async transitionStore(user, store, fulfillmentId, input) {
      const current = await orderRepository.getStoreFulfillment(store.id, fulfillmentId);
      if (!current) throw Object.assign(new Error("店铺订单不存在"), { statusCode:404 });
      const plan = planStoreFulfillmentTransition(current, input, user.id, now());
      const updated = await orderRepository.applyStoreTransition(current, plan, user.id, store.id);
      await notificationRepository.save({
        id: createId(),
        user_id: current.orders.user_id,
        type: "store_fulfillment",
        title: plan.action === "ship" ? `${store.name} 已发货` : plan.action === "complete" ? `${store.name} 的商品已完成` : `${store.name} 已开始生产`,
        body: plan.action === "ship" ? `${plan.carrier} · ${plan.trackingNo}` : plan.note || `订单 ${current.orders.order_no} 的店铺履约状态已更新`,
        data: { order_id:current.order_id, fulfillment_id:fulfillmentId, store_id:store.id, status:plan.transition.status },
        is_read: false,
        created_at: plan.patch.updated_at,
      });
      return updated;
    },
  };
}
