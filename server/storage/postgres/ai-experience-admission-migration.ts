import { createHash } from "node:crypto";
import type { PostgresMigration } from "./migrations.ts";
// Additive release 0149: do not rewrite the immutable 0122 migration or existing balances.
const sql = `-- Existing paid-credit admission is replaced only on its exact reviewed baseline.
do $$ begin
 if (select encode(sha256(convert_to(prosrc,'UTF8')),'hex') from pg_proc where oid='public.enforce_platform_ai_admission()'::regprocedure) <> '59ceed7c8a4db539b1ca0bc6196d6b6ea96df5070518384dd5028dd1ef19a7cb' then
  raise exception 'EXPERIENCE_ADMISSION_59ceed7c8a4db539b1ca0bc6196d6b6ea96df5070518384dd5028dd1ef19a7cb_CHANGED';
 end if;
end $$;
create or replace function public.enforce_platform_ai_admission() returns trigger language plpgsql as $$
declare credit public.ai_credit_accounts%rowtype; owner_status text; active_count integer; used integer;
 r record; policy jsonb; version integer; at timestamptz:=clock_timestamp(); concurrent_limit integer;
 daily_limit integer; recent integer; previous_at timestamptz; has_prior boolean:=false; cycle_matches boolean;
begin
 if TG_OP='UPDATE' and not (OLD.status='failed' and NEW.status='queued') then return NEW; end if;
 insert into public.ai_credit_accounts(user_id) values(NEW.user_id) on conflict(user_id) do nothing;
 select * into credit from public.ai_credit_accounts where user_id=NEW.user_id for update;
 select account_status into owner_status from public.profiles where id=NEW.user_id for share;
 if owner_status is distinct from 'active' then raise exception 'AI_ACCOUNT_NOT_ACTIVE'; end if;
 select count(*) into active_count from public.ai_generation_jobs where user_id=NEW.user_id and id<>NEW.id and status in('queued','processing','cancel_requested');
 if to_regclass('ai_experience_runtime.reservations') is not null then
  execute 'select version,policy from ai_experience_policy.releases where cancelled_at is null and effective_at<=$1 order by effective_at desc,version desc limit 1' into version,policy using at;
  execute 'select exists(select 1 from ai_experience_runtime.reservations where generation_id=$1 and user_id=$2)' into has_prior using NEW.id,NEW.user_id;
  -- A retry of an old, paid-credit job keeps its original billing semantics.
  if version is not null and (TG_OP='INSERT' or has_prior) then
   execute 'select * from ai_experience_runtime.reservations where generation_id=$1 and attempt=$2 and user_id=$3'
    into r using NEW.id,case when TG_OP='INSERT' then 1 else NEW.attempt_count+1 end,NEW.user_id;
   if r.generation_id is null then raise exception 'AI_EXPERIENCE_RESERVATION_REQUIRED'; end if;
   -- A concurrent publication must not retroactively invalidate an already admitted reservation.
   execute 'select version,policy from ai_experience_policy.releases where cancelled_at is null and effective_at<=$1 order by effective_at desc,version desc limit 1'
    into version,policy using r.admitted_at;
   execute 'select exists(select 1 from ai_experience_runtime.cycles where user_id=$1 and starts_at=$2 and ends_at=$3)'
    into cycle_matches using NEW.user_id,r.cycle_start,r.cycle_end;
   if not cycle_matches or version is null or r.state<>'reserved' or r.policy_version<>version
    or r.feature<>(case when NEW.kind='product' then 'creation' else 'display' end)
    or r.cycle_start>at or r.cycle_end<=at or r.admitted_at<r.cycle_start or r.admitted_at>at then
    raise exception 'AI_EXPERIENCE_RESERVATION_REQUIRED';
   end if;
   daily_limit:=coalesce((policy#>>'{daily,total}')::integer,(policy#>>'{creation,daily}')::integer+(policy#>>'{display,daily}')::integer);
   concurrent_limit:=least(credit.active_limit,(policy#>>'{protection,concurrent}')::integer);
   if daily_limit is null or concurrent_limit is null then raise exception 'EXPERIENCE_RUNTIME_POLICY_INVALID'; end if;
   if active_count>=concurrent_limit then raise exception 'AI_ACTIVE_LIMIT_EXCEEDED'; end if;
   execute 'select count(*) from ai_experience_runtime.reservations where user_id=$1 and admitted_at>$2-interval ''1 minute'''
    into recent using NEW.user_id,at;
   execute 'select max(admitted_at) from ai_experience_runtime.reservations where user_id=$1 and not(generation_id=$2 and attempt=$3)'
    into previous_at using NEW.user_id,NEW.id,r.attempt;
   if recent>(policy#>>'{protection,requestsPerMinute}')::integer
    or previous_at+make_interval(secs=>(policy#>>'{protection,cooldownSeconds}')::integer)>at then raise exception 'AI_EXPERIENCE_RATE_LIMIT'; end if;
   if r.source='daily' then
    execute 'select count(*) from ai_experience_runtime.reservations where user_id=$1 and source=''daily'' and state<>''released'' and admitted_at>=$2'
     into used using NEW.user_id,r.cycle_start;
    if used>daily_limit then raise exception 'AI_EXPERIENCE_LIMIT'; end if;
   elsif r.source='purchase' then
    execute 'select (case when $3=''creation'' then g.creation else g.display end)-(select count(*) from ai_experience_runtime.reservations x where x.order_id=g.order_id and x.feature=$3 and x.state<>''released'') from ai_experience_runtime.grants g where order_id=$1 and user_id=$2 and expires_at>$4'
     into used using r.order_id,NEW.user_id,r.feature,at;
    if used is null or used<0 then raise exception 'AI_EXPERIENCE_LIMIT'; end if;
   else
    if credit.cycle_ends_at<=at then raise exception 'AI_CREDITS_EXPIRED'; end if;
   end if;
   return NEW;
  end if;
 end if;
 if credit.cycle_ends_at<=at then raise exception 'AI_CREDITS_EXPIRED'; end if;
 select count(*) into used from public.ai_generation_jobs where user_id=NEW.user_id and id<>NEW.id and created_at>=date_trunc('day',at);
 if active_count>=credit.active_limit then raise exception 'AI_ACTIVE_LIMIT_EXCEEDED'; end if;
 if used>=credit.daily_limit then raise exception 'AI_DAILY_QUOTA_EXCEEDED'; end if;
 return NEW;
end $$;
`;
export const aiExperienceAdmissionMigration: PostgresMigration = {
 id: "0149_ai_experience_admission", checksum: createHash("sha256").update(sql).digest("hex"),
 async up(tx) { await tx.query(sql); },
};

/** Exact function body recorded by PostgreSQL, verified before publishing a live allowance. */
export const aiExperienceAdmissionFunctionSha256 = createHash("sha256")
 .update(sql.split("returns trigger language plpgsql as $$")[1]!.split("$$;")[0]!).digest("hex");
