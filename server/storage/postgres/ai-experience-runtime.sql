-- Explicit installation only. No default policy, historical grants or paid-balance rewrite.
create schema ai_experience_runtime;
revoke all on schema ai_experience_runtime from public;
create table ai_experience_runtime.schema_version(version integer primary key check(version=1),checksum text not null);
alter table public.ai_generation_jobs add column billing_failure_policy text not null default 'provider_invoked'
 check(billing_failure_policy in ('provider_invoked','delivered'));
create table ai_experience_runtime.cycles(
 user_id uuid primary key references public.profiles(id) on delete cascade,
 starts_at timestamptz not null, ends_at timestamptz not null check(ends_at>starts_at)
);
create table ai_experience_runtime.grants(
 order_id uuid primary key references public.orders(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 policy_version integer not null references ai_experience_policy.releases(version),
 creation integer not null check(creation>=0), display integer not null check(display>=0),
 granted_at timestamptz not null, expires_at timestamptz not null, month_key text not null,
 paid_goods_fen bigint not null check(paid_goods_fen>0)
);
create index grants_user on ai_experience_runtime.grants(user_id,expires_at);
create table ai_experience_runtime.reservations(
 generation_id uuid not null references public.ai_generation_jobs(id) on delete cascade deferrable initially deferred,
 attempt integer not null check(attempt>0), user_id uuid not null references public.profiles(id) on delete cascade,
 feature text not null check(feature in ('creation','display')),
 source text not null check(source in ('daily','purchase','credits')),
 order_id uuid, policy_version integer not null references ai_experience_policy.releases(version),
 cycle_start timestamptz not null, cycle_end timestamptz not null,
 admitted_at timestamptz not null, state text not null default 'reserved' check(state in ('reserved','consumed','released')),
 primary key(generation_id,attempt), check((source='purchase')=(order_id is not null))
);
create index reservations_user on ai_experience_runtime.reservations(user_id,feature,cycle_start,state);
create index reservations_rate on ai_experience_runtime.reservations(user_id,admitted_at);
create table ai_experience_runtime.refusals(
 intent_id uuid primary key, user_id uuid not null references public.profiles(id) on delete cascade,
 code text not null check(code in ('AI_EXPERIENCE_LIMIT','AI_EXPERIENCE_RATE_LIMIT')), retry_at timestamptz
);
create function ai_experience_runtime.sponsored(target uuid, generation_attempt integer) returns boolean
language sql stable as $$select exists(select 1 from ai_experience_runtime.reservations
 where generation_id=target and attempt=generation_attempt and source<>'credits')$$;

-- Escrow units in ai_credit_accounts.reserved_credits still reconcile with the existing
-- reservation evidence. Sponsored units never debit or refund the user's paid balance.
create function ai_experience_runtime.settle() returns trigger language plpgsql as $$begin
 update ai_experience_runtime.reservations set state=case when NEW.status='charged' then 'consumed' else 'released' end
 where generation_id=NEW.generation_id and attempt=NEW.attempt_count and state='reserved';
 return null;
end $$;
create trigger experience_settlement after update of status on public.ai_credit_reservations
 for each row when(OLD.status='reserved' and NEW.status in ('charged','released')) execute function ai_experience_runtime.settle();

-- A verified, completed physical order produces at most one grant. All surfaces and
-- automatic receipt completion share this authoritative transition. Refund clawback is deferred.
create function ai_experience_runtime.purchase_completed() returns trigger language plpgsql as $$
declare r ai_experience_policy.releases%rowtype; at_time timestamptz:=clock_timestamp(); month text; amount bigint;
begin
 if NEW.status<>'completed' or OLD.status='completed' or NEW.payment_status<>'paid' or NEW.currency<>'CNY'
  or NEW.paid_at is null or NEW.completed_at is null then return null; end if;
 select * into r from ai_experience_policy.releases where cancelled_at is null and effective_at<=at_time
  order by effective_at desc,version desc limit 1;
 if not found or not (r.policy->'purchase'->>'enabled')::boolean then return null; end if;
 if not exists(select 1 from public.payments p join public.payment_provider_events e on e.payment_id=p.id and e.order_id=p.order_id
  where p.order_id=NEW.id and p.status='succeeded' and p.currency='CNY' and p.amount_minor=round(NEW.total*100)::bigint
  and e.outcome='succeeded' and e.provider=p.provider and e.provider_payment_id=p.provider_payment_id
  and e.currency=p.currency and e.amount_minor=p.amount_minor
  and (e.verification_method='provider_query' or e.verification_method='webhook_signature' and e.signature_verified))
 then return null; end if;
 amount:=round(greatest(0,NEW.total-NEW.shipping_fee)*100)::bigint;
 if amount<(r.policy->'purchase'->>'minimumPaidFen')::bigint then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended('experience-purchase:'||NEW.user_id::text,0));
 month:=to_char(at_time at time zone 'Asia/Shanghai','YYYY-MM');
 if (select count(*) from ai_experience_runtime.grants where user_id=NEW.user_id and month_key=month)
  >=(r.policy->'purchase'->>'monthlyOrderCap')::integer then return null; end if;
 insert into ai_experience_runtime.grants(order_id,user_id,policy_version,creation,display,granted_at,expires_at,month_key,paid_goods_fen)
 values(NEW.id,NEW.user_id,r.version,(r.policy->'purchase'->>'creation')::integer,(r.policy->'purchase'->>'display')::integer,
  at_time,at_time+make_interval(days=>(r.policy->'purchase'->>'expiresDays')::integer),month,amount) on conflict(order_id) do nothing;
 return null;
