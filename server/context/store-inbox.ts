import { createHash } from "node:crypto";
import { commerceError, requireCommerceUuid, requireIdempotencyKey } from "./commerce.ts";
import { messageObject, messageText } from "./message-center.ts";

export type StoreInboxFilter = "all" | "unread" | "after_sale";

export interface StoreInboxListQuery {
  readonly filter: StoreInboxFilter;
  readonly q: string;
  readonly limit: number;
}

export interface StoreInboxConversationSummary {
  readonly id: string;
  readonly buyer_id: string;
  readonly buyer_name: string;
  readonly context_type: "product" | "order";
  readonly context_id: string;
  readonly context_title: string;
  readonly context_image: string | null;
  readonly order_id: string | null;
  readonly order_no: string | null;
  readonly order_status: string | null;
  readonly after_sale_id: string | null;
  readonly after_sale_no: string | null;
  readonly after_sale_status: string | null;
  readonly last_message: string;
  readonly unread_count: number;
  readonly next_sequence: number;
  readonly read_sequence: number;
  readonly can_send: boolean;
  readonly updated_at: string;
}

export interface StoreInboxListResponse {
  readonly items: readonly StoreInboxConversationSummary[];
  readonly unread_total: number;
  readonly total: number;
  readonly schema_ready: boolean;
}

export interface StoreInboxMessage {
  readonly id: string;
  readonly conversation_id: string;
  readonly sequence: number;
  readonly sender_role: "merchant" | "customer";
  readonly mine: boolean;
  readonly body: string;
  readonly created_at: string;
}

export interface StoreInboxOrderItemSummary {
  readonly product_name: string;
  readonly product_image: string | null;
  readonly quantity: number;
  readonly line_total: number;
  readonly has_customization: boolean;
}

export interface StoreInboxOrderContext {
  readonly order_id: string;
  readonly order_no: string;
  readonly fulfillment_id: string | null;
  readonly fulfillment_status: string | null;
  readonly total_amount: number;
  readonly tracking_company: string | null;
  readonly tracking_number: string | null;
  readonly created_at: string;
  readonly items: readonly StoreInboxOrderItemSummary[];
}

export interface StoreInboxAfterSaleContext {
  readonly id: string;
  readonly request_no: string;
  readonly request_type: string;
  readonly status: string;
  readonly requested_amount: number;
  readonly reason_code: string;
  readonly created_at: string;
}

export interface StoreInboxThreadResponse {
  readonly conversation: StoreInboxConversationSummary;
  readonly items: readonly StoreInboxMessage[];
  readonly through_sequence: number;
  readonly next_before: number | null;
  readonly order_context: StoreInboxOrderContext | null;
  readonly after_sale_context: StoreInboxAfterSaleContext | null;
}

export interface StoreInboxMutation<T> {
  readonly item: T;
  readonly replayed: boolean;
}

export interface StoreInboxRepository {
  listConversations(actorId: string, query: StoreInboxListQuery): Promise<StoreInboxListResponse>;
  getThread(actorId: string, conversationId: string, before: number | null): Promise<StoreInboxThreadResponse>;
  sendReply(actorId: string, conversationId: string, body: string, idempotencyKey: string, fingerprint: string): Promise<StoreInboxMutation<StoreInboxMessage>>;
  markRead(actorId: string, conversationId: string, throughSequence: number | null): Promise<{ readonly id: string; readonly read_sequence: number }>;
  openOrderConversation(actorId: string, orderId: string, idempotencyKey: string, fingerprint: string): Promise<StoreInboxMutation<{ readonly id: string }>>;
}

export function storeInboxError(message: string, statusCode = 400, code = "STORE_INBOX_INPUT_INVALID"): Error {
  return commerceError(message, statusCode, code);
}

export function storeInboxFingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function normalizeStoreInboxListQuery(input: {
  readonly filter?: unknown;
  readonly q?: unknown;
  readonly limit?: unknown;
}): StoreInboxListQuery {
  const rawFilter = String(input.filter ?? "all").trim() || "all";
  if (rawFilter !== "all" && rawFilter !== "unread" && rawFilter !== "after_sale") {
    throw storeInboxError("客服会话筛选条件无效", 400, "STORE_INBOX_FILTER_INVALID");
  }
  const q = String(input.q ?? "").normalize("NFKC").trim().slice(0, 80);
  const rawLimit = input.limit == null || input.limit === "" ? 30 : Number(input.limit);
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 50) {
    throw storeInboxError("客服会话分页条数需为 1 至 50", 400, "STORE_INBOX_LIMIT_INVALID");
  }
  return { filter: rawFilter, q, limit: rawLimit };
}

export function normalizeStoreInboxBefore(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw storeInboxError("历史消息位置参数无效", 400, "STORE_INBOX_BEFORE_INVALID");
  }
  return parsed;
}

export function normalizeStoreInboxReply(
  conversationId: string,
  body: unknown,
  headerKey: unknown,
): { readonly conversationId: string; readonly text: string; readonly key: string; readonly fingerprint: string } {
  const id = requireCommerceUuid(conversationId, "客服会话");
  const payload = messageObject(body);
  const text = messageText(payload.body);
  const resolvedHeader = Array.isArray(headerKey) ? headerKey[0] : headerKey;
  const key = requireIdempotencyKey(resolvedHeader ?? payload.idempotency_key);
  if (payload.idempotency_key !== undefined && requireIdempotencyKey(payload.idempotency_key) !== key) {
    throw storeInboxError("请求头与请求体的幂等键不一致", 400, "STORE_INBOX_KEY_MISMATCH");
  }
  return {
    conversationId: id,
    text,
    key,
    fingerprint: storeInboxFingerprint({ op: "send", conversationId: id, body: text }),
  };
}

export function normalizeStoreInboxRead(
  conversationId: string,
  body: unknown,
): { readonly conversationId: string; readonly throughSequence: number | null } {
  const id = requireCommerceUuid(conversationId, "客服会话");
  const payload = messageObject(body);
  if (payload.through_sequence === undefined || payload.through_sequence === null || payload.through_sequence === "") {
    return { conversationId: id, throughSequence: null };
  }
  const value = Number(payload.through_sequence);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw storeInboxError("已读消息位置无效", 400, "STORE_INBOX_SEQUENCE_INVALID");
  }
  return { conversationId: id, throughSequence: value };
}

export function normalizeOpenOrderConversation(
  body: unknown,
  headerKey: unknown,
): { readonly orderId: string; readonly key: string; readonly fingerprint: string } {
  const payload = messageObject(body);
  const orderId = requireCommerceUuid(payload.order_id ?? payload.orderId, "订单");
  const resolvedHeader = Array.isArray(headerKey) ? headerKey[0] : headerKey;
  const key = requireIdempotencyKey(resolvedHeader ?? payload.idempotency_key);
  if (payload.idempotency_key !== undefined && requireIdempotencyKey(payload.idempotency_key) !== key) {
    throw storeInboxError("请求头与请求体的幂等键不一致", 400, "STORE_INBOX_KEY_MISMATCH");
  }
  return {
    orderId,
    key,
    fingerprint: storeInboxFingerprint({ op: "open-order", orderId }),
  };
}
