import { createHash } from "node:crypto";
import { assessContent, contentError, contentFingerprint, requireContentKey, requireContentUuid } from "./content-community.ts";

export type OrderReviewsTab = "pending" | "submitted";

export interface OrderReviewCursor {
  readonly at: string;
  readonly id: string;
}

export interface OrderReviewListQuery {
  readonly tab: OrderReviewsTab;
  readonly orderId: string | null;
  readonly cursor: OrderReviewCursor | null;
  readonly limit: number;
}

export interface OrderReviewCounts {
  readonly pending: number;
  readonly submitted: number;
}

export interface PendingOrderReviewItem {
  readonly order_id: string;
  readonly order_no: string;
  readonly order_item_id: string;
  readonly product_id: string;
  readonly product_name: string;
  readonly product_image: string | null;
  readonly variant_name: string | null;
  readonly quantity: number;
  readonly line_total: number;
  readonly currency: string;
  readonly completed_at: string;
}

export type SubmittedOrderReviewStatus = "active" | "pending_review" | "rejected" | "hidden";

export interface SubmittedOrderReviewItem {
  readonly id: string;
  readonly order_id: string;
  readonly order_no: string;
  readonly order_item_id: string;
  readonly product_id: string;
  readonly product_name: string;
  readonly product_image: string | null;
  readonly variant_name: string | null;
  readonly reviewer_name: string;
  readonly rating: number;
  readonly body: string;
  readonly status: SubmittedOrderReviewStatus;
  readonly moderation_note?: string | null;
  readonly merchant_reply?: string | null;
  readonly merchant_replied_at?: string | null;
  readonly published_at: string;
}

export type MerchantOrderReviewFilter = "all" | "unreplied" | "low";

export interface MerchantOrderReviewSummary {
  readonly total: number;
  readonly avg_rating: number;
  readonly unreplied_count: number;
  readonly positive_rate: number;
}

export interface MerchantOrderReviewItem extends SubmittedOrderReviewItem {
  readonly merchant_reply: string | null;
  readonly merchant_replied_at: string | null;
}

export interface MerchantOrderReviewListQuery {
  readonly filter: MerchantOrderReviewFilter;
  readonly limit: number;
}

export interface MerchantOrderReviewsPage {
  readonly items: readonly MerchantOrderReviewItem[];
  readonly summary: MerchantOrderReviewSummary;
}

export type OrderReviewModerationQueueStatus = "pending_review" | "active" | "rejected" | "all";
export type OrderReviewModerationAction = "approve" | "reject";

export interface OrderReviewModerationQueueQuery {
  readonly status: OrderReviewModerationQueueStatus;
  readonly cursor: OrderReviewCursor | null;
  readonly limit: number;
}

export interface OrderReviewModerationQueueItem extends SubmittedOrderReviewItem {
  readonly user_id: string;
  readonly created_at: string;
  readonly moderated_at: string | null;
}

export interface OrderReviewModerationQueuePage {
  readonly items: readonly OrderReviewModerationQueueItem[];
  readonly has_more: boolean;
  readonly next_cursor: string | null;
}

export interface OrderReviewsPage {
  readonly tab: OrderReviewsTab;
  readonly items: readonly (PendingOrderReviewItem | SubmittedOrderReviewItem)[];
  readonly counts: OrderReviewCounts;
  readonly next_cursor: string | null;
}

export interface CreateOrderReviewInput {
  readonly orderItemId: string;
  readonly rating: number;
  readonly body: string;
  readonly anonymous: boolean;
}

export interface OrderReviewMutationResult {
  readonly status: 200 | 201;
  readonly item: SubmittedOrderReviewItem;
  readonly replayed: boolean;
}

