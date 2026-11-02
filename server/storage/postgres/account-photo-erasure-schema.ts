import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";

/** Explicit candidate extension. The executor role is separately provisioned; never grant it to the API login. */
export const accountPhotoErasureSql = `
do $$ begin
 if not exists(select 1 from pg_roles where rolname='ido_account_erasure_worker' and not rolcanlogin and not rolsuper and not rolbypassrls)
 then raise exception 'ACCOUNT_ERASURE_SEPARATE_WORKER_ROLE_REQUIRED'; end if;
 if not exists(select 1 from information_schema.columns where table_schema='account_erasure' and table_name='jobs'
   and column_name='next_at' and data_type='timestamp with time zone' and is_nullable='NO')
 then raise exception 'ACCOUNT_ERASURE_LEDGER_BASELINE_REQUIRED'; end if;
end $$;
create function account_erasure.photo_clock() returns timestamptz language sql volatile as $$select clock_timestamp()$$;
revoke all on function account_erasure.photo_clock() from public;
create table account_erasure.photo_batches (
 request_id uuid primary key references account_erasure.jobs(request_id),
 owner_id uuid not null references public.profiles(id), photo_count bigint not null check(photo_count>=0),
 completed_at timestamptz, unique(request_id,owner_id)
);
create table account_erasure.photo_objects (
 request_id uuid not null, owner_id uuid not null, photo_id uuid not null,
 kind text not null check(kind in ('original','quarantine')),
 object_key text not null, storage_identity text not null check(storage_identity ~ '^(s3|oss)-v1:[a-f0-9]{64}$'),
 source_sha256 text not null check(source_sha256 ~ '^[a-f0-9]{64}$'),
 first_absence_at timestamptz, confirmed_absence_at timestamptz, next_check_at timestamptz not null,
 primary key(request_id,photo_id,kind),
 foreign key(request_id,owner_id) references account_erasure.photo_batches(request_id,owner_id)
);
revoke all on account_erasure.photo_batches,account_erasure.photo_objects from public;

create function account_erasure.photo_context(owner uuid) returns boolean language plpgsql stable as $$declare restoring boolean:=false;
begin
 if current_user<>'ido_account_erasure_worker' then return false; end if;
 if to_regprocedure('account_erasure.restore_execution_allowed(uuid,uuid)') is not null then restoring:=account_erasure.restore_execution_allowed(nullif(current_setting('app.erasure_request',true),'')::uuid,owner);end if;
 return exists(select 1 from account_erasure.jobs j
   join public.account_deletion_requests d on d.id=j.request_id and d.user_id=j.user_id
   join public.profiles p on p.id=j.user_id
   where j.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid
    and j.token=nullif(current_setting('app.erasure_token',true),'')::uuid and j.user_id=owner
    and j.next_step='private_data' and j.state='leased' and j.lease_until>clock_timestamp()
    and d.status='executing' and d.scheduled_for<=clock_timestamp()
    and (d.requested_at<=clock_timestamp()-interval '30 minutes' or restoring)
    and p.account_status='deletion_executing' and p.account_domain='consumer');
end $$;
create function account_erasure.photo_source_valid(owner uuid,photo uuid,source_digest text,key text,identity text,object_kind text)
returns boolean language sql stable as $$
 select exists(select 1 from public.ai_personal_try_on_media m where m.id=photo and m.owner_id=owner and m.state='revoked'
  and m.storage_identity=identity and source_digest=encode(sha256(convert_to(m.source_json,'UTF8')),'hex')
  and key=case object_kind when 'original' then m.object_key when 'quarantine' then m.quarantine_key end)
$$;
create function account_erasure.photo_delete_authorized(owner uuid,photo uuid) returns boolean language plpgsql stable as $$
begin
 if not account_erasure.photo_context(owner) then return false; end if;
 return (select count(*)=2 and bool_and(o.confirmed_absence_at is not null and
   account_erasure.photo_source_valid(owner,photo,o.source_sha256,o.object_key,o.storage_identity,o.kind))
   from account_erasure.photo_objects o
   where o.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and o.owner_id=owner and o.photo_id=photo);
end $$;
revoke all on function account_erasure.photo_source_valid(uuid,uuid,text,text,text,text) from public;
-- Guards can be called by ordinary API operations, but return false without worker authority.
grant usage on schema account_erasure to public;
grant execute on function account_erasure.photo_context(uuid),account_erasure.photo_delete_authorized(uuid,uuid) to public;

create function account_erasure.guard_photo_object() returns trigger language plpgsql as $$
declare at timestamptz:=account_erasure.photo_clock(); begin
 if not account_erasure.photo_context(case when TG_OP='DELETE' then OLD.owner_id else NEW.owner_id end)
 then raise exception 'ACCOUNT_ERASURE_PHOTO_AUTHORITY_REQUIRED'; end if;
 if TG_OP='DELETE' then
   if not exists(select 1 from account_erasure.photo_batches b where b.request_id=OLD.request_id and b.owner_id=OLD.owner_id and b.completed_at is not null)
    then raise exception 'ACCOUNT_ERASURE_PHOTO_MANIFEST_REQUIRED'; end if;
   return OLD;
 end if;
 if NEW.request_id is distinct from nullif(current_setting('app.erasure_request',true),'')::uuid
  or not account_erasure.photo_source_valid(NEW.owner_id,NEW.photo_id,NEW.source_sha256,NEW.object_key,NEW.storage_identity,NEW.kind)
 then raise exception 'ACCOUNT_ERASURE_PHOTO_BINDING_INVALID'; end if;
 if TG_OP='INSERT' then
  if NEW.first_absence_at is not null or NEW.confirmed_absence_at is not null then raise exception 'ACCOUNT_ERASURE_PHOTO_PROOF_INVALID'; end if;
  NEW.next_check_at:=at;
 else
  if (to_jsonb(NEW)-array['first_absence_at','confirmed_absence_at','next_check_at']) is distinct from
    (to_jsonb(OLD)-array['first_absence_at','confirmed_absence_at','next_check_at']) or OLD.confirmed_absence_at is not null
    or OLD.next_check_at>at then raise exception 'ACCOUNT_ERASURE_PHOTO_PROOF_INVALID'; end if;
  NEW.first_absence_at:=coalesce(OLD.first_absence_at,at);
  NEW.confirmed_absence_at:=case when OLD.first_absence_at is not null and OLD.first_absence_at<=at-interval '5 minutes' then at else null end;
  NEW.next_check_at:=at+interval '5 minutes';
 end if;
 return NEW;
end $$;
create trigger account_photo_object_guard before insert or update or delete on account_erasure.photo_objects
 for each row execute function account_erasure.guard_photo_object();

create function account_erasure.guard_photo_batch() returns trigger language plpgsql as $$begin
 if TG_OP='DELETE' and current_setting('role',true)='ido_account_proof_retention_worker' then if to_regprocedure('account_erasure.proof_delete_allowed(uuid)') is not null then if account_erasure.proof_delete_allowed(OLD.request_id) then return OLD;end if;end if;end if;
 if TG_OP='DELETE' and current_setting('role',true)='ido_account_proof_retention_worker' then if to_regprocedure('account_erasure.proof_delete_allowed(uuid)') is not null then if account_erasure.proof_delete_allowed(OLD.request_id) then return OLD;end if;end if;end if;
 if TG_OP='DELETE' then raise exception 'ACCOUNT_ERASURE_PHOTO_BATCH_IMMUTABLE'; end if;
 if not account_erasure.photo_context(NEW.owner_id)
  or NEW.request_id is distinct from nullif(current_setting('app.erasure_request',true),'')::uuid
 then raise exception 'ACCOUNT_ERASURE_PHOTO_AUTHORITY_REQUIRED'; end if;
 if TG_OP='INSERT' then
  if NEW.completed_at is not null or NEW.photo_count<>(select count(*) from public.ai_personal_try_on_media where owner_id=NEW.owner_id)
   then raise exception 'ACCOUNT_ERASURE_PHOTO_PROOF_INVALID'; end if;
 elsif (to_jsonb(NEW)-'completed_at') is distinct from (to_jsonb(OLD)-'completed_at') or OLD.completed_at is not null
  or NEW.completed_at is null or exists(select 1 from public.ai_personal_try_on_media where owner_id=NEW.owner_id)
  or exists(select 1 from account_erasure.photo_objects where request_id=NEW.request_id and confirmed_absence_at is null)
  or (select count(*) from account_erasure.photo_objects where request_id=NEW.request_id)<>NEW.photo_count*2
 then raise exception 'ACCOUNT_ERASURE_PHOTO_PROOF_INVALID';
 else NEW.completed_at:=account_erasure.photo_clock(); end if;
 return NEW;
end $$;
create trigger account_photo_batch_guard before insert or update or delete on account_erasure.photo_batches
 for each row execute function account_erasure.guard_photo_batch();

-- Keep every existing normal-operation check. Add only a role/request/token/source/absence-bound DELETE path.
do $$ declare name text; expected text; body text; definition text; injected text; begin
 for name,expected in values
 ('guard_personal_try_on_media','4533293e289a58c7f906e683fd84f7f7548a89c137434b79e1e6e91739d31085'),
 ('guard_personal_try_on_media_grant','8bd6432791ec1b09e896bdcdafc4b7583d300ad8ea9bf50d4dd050cea5dcd2e1') loop
  select p.prosrc,pg_get_functiondef(p.oid) into body,definition from pg_proc p
   where p.oid=('public.'||name||'()')::regprocedure;
  if encode(sha256(convert_to(body,'UTF8')),'hex')<>expected then raise exception 'ACCOUNT_ERASURE_PHOTO_GUARD_BASELINE_REQUIRED'; end if;
  injected:='begin'||chr(10)||' if TG_OP=''DELETE'' and account_erasure.photo_delete_authorized(OLD.owner_id,OLD.'||
   case name when 'guard_personal_try_on_media' then 'id' else 'photo_id' end||') then return OLD; end if;';
  execute regexp_replace(definition,'\\mbegin\\M',injected,'i');
 end loop;
end $$;
grant usage on schema account_erasure,public to ido_account_erasure_worker;
grant select,insert,update on account_erasure.photo_batches to ido_account_erasure_worker;
grant select,insert,update,delete on account_erasure.photo_objects to ido_account_erasure_worker;
revoke select on public.profiles from ido_account_erasure_worker;
grant select(id,identity_issuer,identity_subject,account_status,account_domain) on public.profiles to ido_account_erasure_worker;
grant select on public.account_deletion_requests,account_erasure.jobs to ido_account_erasure_worker;
revoke update(account_status) on public.profiles from ido_account_erasure_worker;
grant update(updated_at) on public.profiles to ido_account_erasure_worker;
grant select,update,delete on public.ai_personal_try_on_media to ido_account_erasure_worker;
grant select,delete on public.ai_personal_try_on_media_grants to ido_account_erasure_worker;
grant select on public.ai_agent_safety_reviews to ido_account_erasure_worker;
grant execute on function account_erasure.photo_clock(),account_erasure.photo_source_valid(uuid,uuid,text,text,text,text) to ido_account_erasure_worker;
`;

