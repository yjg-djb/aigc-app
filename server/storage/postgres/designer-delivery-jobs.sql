create table designer_delivery_jobs (
 design_version_id uuid primary key references designer_purchase_versions(id) on delete restrict,
 user_id uuid not null references profiles(id) on delete restrict,
 copy_json text not null check(octet_length(copy_json)<=4096 and jsonb_typeof(copy_json::jsonb)='object'),
 state text not null check(state in ('copying','staged','failed','uncertain')),
 attempt integer not null check(attempt>0),
 token uuid not null,
 lease_until timestamptz not null,
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp()
);
create function guard_designer_delivery_job() returns trigger language plpgsql as $$
declare v designer_purchase_versions; a jsonb; expected jsonb;
begin
 if tg_op='DELETE' then raise exception 'DESIGNER_DELIVERY_JOB_DELETE_FORBIDDEN' using errcode='23514'; end if;
 if tg_op='INSERT' then
  select * into v from designer_purchase_versions where id=new.design_version_id and user_id=new.user_id;
  if not found then raise exception 'DESIGNER_DELIVERY_JOB_VERSION_INVALID' using errcode='23514'; end if;
  a:=v.source_json::jsonb->'asset';
  expected:=jsonb_build_object('userId',new.user_id,'designVersionId',new.design_version_id,'sourceSha256',v.source_sha256,
   'storageIdentity',a->>'storageIdentity','sha256',a->>'sha256','byteLength',a->'byteLength','contentType',a->>'contentType',
   'objectKey','designer-delivery-copies/'||new.user_id::text||'/'||new.design_version_id::text||'/'||(a->>'sha256')||'.'||
    case a->>'contentType' when 'image/png' then 'png' when 'image/jpeg' then 'jpg' when 'image/webp' then 'webp' end);
  if new.copy_json::jsonb is distinct from expected or new.state<>'copying' or new.attempt<>1 then
   raise exception 'DESIGNER_DELIVERY_JOB_COPY_INVALID' using errcode='23514'; end if;
  new.created_at:=clock_timestamp();
 else
  if (new.design_version_id,new.user_id,new.copy_json,new.created_at) is distinct from
     (old.design_version_id,old.user_id,old.copy_json,old.created_at) then
   raise exception 'DESIGNER_DELIVERY_JOB_IMMUTABLE' using errcode='23514'; end if;
  if new.state='copying' then
   if (old.state='copying' and old.lease_until>clock_timestamp()) or new.attempt<>old.attempt+1 or new.token=old.token then
    raise exception 'DESIGNER_DELIVERY_JOB_BUSY' using errcode='23514'; end if;
  elsif old.state<>'copying' or new.attempt<>old.attempt or new.token<>old.token or new.lease_until<>old.lease_until
     or (new.state='staged' and old.lease_until<=clock_timestamp()) then
   raise exception 'DESIGNER_DELIVERY_JOB_FENCE_INVALID' using errcode='23514';
  end if;
 end if;
 if new.state='copying' and (new.lease_until<=clock_timestamp() or new.lease_until>clock_timestamp()+interval '5 minutes') then
  raise exception 'DESIGNER_DELIVERY_JOB_LEASE_INVALID' using errcode='23514'; end if;
 if new.state in ('copying','staged') then
  select * into v from designer_purchase_versions where id=new.design_version_id and user_id=new.user_id;
  if not found then raise exception 'DESIGNER_DELIVERY_JOB_VERSION_INVALID' using errcode='23514'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ai-private-result:'||v.generation_id::text,0));
  perform 1 from profiles p join ai_private_results r on r.user_id=p.id
   where p.id=new.user_id and r.generation_id=v.generation_id and p.account_status='active' and r.state='active'
    and r.expires_at>clock_timestamp() and r.sha256=new.copy_json::jsonb->>'sha256'
    and r.storage_identity=new.copy_json::jsonb->>'storageIdentity' for share of p,r;
  if not found then raise exception 'DESIGNER_DELIVERY_JOB_SOURCE_INVALID' using errcode='23514'; end if;
 end if;
 new.updated_at:=clock_timestamp(); return new;
end $$;
create trigger designer_delivery_job_guard before insert or update or delete on designer_delivery_jobs
 for each row execute function guard_designer_delivery_job();
alter table designer_delivery_jobs enable row level security;
create policy designer_delivery_job_owner on designer_delivery_jobs using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
revoke all on designer_delivery_jobs from public;
