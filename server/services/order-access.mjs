const ORDER_RESOURCE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const CONSUMER_ORDER_SELECT = [
  "id,order_no,user_id,address_id,status,payment_status,subtotal,shipping_fee,discount,total,currency,note,metadata",
  "created_at,updated_at,paid_at,processing_at,shipped_at,completed_at,cancelled_at,refunded_at,tracking_carrier,tracking_no",
  "order_items(id,product_id,variant_id,store_id,fulfillment_id,product_name,product_image,sku,unit_price,quantity,customization,line_total,inventory_restored_at)",
  "order_fulfillments(id,order_id,store_id,store_name,status,subtotal,tracking_carrier,tracking_no,production_stage,consumer_note,materials_ready_at,production_started_at,quality_check_started_at,ready_to_ship_at,processing_at,shipped_at,completed_at,cancelled_at,refunded_at,created_at,updated_at)",
].join(",");

function publicError(message, statusCode, code) {
  return Object.assign(new Error(message), {
    statusCode,
    code,
    expose: true,
  });
}

export function requireOrderResourceId(value) {
  const resourceId = String(value || "").trim().toLowerCase();
  if (!ORDER_RESOURCE_ID_PATTERN.test(resourceId)) {
    throw publicError("订单标识无效", 400, "INVALID_ORDER_RESOURCE_ID");
  }
  return resourceId;
}

export function buildOwnedOrderQuery(orderId, userId) {
  const resourceId = requireOrderResourceId(orderId);
  return `?select=${CONSUMER_ORDER_SELECT}&id=eq.${encodeURIComponent(resourceId)}&user_id=eq.${encodeURIComponent(userId)}&limit=1`;
}

export function sanitizeConsumerOrder(order) {
  if (!order) return order;
  const safeOrder = { ...order };
  delete safeOrder.admin_note;
  delete safeOrder.checkout_request_fingerprint;
  delete safeOrder.idempotency_key;
  delete safeOrder.status_updated_by;
  return {
    ...safeOrder,
    order_fulfillments:(order.order_fulfillments || []).map(fulfillment => {
      const safeFulfillment = { ...fulfillment };
      delete safeFulfillment.merchant_note;
      delete safeFulfillment.status_updated_by;
      return safeFulfillment;
    }),
  };
}

export function findOwnedLocalOrder(orders, orderId, userId) {
  const resourceId = requireOrderResourceId(orderId);
  return (orders || []).find(order => (
    String(order.id).toLowerCase() === resourceId
    && order.user_id === userId
  )) ?? null;
}

export function privateOrderNotFoundError() {
  return publicError("订单不存在或无权访问", 404, "ORDER_NOT_FOUND");
}
