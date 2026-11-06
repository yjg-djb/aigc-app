import type { MobileApiClient, MobileApiRequestOptions } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { count, decodeContext, decodeConversation, decodeInbox, decodeMessage, decodeMessages, decodeNotice, decodeOpened, decodeRead, decodeSummary, identifier, record } from "./messageCenterDecoder.ts";
import type { MessageFilter, MessageTarget } from "./messageCenterTypes.ts";

export function createMessageCenterRepository(client: MobileApiClient, binding: string) {
  async function read<T>(path: string, decode: (v: unknown) => T): Promise<T> {
    const result = await client.requestWithMetadata<unknown>(`/api/messages/${path}`, { auth: "required", expectedSessionBinding: binding });
    if (result.status !== 200 || !result.requestId) throw new MobileApiError({ kind: "protocol", code: "MESSAGE_READ_UNVERIFIED", message: "消息读取未确认，请重试。" });
    return decode(result.data);
  }
  async function write<T>(path: string, key: string, method: MobileApiRequestOptions["method"], body: Record<string, unknown>, decode: (v: unknown) => T): Promise<T> {
    identifier(key);
    const result = await client.requestWithMetadata<unknown>(`/api/messages/${path}`, { auth: "required", expectedSessionBinding: binding, method, idempotencyKey: key, body: { ...body, idempotency_key: key } });
    if (result.status !== 200 || result.idempotencyKey !== key || result.idempotencyReplayed === null || !result.requestId) throw new MobileApiError({ kind: "protocol", code: "MESSAGE_WRITE_UNVERIFIED", message: "消息操作结果未确认，请重试核对。" });
    return decode(result.data);
  }
  const conversation = (id: string) => `conversations/${identifier(id)}`;
  return {
    summary: () => read("summary", decodeSummary),
    inbox: (filter: MessageFilter, cursor?: string | null) => read(`inbox?${new URLSearchParams({ filter, limit: "30", ...(cursor ? { cursor } : {}) })}`, decodeInbox),
    context: async (target: MessageTarget, noticeId?: string) => {
      const value = await read(`context?${new URLSearchParams({ kind: target.kind, id: identifier(target.id), ...(target.commentId ? { comment_id: identifier(target.commentId) } : {}), ...(noticeId ? { notice_id: identifier(noticeId) } : {}) })}`, decodeContext);
      if (value.target.kind !== target.kind || value.target.id !== target.id || value.target.commentId !== target.commentId || target.commentId && value.comment?.id !== target.commentId) throw mismatch();
      return value;
    },
    notice: async (id: string) => { const value = await read(`notifications/${identifier(id)}`, decodeNotice); if (value.id !== id) throw mismatch(); return value; },
    readNotice: (id: string, key: string) => write(`notifications/${identifier(id)}/read`, key, "PATCH", {}, value => { const result = decodeRead(value); if (record(value).id !== id) throw mismatch(); return result; }),
    readAll: (key: string) => write("read-all", key, "PATCH", {}, decodeRead),
    open: (target: MessageTarget, recipientId: string, key: string, noticeId?: string) => write("conversations", key, "POST", { target, recipientId: identifier(recipientId), ...(noticeId ? { noticeId: identifier(noticeId) } : {}) }, decodeOpened),
    conversation: async (id: string) => { const value = await read(conversation(id), decodeConversation); if (value.id !== id) throw mismatch(); return value; },
    messages: async (id: string, before?: number | null) => {
      const value = await read(`${conversation(id)}/messages${before ? `?before=${count(before)}` : ""}`, decodeMessages);
      if (value.items.some(item => item.conversationId !== id) || before && value.items.some(item => item.sequence >= before)) throw mismatch(); return value;
    },
    send: async (id: string, body: string, key: string) => {
      const receipt = await write(`${conversation(id)}/messages`, key, "POST", { body }, decodeMessage);
      if (receipt.conversationId !== id || !receipt.mine || receipt.body !== body) throw mismatch();
      const confirmed = await read(`${conversation(id)}/messages/${identifier(receipt.id)}`, decodeMessage);
      if (confirmed.id !== receipt.id || confirmed.conversationId !== id || !confirmed.mine || confirmed.body !== body || confirmed.sequence !== receipt.sequence) throw mismatch();
      return confirmed;
    },
    readConversation: (id: string, throughSequence: number, key: string) => write(`${conversation(id)}/read`, key, "PATCH", { throughSequence: count(throughSequence) }, value => {
      const row = record(value); if (row.id !== id || row.throughSequence !== throughSequence) throw mismatch(); return { id, throughSequence };
    }),
  };
}
function mismatch() { return new MobileApiError({ kind: "protocol", code: "MESSAGE_AUTHORITY_MISMATCH", message: "返回的消息与当前操作不一致，请重试核对。" }); }
export type MessageCenterRepository = ReturnType<typeof createMessageCenterRepository>;
