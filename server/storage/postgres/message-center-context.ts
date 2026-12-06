import type { QueryExecutor } from "../../core/database.ts";
import { messageError, messageObject, notificationTarget, type MessageContact, type MessageContext, type MessageTarget } from "../../context/message-center.ts";

import { usesMemberMessages } from "./message-member-runtime.ts";

type Row = Record<string, unknown>;
const unavailable = () => messageError("关联内容不存在、已移除或当前账号无权查看", 404, "MESSAGE_TARGET_UNAVAILABLE");
const contact = (row: Row, role: MessageContact["role"]): MessageContact => ({ id: String(row.id), name: String(row.display_name || "用户"), role });
export async function resolveMessageContext(tx: QueryExecutor, actor: string, target: MessageTarget, noticeId?: string): Promise<MessageContext> {
  if(usesMemberMessages() && (target.kind==="content" || target.kind==="product")){
    const row=(await tx.query<{value:Omit<MessageContext,"target">|null}>(
      "select ido_consumer_messages.context($1,$2,$3,$4) value",[target.kind,target.id,target.commentId??null,noticeId??null])).rows[0];
    if(!row?.value) throw unavailable();
    return {target,...row.value};
  }
  let title: string, imageUrl: string | null = null, contacts: MessageContact[] = [];
  let orderId: string | undefined, comment: MessageContext["comment"];
  if (target.kind === "content") {
    const row = (await tx.query<Row>(`select id,user_id,public_title,cover_asset_ref as cover_url from public.creation_projects where id=$1::uuid
      and publication_status<>'deleted' and (user_id=$2::uuid or (publication_status='published' and moderation_status='active' and visibility='public'))`, [target.id, actor])).rows[0];
    if (!row) throw unavailable();
    title = String(row.public_title || "创作作品"); imageUrl = row.cover_url ? String(row.cover_url) : null;
    const owner = (await tx.query<Row>("select id,display_name from public.profiles where id=$1::uuid and account_status='active' and id<>$2::uuid", [row.user_id, actor])).rows[0];
    if (owner) contacts.push(contact(owner, "creator"));
    if (target.commentId) {
      const row = (await tx.query<Row>("select c.id,c.body,c.moderation_status,p.display_name from public.content_comments c join public.profiles p on p.id=c.user_id where c.id=$1::uuid and c.creation_id=$2::uuid and c.status='published' and (c.moderation_status='active' or (c.moderation_status='reviewing' and c.user_id=$3::uuid))", [target.commentId, target.id, actor])).rows[0];
      if (!row) throw unavailable();
      comment = { id: String(row.id), body: String(row.body), authorName: String(row.display_name || "用户"), status: row.moderation_status as "active" | "reviewing" };
    }
  } else if (target.kind === "product") {
    const row = (await tx.query<Row>(`select p.name,p.cover_url,s.owner_id from public.products p join public.stores s on s.id=p.store_id
      where p.id=$1::uuid and p.status='active' and s.status='active'`, [target.id])).rows[0];
    if (!row) throw unavailable();
    title = String(row.name); imageUrl = row.cover_url ? String(row.cover_url) : null;
    const owner = (await tx.query<Row>("select id,display_name from public.profiles where id=$1::uuid and id<>$2::uuid and account_status='active'", [row.owner_id, actor])).rows[0];
    if (owner) contacts.push(contact(owner, "merchant"));
  } else if (target.kind === "order") {
    const row = (await tx.query<Row>(`select o.id,o.order_no,o.user_id from public.orders o where o.id=$1::uuid and
      (o.user_id=$2::uuid or exists(select 1 from public.order_fulfillments f join public.stores s on s.id=f.store_id where f.order_id=o.id and s.owner_id=$2::uuid))`, [target.id, actor])).rows[0];
    if (!row) throw unavailable();
    title = `订单 ${String(row.order_no)}`;
    if (row.user_id === actor) {
      const owners = (await tx.query<Row>(`select distinct p.id,p.display_name from public.order_fulfillments f join public.stores s on s.id=f.store_id
        join public.profiles p on p.id=s.owner_id where f.order_id=$1::uuid and p.id<>$2::uuid and p.account_status='active' order by p.id`, [target.id, actor])).rows;
      contacts = owners.map(p => contact(p, "merchant"));
    } else {
      const buyer = (await tx.query<Row>("select id,display_name from public.profiles where id=$1::uuid and account_status='active'", [row.user_id])).rows[0];
      if (buyer) contacts.push(contact(buyer, "customer"));
    }
  } else if (target.kind === "after-sale") {
    const row = (await tx.query<Row>(`select r.request_no,r.order_id from public.after_sale_requests r where r.id=$1::uuid and
      (r.user_id=$2::uuid or exists(select 1 from public.stores s where s.id=r.store_id and s.owner_id=$2::uuid))`, [target.id, actor])).rows[0];
    if (!row) throw unavailable();
    title = `售后 ${String(row.request_no)}`; orderId = String(row.order_id);
  } else {
    const row = (await tx.query("select id from public.ai_generation_jobs where id=$1::uuid and user_id=$2::uuid", [target.id, actor])).rows[0];
    if (!row) throw unavailable();
    title = "我的创作";
  }
  // A creator may reply to an actual interaction, never to an arbitrary client-supplied account id.
  if (noticeId && target.kind === "content") {
    const notice = (await tx.query<Row>("select type,data from public.notifications where id=$1::uuid and user_id=$2::uuid", [noticeId, actor])).rows[0];
    const source = notice ? notificationTarget(String(notice.type), notice.data) : null;
    const actorId = messageObject(notice?.data).actor_id;
    if (!source || source.kind !== target.kind || source.id !== target.id) throw unavailable();
    if (typeof actorId === "string" && /^[0-9a-f-]{36}$/iu.test(actorId)) {
      const peer = (await tx.query<Row>("select id,display_name from public.profiles where id=$1::uuid and id<>$2::uuid and account_status='active'", [actorId, actor])).rows[0];
      if (peer && !contacts.some(p => p.id === peer.id)) contacts.push(contact(peer, "customer"));
    }
  }
  return { target, title, imageUrl, contacts, ...(orderId ? { orderId } : {}), ...(comment ? { comment } : {}) };
}
