import { ApiRequestError, apiRequestWithMetadata } from "../../services/httpClient";
import { requirePublicPageLimit, requirePublicRead, type PublicReadEvidence } from "../public-read/presentation";
import type { ApiOrderSummary, OrderQueuePage } from "./types";

export const ORDER_PAGE_LIMIT = 20;
export const ORDER_RETAIN_LIMIT = 100;
export type OrderPageEvidence = PublicReadEvidence<"required", "owned-order-page">;
export type OwnedOrderPage = OrderQueuePage<ApiOrderSummary> & { readonly evidence: OrderPageEvidence };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const STATUSES = new Set(["pending_payment", "paid", "processing", "shipped", "completed", "cancelled", "refunded"]);
const PAYMENT_STATUSES = new Set(["unpaid", "paid", "refunding", "refunded", "failed"]);

function record(value: unknown): Readonly<Record<string, unknown>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("订单列表回执无效");
  return value as Readonly<Record<string, unknown>>;
}

function cursor(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,1000}$/u.test(value)) throw new Error("订单分页游标无效");
  return value;
}

function summary(value: unknown): ApiOrderSummary {
  const source = record(value), first = source.first_item === null ? null : record(source.first_item);
  const total = typeof source.total === "number" ? source.total
    : typeof source.total === "string" && /^\d+(?:\.\d+)?$/u.test(source.total) ? Number(source.total) : NaN;
  if (typeof source.id !== "string" || !UUID.test(source.id)
    || typeof source.order_no !== "string" || !source.order_no.trim()
    || typeof source.currency !== "string" || !/^[A-Z]{3}$/u.test(source.currency)
    || typeof source.status !== "string" || !STATUSES.has(source.status)
    || typeof source.payment_status !== "string" || !PAYMENT_STATUSES.has(source.payment_status)
    || !Number.isFinite(total) || total < 0
    || typeof source.item_count !== "number" || !Number.isSafeInteger(source.item_count) || source.item_count < 0
    || (source.item_count === 0) !== (first === null)
    || (first && (typeof first.product_name !== "string" || !first.product_name.trim()
      || (first.product_image !== null && typeof first.product_image !== "string")))
    || typeof source.created_at !== "string" || !Number.isFinite(Date.parse(source.created_at))
    || typeof source.updated_at !== "string" || !Number.isFinite(Date.parse(source.updated_at))) {
    throw new Error("订单摘要回执无效");
  }
  return {
    id: source.id.toLowerCase(), order_no: source.order_no,
    status: source.status as ApiOrderSummary["status"], payment_status: source.payment_status as ApiOrderSummary["payment_status"],
    total, currency: source.currency, item_count: source.item_count,
    first_item: first ? { product_name: first.product_name as string, product_image: first.product_image as string | null } : null,
    created_at: source.created_at, updated_at: source.updated_at,
  };
}

export async function listOrders(options: { cursor?: string | null; limit?: number } = {}): Promise<OwnedOrderPage> {
  const limit = requirePublicPageLimit(options.limit ?? ORDER_PAGE_LIMIT, 50, "ORDER_PAGE_LIMIT_INVALID", "订单");
  let requestedCursor: string | null;
  try { requestedCursor = cursor(options.cursor === undefined ? null : options.cursor); }
  catch { throw new ApiRequestError("订单分页游标无效", 0, "ORDER_PAGE_CURSOR_INVALID", null); }
  const query = new URLSearchParams({ limit: String(limit) });
  if (requestedCursor !== null) query.set("cursor", requestedCursor);
  const response = await apiRequestWithMetadata<unknown>(`/api/orders?${query.toString()}`);
  const { value, evidence } = requirePublicRead(response, {
    auth: "required", scope: "owned-order-page", invalidCode: "ORDER_PAGE_READ_EVIDENCE_INVALID",
    invalidMessage: "订单列表缺少可验证的 HTTP 200 / Request ID",
  });
  try {
    const source = record(value), next = cursor(source.next_cursor);
    if (!Array.isArray(source.items) || source.items.length > limit || typeof source.has_more !== "boolean"
      || source.has_more !== (next !== null) || (next !== null && (source.items.length !== limit || next === requestedCursor))) {
      throw new Error("订单列表回执无效");
    }
    const items = source.items.map(summary);
    if (new Set(items.map(item => item.id)).size !== items.length
      || new Set(items.map(item => item.order_no)).size !== items.length) throw new Error("订单列表包含重复订单，本页未接收");
    return { items, next_cursor: next, has_more: source.has_more, evidence };
  } catch (cause) {
    throw new ApiRequestError(cause instanceof Error ? cause.message : "订单列表回执无效", response.status, "ORDER_PAGE_PROTOCOL_INVALID", evidence.requestId);
  }
}