export interface OrderReviewsRepository {
  listPending(userId: string, query: { readonly orderId: string | null; readonly cursor: OrderReviewCursor | null; readonly limit: number }): Promise<{ readonly items: readonly PendingOrderReviewItem[]; readonly counts: OrderReviewCounts; readonly nextCursor: string | null }>;
  listSubmitted(userId: string, query: { readonly orderId: string | null; readonly cursor: OrderReviewCursor | null; readonly limit: number }): Promise<{ readonly items: readonly SubmittedOrderReviewItem[]; readonly counts: OrderReviewCounts; readonly nextCursor: string | null }>;
  createReview(userId: string, orderId: string, input: CreateOrderReviewInput, key: string, fingerprint: string, decision: "allow" | "review"): Promise<OrderReviewMutationResult>;
  listModerationQueue?(actorId: string, query: OrderReviewModerationQueueQuery): Promise<{ readonly items: readonly OrderReviewModerationQueueItem[]; readonly nextCursor: string | null }>;
  moderateReview?(actorId: string, reviewId: string, action: OrderReviewModerationAction, reason: string, key: string, fingerprint: string): Promise<OrderReviewMutationResult>;
  listMerchantReviews?(actorId: string, query: MerchantOrderReviewListQuery): Promise<MerchantOrderReviewsPage>;
  replyMerchantReview?(actorId: string, reviewId: string, reply: string, key: string): Promise<{ readonly item: MerchantOrderReviewItem; readonly replayed: boolean }>;
}

export function orderReviewError(message: string, statusCode = 400, code = "ORDER_REVIEW_INPUT_INVALID"): Error {
  return contentError(message, statusCode, code);
}

function cursorScope(tab: OrderReviewsTab, userId: string, orderId: string | null): string {
  return createHash("sha256")
    .update(`order-reviews:${tab}:${requireContentUuid(userId, "账号")}:${orderId ?? "all"}`)
    .digest("hex");
}

function cursorTimestamp(value: unknown): string {
  const timestamp = String(value ?? "").trim();
  if (
    timestamp.length > 80
    || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.]\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/u.test(timestamp)
    || !Number.isFinite(new Date(timestamp).getTime())
  ) {
    throw new Error("invalid order review cursor timestamp");
  }
  return timestamp;
}

export function encodeOrderReviewCursor(tab: OrderReviewsTab, at: unknown, id: unknown, userId: string, orderId: string | null): string {
  let timestamp: string;
  try {
    timestamp = cursorTimestamp(at instanceof Date ? at.toISOString() : at);
  } catch {
    throw orderReviewError("评价分页时间无效", 500, "ORDER_REVIEW_CURSOR_TIMESTAMP_INVALID");
  }
  return Buffer.from(JSON.stringify({
    v: 1,
    at: timestamp,
    id: requireContentUuid(id, "订单商品"),
    scope: cursorScope(tab, userId, orderId),
  }), "utf8").toString("base64url");
}

export function decodeOrderReviewCursor(tab: OrderReviewsTab, value: unknown, userId: string, orderId: string | null): OrderReviewCursor | null {
  if (value == null || value === "") return null;
  try {
    const raw = String(value);
    if (raw.length > 1000 || !/^[A-Za-z0-9_-]+$/u.test(raw)) throw new Error("invalid cursor");
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Record<string, unknown>;
    if (parsed.v !== 1 || parsed.scope !== cursorScope(tab, userId, orderId)) throw new Error("scope mismatch");
    return { at: cursorTimestamp(parsed.at), id: requireContentUuid(parsed.id, "订单商品") };
  } catch {
    throw orderReviewError("评价分页游标无效或不属于当前账号", 400, "ORDER_REVIEW_CURSOR_INVALID");
  }
}