end $$;
create trigger experience_purchase after update of status on public.orders for each row execute function ai_experience_runtime.purchase_completed();

-- Existing erasure owns the profile transition after pending jobs are reconciled.
-- Erase these additional per-user counters in that same transaction as well.
create function ai_experience_runtime.erase_account() returns trigger language plpgsql security definer
set search_path=pg_catalog,ai_experience_runtime as $$begin
 delete from ai_experience_runtime.refusals where user_id=NEW.id;
 delete from ai_experience_runtime.reservations where user_id=NEW.id;
 delete from ai_experience_runtime.grants where user_id=NEW.id;
 delete from ai_experience_runtime.cycles where user_id=NEW.id;
 return null;
end $$;
create trigger experience_account_erasure after update of account_status on public.profiles
 for each row when(NEW.account_status='deleted' and OLD.account_status is distinct from NEW.account_status)
 execute function ai_experience_runtime.erase_account();

-- Extend the installed, guarded functions, preserving all authority checks. Each exact
-- anchor must occur once: an unknown baseline aborts this entire installation.
do $$declare spec record; body text; old_text text; new_text text;
begin
 for spec in select * from (values
  ('settle_agent_app_termination()', 'available_credits=available_credits+NEW.credits',
   'available_credits=available_credits+case when ai_experience_runtime.sponsored(NEW.generation_id,1) then 0 else NEW.credits end'),
  ('settle_agent_app_failure()', 'available_credits=available_credits+NEW.credits',
   'available_credits=available_credits+case when ai_experience_runtime.sponsored(NEW.generation_id,1) then 0 else NEW.credits end'),
  ('guard_agent_app_failure()', 'NEW.undelivered_policy:=route.undelivered_policy;',
   'NEW.undelivered_policy:=case when exists(select 1 from ai_experience_runtime.reservations where generation_id=NEW.generation_id) then ''release_undelivered_v1'' else route.undelivered_policy end;')
 ) as patches(signature,old_text,new_text) loop
  select pg_get_functiondef(spec.signature::regprocedure) into body;
  old_text:=spec.old_text; new_text:=spec.new_text;
  if (length(body)-length(replace(body,old_text,'')))/length(old_text)<>1 then raise exception 'EXPERIENCE_RUNTIME_BASELINE_CHANGED: %',spec.signature; end if;
  execute replace(body,old_text,new_text);
 end loop;
end $$;
revoke all on all functions in schema ai_experience_runtime from public;
