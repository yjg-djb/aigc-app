import type { CommerceOrder, CommerceOrderStatus } from "./commerceTypes.ts";

// Reachable states, allowing more than one server transition between two reads.
const successors: Readonly<Record<CommerceOrderStatus, readonly CommerceOrderStatus[]>> = {
  pending_payment: ["pending_payment", "paid", "processing", "shipped", "completed", "cancelled", "refunded"],
  paid: ["paid", "processing", "shipped", "completed", "refunded"],
  processing: ["processing", "shipped", "completed", "refunded"],
  shipped: ["shipped", "completed", "refunded"],
  completed: ["completed", "refunded"],
  cancelled: ["cancelled", "refunded"],
  refunded: ["refunded"],
};

export function sameCheckoutValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((value, index) => sameCheckoutValue(value, right[index]));
  }
  if (typeof left !== "object" || !left || typeof right !== "object" || !right) return false;
  const entries = Object.entries(left), other = Object.entries(right);
  return entries.length === other.length && entries.every(([key, value]) => {
    const match = other.find(([name]) => name === key);
    return Boolean(match && sameCheckoutValue(value, match[1]));
  });
}

function validState(order: CommerceOrder): boolean {
  if (order.status === "pending_payment") return ["unpaid", "failed"].includes(order.paymentStatus);
  // A cancelled order can receive a late payment. This is not permission to fulfill it.
  if (order.status === "cancelled") return true;
  if (order.status === "refunded") return order.paymentStatus === "refunded";
  return ["paid", "refunding", "refunded"].includes(order.paymentStatus);
}

function immutableOrder(order: CommerceOrder) {
  return {
    id: order.id, number: order.number, createdAt: order.createdAt,
    subtotal: order.subtotal, shippingFee: order.shippingFee, discount: order.discount,
    total: order.total, currency: order.currency, note: order.note, address: order.address,
    paymentDueAt: order.paymentDueAt,
    // Image URLs may be renewed; the purchased line and fulfillment identities cannot change.
    items: order.items.map(({ productImage: _image, ...line }) => line).sort((a, b) => a.id.localeCompare(b.id)),
    fulfillments: order.fulfillments.map(item => ({ id: item.id, orderId: item.orderId, storeId: item.storeId,
      subtotal: item.subtotal, createdAt: item.createdAt })).sort((a, b) => a.id.localeCompare(b.id)),
  };
}

export function orderAuthorityFollows(receipt: CommerceOrder, authority: CommerceOrder): boolean {
  const before = Date.parse(receipt.updatedAt), after = Date.parse(authority.updatedAt);
  const collected = (order: CommerceOrder) => ["paid", "refunding", "refunded"].includes(order.paymentStatus);
  return validState(receipt) && validState(authority)
    && Number.isFinite(before) && Number.isFinite(after) && after >= before
    && successors[receipt.status].includes(authority.status)
    && !(collected(receipt) && !collected(authority))
    && !(receipt.paymentStatus === "refunded" && authority.paymentStatus !== "refunded")
    && receipt.fulfillments.every(previous => {
      const current = authority.fulfillments.find(item => item.id === previous.id);
      return Boolean(current && successors[previous.status].includes(current.status)
        && Date.parse(current.updatedAt) >= Date.parse(previous.updatedAt));
    })
    && sameCheckoutValue(immutableOrder(receipt), immutableOrder(authority));
}
