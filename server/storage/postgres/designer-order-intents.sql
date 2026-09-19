create function designer_order_intent_now() returns timestamptz language sql volatile as $$ select clock_timestamp() $$;
create table designer_order_intents (
 user_id uuid not null references profiles(id) on delete restrict,
 idempotency_key uuid not null,
 request_fingerprint text not null check(request_fingerprint ~ '^[a-f0-9]{64}$'),
 payload jsonb check(payload is null or (jsonb_typeof(payload)='object' and octet_length(payload::text)<=65536)),
 state text not null default 'prepared' check(state in('prepared','resolved','expired')),
 order_id uuid,
 created_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null default clock_timestamp()+interval '30 minutes',
 primary key(user_id,idempotency_key),
 foreign key(order_id,user_id) references orders(id,user_id) on delete restrict,
 check((state='prepared' and payload is not null and order_id is null)
    or (state='resolved' and payload is null and order_id is not null)
    or (state='expired' and payload is null and order_id is null))
);
create index designer_order_intents_recent on designer_order_intents(user_id,created_at desc,idempotency_key desc);
create function guard_designer_order_intent() returns trigger language plpgsql as $$
begin
 if tg_op='DELETE' then raise exception 'DESIGNER_INTENT_IMMUTABLE' using errcode='23514'; end if;
 if tg_op='INSERT' then
  if new.state<>'prepared' then raise exception 'DESIGNER_INTENT_STATE_INVALID' using errcode='23514'; end if;
  new.created_at:=designer_order_intent_now(); new.expires_at:=new.created_at+interval '30 minutes';
 else
  if (new.user_id,new.idempotency_key,new.request_fingerprint,new.created_at,new.expires_at)
    is distinct from (old.user_id,old.idempotency_key,old.request_fingerprint,old.created_at,old.expires_at)
    or (new.payload is not null and new.payload is distinct from old.payload)
    or (old.state='resolved' and (new.state,new.order_id) is distinct from (old.state,old.order_id))
    or (old.state='expired' and new.state='prepared') then
   raise exception 'DESIGNER_INTENT_IMMUTABLE' using errcode='23514'; end if;
  if new.state='expired' and new.expires_at>designer_order_intent_now() then raise exception 'DESIGNER_INTENT_NOT_EXPIRED' using errcode='23514'; end if;
 end if;
 if new.state='resolved' and not exists(select 1 from orders where id=new.order_id and user_id=new.user_id
   and idempotency_key=new.idempotency_key and checkout_request_fingerprint=new.request_fingerprint
   and metadata->'designer_assembly_version'='1'::jsonb) then
  raise exception 'DESIGNER_INTENT_ORDER_MISMATCH' using errcode='23514'; end if;
 return new;
end $$;
create trigger designer_order_intent_guard before insert or update or delete on designer_order_intents for each row execute function guard_designer_order_intent();
alter table designer_order_intents enable row level security;
-- Internal trusted writer only; no payload/read grants or public policy.
revoke all on designer_order_intents from public;