const checksum = createHash("sha256").update(accountPhotoErasureSql).digest("hex");
async function authorityFingerprint(tx: QueryExecutor): Promise<string> {
  const row = (await tx.query<{ fingerprint: string }>(`with expected(name) as (values
    ('public.guard_personal_try_on_media()'),('public.guard_personal_try_on_media_grant()'),
    ('account_erasure.photo_clock()'),('account_erasure.photo_context(uuid)'),
    ('account_erasure.photo_source_valid(uuid,uuid,text,text,text,text)'),('account_erasure.photo_delete_authorized(uuid,uuid)'),
    ('account_erasure.guard_photo_object()'),('account_erasure.guard_photo_batch()')),
    guards(table_id,name) as (values ('public.ai_personal_try_on_media'::regclass,'personal_try_on_media_guard'),
    ('public.ai_personal_try_on_media_grants'::regclass,'personal_try_on_media_grant_guard'),
    ('account_erasure.photo_objects'::regclass,'account_photo_object_guard'),
    ('account_erasure.photo_batches'::regclass,'account_photo_batch_guard'))
    select encode(sha256(convert_to(jsonb_build_object(
      'functions',(select jsonb_agg(jsonb_build_array(e.name,pg_get_functiondef(p.oid)) order by e.name)
        from expected e join pg_proc p on p.oid=e.name::regprocedure),
      'triggers',(select jsonb_agg(jsonb_build_array(g.name,t.tgenabled,pg_get_triggerdef(t.oid,true)) order by g.name)
        from guards g join pg_trigger t on t.tgrelid=g.table_id and t.tgname=g.name),
      'columns',(select jsonb_agg(jsonb_build_array(table_name,column_name,data_type,is_nullable,column_default) order by table_name,ordinal_position)
        from information_schema.columns where table_schema='account_erasure' and table_name in('photo_objects','photo_batches')),
      'constraints',(select jsonb_agg(jsonb_build_array(conname,pg_get_constraintdef(oid,true)) order by conname)
        from pg_constraint where conrelid in ('account_erasure.photo_objects'::regclass,'account_erasure.photo_batches'::regclass))
    )::text,'UTF8')),'hex') fingerprint`)).rows[0];
  if (!row || !/^[a-f0-9]{64}$/u.test(row.fingerprint)) throw Error("ACCOUNT_ERASURE_PHOTO_SCHEMA_UNSAFE");
  return row.fingerprint;
}

export async function installAccountPhotoErasureSchema(database: Database): Promise<void> {
  await database.run(async tx => {
    await tx.query("select pg_advisory_xact_lock(hashtextextended('account-photo-erasure-schema-v1',0))");
    const exists = (await tx.query<{ present: boolean }>("select to_regclass('account_erasure.photo_schema') is not null present")).rows[0]?.present;
    if (exists) {
      const rows = (await tx.query<{ version: number; checksum: string; authority_fingerprint: string }>("select version,checksum,authority_fingerprint from account_erasure.photo_schema")).rows;
      if (rows.length !== 1 || rows[0]!.version !== 1 || rows[0]!.checksum !== checksum || rows[0]!.authority_fingerprint !== await authorityFingerprint(tx)) throw Error("ACCOUNT_ERASURE_PHOTO_SCHEMA_UNSAFE");
      return;
    }
    await tx.query(accountPhotoErasureSql);
    await tx.query(`create table account_erasure.photo_schema(version integer primary key check(version=1),checksum text not null,authority_fingerprint text not null);
      revoke all on account_erasure.photo_schema from public`);
    await tx.query("insert into account_erasure.photo_schema values(1,$1,$2)", [checksum, await authorityFingerprint(tx)]);
  });
}
