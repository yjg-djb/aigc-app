import type { Database, QueryExecutor } from "../../core/database.ts";
import {
  storeInboxError,
  type StoreInboxAfterSaleContext,
  type StoreInboxConversationSummary,
  type StoreInboxListQuery,
  type StoreInboxListResponse,
  type StoreInboxMessage,
  type StoreInboxMutation,
  type StoreInboxOrderContext,
  type StoreInboxRepository,
  type StoreInboxThreadResponse,
} from "../../context/store-inbox.ts";

type Row = Record<string, unknown>;

const iso = (value: unknown): string =>
  value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();

function mapConversation(row: Row): StoreInboxConversationSummary {
  return {
    id: String(row.id),
    buyer_id: String(row.buyer_id),
    buyer_name: String(row.buyer_name || "买家"),
    context_type: row.context_type === "order" ? "order" : "product",
    context_id: String(row.context_id),
    context_title: String(row.context_title || "店铺咨询"),
    context_image: row.context_image ? String(row.context_image) : null,
    order_id: row.order_id ? String(row.order_id) : null,
    order_no: row.order_no ? String(row.order_no) : null,
    order_status: row.order_status ? String(row.order_status) : null,
    after_sale_id: row.after_sale_id ? String(row.after_sale_id) : null,
    after_sale_no: row.after_sale_no ? String(row.after_sale_no) : null,
    after_sale_status: row.after_sale_status ? String(row.after_sale_status) : null,
    last_message: String(row.last_message || "暂无消息"),
    unread_count: Number(row.unread_count ?? 0),
    next_sequence: Number(row.next_sequence ?? 0),
    read_sequence: Number(row.read_sequence ?? 0),
    can_send: row.can_send !== false,
    updated_at: iso(row.updated_at),
  };
}

function mapMessage(row: Row, merchantUserId: string): StoreInboxMessage {
  const mine = String(row.sender_id) === merchantUserId;
  return {
    id: String(row.id),
    conversation_id: String(row.conversation_id),
    sequence: Number(row.sequence),
    sender_role: mine ? "merchant" : "customer",
    mine,
    body: String(row.body ?? ""),
    created_at: iso(row.created_at),
  };
}

function mapManagedError(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("STORE_INBOX_SCHEMA_MISSING")) {
    throw storeInboxError("消息中心数据结构尚未安装，请联系管理员完成初始化", 503, "MESSAGE_CENTER_SCHEMA_REQUIRED");
  }
  if (message.includes("STORE_INBOX_NOT_FOUND")) {
    throw storeInboxError("客服会话不存在或不属于当前店铺", 404, "STORE_INBOX_NOT_FOUND");
  }
  if (message.includes("STORE_INBOX_ORDER_NOT_FOUND")) {
    throw storeInboxError("订单不存在或不属于当前店铺", 404, "STORE_INBOX_ORDER_NOT_FOUND");
  }
  if (message.includes("STORE_INBOX_PEER_UNAVAILABLE")) {
    throw storeInboxError("对方账号目前不可接收消息", 409, "STORE_INBOX_PEER_UNAVAILABLE");
  }
  if (message.includes("STORE_INBOX_RATE_LIMITED")) {
    throw storeInboxError("发送太频繁，请稍后再试", 429, "STORE_INBOX_RATE_LIMITED");
  }
  if (message.includes("STORE_INBOX_IDEMPOTENCY_CONFLICT")) {
    throw storeInboxError("此操作标识已用于其他消息，请勿重复使用", 409, "STORE_INBOX_IDEMPOTENCY_CONFLICT");
  }
  throw error;
}

async function resolveActiveStore(tx: QueryExecutor, actorId: string): Promise<{ readonly id: string; readonly owner_id: string }> {
  const direct = (await tx.query<{ id: string; owner_id: string }>(
    `select s.id::text as id, s.owner_id::text as owner_id
     from public.stores s
     where s.status = 'active'
       and (s.owner_id = $1::uuid or exists (
         select 1 from public.management_accounts ma
         where ma.id = $1::uuid and ma.store_id = s.id and ma.status = 'active' and ma.account_domain = 'store'
       ))
     order by case when s.owner_id = $1::uuid then 0 else 1 end
     limit 1`,
    [actorId],
  )).rows[0];
  if (!direct) {
    throw storeInboxError("未找到当前账号对应的有效店铺", 403, "STORE_INBOX_STORE_REQUIRED");
  }
  return direct;
}