export function normalizeOrderReviewListQuery(
  input: { readonly tab?: unknown; readonly orderId?: unknown; readonly cursor?: unknown; readonly limit?: unknown },
  userId: string,
): OrderReviewListQuery {
  const tab = String(input.tab || "pending") as OrderReviewsTab;
  if (tab !== "pending" && tab !== "submitted") {
    throw orderReviewError("评价列表类型无效", 400, "ORDER_REVIEW_TAB_INVALID");
  }
  const rawOrderId = input.orderId == null || input.orderId === "" ? null : requireContentUuid(input.orderId, "订单");
  const rawLimit = input.limit == null || input.limit === "" ? "20" : String(input.limit).trim();
  if (!/^[0-9]+$/u.test(rawLimit)) {
    throw orderReviewError("评价分页数量需为 1 至 50 的整数", 400, "ORDER_REVIEW_LIMIT_INVALID");
  }
  const limit = Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw orderReviewError("评价分页数量需为 1 至 50 的整数", 400, "ORDER_REVIEW_LIMIT_INVALID");
  }
  return {
    tab,
    orderId: rawOrderId,
    cursor: decodeOrderReviewCursor(tab, input.cursor, userId, rawOrderId),
    limit,
  };
}

export function normalizeCreateOrderReviewInput(value: unknown): {
  readonly input: CreateOrderReviewInput;
  readonly bodyKey: string;
  readonly decision: "allow" | "review";
  readonly fingerprint: string;
} {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw orderReviewError("评价内容格式无效");
  }
  const record = value as Readonly<Record<string, unknown>>;
  const orderItemId = requireContentUuid(record.order_item_id ?? record.orderItemId, "订单商品");
  const rating = Number(record.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw orderReviewError("评分需为 1 至 5 星", 400, "ORDER_REVIEW_RATING_INVALID");
  }
  const body = String(record.body ?? "").normalize("NFKC").trim();
  if (body.length > 500) {
    throw orderReviewError("评价内容不能超过 500 个字符", 400, "ORDER_REVIEW_BODY_TOO_LONG");
  }
  const decision = body ? assessContent(body) : "allow";
  if (decision === "block") {
    throw orderReviewError("评价内容包含不可发布内容，请修改后再提交", 422, "SENSITIVE_POLICY_BLOCKED");
  }
  const anonymous = Boolean(record.anonymous);
  const bodyKey = requireContentKey(record.idempotency_key);
  const input: CreateOrderReviewInput = { orderItemId, rating, body, anonymous };
  return {
    input,
    bodyKey,
    decision,
    fingerprint: contentFingerprint(input),
  };
}

function moderationCursorScope(status: OrderReviewModerationQueueStatus, actorId: string): string {
  return createHash("sha256")
    .update(`admin-order-reviews:${status}:${requireContentUuid(actorId, "管理员")}`)
    .digest("hex");
}

export function encodeOrderReviewModerationCursor(status: OrderReviewModerationQueueStatus, at: unknown, id: unknown, actorId: string): string {
  let timestamp: string;
  try {
    timestamp = cursorTimestamp(at instanceof Date ? at.toISOString() : at);
  } catch {
    throw orderReviewError("审核分页时间无效", 500, "ORDER_REVIEW_CURSOR_TIMESTAMP_INVALID");
  }
  return Buffer.from(JSON.stringify({
    v: 1,
    at: timestamp,
    id: requireContentUuid(id, "评价"),
    scope: moderationCursorScope(status, actorId),
  }), "utf8").toString("base64url");
}

