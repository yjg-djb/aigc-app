-- Participant-visible after-sale conversation. Operational transition notes and
-- payment-provider payloads remain separate and server-only.

create table if not exists public.after_sale_messages (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.after_sale_requests(id) on delete cascade,
  sender_id uuid references public.profiles(id) on delete set null,
  sender_role text not null check (sender_role in ('consumer','merchant','platform')),
  audience text not null default 'participants'
    check (audience in ('participants','merchant_platform','platform_internal')),
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  attachment_refs jsonb not null default '[]'::jsonb
    check (jsonb_typeof(attachment_refs) = 'array' and jsonb_array_length(attachment_refs) <= 3),
  source_event_key text not null unique
    check (char_length(source_event_key) between 8 and 96),
  created_at timestamptz not null default now()
);

create table if not exists private.after_sale_message_idempotency (
  actor_id uuid not null,
  idempotency_key uuid not null,
  request_id uuid not null references public.after_sale_requests(id) on delete cascade,
  message_id uuid not null references public.after_sale_messages(id) on delete cascade,
  request_fingerprint text not null,
  created_at timestamptz not null default now(),
  primary key (actor_id, idempotency_key)
);

create table if not exists private.after_sale_message_reads (
  request_id uuid not null references public.after_sale_requests(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  last_read_at timestamptz not null,
  last_message_id uuid not null,
  updated_at timestamptz not null default now(),
  primary key (request_id, user_id)
);

create index if not exists after_sale_messages_request_cursor_idx
  on public.after_sale_messages(request_id, created_at desc, id desc);
create index if not exists after_sale_messages_sender_rate_idx
  on public.after_sale_messages(sender_id, created_at desc)
  where sender_id is not null;
create index if not exists after_sale_message_idempotency_request_idx
  on private.after_sale_message_idempotency(request_id, created_at desc);

alter table public.after_sale_messages enable row level security;
revoke all on public.after_sale_messages from public, anon, authenticated;
grant select, insert on public.after_sale_messages to service_role;
revoke all on private.after_sale_message_idempotency,
  private.after_sale_message_reads from public, anon, authenticated;
grant select, insert on private.after_sale_message_idempotency to service_role;
grant select, insert, update on private.after_sale_message_reads to service_role;

create or replace function public.prevent_after_sale_message_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'After-sale participant messages are immutable';
end;
$$;

revoke all on function public.prevent_after_sale_message_mutation()
from public, anon, authenticated;
grant execute on function public.prevent_after_sale_message_mutation()
to service_role;

drop trigger if exists after_sale_messages_immutable_trigger on public.after_sale_messages;
create trigger after_sale_messages_immutable_trigger
before update or delete on public.after_sale_messages
for each row execute function public.prevent_after_sale_message_mutation();

create or replace function public.append_after_sale_message_idempotent(
  p_request_id uuid,
  p_actor_id uuid,
  p_actor_role text,
  p_store_id uuid,
  p_audience text,
  p_body text,
  p_attachment_refs jsonb,
  p_idempotency_key uuid,
  p_request_fingerprint text
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing private.after_sale_message_idempotency%rowtype;
  v_request public.after_sale_requests%rowtype;
  v_message_id uuid := gen_random_uuid();
  v_now timestamptz := clock_timestamp();
  v_body text := btrim(coalesce(p_body, ''));
  v_attachments jsonb := coalesce(p_attachment_refs, '[]'::jsonb);
begin
  if p_actor_id is null or p_actor_role not in ('consumer','merchant','platform') then
    raise exception 'AFTER_SALE_MESSAGE_NOT_FOUND';
  end if;
  if p_audience not in ('participants','merchant_platform','platform_internal') then
    raise exception 'AFTER_SALE_MESSAGE_AUDIENCE_INVALID';
  end if;
  if p_actor_role = 'consumer' and p_audience <> 'participants' then
    raise exception 'AFTER_SALE_MESSAGE_AUDIENCE_INVALID';
  end if;
  if p_actor_role = 'merchant' and p_audience = 'platform_internal' then
    raise exception 'AFTER_SALE_MESSAGE_AUDIENCE_INVALID';
  end if;
  if char_length(v_body) < 1 or char_length(v_body) > 1000 then
    raise exception 'AFTER_SALE_MESSAGE_BODY_INVALID';
  end if;
  if jsonb_typeof(v_attachments) <> 'array' or jsonb_array_length(v_attachments) > 3 then
    raise exception 'AFTER_SALE_MESSAGE_ATTACHMENTS_INVALID';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(v_attachments) attachment
    where jsonb_typeof(attachment) <> 'object'
      or char_length(coalesce(attachment->>'file_name', '')) not between 1 and 120
      or coalesce(attachment->>'mime_type', '') not in ('image/jpeg','image/png','image/webp')
      or coalesce(attachment->>'size_bytes', '') !~ '^[0-9]+$'
      or case
        when coalesce(attachment->>'size_bytes', '') ~ '^[0-9]+$'
          then (attachment->>'size_bytes')::numeric
        else 0
      end not between 1 and 5242880
      or char_length(coalesce(attachment->>'storage_key', '')) not between 20 and 500
      or position(
        'after-sales/' || p_request_id::text || '/'
        in coalesce(attachment->>'storage_key', '')
      ) <> 1
  ) then
    raise exception 'AFTER_SALE_MESSAGE_ATTACHMENTS_INVALID';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_id::text || ':' || p_idempotency_key::text, 0)
  );

  select * into v_existing
  from private.after_sale_message_idempotency
  where actor_id = p_actor_id and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.request_id is distinct from p_request_id
      or v_existing.request_fingerprint is distinct from p_request_fingerprint then
      raise exception 'AFTER_SALE_MESSAGE_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.message_id;
  end if;

  select * into v_request
  from public.after_sale_requests
  where id = p_request_id
  for share;
  if not found then raise exception 'AFTER_SALE_MESSAGE_NOT_FOUND'; end if;
  if p_actor_role = 'consumer' and v_request.user_id is distinct from p_actor_id then
    raise exception 'AFTER_SALE_MESSAGE_NOT_FOUND';
  end if;
  if p_actor_role = 'merchant'
    and (p_store_id is null or v_request.store_id is distinct from p_store_id) then
    raise exception 'AFTER_SALE_MESSAGE_NOT_FOUND';
  end if;

  if (
    select count(*)
    from public.after_sale_messages message
    where message.sender_id = p_actor_id
      and message.created_at > v_now - interval '1 minute'
  ) >= 8 then
    raise exception 'AFTER_SALE_MESSAGE_RATE_LIMITED';
  end if;

  insert into public.after_sale_messages (
    id, request_id, sender_id, sender_role, audience, body,
    attachment_refs, source_event_key, created_at
  ) values (
    v_message_id, p_request_id, p_actor_id, p_actor_role, p_audience,
    v_body, v_attachments, p_actor_id::text || ':' || p_idempotency_key::text, v_now
  );

  insert into private.after_sale_message_idempotency (
    actor_id, idempotency_key, request_id, message_id,
    request_fingerprint, created_at
  ) values (
    p_actor_id, p_idempotency_key, p_request_id, v_message_id,
    p_request_fingerprint, v_now
  );

  update public.after_sale_requests
  set updated_at = greatest(updated_at, v_now)
  where id = p_request_id;

  if p_actor_role = 'consumer' then
    insert into public.notifications (
      user_id, type, category, title, body, data, source_event_key, created_at
    )
    select store.owner_id, 'after_sale', 'order', '买家发送了售后消息',
      '售后单 ' || v_request.request_no || ' 有一条新消息，请进入店铺售后队列查看。',
      jsonb_build_object('after_sale_id', p_request_id, 'status', v_request.status),
      'after-sale-message:' || v_message_id::text || ':merchant', v_now
    from public.stores store
    where store.id = v_request.store_id
    on conflict do nothing;
  elsif p_audience = 'participants' then
    insert into public.notifications (
      user_id, type, category, title, body, data, source_event_key, created_at
    ) values (
      v_request.user_id, 'after_sale', 'order', '售后有一条新回复',
      '售后单 ' || v_request.request_no || ' 已收到新回复，打开订单查看。',
      jsonb_build_object(
        'target_type', 'order',
        'order_id', v_request.order_id,
        'after_sale_id', p_request_id,
        'status', v_request.status
      ),
      'after-sale-message:' || v_message_id::text || ':consumer', v_now
    )
    on conflict do nothing;
  end if;

  return v_message_id;
