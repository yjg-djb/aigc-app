-- Internal candidate: append to the reviewed management App 0123 baseline.
-- A version is private source evidence, never a quote or a permanent order copy.
create table designer_purchase_versions (
 id uuid primary key,
 user_id uuid not null references profiles(id) on delete restrict,
 confirmation_id uuid not null references ai_design_confirmations(id) on delete restrict,
 generation_id uuid not null references ai_designer_generations(id) on delete restrict,
 source_json text not null check(octet_length(source_json)<=1048576 and jsonb_typeof(source_json::jsonb)='object'),
 source_sha256 text not null check(source_sha256=encode(sha256(convert_to(source_json,'UTF8')),'hex')),
 created_at timestamptz not null default clock_timestamp(),
 unique(user_id,confirmation_id)
);
create function guard_designer_purchase_version() returns trigger language plpgsql as $$
declare value jsonb;
begin
 if tg_op<>'INSERT' then raise exception 'DESIGNER_PURCHASE_VERSION_IMMUTABLE' using errcode='23514'; end if;
 value:=new.source_json::jsonb;
 perform pg_advisory_xact_lock(hashtextextended('ai-private-result:'||new.generation_id::text,0));
 perform 1 from profiles p
 join ai_generation_jobs j on j.user_id=p.id
 join ai_private_results r on r.generation_id=j.id and r.user_id=j.user_id
 where p.id=new.user_id and j.id=new.generation_id for share of p,j,r;
 if not exists(
  select 1 from ai_design_confirmations c
  join ai_confirmed_design_sources s on s.generation_id=c.generation_id and s.user_id=c.user_id
  join ai_designer_generations d on d.id=s.generation_id and d.user_id=s.user_id and d.session_id=s.project_id
  join ai_generation_jobs j on j.id=d.id and j.user_id=d.user_id and j.project_id=d.session_id
  join ai_agent_app_tasks a on a.generation_id=j.id and a.user_id=j.user_id and a.project_id=d.session_id and a.agent='creative'
  join ai_private_results r on r.generation_id=j.id and r.user_id=j.user_id
  join profiles p on p.id=j.user_id
  where c.id=new.confirmation_id and c.user_id=new.user_id and c.generation_id=new.generation_id
   and p.account_status='active' and j.status='completed' and r.state='active' and r.expires_at>clock_timestamp()
   and r.sha256=s.asset_sha256 and j.storage_path=r.object_key
   and j.image_url='/api/ai/private-results/'||j.id::text||'/content'
   and d.snapshot->'command'->'input'=j.input
   and d.snapshot->'command'->>'fingerprint'=a.request_fingerprint
   and j.input->'designer_origin'->>'session_id'=d.session_id::text
   and (j.input->'designer_origin'->>'version')::integer=d.session_version
   and d.snapshot->'template'->>'productId'=j.input->'designer_origin'->>'product_id'
   and d.snapshot->'template'->>'storeId'=j.input->'designer_origin'->>'store_id'
   and (value#>>'{asset,expiresAt}')::timestamptz=r.expires_at
   and value->>'productId' is not null and value->>'storeId' is not null
   and value=jsonb_build_object(
    'confirmationId',c.id,'generationId',d.id,'taskId',s.task_id,'taskVersion',s.task_version,'identitySha256',s.identity_sha256,
    'userId',d.user_id,'sessionId',d.session_id,'sessionVersion',d.session_version,
    'productId',d.snapshot->'template'->>'productId','storeId',d.snapshot->'template'->>'storeId',
    'templateId',d.snapshot->'template'->>'id','productType',d.snapshot->'template'->>'productType',
    'briefJson',s.brief_json,'identityJson',s.identity_json,
    'asset',jsonb_build_object('generationId',d.id,'userId',d.user_id,'sha256',r.sha256,'byteLength',r.byte_length,
     'contentType',r.content_type,'expiresAt',value#>>'{asset,expiresAt}','storageIdentity',r.storage_identity,'objectKey',r.object_key))
 ) then raise exception 'DESIGNER_PURCHASE_VERSION_SOURCE_INVALID' using errcode='23514'; end if;
 new.created_at:=clock_timestamp();
 return new;
end $$;
create trigger designer_purchase_version_guard before insert or update or delete on designer_purchase_versions
 for each row execute function guard_designer_purchase_version();
alter table designer_purchase_versions enable row level security;
create policy designer_purchase_version_owner on designer_purchase_versions using(
 user_id=nullif(current_setting('app.account_id',true),'')::uuid
 and exists(select 1 from profiles p join ai_private_results r on r.user_id=p.id
  where p.id=designer_purchase_versions.user_id and r.generation_id=designer_purchase_versions.generation_id
   and p.account_status='active' and r.state='active' and r.expires_at>clock_timestamp())
);
revoke all on designer_purchase_versions from public;
