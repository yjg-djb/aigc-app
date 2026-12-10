import type { Database, QueryExecutor } from "../../core/database.ts";
import {
  inboxCursor, messageError, messageFingerprint, notificationCategory, notificationLabel, notificationTarget, notificationTradeMeta,
  type ConversationDetail, type ConversationMessage, type ConversationPage, type InboxQuery, type MessageInboxItem,
  type MessageInboxPage, type MessageMutation, type MessageNotice, type MessageSummary, type MessageTarget,
} from "../../context/message-center.ts";
import { messageDatabaseError,messageReadTable,mutateMemberMessage,usesMemberMessages } from "./message-member-runtime.ts";
import { assertMessageCenterSchema,MESSAGE_CENTER_SCHEMA } from "./message-center-schema.ts";
import { resolveMessageContext } from "./message-center-context.ts";

type Row = Record<string, unknown>;
const iso = (value: unknown) => value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
const missing = () => messageError("消息不存在或当前账号无权查看", 404, "MESSAGE_NOT_FOUND");
const interactions = "('content_follow','content_like','content_save','content_comment','content_reply')";
const nonSilentTradeNotice = `not (
  type in ('order','payment','payment_succeeded')
  or (type='order_status' and (coalesce(data->>'reason','')='buyer_cancelled' or (coalesce(data->>'status','')='cancelled' and body like '%买家主动取消%') or title ~ '(订单已创建|支付已确认|支付成功|等待支付)'))
  or (type='store_fulfillment' and (coalesce(data->>'status','')='processing' or coalesce(data->>'reason','')='buyer_confirmed' or title ~ '(开始处理|制作中|已确认收货)'))
  or (type='after_sale' and coalesce(data->>'after_sale_message_id','')='' and title<>'收到新的售后申请' and (coalesce(data->>'status','') in ('pending_merchant','approved_pending_refund','refund_processing','return_in_transit','inspecting_return','replacement_pending','pending_platform','withdrawn') or (coalesce(data->>'status','')='' and title ~ '(售后申请已提交|退款处理中|退款已发起|商家已同意|已撤销)')))
)`;
function message(row: Row, actor: string): ConversationMessage {
  return { id: String(row.id), conversationId: String(row.conversation_id), sequence: Number(row.sequence), mine: row.sender_id === actor, body: String(row.body), createdAt: iso(row.created_at) };
}
async function setActor(tx: QueryExecutor, actor: string) {
  await tx.query("select set_config('app.account_id',$1,true)", [actor]);
  if(usesMemberMessages()){
    try{
      const result=(await tx.query<{checksum:string}>("select ido_consumer_messages.start_session() checksum")).rows[0];
      if(result?.checksum!==MESSAGE_CENTER_SCHEMA)throw messageError("消息数据结构校验失败",503,"MESSAGE_CENTER_SCHEMA_MISMATCH");
      return;
    }catch(error){messageDatabaseError(error);}
  }
  await assertMessageCenterSchema(tx);
  const profile = (await tx.query("select id from public.profiles where id=$1::uuid and account_status='active' for share", [actor])).rows[0];
  if (!profile) throw messageError("当前账号不可使用消息服务，请重新核对账号状态", 403, "MESSAGE_ACCOUNT_UNAVAILABLE");
}
async function membership(tx: QueryExecutor, actor: string, id: string, lock = false): Promise<Row> {
  const row = (await tx.query<Row>(`select c.*,p.read_sequence from ${messageReadTable("conversations")} c
    join ${messageReadTable("participants")} p on p.conversation_id=c.id and p.user_id=$2::uuid
    where c.id=$1::uuid and $2::uuid in(c.a,c.b)${lock ? " for update of c" : ""}`, [id, actor])).rows[0];
  if (!row) throw missing();
  return row;
}
async function summary(tx: QueryExecutor, actor: string): Promise<MessageSummary> {
  const row = (await tx.query<{ conversation: number; interaction: number; notification: number }>(`select
    (select count(*)::int from ${messageReadTable("messages")} m join ${messageReadTable("participants")} p on p.conversation_id=m.conversation_id
      where p.user_id=$1::uuid and m.sequence>p.read_sequence and m.sender_id<>$1::uuid) conversation,
    (select count(*)::int from ${messageReadTable("notifications")} where user_id=$1::uuid and not is_read and type in ${interactions}) interaction,
    (select count(*)::int from ${messageReadTable("notifications")} where user_id=$1::uuid and not is_read and type not in ${interactions} and ${nonSilentTradeNotice}) notification`, [actor])).rows[0];
  if (!row) throw messageError("未读消息读取失败", 503, "MESSAGE_SUMMARY_UNAVAILABLE");
  return { ...row, total: row.conversation + row.interaction + row.notification };
}
async function mutation<T>(tx: QueryExecutor, actor: string, key: string, operation: string, input: unknown, conversationId: string | null, write: () => Promise<T>): Promise<MessageMutation<T>> {
  await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`message-command:${actor}:${key}`]);
  const fingerprint = messageFingerprint({ operation, input });
  const previous = (await tx.query<{ fingerprint: string; result: T }>("select fingerprint,result from message_center.receipts where user_id=$1::uuid and key=$2::uuid", [actor, key])).rows[0];
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw messageError("此操作标识已用于其他消息，请勿重复使用", 409, "MESSAGE_IDEMPOTENCY_CONFLICT");
    return { item: previous.result, replayed: true };
  }
  const result = await write();
  await tx.query("insert into message_center.receipts(user_id,key,conversation_id,operation,fingerprint,result) values($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::jsonb)", [actor, key, conversationId, operation, fingerprint, JSON.stringify(result)]);
  return { item: result, replayed: false };
}
async function markMemberRead<T>(tx: QueryExecutor, key: string, id: string | null): Promise<MessageMutation<T>> {
  const operation = id === null ? "read-all" : "notice-read";
  const fingerprint = messageFingerprint({ operation, input: id === null ? {} : { id } });
  try {
    const result = await tx.query<MessageMutation<T>>("select * from ido_consumer_messages.mark_read($1,$2,$3,$4)", [operation, id, key, fingerprint]);
    if (!result.rows[0]) throw Error("MESSAGE_RESULT_MISSING");
    return result.rows[0];
  } catch (error) {
    return messageDatabaseError(error);
  }
}
export function createMessageCenterRepository(database: Database) {
  const run = <T>(actor: string, fn: (tx: QueryExecutor) => Promise<T>) => database.run(async tx => { await setActor(tx, actor); return fn(tx); });
  return {
    summary: (actor: string) => run(actor, tx => summary(tx, actor)),
    context: (actor: string, target: MessageTarget, noticeId?: string) => run(actor, tx => resolveMessageContext(tx, actor, target, noticeId)),
    inbox: (actor: string, query: InboxQuery): Promise<MessageInboxPage> => run(actor, async tx => {
      const rows = (await tx.query<Row>(`with inbox as (
        select c.id,'c:'||c.id::text as key,'conversation' as kind,'conversation' as category,
          coalesce(nullif(peer.display_name,''),'用户') as title,case when coalesce(preferences.include_message_preview,true) then coalesce(last.body,'开始沟通') else '打开会话查看消息' end as preview,
          case when peer.account_status<>'active' then '不可用' else case (case when c.a=$1::uuid then c.b_role else c.a_role end) when 'merchant' then '商家' when 'creator' then '创作者' else '客户' end end as role,
          (select count(*)::int from ${messageReadTable("messages")} m where m.conversation_id=c.id and m.sequence>p.read_sequence and m.sender_id<>$1::uuid) unread,
          c.updated_at as at,
          peer.id::text as peer_id,
          null::text as notice_type,
          null::jsonb as notice_data
        from ${messageReadTable("conversations")} c join ${messageReadTable("participants")} p on p.conversation_id=c.id and p.user_id=$1::uuid
        join ${messageReadTable("profiles")} peer on peer.id=case when c.a=$1::uuid then c.b else c.a end
        left join ${messageReadTable("notification_preferences")} preferences on preferences.user_id=$1::uuid
        left join lateral(select body from ${messageReadTable("messages")} where conversation_id=c.id order by sequence desc limit 1) last on true
        union all
        select n.id,'n:'||n.id::text,'notification',case when n.type in ${interactions} then 'interaction' else 'notification' end,
          n.title,n.body,n.type,case when n.is_read then 0 else 1 end,n.created_at,null::text as peer_id,
          n.type as notice_type,n.data as notice_data from ${messageReadTable("notifications")} n
        where n.user_id=$1::uuid and (n.type in ${interactions} or ${nonSilentTradeNotice})
      ) select *,to_char(at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') cursor_at from inbox
        where ($2='all' or category=$2) and ($3::timestamptz is null or (at,key)<($3::timestamptz,$4::text))
        order by at desc,key desc limit $5`, [actor, query.filter, query.cursor?.at ?? null, query.cursor?.key ?? null, query.limit + 1])).rows;
      const selected = rows.slice(0, query.limit), last = selected.at(-1);
      const items: MessageInboxItem[] = selected.map(row => {
        const noticeType = row.kind === "notification" && typeof row.notice_type === "string" ? row.notice_type : undefined;
        const target = noticeType ? notificationTarget(noticeType, row.notice_data) : undefined;
        const tradeMeta = noticeType ? notificationTradeMeta(noticeType, row.notice_data) : undefined;
        return {
          id: String(row.id), kind: row.kind as MessageInboxItem["kind"], category: row.category as MessageInboxItem["category"],
          title: String(row.title), preview: String(row.preview), role: row.kind === "notification" ? notificationLabel(String(row.role)) : String(row.role), unread: Number(row.unread), updatedAt: iso(row.at),
          ...(row.peer_id ? { peerId: String(row.peer_id) } : {}),
          ...(noticeType ? { notificationType: noticeType, target: target ?? null } : {}),
          ...(tradeMeta ? { tradeMeta } : {}),
        };
      });
      return { items, nextCursor: rows.length > query.limit && last ? inboxCursor(actor, query.filter, String(last.cursor_at), String(last.key)) : null, summary: await summary(tx, actor) };
    }),
    notice: (actor: string, id: string): Promise<MessageNotice> => run(actor, async tx => {
      const row = (await tx.query<Row>(`select id,type,title,body,data,is_read,created_at from ${messageReadTable("notifications")} where id=$1::uuid and user_id=$2::uuid`, [id, actor])).rows[0];
      if (!row) throw missing();
      return { id, title: String(row.title), body: String(row.body), type: String(row.type), category: notificationCategory(String(row.type)), createdAt: iso(row.created_at), isRead: Boolean(row.is_read), target: notificationTarget(String(row.type), row.data) };
    }),
    readNotice: (actor: string, id: string, key: string) => run(actor, tx => usesMemberMessages() ? markMemberRead<{id:string;read:true}>(tx,key,id) : mutation(tx, actor, key, "notice-read", { id }, null, async () => {
      const row = (await tx.query("update public.notifications set is_read=true,read_at=coalesce(read_at,clock_timestamp()) where id=$1::uuid and user_id=$2::uuid returning id", [id, actor])).rows[0];
      if (!row) throw missing();
      return { id, read: true as const };
    })),
    readAll: (actor: string, key: string) => run(actor, tx => usesMemberMessages() ? markMemberRead<{read:true}>(tx,key,null) : mutation(tx, actor, key, "read-all", {}, null, async () => {
      // One statement snapshot: arrivals committed after this starts stay unread. A replay never expands it.
      await tx.query(`with seen as materialized(select p.conversation_id,max(m.sequence) through_sequence
        from message_center.participants p join message_center.messages m on m.conversation_id=p.conversation_id
        where p.user_id=$1::uuid group by p.conversation_id), chats as (
        update message_center.participants p set read_sequence=greatest(p.read_sequence,seen.through_sequence)
        from seen where p.user_id=$1::uuid and p.conversation_id=seen.conversation_id returning p.conversation_id)
        update public.notifications set is_read=true,read_at=clock_timestamp() where user_id=$1::uuid and not is_read`, [actor]);
      return { read: true as const };
    })),
    open: (actor: string, target: MessageTarget, recipient: string, key: string, noticeId?: string) => run(actor, async tx => {
      if(usesMemberMessages() && (target.kind==="content"||target.kind==="product"||target.kind==="order")){
        return mutateMemberMessage<{id:string}>(tx,key,{op:"open",id:target.id,kind:target.kind,recipient,notice:noticeId,comment:target.commentId});
      }
      if (!["content", "product", "order"].includes(target.kind)) throw messageError("请从对应业务页面继续沟通", 409, "MESSAGE_CONTEXT_NOT_CHAT");
      const context = await resolveMessageContext(tx, actor, target, noticeId);
      const recipientRole = context.contacts.find(contact => contact.id === recipient)?.role;
      if (!recipientRole) throw messageError("当前内容不可与此账号建立会话", 403, "MESSAGE_RECIPIENT_NOT_ALLOWED");
      const actorRole = recipientRole === "customer" ? target.kind === "content" ? "creator" : "merchant" : "customer";
      const available = (await tx.query("select id from public.profiles where id=$1::uuid and account_status='active' for share", [recipient])).rows[0];
      if (!available) throw messageError("对方账号目前不可接收消息", 409, "MESSAGE_PEER_UNAVAILABLE");
      const result = await mutation(tx, actor, key, "open", { kind: target.kind, id: target.id, recipient, noticeId: noticeId ?? null }, null, async () => {
        const [a, b] = [actor, recipient].sort();
        const row = (await tx.query<{ id: string }>(`insert into message_center.conversations(a,b,context_type,context_id,a_role,b_role) values($1::uuid,$2::uuid,$3,$4::uuid,$5,$6)
          on conflict(a,b,context_type,context_id) do update set context_id=excluded.context_id returning id`, [a, b, target.kind, target.id, a === actor ? actorRole : recipientRole, b === actor ? actorRole : recipientRole])).rows[0]!;
        await tx.query("insert into message_center.participants(conversation_id,user_id) values($1::uuid,$2::uuid),($1::uuid,$3::uuid) on conflict do nothing", [row.id, a, b]);
        return { id: row.id };
      });
      // Tie the open receipt to the conversation, so erasing either participant removes its projection too.
      await tx.query("update message_center.receipts set conversation_id=$3::uuid where user_id=$1::uuid and key=$2::uuid and conversation_id is null", [actor, key, result.item.id]);
      return result;
    }),
    detail: (actor: string, id: string): Promise<ConversationDetail> => run(actor, async tx => {
      const conversation = await membership(tx, actor, id);
      const peerId = String(conversation.a === actor ? conversation.b : conversation.a);
      const peer = (await tx.query<Row>(`select display_name,account_status from ${messageReadTable("profiles")} where id=$1::uuid`, [peerId])).rows[0];
      if (!peer) throw missing();
      let context: Awaited<ReturnType<typeof resolveMessageContext>> | null;
      try { context = await resolveMessageContext(tx, actor, { kind: conversation.context_type as MessageTarget["kind"], id: String(conversation.context_id) }); }
      catch (error) { if ((error as { code?: string }).code !== "MESSAGE_TARGET_UNAVAILABLE") throw error; context = null; }
      return { id, peer: { id: peerId, name: String(peer.display_name || "用户"), role: (conversation.a === actor ? conversation.b_role : conversation.a_role) as ConversationDetail["peer"]["role"] }, context,
        contextUnavailable: !context, canSend: peer.account_status === "active" };
    }),
    messages: (actor: string, id: string, before: number | null): Promise<ConversationPage> => run(actor, async tx => {
      await membership(tx, actor, id);
      const rows = (await tx.query<Row>(`select * from ${messageReadTable("messages")} where conversation_id=$1::uuid and ($2::bigint is null or sequence<$2::bigint) order by sequence desc limit 41`, [id, before])).rows;
      const selected = rows.slice(0, 40);
      return { items: [...selected].reverse().map(row => message(row, actor)), nextBefore: rows.length > 40 ? Number(selected.at(-1)!.sequence) : null, throughSequence: Number(selected[0]?.sequence ?? 0) };
    }),
    getMessage: (actor: string, id: string, messageId: string): Promise<ConversationMessage> => run(actor, async tx => {
      await membership(tx, actor, id);
      const row = (await tx.query<Row>(`select * from ${messageReadTable("messages")} where conversation_id=$1::uuid and id=$2::uuid`, [id, messageId])).rows[0];
      if (!row) throw missing(); return message(row, actor);
    }),
    send: (actor: string, id: string, body: string, key: string): Promise<MessageMutation<ConversationMessage>> => run(actor, async tx => {
      if(usesMemberMessages())return mutateMemberMessage<ConversationMessage>(tx,key,{op:"send",id,body});
      await membership(tx, actor, id);
      return mutation(tx, actor, key, "send", { id, body }, id, async () => {
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`message-send-rate:${actor}`]);
        const conversation = await membership(tx, actor, id, true);
        const peerId = conversation.a === actor ? conversation.b : conversation.a;
        const peer = (await tx.query("select id from public.profiles where id=$1::uuid and account_status='active' for share", [peerId])).rows[0];
        if (!peer) throw messageError("对方账号目前不可接收消息", 409, "MESSAGE_PEER_UNAVAILABLE");
        const rate = (await tx.query<{ count: number }>("select count(*)::int count from message_center.messages where sender_id=$1::uuid and created_at>clock_timestamp()-interval '1 minute'", [actor])).rows[0]!.count;
        if (rate >= 60) throw messageError("发送太频繁，请稍后再试", 429, "MESSAGE_RATE_LIMITED");
        const sequence = (await tx.query<{ next_sequence: string }>("update message_center.conversations set next_sequence=next_sequence+1,updated_at=clock_timestamp() where id=$1::uuid returning next_sequence", [id])).rows[0]!.next_sequence;
        const row = (await tx.query<Row>("insert into message_center.messages(conversation_id,sequence,sender_id,body) values($1::uuid,$2::bigint,$3::uuid,$4) returning *", [id, sequence, actor, body])).rows[0]!;
        return message(row, actor);
      });
    }),
    readConversation: (actor: string, id: string, through: number, key: string) => run(actor, async tx => {
      if(usesMemberMessages())return mutateMemberMessage<{id:string;throughSequence:number}>(tx,key,{op:"conversation-read",id,through});
      const conversation = await membership(tx, actor, id);
      if (through > Number(conversation.next_sequence)) throw messageError("消息位置已变化，请刷新后重试");
      return mutation(tx, actor, key, "conversation-read", { id, through }, id, async () => {
        await tx.query("update message_center.participants set read_sequence=greatest(read_sequence,$3::bigint) where conversation_id=$1::uuid and user_id=$2::uuid", [id, actor, through]);
        return { id, throughSequence: through };
      });
    }),
  };
}