end;
$$;

create or replace function public.list_after_sale_conversation(
  p_request_id uuid,
  p_actor_id uuid,
  p_actor_role text,
  p_store_id uuid,
  p_before_at timestamptz,
  p_before_id uuid,
  p_limit integer
) returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  v_request public.after_sale_requests%rowtype;
  v_limit integer := greatest(1, least(coalesce(p_limit, 30), 50));
  v_last_read_at timestamptz;
  v_last_message_id uuid;
  v_items jsonb;
  v_unread_count bigint;
begin
  if p_actor_id is null or p_actor_role not in ('consumer','merchant','platform') then
    raise exception 'AFTER_SALE_MESSAGE_NOT_FOUND';
  end if;
  select * into v_request
  from public.after_sale_requests
  where id = p_request_id;
  if not found then raise exception 'AFTER_SALE_MESSAGE_NOT_FOUND'; end if;
  if p_actor_role = 'consumer' and v_request.user_id is distinct from p_actor_id then
    raise exception 'AFTER_SALE_MESSAGE_NOT_FOUND';
  end if;
  if p_actor_role = 'merchant'
    and (p_store_id is null or v_request.store_id is distinct from p_store_id) then
    raise exception 'AFTER_SALE_MESSAGE_NOT_FOUND';
  end if;

  select reads.last_read_at, reads.last_message_id
  into v_last_read_at, v_last_message_id
  from private.after_sale_message_reads reads
  where reads.request_id = p_request_id and reads.user_id = p_actor_id;

  with visible_messages as (
    select message.id, message.request_id, message.sender_role, message.audience,
      message.body, message.attachment_refs, message.created_at
    from public.after_sale_messages message
    where message.request_id = p_request_id
      and (
        p_actor_role = 'platform'
        or (p_actor_role = 'merchant' and message.audience in ('participants','merchant_platform'))
        or (p_actor_role = 'consumer' and message.audience = 'participants')
      )
      and (
        p_before_at is null
        or message.created_at < p_before_at
        or (
          message.created_at = p_before_at
          and p_before_id is not null
          and message.id < p_before_id
        )
      )
    order by message.created_at desc, message.id desc
    limit v_limit + 1
  )
  select coalesce(
    jsonb_agg(to_jsonb(visible_messages) order by created_at desc, id desc),
    '[]'::jsonb
  )
  into v_items
  from visible_messages;

  select count(*)
  into v_unread_count
  from public.after_sale_messages message
  where message.request_id = p_request_id
    and message.sender_id is distinct from p_actor_id
    and (
      p_actor_role = 'platform'
      or (p_actor_role = 'merchant' and message.audience in ('participants','merchant_platform'))
      or (p_actor_role = 'consumer' and message.audience = 'participants')
    )
    and (
      v_last_read_at is null
      or message.created_at > v_last_read_at
      or (
        message.created_at = v_last_read_at
        and (v_last_message_id is null or message.id > v_last_message_id)
      )
    );

  return jsonb_build_object(
    'items', v_items,
    'unread_count', coalesce(v_unread_count, 0)
  );
