import { createHash } from "node:crypto";
import { commerceError, requireCommerceUuid, requireIdempotencyKey } from "./commerce.ts";

export type MessageFilter = "all" | "conversation" | "interaction" | "notification";
export type MessageTarget = { readonly kind: "content" | "product" | "order" | "after-sale" | "generation"; readonly id: string; readonly commentId?: string };
export interface MessageContact { readonly id: string; readonly name: string; readonly role: "creator" | "customer" | "merchant" }
export interface MessageContext { readonly target: MessageTarget; readonly title: string; readonly imageUrl: string | null; readonly contacts: readonly MessageContact[]; readonly orderId?: string; readonly comment?: { readonly id: string; readonly body: string; readonly authorName: string; readonly status: "active" | "reviewing" } }
export interface MessageSummary { readonly total: number; readonly conversation: number; readonly interaction: number; readonly notification: number }
export interface MessageTradeMeta {
  readonly orderId?: string;
  readonly orderNo?: string;
  readonly afterSaleId?: string;
  readonly requestNo?: string;
  readonly status?: string;
  readonly reason?: string;
  readonly afterSaleMessageId?: string;
  readonly amount?: number;
}
export interface MessageInboxItem {
  readonly id: string; readonly kind: "conversation" | "notification"; readonly category: Exclude<MessageFilter, "all">;
  readonly title: string; readonly preview: string; readonly role: string; readonly unread: number; readonly updatedAt: string;
  readonly peerId?: string | null;
  readonly notificationType?: string;
  readonly target?: MessageTarget | null;
  readonly tradeMeta?: MessageTradeMeta;
}
export interface MessageInboxPage { readonly items: readonly MessageInboxItem[]; readonly nextCursor: string | null; readonly summary: MessageSummary }
export interface ConversationMessage { readonly id: string; readonly conversationId: string; readonly sequence: number; readonly mine: boolean; readonly body: string; readonly createdAt: string }
export interface ConversationDetail { readonly id: string; readonly peer: MessageContact; readonly context: MessageContext | null; readonly contextUnavailable: boolean; readonly canSend: boolean }
export interface ConversationPage { readonly items: readonly ConversationMessage[]; readonly nextBefore: number | null; readonly throughSequence: number }
export interface MessageNotice { readonly id: string; readonly title: string; readonly body: string; readonly type: string; readonly category: "interaction" | "notification"; readonly createdAt: string; readonly isRead: boolean; readonly target: MessageTarget | null }
export interface MessageMutation<T> { readonly item: T; readonly replayed: boolean }
export interface InboxQuery { readonly filter: MessageFilter; readonly limit: number; readonly cursor: { readonly at: string; readonly key: string } | null }
export interface OpenConversation { readonly target: MessageTarget; readonly recipientId: string; readonly key: string }
export interface MessageCenterRepository {
  summary(actor: string): Promise<MessageSummary>;
  inbox(actor: string, query: InboxQuery): Promise<MessageInboxPage>;
  context(actor: string, target: MessageTarget, noticeId?: string): Promise<MessageContext>;
  notice(actor: string, id: string): Promise<MessageNotice>;
  readNotice(actor: string, id: string, key: string): Promise<MessageMutation<{ id: string; read: true }>>;
  readAll(actor: string, key: string): Promise<MessageMutation<{ read: true }>>;
  open(actor: string, target: MessageTarget, recipient: string, key: string, noticeId?: string): Promise<MessageMutation<{ id: string }>>;
  detail(actor: string, id: string): Promise<ConversationDetail>;
  messages(actor: string, id: string, before: number | null): Promise<ConversationPage>;
  getMessage(actor: string, id: string, messageId: string): Promise<ConversationMessage>;
  send(actor: string, id: string, body: string, key: string): Promise<MessageMutation<ConversationMessage>>;
  readConversation(actor: string, id: string, through: number, key: string): Promise<MessageMutation<{ id: string; throughSequence: number }>>;
}

