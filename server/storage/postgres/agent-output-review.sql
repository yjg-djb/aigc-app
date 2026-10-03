-- Explicit installation, separate from app_schema_migrations; no history is rewritten.
create schema output_review;
create table output_review.schema_version(version integer primary key check(version=1),checksum text not null);
create table output_review.guard_baseline(name text primary key,source_sha256 text not null,installed_sha256 text not null);
create table output_review.recoveries(
 generation_id uuid primary key references public.ai_agent_app_failures(generation_id),
 user_id uuid not null references public.profiles(id),idempotency_key uuid not null unique,
 authorization_ref text not null check(length(authorization_ref) between 1 and 200),
 evidence_sha256 text not null,database_role name not null default session_user,
 created_at timestamptz not null default clock_timestamp()
);
revoke all on output_review.recoveries,output_review.guard_baseline from public;
create function output_review.immutable() returns trigger language plpgsql as $$
begin raise exception 'AI_OUTPUT_REVIEW_IMMUTABLE'; end
$$;
create trigger output_review_recovery_immutable before update or delete on output_review.recoveries for each row execute function output_review.immutable();
create trigger output_review_baseline_immutable before update or delete on output_review.guard_baseline for each row execute function output_review.immutable();

-- A final supplier "review" is different from "block" and from a missing/uncertain response.
-- Exact supplier journal + original task/image binding are required before settlement.
create function output_review.valid_failure(f public.ai_agent_app_failures) returns boolean language plpgsql stable as $$
declare p jsonb; m jsonb; binding text; expected_data text;
begin
 p:=f.proof_json::jsonb; binding:=p->>'bindingJson'; m:=binding::jsonb;
 if (p->>'status'='completed' and p->>'decision'='review'
  and p->>'reviewScopeHash' ~ '^[a-f0-9]{64}$'
  and p->>'dataId' ~ '^[a-f0-9]{64}$' and p->>'inputSha256' ~ '^[a-f0-9]{64}$'
  and m->>'userId'=f.user_id::text and m->>'generationId'=f.generation_id::text
  and m->>'taskId'=f.task_id::text and m->>'scopeHash'=f.scope_hash
  and m->>'requestFingerprint'=f.request_fingerprint and m->>'idempotencyKey'=f.generation_id::text
  and m->>'sha256'=p->>'sha256' and m->>'sha256' ~ '^[a-f0-9]{64}$'
  and m->>'artifactId'=p->>'artifactId' and m->>'artifactId' ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'
  and m->>'providerRequestId' ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'
  and (m->>'byteLength')::bigint between 1 and 8388608 and m->>'contentType' in ('image/png','image/jpeg','image/webp')
  and encode(sha256(convert_to(binding,'UTF8')),'hex')=p->>'inputSha256') is not true then return false; end if;
 expected_data:=format('{"scopeHash":%s,"generationId":%s,"artifactId":%s}',to_jsonb(p->>'reviewScopeHash'),to_jsonb(f.generation_id::text),to_jsonb(m->>'artifactId'));
 if encode(sha256(convert_to(expected_data,'UTF8')),'hex') is distinct from p->>'dataId' then return false; end if;
 if not exists(select 1 from public.ai_agent_app_tasks a join public.ai_generation_jobs j on j.id=a.generation_id
  where a.generation_id=f.generation_id and a.user_id=f.user_id and a.project_id::text=m->>'projectId'
   and j.project_id=a.project_id and a.undelivered_policy='release_undelivered_v1'
   and ((a.agent='creative' and exists(select 1 from public.ai_agent_submissions s where s.generation_id=j.id
    and s.user_id=j.user_id and s.project_id=j.project_id and s.state='bound' and s.task_id=f.task_id
    and s.scope_hash=f.scope_hash and s.request_fingerprint=f.request_fingerprint and s.idempotency_key::text=m->>'idempotencyKey'))
    or (a.agent='display' and exists(select 1 from public.ai_display_agent_submissions s where s.generation_id=j.id
    and s.user_id=j.user_id and s.project_id=j.project_id and s.state='bound' and s.task_id=f.task_id
    and s.scope_hash=f.scope_hash and s.request_fingerprint=f.request_fingerprint and s.idempotency_key::text=m->>'idempotencyKey'))))
 then return false; end if;
 return exists(select 1 from public.ai_agent_safety_reviews r where r.data_id=p->>'dataId' and r.scope_hash=p->>'reviewScopeHash'
  and r.input_sha256=p->>'inputSha256' and r.sha256=p->>'sha256' and r.purpose='asset'
  and r.state='completed' and r.decision='review' and r.review_id=p->>'reviewId' and r.policy_version=p->>'reviewPolicy');
end
$$;

-- Extend only the evidence variant, preserving all existing locks, lease, owner,
-- no-delivery and ledger guards and their existing atomic settlement trigger.
do $$ declare body text; anchor text; actual text;
begin
 select encode(sha256(convert_to(prosrc,'UTF8')),'hex') into actual from pg_proc where oid='public.guard_agent_app_failure()'::regprocedure;
 if actual<>'cab1c1111d3d227874285a7264967e535742adb19f729eafb9d1c4c84a904826' then raise exception 'AI_OUTPUT_REVIEW_GUARD_BASELINE_REQUIRED'; end if;
 select pg_get_functiondef('public.guard_agent_app_failure()'::regprocedure) into body;
 anchor:=' elsif NEW.reason=''partial_result'' then';
 if (length(body)-length(replace(body,anchor,'')))<>length(anchor) then raise exception 'AI_OUTPUT_REVIEW_GUARD_BASELINE_REQUIRED'; end if;
 body:=replace(body,anchor,' elsif NEW.reason=''review_unavailable'' then
  if not output_review.valid_failure(NEW) then raise exception ''AI_OUTPUT_REVIEW_RECEIPT_REQUIRED''; end if;
'||anchor);
 execute body;
 insert into output_review.guard_baseline select 'guard_agent_app_failure',actual,encode(sha256(convert_to(prosrc,'UTF8')),'hex')
  from pg_proc where oid='public.guard_agent_app_failure()'::regprocedure;
end $$;
alter table public.ai_agent_app_failures drop constraint ai_agent_app_failures_reason_check;
alter table public.ai_agent_app_failures add constraint ai_agent_app_failures_reason_check
 check(reason in ('upstream_failed','partial_result','content_rejected','review_unavailable'));