end;
$$;

create or replace function public.mark_after_sale_conversation_read(
  p_request_id uuid,
  p_actor_id uuid,
  p_actor_role text,
  p_store_id uuid,
  p_last_message_id uuid
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.after_sale_requests%rowtype;
  v_message public.after_sale_messages%rowtype;
  v_unread_count integer;
begin
  if p_actor_id is null or p_actor_role not in ('consumer','merchant','platform') then
    raise exception 'AFTER_SALE_MESSAGE_NOT_FOUND';
  end if;
  select * into v_request
  from public.after_sale_requests
  where id = p_request_id;
  if not found then raise exception 'AFTER_SALE_MESSAGE_NOT_FOUND'; end if;
  if p_actor_role = 'consumer' and v_request.user_id is distinct from p_actor_id then
    raise exception 'AFTER_SALE_MESSAGE_NOT_FOUND';
  end if;
  if p_actor_role = 'merchant'
    and (p_store_id is null or v_request.store_id is distinct from p_store_id) then
    raise exception 'AFTER_SALE_MESSAGE_NOT_FOUND';
  end if;

  select * into v_message
  from public.after_sale_messages message
  where message.id = p_last_message_id
    and message.request_id = p_request_id
    and (
      p_actor_role = 'platform'
      or (p_actor_role = 'merchant' and message.audience in ('participants','merchant_platform'))
      or (p_actor_role = 'consumer' and message.audience = 'participants')
    );
  if not found then raise exception 'AFTER_SALE_MESSAGE_NOT_FOUND'; end if;

  insert into private.after_sale_message_reads (
    request_id, user_id, last_read_at, last_message_id, updated_at
  ) values (
    p_request_id, p_actor_id, v_message.created_at, v_message.id, now()
  )
  on conflict (request_id, user_id) do update
  set last_read_at = excluded.last_read_at,
      last_message_id = excluded.last_message_id,
      updated_at = excluded.updated_at
  where (
    excluded.last_read_at,
    excluded.last_message_id
  ) > (
    private.after_sale_message_reads.last_read_at,
    private.after_sale_message_reads.last_message_id
  );

  select count(*)::integer
  into v_unread_count
  from public.after_sale_messages message
  join private.after_sale_message_reads reads
    on reads.request_id = message.request_id and reads.user_id = p_actor_id
  where message.request_id = p_request_id
    and message.sender_id is distinct from p_actor_id
    and (
      p_actor_role = 'platform'
      or (p_actor_role = 'merchant' and message.audience in ('participants','merchant_platform'))
      or (p_actor_role = 'consumer' and message.audience = 'participants')
    )
    and (
      message.created_at > reads.last_read_at
      or (
        message.created_at = reads.last_read_at
        and message.id > reads.last_message_id
      )
    );

  update public.notifications notification
  set is_read = true,
      read_at = coalesce(notification.read_at, now())
  where notification.user_id = p_actor_id
    and notification.type = 'after_sale'
    and notification.data->>'after_sale_id' = p_request_id::text
    and notification.is_read = false;
  return coalesce(v_unread_count, 0);
end;
$$;

revoke all on function public.append_after_sale_message_idempotent(
  uuid, uuid, text, uuid, text, text, jsonb, uuid, text
) from public, anon, authenticated, service_role;
grant execute on function public.append_after_sale_message_idempotent(
  uuid, uuid, text, uuid, text, text, jsonb, uuid, text
) to service_role;

revoke all on function public.list_after_sale_conversation(
  uuid, uuid, text, uuid, timestamptz, uuid, integer
) from public, anon, authenticated, service_role;
grant execute on function public.list_after_sale_conversation(
  uuid, uuid, text, uuid, timestamptz, uuid, integer
) to service_role;

revoke all on function public.mark_after_sale_conversation_read(
  uuid, uuid, text, uuid, uuid
) from public, anon, authenticated, service_role;
grant execute on function public.mark_after_sale_conversation_read(
  uuid, uuid, text, uuid, uuid
) to service_role;

-- Existing status notifications become safe order deep links only for the
-- consumer who owns the order. Merchant recipients keep a non-clickable notice.
create or replace function public.enrich_consumer_after_sale_notification()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_request public.after_sale_requests%rowtype;
begin
  if new.type <> 'after_sale'
    or coalesce(new.data->>'after_sale_id', '') = '' then
    return new;
  end if;
  select * into v_request
  from public.after_sale_requests
  where id = (new.data->>'after_sale_id')::uuid;
  if found and new.user_id = v_request.user_id then
    new.data := new.data || jsonb_build_object(
      'target_type', 'order',
      'order_id', v_request.order_id
    );
  end if;
  return new;
exception
  when invalid_text_representation then
    return new;
end;
$$;

revoke all on function public.enrich_consumer_after_sale_notification()
from public, anon, authenticated;
grant execute on function public.enrich_consumer_after_sale_notification()
to service_role;

drop trigger if exists enrich_consumer_after_sale_notification_trigger
on public.notifications;
create trigger enrich_consumer_after_sale_notification_trigger
before insert on public.notifications
for each row execute function public.enrich_consumer_after_sale_notification();

update public.notifications notification
set data = notification.data || jsonb_build_object(
  'target_type', 'order',
  'order_id', request.order_id
)
from public.after_sale_requests request
where notification.type = 'after_sale'
  and notification.user_id = request.user_id
  and notification.data->>'after_sale_id' = request.id::text
  and coalesce(notification.data->>'order_id', '') = '';

comment on table public.after_sale_messages is
  'Append-only, explicitly audience-scoped after-sale conversation messages.';
comment on table private.after_sale_message_idempotency is
  'Server-only replay ledger for after-sale conversation writes.';
comment on table private.after_sale_message_reads is
  'Server-only per-participant high-water marks for conversation unread counts.';
