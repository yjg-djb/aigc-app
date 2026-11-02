import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { verifyMaterialProvenanceSchema } from "./creative-material-provenance.ts";

/** No delivery-copy or platform-IP deletion authority. Original publication and result metadata remain for the DB phase. */
export const accountArtifactErasureSql=`
do $$begin
 if not exists(select 1 from pg_roles where rolname='ido_account_erasure_worker' and not rolcanlogin and not rolsuper and not rolbypassrls)
  or not exists(select 1 from information_schema.columns where table_schema='account_erasure' and table_name='jobs' and column_name='next_at')
 then raise exception 'ACCOUNT_ERASURE_ARTIFACT_BASELINE_REQUIRED'; end if;
end $$;
create function account_erasure.artifact_clock() returns timestamptz language sql volatile as $$select clock_timestamp()$$;
create table account_erasure.artifact_batches(request_id uuid primary key references account_erasure.jobs(request_id),owner_id uuid not null references public.profiles(id),
 object_count bigint not null check(object_count>=0),completed_at timestamptz,remaining_sources_sha256 text,unique(request_id,owner_id));
create table account_erasure.artifact_objects(request_id uuid not null,owner_id uuid not null,kind text not null check(kind in ('material','private_result','display_object')),
 resource_id uuid not null,object_key text not null,storage_identity text not null check(storage_identity ~ '^(oss|s3)-v1:[a-f0-9]{64}$'),content_type text not null,
 source_sha256 text not null check(source_sha256 ~ '^[a-f0-9]{64}$'),first_at timestamptz,absent_at timestamptz,next_at timestamptz not null,
 primary key(request_id,kind,resource_id),foreign key(request_id,owner_id) references account_erasure.artifact_batches(request_id,owner_id));
revoke all on account_erasure.artifact_batches,account_erasure.artifact_objects from public;
create function account_erasure.artifact_context(owner uuid) returns boolean language plpgsql stable as $$declare restoring boolean:=false;begin
 if current_user<>'ido_account_erasure_worker' then return false; end if;
 if to_regprocedure('account_erasure.restore_execution_allowed(uuid,uuid)') is not null then restoring:=account_erasure.restore_execution_allowed(nullif(current_setting('app.erasure_request',true),'')::uuid,owner);end if;
 return exists(select 1 from account_erasure.jobs j join public.account_deletion_requests d on d.id=j.request_id and d.user_id=j.user_id
  join public.profiles p on p.id=j.user_id where j.user_id=owner and j.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid
  and j.token=nullif(current_setting('app.erasure_token',true),'')::uuid and j.state='leased' and j.next_step='private_data' and j.lease_until>clock_timestamp()
  and d.status='executing' and d.scheduled_for<=clock_timestamp() and (d.requested_at<=clock_timestamp()-interval '30 minutes' or restoring)
  and p.account_status='deletion_executing' and p.account_domain='consumer');
end $$;
create function account_erasure.material_context(owner uuid) returns boolean language sql stable as $$select account_erasure.artifact_context(owner)$$;
create function account_erasure.artifact_sources(owner uuid) returns table(kind text,resource_id uuid,object_key text,storage_identity text,content_type text,source_sha256 text,valid boolean)
language sql stable as $$
 select 'material',m.id,m.object_key,b.storage_identity,m.content_type,
  encode(sha256(convert_to(jsonb_build_array(material_storage.source_hash(m),m.sha256,b.storage_identity,b.source_sha256)::text,'UTF8')),'hex'),
  b.material_id is not null and b.source_sha256=material_storage.source_hash(m) and m.object_key='creation-materials/'||m.owner_id::text||'/'||m.id::text||'.'||
   case m.content_type when 'image/png' then 'png' when 'image/jpeg' then 'jpg' when 'image/webp' then 'webp' when 'video/mp4' then 'mp4' else 'mov' end
 from public.creative_materials m left join material_storage.bindings b on b.material_id=m.id and b.owner_id=m.owner_id where m.owner_id=owner
 union all
 select 'private_result',coalesce(r.generation_id,p.generation_id),coalesce(r.object_key,'ai-private-results/'||p.user_id::text||'/'||p.generation_id::text||'/'||p.sha256||'.'||case p.content_type when 'image/png' then 'png' when 'image/jpeg' then 'jpg' else 'webp' end),
 coalesce(r.storage_identity,p.storage_identity),coalesce(r.content_type,p.content_type),
 encode(sha256(convert_to(jsonb_build_array(r.generation_id,r.user_id,r.object_key,r.storage_identity,r.sha256,r.byte_length,r.content_type,extract(epoch from r.expires_at),to_jsonb(p))::text,'UTF8')),'hex'),
 (r.generation_id is null or p.generation_id is null or (r.user_id=p.user_id and r.storage_identity=p.storage_identity and r.sha256=p.sha256 and r.content_type=p.content_type))
 from public.ai_private_results r full join public.ai_private_publications p on p.generation_id=r.generation_id
 where (r.user_id=owner or p.user_id=owner) and (r.object_key is not null or p.generation_id is not null)
 union all
 -- The primary display result is already covered by its private-publication source above.
 -- Secondary scene/poster images have their own bytes and must also disappear.
 select 'display_object',substr(encode(sha256(convert_to(d.user_id::text||':'||d.generation_id::text||':'||(a->>'sha256'),'UTF8')),'hex'),1,32)::uuid,
  'ai-private-results/'||d.user_id::text||'/'||d.generation_id::text||'/'||(a->>'sha256')||'.'||case a->>'contentType' when 'image/png' then 'png' when 'image/jpeg' then 'jpg' when 'image/webp' then 'webp' end,
  a->>'storageIdentity',a->>'contentType',encode(sha256(convert_to(jsonb_build_array(d.generation_id,d.user_id,d.manifest_json,a)::text,'UTF8')),'hex'),
  coalesce(d.manifest_json::jsonb->>'userId'=d.user_id::text and d.manifest_json::jsonb->>'generationId'=d.generation_id::text
   and a->>'userId'=d.user_id::text and a->>'generationId'=d.generation_id::text and a->>'sha256' ~ '^[a-f0-9]{64}$'
   and a->>'storageIdentity' ~ '^(oss|s3)-v1:[a-f0-9]{64}$' and (a->>'byteLength')::bigint between 1 and 8388608
   and a->>'contentType' in ('image/png','image/jpeg','image/webp') and a->>'kind' in ('model_display','scene','poster')
   and exists(select 1 from public.ai_private_publications p where p.generation_id=d.generation_id and p.user_id=d.user_id
    and p.storage_identity=a->>'storageIdentity' and p.expires_at=(a->>'expiresAt')::timestamptz),false)
 from public.ai_display_publications d cross join lateral jsonb_array_elements(d.manifest_json::jsonb->'assets') a
 where d.user_id=owner and not exists(select 1 from public.ai_private_publications p where p.generation_id=d.generation_id
   and p.user_id=d.user_id and p.sha256=a->>'sha256' and p.storage_identity=a->>'storageIdentity' and p.content_type=a->>'contentType')
$$;
create function account_erasure.artifact_preflight(owner uuid) returns void language plpgsql stable as $$begin
 if not account_erasure.artifact_context(owner) then raise exception 'ACCOUNT_ERASURE_ARTIFACT_AUTHORITY_REQUIRED'; end if;
 if exists(select 1 from account_erasure.artifact_sources(owner) where not coalesce(valid,false) or storage_identity is null
  or storage_identity !~ '^(oss|s3)-v1:[a-f0-9]{64}$' or object_key is null)
 then raise exception 'ACCOUNT_ERASURE_ARTIFACT_ORIGINAL_BINDING_REQUIRED'; end if;
 if exists(select 1 from public.platform_ip_materials ip join public.creative_materials m on m.id=ip.material_id where m.owner_id=owner)
 then raise exception 'ACCOUNT_ERASURE_ARTIFACT_PLATFORM_TRANSFER_REQUIRED'; end if;
 if exists(select 1 from public.ai_generation_jobs where user_id=owner and status not in ('completed','failed','cancelled'))
  or exists(select 1 from public.ai_designer_turns where user_id=owner and state in ('queued','running','outcome_unknown'))
 then raise exception 'ACCOUNT_ERASURE_ARTIFACT_WRITERS_UNCONFIRMED'; end if;
 if exists(select 1 from public.ai_display_publications d where d.user_id=owner and
   (jsonb_typeof(d.manifest_json::jsonb->'assets') is distinct from 'array' or jsonb_array_length(d.manifest_json::jsonb->'assets') not between 1 and 3
    or d.manifest_json::jsonb->>'userId' is distinct from d.user_id::text or d.manifest_json::jsonb->>'generationId' is distinct from d.generation_id::text))
 then raise exception 'ACCOUNT_ERASURE_ARTIFACT_ORIGINAL_BINDING_REQUIRED'; end if;
 if exists(select 1 from public.ai_display_publications where user_id=owner and state<>'published') then raise exception 'ACCOUNT_ERASURE_ARTIFACT_WRITERS_UNCONFIRMED'; end if;
 if exists(select 1 from public.ai_agent_app_adjudications where user_id=owner) then raise exception 'ACCOUNT_ERASURE_ARTIFACT_HELD_REVIEW_REQUIRED'; end if;
 if to_regclass('public.designer_purchase_versions') is not null then
  if exists(select 1 from public.designer_purchase_versions where user_id=owner) then raise exception 'ACCOUNT_ERASURE_ARTIFACT_TRADE_REVIEW_REQUIRED'; end if;
 end if;
 if exists(select 1 from public.creative_materials m join public.creation_assets a on a.url=m.public_url join public.creation_projects c on c.id=a.project_id where m.owner_id=owner and c.user_id is distinct from owner)
 then raise exception 'ACCOUNT_ERASURE_ARTIFACT_FOREIGN_REFERENCE'; end if;
end $$;
create function account_erasure.material_delete_authorized(owner uuid,material uuid) returns boolean language plpgsql stable as $$begin
 if not account_erasure.artifact_context(owner) then return false; end if;
 return exists(select 1 from account_erasure.artifact_objects o join public.creative_materials m on m.id=o.resource_id and m.owner_id=o.owner_id
  where o.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and o.owner_id=owner and o.kind='material' and o.resource_id=material and o.absent_at is not null
  and m.object_key=o.object_key and m.content_type=o.content_type and m.state='revoked'
  and o.source_sha256=encode(sha256(convert_to(jsonb_build_array(material_storage.source_hash(m),m.sha256,o.storage_identity,material_storage.source_hash(m))::text,'UTF8')),'hex'));
end $$;
create function account_erasure.guard_artifact_object() returns trigger language plpgsql as $$declare at timestamptz:=account_erasure.artifact_clock();begin
 if not account_erasure.artifact_context(case when TG_OP='DELETE' then OLD.owner_id else NEW.owner_id end) then raise exception 'ACCOUNT_ERASURE_ARTIFACT_AUTHORITY_REQUIRED'; end if;
 if TG_OP='DELETE' then
  if not exists(select 1 from account_erasure.artifact_batches b where b.request_id=OLD.request_id and b.completed_at is not null) then raise exception 'ACCOUNT_ERASURE_ARTIFACT_MANIFEST_REQUIRED'; end if;
  return OLD;
 end if;
 if NEW.request_id is distinct from nullif(current_setting('app.erasure_request',true),'')::uuid or not exists(select 1 from account_erasure.artifact_sources(NEW.owner_id) s
  where s.kind=NEW.kind and s.resource_id=NEW.resource_id and s.source_sha256=NEW.source_sha256 and s.object_key=NEW.object_key and s.storage_identity=NEW.storage_identity and s.content_type=NEW.content_type and s.valid)
 then raise exception 'ACCOUNT_ERASURE_ARTIFACT_SOURCE_CHANGED'; end if;
 if TG_OP='INSERT' then
  if NEW.first_at is not null or NEW.absent_at is not null then raise exception 'ACCOUNT_ERASURE_ARTIFACT_PROOF_INVALID'; end if;NEW.next_at:=at;
 else
  if (to_jsonb(NEW)-array['first_at','absent_at','next_at']) is distinct from (to_jsonb(OLD)-array['first_at','absent_at','next_at']) or OLD.absent_at is not null or OLD.next_at>at
  then raise exception 'ACCOUNT_ERASURE_ARTIFACT_PROOF_INVALID'; end if;
  NEW.first_at:=coalesce(OLD.first_at,at);NEW.absent_at:=case when OLD.first_at<=at-interval '5 minutes' then at else null end;NEW.next_at:=at+interval '5 minutes';
 end if;return NEW;
end $$;
create trigger account_artifact_object_guard before insert or update or delete on account_erasure.artifact_objects for each row execute function account_erasure.guard_artifact_object();
create function account_erasure.guard_artifact_batch() returns trigger language plpgsql as $$begin
 if TG_OP='DELETE' and current_setting('role',true)='ido_account_proof_retention_worker' then if to_regprocedure('account_erasure.proof_delete_allowed(uuid)') is not null then if account_erasure.proof_delete_allowed(OLD.request_id) then return OLD;end if;end if;end if;
 if TG_OP='DELETE' and current_setting('role',true)='ido_account_proof_retention_worker' then if to_regprocedure('account_erasure.proof_delete_allowed(uuid)') is not null then if account_erasure.proof_delete_allowed(OLD.request_id) then return OLD;end if;end if;end if;
 if TG_OP='DELETE' then raise exception 'ACCOUNT_ERASURE_ARTIFACT_BATCH_IMMUTABLE'; end if;
 if not account_erasure.artifact_context(NEW.owner_id) or NEW.request_id is distinct from nullif(current_setting('app.erasure_request',true),'')::uuid then raise exception 'ACCOUNT_ERASURE_ARTIFACT_AUTHORITY_REQUIRED'; end if;
 if TG_OP='INSERT' then
  if NEW.completed_at is not null or NEW.object_count<>(select count(*) from account_erasure.artifact_sources(NEW.owner_id)) then raise exception 'ACCOUNT_ERASURE_ARTIFACT_PROOF_INVALID'; end if;
 elsif (to_jsonb(NEW)-array['completed_at','remaining_sources_sha256']) is distinct from (to_jsonb(OLD)-array['completed_at','remaining_sources_sha256']) or OLD.completed_at is not null or NEW.completed_at is null
  or exists(select 1 from account_erasure.artifact_objects where request_id=NEW.request_id and absent_at is null)
  or (select count(*) from account_erasure.artifact_objects where request_id=NEW.request_id)<>NEW.object_count
  or exists(select 1 from public.creative_materials where owner_id=NEW.owner_id)
  or exists(select 1 from account_erasure.artifact_sources(NEW.owner_id) s where not exists(select 1 from account_erasure.artifact_objects o where o.request_id=NEW.request_id and o.kind=s.kind and o.resource_id=s.resource_id and o.source_sha256=s.source_sha256 and o.object_key=s.object_key and o.storage_identity=s.storage_identity))
 then raise exception 'ACCOUNT_ERASURE_ARTIFACT_PROOF_INVALID';
 else
  NEW.completed_at:=account_erasure.artifact_clock();
  select encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_array(s.kind,s.resource_id,s.object_key,s.storage_identity,s.source_sha256) order by s.kind,s.resource_id),'[]'::jsonb)::text,'UTF8')),'hex') into NEW.remaining_sources_sha256 from account_erasure.artifact_sources(NEW.owner_id) s;
 end if;return NEW;
end $$;
create trigger account_artifact_batch_guard before insert or update or delete on account_erasure.artifact_batches for each row execute function account_erasure.guard_artifact_batch();
revoke all on function account_erasure.artifact_sources(uuid),account_erasure.artifact_preflight(uuid) from public;
grant usage on schema account_erasure,material_storage,public to ido_account_erasure_worker;
revoke select on public.profiles from ido_account_erasure_worker;
grant select(id,identity_issuer,identity_subject,account_status,account_domain) on public.profiles to ido_account_erasure_worker;
grant select on public.account_deletion_requests,account_erasure.jobs,public.ai_generation_jobs,public.ai_designer_turns,public.ai_designer_generations,
 public.ai_designer_reference_grants,public.ai_private_results,public.ai_private_publications,public.ai_display_publications,public.creative_materials,public.creative_material_previews,public.platform_ip_materials,public.creation_assets,public.creation_projects,public.ai_agent_app_adjudications,material_storage.bindings to ido_account_erasure_worker;
-- PostgreSQL requires an UPDATE privilege for SELECT FOR UPDATE; no lifecycle-column write is needed here.
grant update(updated_at) on public.profiles to ido_account_erasure_worker;
grant update(state,revoked_at) on public.ai_private_results to ido_account_erasure_worker;
grant update(state),delete on public.creative_materials to ido_account_erasure_worker;
grant delete on public.creative_material_previews,material_storage.bindings to ido_account_erasure_worker;
grant select,insert,update on account_erasure.artifact_batches to ido_account_erasure_worker;
grant select,insert,update,delete on account_erasure.artifact_objects to ido_account_erasure_worker;
grant execute on all functions in schema material_storage to ido_account_erasure_worker;
grant execute on function account_erasure.artifact_sources(uuid),account_erasure.artifact_preflight(uuid) to ido_account_erasure_worker;
-- Existing RLS cannot hide a legal/foreign-reference hold from this narrowly bound erasure role.
create policy erasure_material_platform_read on public.platform_ip_materials for select to ido_account_erasure_worker using(exists(select 1 from public.creative_materials m where m.id=material_id and account_erasure.artifact_context(m.owner_id)));
create policy erasure_material_asset_read on public.creation_assets for select to ido_account_erasure_worker using(exists(select 1 from public.creative_materials m where m.public_url=url and account_erasure.artifact_context(m.owner_id)));
create policy erasure_material_creation_read on public.creation_projects for select to ido_account_erasure_worker using(exists(select 1 from public.creation_assets a join public.creative_materials m on m.public_url=a.url where a.project_id=creation_projects.id and account_erasure.artifact_context(m.owner_id)));
do $$begin if to_regclass('public.designer_purchase_versions') is not null then
 grant select on public.designer_purchase_versions to ido_account_erasure_worker;
 -- The retained-work overlay's owner policy expands an invoker-security view.
 -- Grant its existing read dependencies without changing any policy or mutation authority.
 if to_regclass('saved_work.private_results') is not null then
  grant usage on schema saved_work to ido_account_erasure_worker;
  grant select on saved_work.private_results,saved_work.assets to ido_account_erasure_worker;
 end if;
 create policy erasure_material_trade_read on public.designer_purchase_versions for select to ido_account_erasure_worker using(account_erasure.artifact_context(user_id));
end if;end $$;
`;
const checksum=createHash("sha256").update(accountArtifactErasureSql).digest("hex");
async function authority(tx:QueryExecutor):Promise<string>{
 const row=(await tx.query<{sha:string}>(`select encode(sha256(convert_to(jsonb_build_object(
 'functions',(select jsonb_agg(pg_get_functiondef(p.oid) order by p.proname) from pg_proc p where p.pronamespace='account_erasure'::regnamespace and (p.proname like 'artifact_%' or p.proname in ('guard_artifact_object','guard_artifact_batch','material_context','material_delete_authorized'))),
 'triggers',(select jsonb_agg(jsonb_build_array(t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,true)) order by t.tgname) from pg_trigger t where t.tgname in ('account_artifact_object_guard','account_artifact_batch_guard')),
 'columns',(select jsonb_agg(jsonb_build_array(table_name,column_name,data_type,is_nullable) order by table_name,ordinal_position) from information_schema.columns where table_schema='account_erasure' and table_name in ('artifact_batches','artifact_objects')),
 'constraints',(select jsonb_agg(jsonb_build_array(conname,pg_get_constraintdef(oid,true)) order by conname) from pg_constraint where conrelid in ('account_erasure.artifact_batches'::regclass,'account_erasure.artifact_objects'::regclass)),
 'policies',(select jsonb_agg(jsonb_build_array(polname,polrelid::regclass::text,pg_get_expr(polqual,polrelid),polroles) order by polname) from pg_policy where polname in ('erasure_material_platform_read','erasure_material_asset_read','erasure_material_creation_read','erasure_material_trade_read'))
 )::text,'UTF8')),'hex') sha`)).rows[0];if(!row?.sha)throw Error("ACCOUNT_ERASURE_ARTIFACT_SCHEMA_REQUIRED");return row.sha;
}
/** Read-only runtime check; never installs a missing schema. */
export async function verifyAccountArtifactErasureSchema(tx:QueryExecutor):Promise<void>{
 await verifyMaterialProvenanceSchema(tx);
 const rows=(await tx.query<{version:number;checksum:string;authority:string}>("select version,checksum,authority from account_erasure.artifact_schema")).rows;
 if(rows.length!==1||rows[0]!.version!==1||rows[0]!.checksum!==checksum||rows[0]!.authority!==await authority(tx))throw Error("ACCOUNT_ERASURE_ARTIFACT_SCHEMA_REQUIRED");
}
export async function installAccountArtifactErasureSchema(db:Database):Promise<void>{await db.run(async tx=>{
 await tx.query("set local lock_timeout='3s';set local statement_timeout='20s';set local search_path=public,pg_catalog");
 await tx.query("select pg_advisory_xact_lock(hashtextextended('account-artifact-erasure-v1',0))");await verifyMaterialProvenanceSchema(tx);
 if((await tx.query<{present:boolean}>("select to_regclass('account_erasure.artifact_schema') is not null present")).rows[0]?.present){
  const rows=(await tx.query<{version:number;checksum:string;authority:string}>("select version,checksum,authority from account_erasure.artifact_schema")).rows;
  if(rows.length!==1||rows[0]!.version!==1||rows[0]!.checksum!==checksum||rows[0]!.authority!==await authority(tx))throw Error("ACCOUNT_ERASURE_ARTIFACT_SCHEMA_REQUIRED");return;
 }
 await tx.query(accountArtifactErasureSql);await tx.query("create table account_erasure.artifact_schema(version integer primary key check(version=1),checksum text not null,authority text not null);revoke all on account_erasure.artifact_schema from public");
 await tx.query("insert into account_erasure.artifact_schema values(1,$1,$2)",[checksum,await authority(tx)]);
});}