async function hasMessageCenter(tx: QueryExecutor): Promise<boolean> {
  const row = (await tx.query<{ present: boolean }>("select to_regclass('message_center.conversations') is not null as present")).rows[0];
  return Boolean(row?.present);
}

const CONVERSATION_SELECT_SQL = `
  with store_chats as (
    select
      c.id,
      c.context_type,
      c.context_id,
      c.next_sequence,
      c.updated_at,
      case when c.a = $2::uuid then c.b else c.a end as buyer_id,
      coalesce(p.read_sequence, 0) as read_sequence,
      coalesce(nullif(buyer.display_name, ''), '买家') as buyer_name,
      (buyer.account_status = 'active') as can_send,
      coalesce(
        case when c.context_type = 'order' then '订单 ' || o_direct.order_no else prod.name end,
        '店铺咨询'
      ) as context_title,
      case when c.context_type = 'order' then o_item.product_image else prod.cover_url end as context_image,
      coalesce(o_direct.id, o_latest.id) as order_id,
      coalesce(o_direct.order_no, o_latest.order_no) as order_no,
      coalesce(f_direct.status, f_latest.status) as order_status,
      as_active.id as after_sale_id,
      as_active.request_no as after_sale_no,
      as_active.status as after_sale_status,
      coalesce(last_msg.body, '暂无消息') as last_message,
      (
        select count(*)::int from message_center.messages m
        where m.conversation_id = c.id
          and m.sequence > coalesce(p.read_sequence, 0)
          and m.sender_id <> $2::uuid
      ) as unread_count
    from message_center.conversations c
    left join message_center.participants p on p.conversation_id = c.id and p.user_id = $2::uuid
    join public.profiles buyer on buyer.id = case when c.a = $2::uuid then c.b else c.a end
    left join public.products prod on c.context_type = 'product' and prod.id = c.context_id and prod.store_id = $1::uuid
    left join public.orders o_direct on c.context_type = 'order' and o_direct.id = c.context_id
    left join public.order_fulfillments f_direct on f_direct.order_id = o_direct.id and f_direct.store_id = $1::uuid
    left join lateral (
      select oi.product_image from public.order_items oi
      where oi.order_id = o_direct.id and oi.store_id = $1::uuid
      order by oi.created_at asc limit 1
    ) o_item on c.context_type = 'order'
    left join lateral (
      select o2.id, o2.order_no, f2.status
      from public.orders o2
      join public.order_fulfillments f2 on f2.order_id = o2.id and f2.store_id = $1::uuid
      where o2.user_id = case when c.a = $2::uuid then c.b else c.a end
      order by o2.created_at desc limit 1
    ) o_latest on c.context_type = 'product'
    left join lateral (
      select f2.status
      from public.order_fulfillments f2
      where f2.order_id = o_latest.id and f2.store_id = $1::uuid
      limit 1
    ) f_latest on c.context_type = 'product'
    left join lateral (
      select asr.id, asr.request_no, asr.status
      from public.after_sale_requests asr
      where asr.store_id = $1::uuid
        and asr.user_id = case when c.a = $2::uuid then c.b else c.a end
        and asr.status not in ('closed', 'cancelled', 'rejected', 'refund_confirmed', 'completed')
      order by asr.updated_at desc limit 1
    ) as_active on true
    left join lateral (
      select m.body from message_center.messages m
      where m.conversation_id = c.id
      order by m.sequence desc limit 1
    ) last_msg on true
    where $2::uuid in (c.a, c.b)
      and (
        (c.context_type = 'product' and prod.id is not null)
        or (c.context_type = 'order' and f_direct.id is not null)
      )
  )
`;