export function normalizeOrderReviewModerationQueueQuery(
  input: { readonly status?: unknown; readonly cursor?: unknown; readonly limit?: unknown },
  actorId: string,
): OrderReviewModerationQueueQuery {
  const status = String(input.status || "pending_review") as OrderReviewModerationQueueStatus;
  if (!["pending_review", "active", "rejected", "all"].includes(status)) {
    throw orderReviewError("评价审核筛选状态无效", 400, "ORDER_REVIEW_MODERATION_STATUS_INVALID");
  }
  const rawLimit = input.limit == null || input.limit === "" ? "20" : String(input.limit).trim();
  if (!/^[0-9]+$/u.test(rawLimit)) {
    throw orderReviewError("评价审核分页数量需为 1 至 50 的整数", 400, "ORDER_REVIEW_LIMIT_INVALID");
  }
  const limit = Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw orderReviewError("评价审核分页数量需为 1 至 50 的整数", 400, "ORDER_REVIEW_LIMIT_INVALID");
  }
  let cursor: OrderReviewCursor | null = null;
  if (input.cursor != null && input.cursor !== "") {
    try {
      const raw = String(input.cursor);
      if (raw.length > 1000 || !/^[A-Za-z0-9_-]+$/u.test(raw)) throw new Error("invalid cursor");
      const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Record<string, unknown>;
      if (parsed.v !== 1 || parsed.scope !== moderationCursorScope(status, actorId)) throw new Error("scope mismatch");
      cursor = { at: cursorTimestamp(parsed.at), id: requireContentUuid(parsed.id, "评价") };
    } catch {
      throw orderReviewError("评价审核分页游标无效", 400, "ORDER_REVIEW_CURSOR_INVALID");
    }
  }
  return { status, cursor, limit };
}

export function normalizeOrderReviewModerationInput(value: unknown): {
  readonly action: OrderReviewModerationAction;
  readonly reason: string;
  readonly bodyKey: string;
} {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw orderReviewError("评价审核参数无效");
  }
  const record = value as Readonly<Record<string, unknown>>;
  const action = String(record.action || "") as OrderReviewModerationAction;
  if (action !== "approve" && action !== "reject") {
    throw orderReviewError("评价审核动作无效", 400, "ORDER_REVIEW_MODERATION_ACTION_INVALID");
  }
  const reason = String(record.reason ?? "").normalize("NFKC").trim();
  if (reason.length < 4 || reason.length > 500) {
    throw orderReviewError("请填写 4 至 500 个字符的审核说明", 400, "ORDER_REVIEW_MODERATION_REASON_INVALID");
  }
  const bodyKey = requireContentKey(record.idempotency_key);
  return { action, reason, bodyKey };
}

export function normalizeMerchantOrderReviewListQuery(input: {
  readonly filter?: unknown;
  readonly limit?: unknown;
}): MerchantOrderReviewListQuery {
  const filter = String(input.filter ?? "all").trim() || "all";
  if (filter !== "all" && filter !== "unreplied" && filter !== "low") {
    throw orderReviewError("店铺评价筛选条件无效", 400, "ORDER_REVIEW_FILTER_INVALID");
  }
  const rawLimit = input.limit == null || input.limit === "" ? 30 : Number(input.limit);
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 50) {
    throw orderReviewError("评价分页数量需为 1 至 50 的整数", 400, "ORDER_REVIEW_LIMIT_INVALID");
  }
  return { filter, limit: rawLimit };
}

export function normalizeMerchantReviewReplyInput(
  value: unknown,
  headerKey: unknown,
): { readonly reply: string; readonly key: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw orderReviewError("评价回复参数无效");
  }
  const record = value as Readonly<Record<string, unknown>>;
  const reply = String(record.reply ?? record.body ?? "").trim();
  if (reply.length < 2 || reply.length > 500) {
    throw orderReviewError("商家回复需为 2 至 500 个字符", 400, "ORDER_REVIEW_REPLY_INVALID");
  }
  if (assessContent(reply.normalize("NFKC")) === "block") {
    throw orderReviewError("回复内容包含不可发布内容，请修改后再提交", 422, "SENSITIVE_POLICY_BLOCKED");
  }
  const resolvedHeader = Array.isArray(headerKey) ? headerKey[0] : headerKey;
  const key = requireContentKey(resolvedHeader ?? record.idempotency_key);
  if (record.idempotency_key !== undefined && requireContentKey(record.idempotency_key) !== key) {
    throw orderReviewError("请求头与请求体的幂等键不一致", 400, "ORDER_REVIEW_IDEMPOTENCY_KEY_MISMATCH");
  }
  return { reply, key };
}
