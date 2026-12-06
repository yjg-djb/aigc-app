import type { NotificationOutboxDispatchResult } from "../../context/notification-outbox.ts";
import type { Database } from "../../core/database.ts";

type OutboxKind="content"|"transactional";
type Row=Record<string,unknown>;

function boundedLimit(value:number):number{return Number.isInteger(value)?Math.min(200,Math.max(1,value)):100;}
function deliveryWorker(value:string|undefined):string{const normalized=String(value||`notification-worker-${process.pid}`).normalize("NFKC").trim();return(normalized||`notification-worker-${process.pid}`).slice(0,120);}
function count(value:unknown):number{return Number(value??0);}

export function notificationOutboxDispatchSql(kind:OutboxKind):string {
  const predicate=kind==="content"?"event_type='notification.content'":"event_type<>'notification.content'";
  return `
with candidates as (
  select * from commerce_outbox
  where ${predicate}
    and ((status in ('pending','failed') and available_at<=now()) or (status='processing' and lease_until<now()))
    and attempt_count<10
  order by available_at,created_at,id limit $1 for update skip locked
), projected as (
  select candidates.*,
    case when jsonb_typeof(candidates.payload)='object' then coalesce(nullif(btrim(candidates.payload->>'type'),''),case when candidates.aggregate_type='after_sale' then 'after_sale' else candidates.aggregate_type end) else '' end notification_type,
    case when jsonb_typeof(candidates.payload)='object' then coalesce(nullif(btrim(candidates.payload->>'title'),''),case when candidates.event_type='after_sale.created' then '收到新的售后申请' when candidates.event_type='after_sale.updated' then '售后状态已更新' else '系统通知' end) else '' end notification_title,
    case when jsonb_typeof(candidates.payload)='object' then coalesce(candidates.payload->>'body','') else '' end notification_body,
    case when jsonb_typeof(candidates.payload->'data')='object' then candidates.payload->'data' when jsonb_typeof(candidates.payload)='object' then candidates.payload else '{}'::jsonb end notification_data,
    case when candidates.event_type='notification.content' then coalesce(candidates.payload->>'preference','interaction_enabled') else null end preference_key,
    preferences.follow_enabled,preferences.interaction_enabled,preferences.include_message_preview
  from candidates left join notification_preferences preferences on preferences.user_id=candidates.user_id
), classified as (
  select projected.*,
    case
      when user_id is null then 'NOTIFICATION_OUTBOX_RECIPIENT_MISSING'
      when jsonb_typeof(payload)<>'object' then 'NOTIFICATION_OUTBOX_PAYLOAD_INVALID'
      when length(notification_type) not between 1 and 80 then 'NOTIFICATION_OUTBOX_TYPE_INVALID'
      when length(notification_title) not between 1 and 160 then 'NOTIFICATION_OUTBOX_TITLE_INVALID'
      when length(notification_body)>1000 then 'NOTIFICATION_OUTBOX_BODY_INVALID'
      when jsonb_typeof(notification_data)<>'object' or pg_column_size(notification_data)>16384 then 'NOTIFICATION_OUTBOX_DATA_INVALID'
      when event_type='notification.content' and preference_key not in ('follow_enabled','interaction_enabled') then 'NOTIFICATION_OUTBOX_PREFERENCE_INVALID'
      else null
    end error_code,
    event_type='notification.content' and case preference_key when 'follow_enabled' then coalesce(follow_enabled,true) else coalesce(interaction_enabled,true) end=false suppressed,
    case when event_type='notification.content' and coalesce(include_message_preview,true)=false then '' else notification_body end projected_body
  from projected
), inserted as (
  insert into notifications(user_id,type,title,body,data,source_event_key,created_at)
  select user_id,notification_type,notification_title,projected_body,notification_data,event_key,created_at
  from classified where error_code is null and not suppressed
  on conflict(source_event_key) do nothing returning source_event_key
), completed as (
  update commerce_outbox target
  set status=case when classified.error_code is null then 'sent' else 'dead' end,
      delivery_outcome=case when classified.error_code is not null then 'dead_letter' when classified.suppressed then 'suppressed_preference' when exists(select 1 from inserted where inserted.source_event_key=classified.event_key) then 'delivered' else 'deduplicated' end,
      sent_at=case when classified.error_code is null then now() else null end,
      dead_at=case when classified.error_code is not null then now() else null end,
      last_error=classified.error_code,attempt_count=target.attempt_count+1,delivery_worker=$2,lease_owner=null,lease_until=null
  from classified where target.id=classified.id returning target.delivery_outcome
)
select count(*)::integer claimed,
  count(*) filter(where delivery_outcome='delivered')::integer delivered,
  count(*) filter(where delivery_outcome='deduplicated')::integer deduplicated,
  count(*) filter(where delivery_outcome='suppressed_preference')::integer suppressed,
  count(*) filter(where delivery_outcome='dead_letter')::integer dead_lettered
from completed`;
}

export async function dispatchNotificationOutbox(database:Database,kind:OutboxKind,limit:number,workerId?:string):Promise<NotificationOutboxDispatchResult>{
  return database.run(async tx=>{
    const row=(await tx.query<Row>(notificationOutboxDispatchSql(kind),[boundedLimit(limit),deliveryWorker(workerId)])).rows[0];
    return{claimed:count(row?.claimed),delivered:count(row?.delivered),deduplicated:count(row?.deduplicated),suppressed:count(row?.suppressed),deadLettered:count(row?.dead_lettered)};
  });
}
