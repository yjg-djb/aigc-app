import type { QueryExecutor } from "../../core/database.ts";

/** The same event identity is used for immediate publication and later moderation approval. */
export async function enqueueVisibleComment(tx: QueryExecutor, id: string): Promise<void> {
  await tx.query(`insert into commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
    select c.source_event_key||':notification','notification.content','content',c.id,
      coalesce(parent.user_id,w.user_id),jsonb_build_object(
        'type',case when c.parent_id is null then 'content_comment' else 'content_reply' end,
        'title',case when c.parent_id is null then '你的作品收到评论' else '你的评论收到回复' end,
        'body',left(c.body,120),'preference','interaction_enabled',
        'data',jsonb_build_object('actor_id',c.user_id,'creation_id',c.creation_id,'comment_id',c.id))
    from content_comments c join creation_projects w on w.id=c.creation_id
    left join content_comments parent on parent.id=c.parent_id and parent.creation_id=c.creation_id
    where c.id=$1::uuid and c.status='published' and c.moderation_status='active'
      and w.publication_status='published' and w.moderation_status='active' and w.visibility='public'
      and (c.parent_id is null or (parent.status='published' and parent.moderation_status='active'))
      and coalesce(parent.user_id,w.user_id)<>c.user_id
    on conflict(event_key) do nothing`, [id]);
}
