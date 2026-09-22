-- Independently versioned operational schema; does not rewrite the 0138 business ledger.
create schema ai_operations;
create table ai_operations.schema_version (version integer primary key check(version=1), checksum text not null);
create table ai_operations.settings (
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 dialogue_limit integer not null default 10000 check(dialogue_limit between 0 and 1000000),
 image_limit integer not null default 1000 check(image_limit between 0 and 1000000),
 vision_limit integer not null default 5000 check(vision_limit between 0 and 1000000),
 review_limit integer not null default 5000 check(review_limit between 0 and 1000000),
 alert_percent integer not null default 80 check(alert_percent between 50 and 95),
 version integer not null default 1 check(version>0),
 updated_at timestamptz not null default clock_timestamp()
);
insert into ai_operations.settings(singleton) values(true);
-- Bindings are deployment-owned: the web console cannot change providers, keys or model identities.
create table ai_operations.bindings (
 capability text primary key check(capability in('dialogue','image','vision','review')),
 scope text not null check(length(scope) between 1 and 200),
 policy_sha256 text not null check(policy_sha256 ~ '^[0-9a-f]{64}$'),
 acceptance_data_id text check(acceptance_data_id ~ '^[0-9a-f]{64}$'),
 created_at timestamptz not null default clock_timestamp(),
 check((capability='review' and acceptance_data_id is not null) or (capability<>'review' and acceptance_data_id is null))
);
create table ai_operations.calls (
 capability text not null references ai_operations.bindings(capability),
 intent text not null check(length(intent) between 1 and 300),
 fingerprint text not null check(fingerprint ~ '^[0-9a-f]{64}$'),
 scope text not null, policy_sha256 text not null,
 month date not null, reserved_at timestamptz not null default clock_timestamp(),
 settings_version integer not null,
 primary key(capability,intent)
);
create index ai_operations_month on ai_operations.calls(month,capability);
create function ai_operations.immutable_call() returns trigger language plpgsql as $$
begin raise exception 'AI_OPERATIONS_LEDGER_IMMUTABLE'; end;
$$;
create trigger immutable_call before update or delete on ai_operations.calls
 for each row execute function ai_operations.immutable_call();

-- Called in the same transaction as the provider's existing durable journal.
-- Reservations include failed/unknown calls; no blind refunds or retries.
create function ai_operations.reserve(p_capability text,p_scope text,p_policy text,p_intent text,p_fingerprint text)
returns boolean language plpgsql set search_path=pg_catalog,ai_operations as $$
declare cfg ai_operations.settings%rowtype; binding ai_operations.bindings%rowtype;
 prior ai_operations.calls%rowtype; month_start date; cap integer; used bigint;
begin
 select * into cfg from ai_operations.settings where singleton=true for update;
 if not found then raise exception 'AI_OPERATIONS_NOT_CONFIGURED'; end if;
 select * into binding from ai_operations.bindings where capability=p_capability;
 if not found or binding.scope<>p_scope or binding.policy_sha256<>p_policy
 then raise exception 'AI_OPERATIONS_BINDING_CONFLICT'; end if;
 select * into prior from ai_operations.calls where capability=p_capability and intent=p_intent;
 if found then
  if prior.fingerprint<>p_fingerprint or prior.scope<>p_scope or prior.policy_sha256<>p_policy
  then raise exception 'AI_OPERATIONS_INTENT_CONFLICT'; end if;
  return false;
 end if;
 if not cfg.enabled then raise exception 'AI_OPERATIONS_PAUSED'; end if;
 month_start := date_trunc('month',clock_timestamp() at time zone 'Asia/Shanghai')::date;
 cap := case p_capability when 'dialogue' then cfg.dialogue_limit when 'image' then cfg.image_limit
  when 'vision' then cfg.vision_limit when 'review' then cfg.review_limit else null end;
 if cap is null then raise exception 'AI_OPERATIONS_BINDING_CONFLICT'; end if;
 select count(*) into used from ai_operations.calls where month=month_start and capability=p_capability;
 if used>=cap then raise exception 'AI_OPERATIONS_MONTHLY_LIMIT'; end if;
 insert into ai_operations.calls(capability,intent,fingerprint,scope,policy_sha256,month,settings_version)
 values(p_capability,p_intent,p_fingerprint,p_scope,p_policy,month_start,cfg.version);
 return true;
end;
$$;
revoke all on schema ai_operations from public;
revoke all on all tables in schema ai_operations from public;
revoke all on all functions in schema ai_operations from public;