export const messageError = (message: string, status = 400, code = "MESSAGE_INPUT_INVALID") => commerceError(message, status, code);
export const messageObject = (value: unknown): Readonly<Record<string, unknown>> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Readonly<Record<string, unknown>> : {};
export function messageKey(body: unknown, header: unknown): string {
  const key = requireIdempotencyKey(messageObject(body).idempotency_key);
  if (key !== requireIdempotencyKey(header)) throw messageError("操作标识不一致，请重试", 400, "MESSAGE_KEY_MISMATCH");
  return key;
}
export const messageFingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function messageText(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || [...value.trim()].length > 1000 || [...value].some(character => { const code = character.charCodeAt(0); return code < 32 && code !== 9 && code !== 10 && code !== 13; })) throw messageError("请输入 1–1000 字的消息");
  return value.trim();
}
export function messageSequence(value: unknown, allowZero = true): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) throw messageError("消息位置无效");
  return value;
}
export function messageTarget(value: unknown): MessageTarget {
  const data = messageObject(value);
  if (!["content", "product", "order", "after-sale", "generation"].includes(String(data.kind))) throw messageError("关联内容类型无效");
  if (data.commentId !== undefined && data.kind !== "content") throw messageError("评论必须关联作品");
  return { kind: data.kind as MessageTarget["kind"], id: requireCommerceUuid(data.id, "关联内容"), ...(data.commentId === undefined ? {} : { commentId: requireCommerceUuid(data.commentId, "评论") }) };
}
export function notificationCategory(type: string): "interaction" | "notification" {
  return ["content_follow", "content_like", "content_save", "content_comment", "content_reply"].includes(type) ? "interaction" : "notification";
}
export function notificationLabel(type: string): string {
  if (notificationCategory(type) === "interaction") return "互动";
  if (["order", "order_status", "store_fulfillment", "payment", "payment_succeeded", "payment_review", "refund", "after_sale"].includes(type)) return "订单";
  if (["content_publication", "content_moderation", "ai_generation", "ai_generation_completed", "creation", "generation_completed"].includes(type)) return "创作";
  return "系统";
}
export function notificationTarget(type: string, value: unknown): MessageTarget | null {
  const data = messageObject(value);
  const valid = (key: string) => typeof data[key] === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(String(data[key]));
  if (type === "after_sale" && valid("after_sale_id")) return { kind: "after-sale", id: String(data.after_sale_id) };
  if (valid("order_id")) return { kind: "order", id: String(data.order_id) };
  if (valid("creation_id")) return { kind: "content", id: String(data.creation_id), ...(valid("comment_id") ? { commentId: String(data.comment_id) } : {}) };
  if (valid("generation_id")) return { kind: "generation", id: String(data.generation_id) };
  if (valid("product_id")) return { kind: "product", id: String(data.product_id) };
  return null;
}
export function notificationTradeMeta(type: string, value: unknown): MessageTradeMeta | undefined {
  if (!["order", "order_status", "store_fulfillment", "payment", "payment_succeeded", "payment_review", "refund", "after_sale"].includes(type)) return undefined;
  const data = messageObject(value);
  const uuid = (key: string) => typeof data[key] === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(String(data[key])) ? String(data[key]) : undefined;
  const str = (key: string, max = 80) => typeof data[key] === "string" && data[key].trim() ? data[key].trim().slice(0, max) : undefined;
  const rawAmount = data.approved_amount ?? data.refund_amount ?? data.amount;
  const amount = typeof rawAmount === "number" && Number.isFinite(rawAmount) ? rawAmount : typeof rawAmount === "string" && rawAmount.trim() && Number.isFinite(Number(rawAmount)) ? Number(rawAmount) : undefined;
  const meta: MessageTradeMeta = {
    ...(uuid("order_id") ? { orderId: uuid("order_id") } : {}),
    ...(str("order_no") ? { orderNo: str("order_no") } : {}),
    ...(uuid("after_sale_id") ? { afterSaleId: uuid("after_sale_id") } : {}),
    ...(str("request_no") ? { requestNo: str("request_no") } : {}),
    ...(str("status") ? { status: str("status") } : {}),
    ...(str("reason") ? { reason: str("reason") } : {}),
    ...(uuid("after_sale_message_id") ? { afterSaleMessageId: uuid("after_sale_message_id") } : {}),
    ...(amount !== undefined ? { amount } : {}),
  };
  return Object.keys(meta).length ? meta : undefined;
}
export function inboxQuery(params: URLSearchParams, actorId: string): InboxQuery {
  const filter = params.get("filter") || "all", limit = Number(params.get("limit") || 30);
  if (!["all", "conversation", "interaction", "notification"].includes(filter) || !Number.isInteger(limit) || limit < 1 || limit > 50) throw messageError("消息分页参数无效");
  let cursor: InboxQuery["cursor"] = null;
  const raw = params.get("cursor");
  if (raw) {
    try {
      if (raw.length > 1200) throw Error();
      const data = messageObject(JSON.parse(Buffer.from(raw, "base64url").toString("utf8")));
      if (data.v !== 1 || data.actor !== actorId || data.filter !== filter || typeof data.at !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/u.test(data.at) || !Number.isFinite(Date.parse(data.at)) || typeof data.key !== "string" || !/^[cn]:[0-9a-f-]{36}$/u.test(data.key)) throw Error();
      cursor = { at: data.at, key: data.key };
    } catch { throw messageError("消息列表位置已失效，请刷新", 400, "MESSAGE_CURSOR_INVALID"); }
  }
  return { filter: filter as MessageFilter, limit, cursor };
}
export const inboxCursor = (actor: string, filter: MessageFilter, at: string, key: string) => Buffer.from(JSON.stringify({ v: 1, actor, filter, at, key })).toString("base64url");
