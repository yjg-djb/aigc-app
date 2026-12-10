import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { normalizePublicAssetOrigin, normalizePublicAssetUrl } from "../api/publicAssetUrl.ts";

export type OrderReviewsTab = "pending" | "submitted";

export type OrderReviewCounts = {
  readonly pending: number;
  readonly submitted: number;
};

export type PendingOrderReviewItem = {
  readonly orderId: string;
  readonly orderNo: string;
  readonly orderItemId: string;
  readonly productId: string;
  readonly productName: string;
  readonly productImage: string | null;
  readonly variantName: string | null;
  readonly quantity: number;
  readonly lineTotal: number;
  readonly currency: string;
  readonly completedAt: string;
};

export type SubmittedOrderReviewStatus = "active" | "pending_review" | "rejected" | "hidden";

export type SubmittedOrderReviewItem = {
  readonly id: string;
  readonly orderId: string;
  readonly orderNo: string;
  readonly orderItemId: string;
  readonly productId: string;
  readonly productName: string;
  readonly productImage: string | null;
  readonly variantName: string | null;
  readonly reviewerName: string;
  readonly rating: number;
  readonly body: string;
  readonly status: SubmittedOrderReviewStatus;
  readonly moderationNote: string | null;
  readonly merchantReply: string | null;
  readonly merchantRepliedAt: string | null;
  readonly publishedAt: string;
};

export type OrderReviewsPage<T> = {
  readonly items: readonly T[];
  readonly counts: OrderReviewCounts;
  readonly nextCursor: string | null;
};

export type SubmitOrderReviewInput = {
  readonly orderItemId: string;
  readonly rating: number;
  readonly body: string;
  readonly anonymous: boolean;
};

function protocolError(message: string): MobileApiError {
  return new MobileApiError({ kind: "protocol", code: "ORDER_REVIEWS_RESPONSE_INVALID", message });
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw protocolError(`${label}格式无效。`);
  return value as Record<string, unknown>;
}

function asText(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw protocolError(`${label}缺失。`);
  return value;
}

function asNullableText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function asNumber(value: unknown, label: string): number {
  const num = Number(value);
  if (!Number.isFinite(num)) throw protocolError(`${label}无效。`);
  return num;
}

function decodePendingItem(value: unknown, origin: string | null): PendingOrderReviewItem {
  const r = asRecord(value, "待评价订单");
  return {
    orderId: asText(r.order_id, "订单标识"),
    orderNo: asText(r.order_no, "订单编号"),
    orderItemId: asText(r.order_item_id, "订单商品标识"),
    productId: asText(r.product_id, "商品标识"),
    productName: asText(r.product_name, "商品名称"),
    productImage: normalizePublicAssetUrl(asNullableText(r.product_image), origin),
    variantName: asNullableText(r.variant_name),
    quantity: asNumber(r.quantity, "商品数量"),
    lineTotal: asNumber(r.line_total, "商品金额"),
    currency: asText(r.currency, "币种"),
    completedAt: asText(r.completed_at, "完成时间"),
  };
}

function decodeSubmittedItem(value: unknown, origin: string | null): SubmittedOrderReviewItem {
  const r = asRecord(value, "已评价记录");
  return {
    id: asText(r.id, "评价标识"),
    orderId: asText(r.order_id, "订单标识"),
    orderNo: asText(r.order_no, "订单编号"),
    orderItemId: asText(r.order_item_id, "订单商品标识"),
    productId: asText(r.product_id, "商品标识"),
    productName: asText(r.product_name, "商品名称"),
    productImage: normalizePublicAssetUrl(asNullableText(r.product_image), origin),
    variantName: asNullableText(r.variant_name),
    reviewerName: asText(r.reviewer_name, "评价人"),
    rating: asNumber(r.rating, "评分"),
    body: typeof r.body === "string" ? r.body : "",
    status: r.status === "pending_review" || r.status === "rejected" || r.status === "hidden" ? r.status : "active",
    moderationNote: asNullableText(r.moderation_note),
    merchantReply: asNullableText(r.merchant_reply),
    merchantRepliedAt: asNullableText(r.merchant_replied_at),
    publishedAt: asText(r.published_at, "评价时间"),
  };
}

function decodeCounts(value: unknown): OrderReviewCounts {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { pending: 0, submitted: 0 };
  const r = value as Record<string, unknown>;
  return {
    pending: Math.max(0, Math.trunc(Number(r.pending) || 0)),
    submitted: Math.max(0, Math.trunc(Number(r.submitted) || 0)),
  };
}

export function createOrderReviewsRepository(
  client: MobileApiClient,
  options: { readonly publicAssetOrigin?: string } = {},
) {
  const origin = normalizePublicAssetOrigin(options.publicAssetOrigin);

  async function list<T>(
    tab: OrderReviewsTab,
    decode: (entry: unknown, assetOrigin: string | null) => T,
    input: { readonly orderId?: string; readonly cursor?: string | null; readonly limit?: number } = {},
  ): Promise<OrderReviewsPage<T>> {
    const params = new URLSearchParams({ tab, limit: String(input.limit ?? 20) });
    if (input.orderId) params.set("orderId", input.orderId);
    if (input.cursor) params.set("cursor", input.cursor);
    const response = await client.requestWithMetadata<unknown>(`/api/orders/reviews?${params.toString()}`, { auth: "required" });
    if (response.status !== 200) throw protocolError("评价列表读取失败。");
    const raw = asRecord(response.data, "评价列表");
    if (!Array.isArray(raw.items)) throw protocolError("评价列表缺少数据项。");
    return {
      items: raw.items.map(entry => decode(entry, origin)),
      counts: decodeCounts(raw.counts),
      nextCursor: typeof raw.next_cursor === "string" && raw.next_cursor ? raw.next_cursor : null,
    };
  }

  return {
    listPending(input?: { readonly orderId?: string; readonly cursor?: string | null; readonly limit?: number }) {
      return list("pending", decodePendingItem, input);
    },
    listSubmitted(input?: { readonly orderId?: string; readonly cursor?: string | null; readonly limit?: number }) {
      return list("submitted", decodeSubmittedItem, input);
    },
    async submitReview(orderId: string, input: SubmitOrderReviewInput, idempotencyKey: string): Promise<SubmittedOrderReviewItem> {
      const response = await client.requestWithMetadata<unknown>(`/api/orders/${encodeURIComponent(orderId)}/reviews`, {
        method: "POST",
        auth: "required",
        idempotencyKey,
        body: {
          order_item_id: input.orderItemId,
          rating: input.rating,
          body: input.body.trim(),
          anonymous: input.anonymous,
          idempotency_key: idempotencyKey,
        },
      });
      if (![200, 201].includes(response.status) || response.idempotencyKey !== idempotencyKey) {
        throw protocolError("评价提交回执无效，请重试。");
      }
      return decodeSubmittedItem(response.data, origin);
    },
  };
}
