import { MobileApiError } from "../../platform/network/apiError.ts";
import type { ConversationDetail, ConversationMessage, ConversationPage, MessageContact, MessageContext, MessageInboxItem, MessageInboxPage, MessageNotice, MessageSummary, MessageTarget, MessageTradeMeta } from "./messageCenterTypes.ts";
const invalid = (): never => { throw new MobileApiError({ kind: "protocol", code: "MESSAGE_RESPONSE_INVALID", message: "消息返回格式不完整，请刷新后重试。" }); };
export const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : invalid();
const text = (v: unknown, max = 1000): string => typeof v === "string" && v.length <= max ? v : invalid();
export const identifier = (v: unknown): string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(v) ? v.toLowerCase() : invalid();
const flag = (v: unknown): boolean => typeof v === "boolean" ? v : invalid();
export const count = (v: unknown): number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : invalid();
const date = (v: unknown): string => typeof v === "string" && Number.isFinite(Date.parse(v)) ? v : invalid();
const list = <T>(v: unknown, decode: (v: unknown) => T, max: number): readonly T[] => Array.isArray(v) && v.length <= max ? v.map(decode) : invalid();
export function decodeTarget(value: unknown): MessageTarget {
  const row = record(value); if (!["content", "product", "order", "after-sale", "generation"].includes(String(row.kind))) invalid();
  return { kind: row.kind as MessageTarget["kind"], id: identifier(row.id), ...(row.commentId === undefined ? {} : { commentId: identifier(row.commentId) }) };
}
function decodeContact(value: unknown): MessageContact {
  const row = record(value); if (!["creator", "customer", "merchant"].includes(String(row.role))) invalid();
  return { id: identifier(row.id), name: text(row.name, 200), role: row.role as MessageContact["role"] };
}
export function decodeContext(value: unknown): MessageContext {
  const row = record(value); return { target: decodeTarget(row.target), title: text(row.title, 300), imageUrl: row.imageUrl === null ? null : text(row.imageUrl, 4096), contacts: list(row.contacts, decodeContact, 100),
    ...(row.orderId === undefined ? {} : { orderId: identifier(row.orderId) }),
    ...(row.comment === undefined ? {} : { comment: { id: identifier(record(row.comment).id), body: text(record(row.comment).body, 2000), authorName: text(record(row.comment).authorName, 200), status: record(row.comment).status === "active" || record(row.comment).status === "reviewing" ? record(row.comment).status as "active" | "reviewing" : invalid() } }) };
}
export function decodeSummary(value: unknown): MessageSummary {
  const row = record(value), result = { total: count(row.total), conversation: count(row.conversation), interaction: count(row.interaction), notification: count(row.notification) };
  if (result.total !== result.conversation + result.interaction + result.notification) invalid(); return result;
}
function decodeTradeMeta(value: unknown): MessageTradeMeta {
  const row = record(value);
  const amount = row.amount === undefined ? undefined : typeof row.amount === "number" && Number.isFinite(row.amount) ? row.amount : invalid();
  return {
    ...(row.orderId === undefined ? {} : { orderId: identifier(row.orderId) }),
    ...(row.orderNo === undefined ? {} : { orderNo: text(row.orderNo, 80) }),
    ...(row.afterSaleId === undefined ? {} : { afterSaleId: identifier(row.afterSaleId) }),
    ...(row.requestNo === undefined ? {} : { requestNo: text(row.requestNo, 80) }),
    ...(row.status === undefined ? {} : { status: text(row.status, 80) }),
    ...(row.reason === undefined ? {} : { reason: text(row.reason, 80) }),
    ...(row.afterSaleMessageId === undefined ? {} : { afterSaleMessageId: identifier(row.afterSaleMessageId) }),
    ...(amount === undefined ? {} : { amount }),
  };
}
export function decodeInbox(value: unknown): MessageInboxPage {
  const row = record(value), items = list(row.items, value => {
    const item = record(value);
    if (!["conversation", "notification"].includes(String(item.kind)) || !["conversation", "interaction", "notification"].includes(String(item.category)) || (item.kind === "conversation") !== (item.category === "conversation")) invalid();
    return {
      id: identifier(item.id), kind: item.kind as MessageInboxItem["kind"], category: item.category as MessageInboxItem["category"],
      title: text(item.title, 300), preview: text(item.preview, 2000), role: text(item.role, 80), unread: count(item.unread), updatedAt: date(item.updatedAt),
      ...(item.peerId == null ? {} : { peerId: identifier(item.peerId) }),
      ...(item.notificationType === undefined ? {} : { notificationType: text(item.notificationType, 80) }),
      ...(item.target === undefined ? {} : { target: item.target === null ? null : decodeTarget(item.target) }),
      ...(item.tradeMeta === undefined ? {} : { tradeMeta: decodeTradeMeta(item.tradeMeta) }),
    };
  }, 50);
  if (new Set(items.map(item => `${item.kind}:${item.id}`)).size !== items.length) invalid();
  return { items, nextCursor: row.nextCursor === null ? null : text(row.nextCursor, 1200), summary: decodeSummary(row.summary) };
}
export function decodeConversation(value: unknown): ConversationDetail {
  const row = record(value); return { id: identifier(row.id), peer: decodeContact(row.peer), context: row.context === null ? null : decodeContext(row.context), contextUnavailable: flag(row.contextUnavailable), canSend: flag(row.canSend) };
}
export function decodeMessage(value: unknown): ConversationMessage {
  const row = record(value), sequence = count(row.sequence); if (!sequence) invalid();
  return { id: identifier(row.id), conversationId: identifier(row.conversationId), sequence, mine: flag(row.mine), body: text(row.body, 2000), createdAt: date(row.createdAt) };
}
export function decodeMessages(value: unknown): ConversationPage {
  const row = record(value), items = list(row.items, decodeMessage, 40), nextBefore = row.nextBefore === null ? null : count(row.nextBefore), throughSequence = count(row.throughSequence);
  if (items.some((item, index) => index > 0 && item.sequence <= items[index - 1]!.sequence) || new Set(items.map(item => item.id)).size !== items.length
    || throughSequence !== (items.at(-1)?.sequence ?? 0) || nextBefore !== null && nextBefore !== items[0]?.sequence) invalid();
  return { items, nextBefore, throughSequence };
}
export function decodeNotice(value: unknown): MessageNotice {
  const row = record(value); if (!["interaction", "notification"].includes(String(row.category))) invalid();
  return { id: identifier(row.id), title: text(row.title, 160), body: text(row.body), type: text(row.type, 80), category: row.category as MessageNotice["category"], createdAt: date(row.createdAt), isRead: flag(row.isRead), target: row.target === null ? null : decodeTarget(row.target) };
}
export function decodeRead(value: unknown) { if (record(value).read !== true) invalid(); return { read: true as const }; }
export function decodeOpened(value: unknown) { return { id: identifier(record(value).id) }; }