async function readContextSidebar(
  tx: QueryExecutor,
  storeId: string,
  orderId: string | null,
  afterSaleId: string | null,
): Promise<{ readonly orderContext: StoreInboxOrderContext | null; readonly afterSaleContext: StoreInboxAfterSaleContext | null }> {
  let orderContext: StoreInboxOrderContext | null = null;
  if (orderId) {
    const orderRow = (await tx.query<Row>(
      `select o.id::text as order_id, o.order_no, f.id::text as fulfillment_id, f.status as fulfillment_status,
              coalesce(f.subtotal_amount, o.total_amount)::numeric as total_amount,
              f.tracking_company, f.tracking_number, o.created_at
       from public.orders o
       left join public.order_fulfillments f on f.order_id = o.id and f.store_id = $2::uuid
       where o.id = $1::uuid`,
      [orderId, storeId],
    )).rows[0];
    if (orderRow) {
      const itemsRows = (await tx.query<Row>(
        `select oi.product_name, oi.product_image, oi.quantity, oi.line_total,
                (oi.customization_snapshot is not null and oi.customization_snapshot <> '{}'::jsonb) as has_customization
         from public.order_items oi
         where oi.order_id = $1::uuid and oi.store_id = $2::uuid
         order by oi.created_at asc`,
        [orderId, storeId],
      )).rows;
      orderContext = {
        order_id: String(orderRow.order_id),
        order_no: String(orderRow.order_no),
        fulfillment_id: orderRow.fulfillment_id ? String(orderRow.fulfillment_id) : null,
        fulfillment_status: orderRow.fulfillment_status ? String(orderRow.fulfillment_status) : null,
        total_amount: Number(orderRow.total_amount ?? 0),
        tracking_company: orderRow.tracking_company ? String(orderRow.tracking_company) : null,
        tracking_number: orderRow.tracking_number ? String(orderRow.tracking_number) : null,
        created_at: iso(orderRow.created_at),
        items: itemsRows.map(item => ({
          product_name: String(item.product_name ?? ""),
          product_image: item.product_image ? String(item.product_image) : null,
          quantity: Number(item.quantity ?? 1),
          line_total: Number(item.line_total ?? 0),
          has_customization: Boolean(item.has_customization),
        })),
      };
    }
  }
  let afterSaleContext: StoreInboxAfterSaleContext | null = null;
  if (afterSaleId) {
    const asRow = (await tx.query<Row>(
      `select id::text, request_no, request_type, status, requested_amount, reason_code, created_at
       from public.after_sale_requests
       where id = $1::uuid and store_id = $2::uuid`,
      [afterSaleId, storeId],
    )).rows[0];
    if (asRow) {
      afterSaleContext = {
        id: String(asRow.id),
        request_no: String(asRow.request_no),
        request_type: String(asRow.request_type),
        status: String(asRow.status),
        requested_amount: Number(asRow.requested_amount ?? 0),
        reason_code: String(asRow.reason_code ?? ""),
        created_at: iso(asRow.created_at),
      };
    }
  }
  return { orderContext, afterSaleContext };
}

