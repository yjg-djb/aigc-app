import { requireCommerceUuid } from "../context/commerce.ts";
import { inboxQuery, messageKey, messageObject, messageSequence, messageTarget, messageText, type MessageCenterRepository } from "../context/message-center.ts";

/** Transport-independent validation. Persistence is supplied by the composition root. */
export function createMessageCenterService(repository: MessageCenterRepository) {
  const uuid = (id: unknown) => requireCommerceUuid(id, "消息内容");
  return {
    summary: (actor: string) => repository.summary(actor),
    inbox: (actor: string, params: URLSearchParams) => repository.inbox(actor, inboxQuery(params, actor)),
    context: (actor: string, params: URLSearchParams) => {
      const commentId = params.get("comment_id"), noticeId = params.get("notice_id");
      return repository.context(actor, messageTarget({ kind: params.get("kind"), id: params.get("id"), ...(commentId ? { commentId } : {}) }), noticeId ? uuid(noticeId) : undefined);
    },
    notice: (actor: string, id: unknown) => repository.notice(actor, uuid(id)),
    readNotice: async (actor: string, id: unknown, body: unknown, header: unknown) => { const key = messageKey(body, header); return { key, result: await repository.readNotice(actor, uuid(id), key) }; },
    readAll: async (actor: string, body: unknown, header: unknown) => { const key = messageKey(body, header); return { key, result: await repository.readAll(actor, key) }; },
    open: async (actor: string, input: unknown, header: unknown) => {
      const body = messageObject(input), key = messageKey(body, header);
      return { key, result: await repository.open(actor, messageTarget(body.target), uuid(body.recipientId), key, body.noticeId === undefined ? undefined : uuid(body.noticeId)) };
    },
    detail: (actor: string, id: unknown) => repository.detail(actor, uuid(id)),
    messages: (actor: string, id: unknown, before: string | null) => repository.messages(actor, uuid(id), before === null ? null : messageSequence(Number(before), false)),
    getMessage: (actor: string, id: unknown, messageId: unknown) => repository.getMessage(actor, uuid(id), uuid(messageId)),
    send: async (actor: string, id: unknown, input: unknown, header: unknown) => {
      const body = messageObject(input), key = messageKey(body, header); return { key, result: await repository.send(actor, uuid(id), messageText(body.body), key) };
    },
    readConversation: async (actor: string, id: unknown, input: unknown, header: unknown) => {
      const body = messageObject(input), key = messageKey(body, header); return { key, result: await repository.readConversation(actor, uuid(id), messageSequence(body.throughSequence), key) };
    },
  };
}