export function createPostgresStoreInboxRepository(database: Database, managed = false): StoreInboxRepository {
  return {
    listConversations(actorId: string, query: StoreInboxListQuery): Promise<StoreInboxListResponse> {
      return database.run(async tx => {
        if (managed) {
          try {
            const row = (await tx.query<{ payload: StoreInboxListResponse }>(
              "select ido_management_ops.store_inbox_list($1, $2, $3) as payload",
              [query.filter, query.q || null, query.limit],
            )).rows[0];
            return row?.payload ?? { items: [], unread_total: 0, total: 0, schema_ready: false };
          } catch (error) {
            mapManagedError(error);
          }
        }
        if (!(await hasMessageCenter(tx))) {
          return { items: [], unread_total: 0, total: 0, schema_ready: false };
        }
        const store = await resolveActiveStore(tx, actorId);
        await tx.query("select set_config('app.account_id', $1, true)", [store.owner_id]);
        const pattern = query.q ? `%${query.q.replace(/[%_\\]/gu, "\\$&")}%` : null;
        const rows = (await tx.query<Row>(
          `${CONVERSATION_SELECT_SQL}
           select *, (select coalesce(sum(unread_count), 0)::int from store_chats) as total_unread,
                  (select count(*)::int from store_chats) as total_chats
           from store_chats
           where ($3 = 'all' or ($3 = 'unread' and unread_count > 0) or ($3 = 'after_sale' and after_sale_id is not null))
             and ($4::text is null or buyer_name ilike $4 escape '\\' or context_title ilike $4 escape '\\' or coalesce(order_no, '') ilike $4 escape '\\' or last_message ilike $4 escape '\\')
           order by (unread_count > 0) desc, updated_at desc, id desc
           limit $5`,
          [store.id, store.owner_id, query.filter, pattern, query.limit],
        )).rows;
        const fallbackTotals = rows[0]
          ? null
          : (await tx.query<{ total_unread: number; total_chats: number }>(
              `${CONVERSATION_SELECT_SQL}
               select coalesce(sum(unread_count), 0)::int as total_unread, count(*)::int as total_chats from store_chats`,
              [store.id, store.owner_id],
            )).rows[0] ?? { total_unread: 0, total_chats: 0 };
        const unreadTotal = rows[0] ? Number(rows[0].total_unread ?? 0) : Number(fallbackTotals?.total_unread ?? 0);
        const totalChats = rows[0] ? Number(rows[0].total_chats ?? 0) : Number(fallbackTotals?.total_chats ?? 0);
        return {
          items: rows.map(mapConversation),
          unread_total: unreadTotal,
          total: totalChats,
          schema_ready: true,
        };
      });
    },

    getThread(actorId: string, conversationId: string, before: number | null): Promise<StoreInboxThreadResponse> {
      return database.run(async tx => {
        if (managed) {
          try {
            const row = (await tx.query<{ payload: StoreInboxThreadResponse }>(
              "select ido_management_ops.store_inbox_thread($1::uuid, $2::bigint) as payload",
              [conversationId, before],
            )).rows[0];
            if (!row?.payload) throw storeInboxError("客服会话不存在或不属于当前店铺", 404, "STORE_INBOX_NOT_FOUND");
            return row.payload;
          } catch (error) {
            mapManagedError(error);
          }
        }
        if (!(await hasMessageCenter(tx))) {
          throw storeInboxError("消息中心数据结构尚未安装", 503, "MESSAGE_CENTER_SCHEMA_REQUIRED");
        }
        const store = await resolveActiveStore(tx, actorId);
        await tx.query("select set_config('app.account_id', $1, true)", [store.owner_id]);
        const convRow = (await tx.query<Row>(
          `${CONVERSATION_SELECT_SQL} select * from store_chats where id = $3::uuid`,
          [store.id, store.owner_id, conversationId],
        )).rows[0];
        if (!convRow) throw storeInboxError("客服会话不存在或不属于当前店铺", 404, "STORE_INBOX_NOT_FOUND");
        const msgRows = (await tx.query<Row>(
          `select id::text, conversation_id::text, sequence, sender_id::text, body, created_at
           from message_center.messages
           where conversation_id = $1::uuid and ($2::bigint is null or sequence < $2::bigint)
           order by sequence desc limit 51`,
          [conversationId, before],
        )).rows;
        const selected = msgRows.slice(0, 50);
        const conversation = mapConversation(convRow);
        const { orderContext, afterSaleContext } = await readContextSidebar(
          tx,
          store.id,
          conversation.order_id,
          conversation.after_sale_id,
        );
        return {
          conversation,
          items: [...selected].reverse().map(row => mapMessage(row, store.owner_id)),
          through_sequence: Number(selected[0]?.sequence ?? conversation.next_sequence),
          next_before: msgRows.length > 50 ? Number(selected.at(-1)!.sequence) : null,
          order_context: orderContext,
          after_sale_context: afterSaleContext,
        };
      });
    },

    sendReply(actorId: string, conversationId: string, body: string, idempotencyKey: string, fingerprint: string): Promise<StoreInboxMutation<StoreInboxMessage>> {
      return database.run(async tx => {
        if (managed) {
          try {
            const row = (await tx.query<{ item: StoreInboxMessage; replayed: boolean }>(
              "select * from ido_management_ops.store_inbox_send($1::uuid, $2, $3::uuid, $4)",
              [conversationId, body, idempotencyKey, fingerprint],
            )).rows[0];
            if (!row) throw storeInboxError("消息发送失败", 500, "STORE_INBOX_SEND_FAILED");
            return { item: row.item, replayed: Boolean(row.replayed) };
          } catch (error) {
            mapManagedError(error);
          }
        }
        if (!(await hasMessageCenter(tx))) {
          throw storeInboxError("消息中心数据结构尚未安装", 503, "MESSAGE_CENTER_SCHEMA_REQUIRED");
        }
        const store = await resolveActiveStore(tx, actorId);
        await tx.query("select set_config('app.account_id', $1, true)", [store.owner_id]);
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`store-inbox:${store.owner_id}:${idempotencyKey}`]);
        const prev = (await tx.query<{ fingerprint: string; result: StoreInboxMessage }>(
          "select fingerprint, result from message_center.receipts where user_id = $1::uuid and key = $2::uuid",
          [store.owner_id, idempotencyKey],
        )).rows[0];
        if (prev) {
          if (prev.fingerprint !== fingerprint) {
            throw storeInboxError("此操作标识已用于其他消息，请勿重复使用", 409, "STORE_INBOX_IDEMPOTENCY_CONFLICT");
          }
          return { item: prev.result, replayed: true };
        }
        const convRow = (await tx.query<Row>(
          `${CONVERSATION_SELECT_SQL} select id::text, buyer_id::text, can_send from store_chats where id = $3::uuid`,
          [store.id, store.owner_id, conversationId],
        )).rows[0];
        if (!convRow) throw storeInboxError("客服会话不存在或不属于当前店铺", 404, "STORE_INBOX_NOT_FOUND");
        if (!convRow.can_send) throw storeInboxError("对方账号目前不可接收消息", 409, "STORE_INBOX_PEER_UNAVAILABLE");
        const rate = (await tx.query<{ count: number }>(
          "select count(*)::int as count from message_center.messages where sender_id = $1::uuid and created_at > clock_timestamp() - interval '1 minute'",
          [store.owner_id],
        )).rows[0]?.count ?? 0;
        if (rate >= 60) throw storeInboxError("发送太频繁，请稍后再试", 429, "STORE_INBOX_RATE_LIMITED");
        const seqRow = (await tx.query<{ next_sequence: string }>(
          "update message_center.conversations set next_sequence = next_sequence + 1, updated_at = clock_timestamp() where id = $1::uuid returning next_sequence",
          [conversationId],
        )).rows[0]!;
        const inserted = (await tx.query<Row>(
          "insert into message_center.messages(conversation_id, sequence, sender_id, body) values($1::uuid, $2::bigint, $3::uuid, $4) returning id::text, conversation_id::text, sequence, sender_id::text, body, created_at",
          [conversationId, seqRow.next_sequence, store.owner_id, body],
        )).rows[0]!;
        await tx.query(
          `insert into message_center.participants(conversation_id, user_id, read_sequence)
           values($1::uuid, $2::uuid, $3::bigint)
           on conflict (conversation_id, user_id) do update set read_sequence = greatest(message_center.participants.read_sequence, excluded.read_sequence)`,
          [conversationId, store.owner_id, seqRow.next_sequence],
        );
        const item = mapMessage(inserted, store.owner_id);
        await tx.query(
          `insert into message_center.receipts(user_id, key, conversation_id, operation, fingerprint, result)
           values($1::uuid, $2::uuid, $3::uuid, 'store-send', $4, $5::jsonb)`,
          [store.owner_id, idempotencyKey, conversationId, fingerprint, JSON.stringify(item)],
        );
        return { item, replayed: false };
      });
    },

    markRead(actorId: string, conversationId: string, throughSequence: number | null): Promise<{ readonly id: string; readonly read_sequence: number }> {
      return database.run(async tx => {
        if (managed) {
          try {
            const row = (await tx.query<{ id: string; read_sequence: string | number }>(
              "select * from ido_management_ops.store_inbox_read($1::uuid, $2::bigint)",
              [conversationId, throughSequence],
            )).rows[0];
            if (!row) throw storeInboxError("客服会话不存在或不属于当前店铺", 404, "STORE_INBOX_NOT_FOUND");
            return { id: String(row.id), read_sequence: Number(row.read_sequence) };
          } catch (error) {
            mapManagedError(error);
          }
        }
        if (!(await hasMessageCenter(tx))) {
          throw storeInboxError("消息中心数据结构尚未安装", 503, "MESSAGE_CENTER_SCHEMA_REQUIRED");
        }
        const store = await resolveActiveStore(tx, actorId);
        await tx.query("select set_config('app.account_id', $1, true)", [store.owner_id]);
        const convRow = (await tx.query<{ id: string; next_sequence: string }>(
          `${CONVERSATION_SELECT_SQL} select id::text, next_sequence::text from store_chats where id = $3::uuid`,
          [store.id, store.owner_id, conversationId],
        )).rows[0];
        if (!convRow) throw storeInboxError("客服会话不存在或不属于当前店铺", 404, "STORE_INBOX_NOT_FOUND");
        const targetSeq = throughSequence === null ? Number(convRow.next_sequence) : Math.min(throughSequence, Number(convRow.next_sequence));
        const updated = (await tx.query<{ read_sequence: string }>(
          `insert into message_center.participants(conversation_id, user_id, read_sequence)
           values($1::uuid, $2::uuid, $3::bigint)
           on conflict (conversation_id, user_id) do update set read_sequence = greatest(message_center.participants.read_sequence, excluded.read_sequence)
           returning read_sequence::text`,
          [conversationId, store.owner_id, targetSeq],
        )).rows[0]!;
        return { id: conversationId, read_sequence: Number(updated.read_sequence) };
      });
    },

    openOrderConversation(actorId: string, orderId: string, idempotencyKey: string, fingerprint: string): Promise<StoreInboxMutation<{ readonly id: string }>> {
      return database.run(async tx => {
        if (managed) {
          try {
            const row = (await tx.query<{ id: string; replayed: boolean }>(
              "select * from ido_management_ops.store_inbox_open_order($1::uuid, $2::uuid, $3)",
              [orderId, idempotencyKey, fingerprint],
            )).rows[0];
            if (!row) throw storeInboxError("订单不存在或不属于当前店铺", 404, "STORE_INBOX_ORDER_NOT_FOUND");
            return { item: { id: String(row.id) }, replayed: Boolean(row.replayed) };
          } catch (error) {
            mapManagedError(error);
          }
        }
        if (!(await hasMessageCenter(tx))) {
          throw storeInboxError("消息中心数据结构尚未安装", 503, "MESSAGE_CENTER_SCHEMA_REQUIRED");
        }
        const store = await resolveActiveStore(tx, actorId);
        await tx.query("select set_config('app.account_id', $1, true)", [store.owner_id]);
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`store-inbox-open:${store.owner_id}:${idempotencyKey}`]);
        const prev = (await tx.query<{ fingerprint: string; result: { id: string } }>(
          "select fingerprint, result from message_center.receipts where user_id = $1::uuid and key = $2::uuid",
          [store.owner_id, idempotencyKey],
        )).rows[0];
        if (prev) {
          if (prev.fingerprint !== fingerprint) {
            throw storeInboxError("此操作标识已用于其他消息，请勿重复使用", 409, "STORE_INBOX_IDEMPOTENCY_CONFLICT");
          }
          return { item: prev.result, replayed: true };
        }
        const orderRow = (await tx.query<{ buyer_id: string; account_status: string }>(
          `select o.user_id::text as buyer_id, p.account_status
           from public.orders o
           join public.order_fulfillments f on f.order_id = o.id and f.store_id = $2::uuid
           join public.profiles p on p.id = o.user_id
           where o.id = $1::uuid
           limit 1`,
          [orderId, store.id],
        )).rows[0];
        if (!orderRow) throw storeInboxError("订单不存在或不属于当前店铺", 404, "STORE_INBOX_ORDER_NOT_FOUND");
        if (orderRow.account_status !== "active") {
          throw storeInboxError("对方账号目前不可接收消息", 409, "STORE_INBOX_PEER_UNAVAILABLE");
        }
        if (orderRow.buyer_id === store.owner_id) {
          throw storeInboxError("无法与当前店铺主账号建立对话", 409, "STORE_INBOX_PEER_UNAVAILABLE");
        }
        const [a, b] = [store.owner_id, orderRow.buyer_id].sort();
        const aRole = a === store.owner_id ? "merchant" : "customer";
        const bRole = b === store.owner_id ? "merchant" : "customer";
        const conv = (await tx.query<{ id: string }>(
          `insert into message_center.conversations(a, b, context_type, context_id, a_role, b_role)
           values($1::uuid, $2::uuid, 'order', $3::uuid, $4, $5)
           on conflict (a, b, context_type, context_id) do update set updated_at = greatest(message_center.conversations.updated_at, clock_timestamp())
           returning id::text`,
          [a, b, orderId, aRole, bRole],
        )).rows[0]!;
        await tx.query(
          "insert into message_center.participants(conversation_id, user_id) values($1::uuid, $2::uuid), ($1::uuid, $3::uuid) on conflict do nothing",
          [conv.id, a, b],
        );
        const result = { id: conv.id };
        await tx.query(
          `insert into message_center.receipts(user_id, key, conversation_id, operation, fingerprint, result)
           values($1::uuid, $2::uuid, $3::uuid, 'store-open-order', $4, $5::jsonb)`,
          [store.owner_id, idempotencyKey, conv.id, fingerprint, JSON.stringify(result)],
        );
        return { item: result, replayed: false };
      });
    },
  };
}
