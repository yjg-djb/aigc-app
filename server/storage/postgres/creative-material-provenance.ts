import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { verifyCreativeMaterialSchema } from "./creative-material-migration.ts";

/** Additive opt-in. Historical rows remain unbound until a separate operator attests original evidence. */
export const materialProvenanceSql = `
create schema material_storage;
create table material_storage.schema_version(version integer primary key check(version=1),checksum text not null,installed_at timestamptz not null default clock_timestamp(),authority_sha256 text);
create table material_storage.bindings(
 material_id uuid primary key references public.creative_materials(id) on delete restrict,
 owner_id uuid not null references public.profiles(id) on delete restrict,
 storage_identity text not null check(storage_identity ~ '^oss-v1:[a-f0-9]{64}$'),
 source_sha256 text not null check(source_sha256 ~ '^[a-f0-9]{64}$'),
 origin text not null check(origin in ('new_upload','historical_attestation')),
 evidence_sha256 text check(evidence_sha256 ~ '^[a-f0-9]{64}$'),created_at timestamptz not null default clock_timestamp(),
 check((origin='historical_attestation')=(evidence_sha256 is not null))
);
revoke all on schema material_storage from public;
revoke all on all tables in schema material_storage from public;
create function material_storage.source_hash(m public.creative_materials) returns text language sql immutable as $$
 select encode(sha256(convert_to(jsonb_build_object('id',m.id,'owner',m.owner_id,'name',m.name,'type',m.content_type,
   'bytes',m.byte_length,'md5',m.md5,'key',m.object_key,'url',m.public_url,'created',extract(epoch from m.created_at))::text,'UTF8')),'hex')
$$;
create function material_storage.erasure_allowed(owner uuid,material uuid) returns boolean language plpgsql stable as $$begin
 if current_user<>'ido_account_erasure_worker' or to_regprocedure('account_erasure.material_delete_authorized(uuid,uuid)') is null then return false; end if;
 return account_erasure.material_delete_authorized(owner,material);
end $$;
create function material_storage.guard_binding() returns trigger language plpgsql as $$declare m public.creative_materials; begin
 if TG_OP='DELETE' then
  if not material_storage.erasure_allowed(OLD.owner_id,OLD.material_id) then raise exception 'MATERIAL_STORAGE_BINDING_IMMUTABLE'; end if;
  return OLD;
 end if;
 if TG_OP<>'INSERT' then raise exception 'MATERIAL_STORAGE_BINDING_IMMUTABLE'; end if;
 select * into m from public.creative_materials where id=NEW.material_id for update;
 if not found or m.owner_id<>NEW.owner_id or NEW.source_sha256<>material_storage.source_hash(m) then raise exception 'MATERIAL_STORAGE_SOURCE_CHANGED'; end if;
 if NEW.origin='new_upload' then
  if m.state<>'reserved' or m.created_at<(select installed_at from material_storage.schema_version where version=1)
   or not exists(select 1 from public.profiles where id=m.owner_id and account_status='active')
  then raise exception 'MATERIAL_STORAGE_HISTORICAL_ATTESTATION_REQUIRED'; end if;
 elsif current_user<>'ido_material_storage_operator' then raise exception 'MATERIAL_STORAGE_OPERATOR_REQUIRED'; end if;
 NEW.created_at:=clock_timestamp(); return NEW;
end $$;
create trigger material_storage_binding_guard before insert or update or delete on material_storage.bindings for each row execute function material_storage.guard_binding();
create function material_storage.guard_source() returns trigger language plpgsql as $$begin
 if TG_OP='DELETE' then
  if not material_storage.erasure_allowed(OLD.owner_id,OLD.id) then raise exception 'MATERIAL_ERASURE_AUTHORITY_REQUIRED'; end if;
  return OLD;
 end if;
 if material_storage.source_hash(NEW) is distinct from material_storage.source_hash(OLD)
  or OLD.state='revoked' or (OLD.sha256 is not null and NEW.sha256 is distinct from OLD.sha256)
 then raise exception 'MATERIAL_STORAGE_SOURCE_IMMUTABLE'; end if;
 if NEW.state='revoked' and current_user='ido_account_erasure_worker' then
  if to_regprocedure('account_erasure.material_context(uuid)') is null or not account_erasure.material_context(NEW.owner_id)
   then raise exception 'MATERIAL_ERASURE_AUTHORITY_REQUIRED'; end if;
  return NEW;
 end if;
 perform id from public.profiles where id=NEW.owner_id and account_status='active' for share;
 if not found then raise exception 'MATERIAL_ACCOUNT_UNAVAILABLE'; end if;
 return NEW;
end $$;
create trigger material_storage_source_guard before update or delete on public.creative_materials for each row execute function material_storage.guard_source();
alter table material_storage.bindings enable row level security;
create policy material_storage_owner on material_storage.bindings using(owner_id=nullif(current_setting('app.account_id',true),'')::uuid);
revoke all on all functions in schema material_storage from public;
-- The source guard is invoked by normal writes. The authority function rejects all ordinary roles first.
grant usage on schema material_storage to public;
grant execute on function material_storage.source_hash(public.creative_materials),material_storage.erasure_allowed(uuid,uuid) to public;
`;
const checksum = createHash("sha256").update(materialProvenanceSql).digest("hex");
async function authority(tx: QueryExecutor): Promise<string> {
  const row=(await tx.query<{ sha: string }>(`select encode(sha256(convert_to(jsonb_build_object(
   'functions',(select jsonb_agg(pg_get_functiondef(p.oid) order by p.proname) from pg_proc p where p.pronamespace='material_storage'::regnamespace),
   'triggers',(select jsonb_agg(jsonb_build_array(t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,true)) order by t.tgname) from pg_trigger t where t.tgname in ('material_storage_binding_guard','material_storage_source_guard')),
   'columns',(select jsonb_agg(jsonb_build_array(column_name,data_type,is_nullable,column_default) order by ordinal_position) from information_schema.columns where table_schema='material_storage' and table_name='bindings'),
   'constraints',(select jsonb_agg(jsonb_build_array(conname,pg_get_constraintdef(oid,true)) order by conname) from pg_constraint where conrelid='material_storage.bindings'::regclass)
  )::text,'UTF8')),'hex') sha`)).rows[0];
  if (!row?.sha) throw Error("MATERIAL_PROVENANCE_SCHEMA_REQUIRED"); return row.sha;
}
export async function verifyMaterialProvenanceSchema(tx: QueryExecutor): Promise<void> {
  try {
    const rows=(await tx.query<{ version: number; checksum: string; authority_sha256: string }>("select version,checksum,authority_sha256 from material_storage.schema_version")).rows;
    if(rows.length!==1 || rows[0]!.version!==1 || rows[0]!.checksum!==checksum || rows[0]!.authority_sha256!==await authority(tx)) throw Error("schema mismatch");
  } catch { throw Object.assign(Error("创作素材存储来源尚未核实"),{ code:"MATERIAL_PROVENANCE_SCHEMA_REQUIRED",statusCode:503 }); }
}
export async function installMaterialProvenanceSchema(db: Database): Promise<void> {
  await db.run(async tx=>{
    await tx.query("set local lock_timeout='3s'; set local statement_timeout='20s'; set local search_path=public,pg_catalog");
    await tx.query("select pg_advisory_xact_lock(hashtextextended('material-provenance-v1',0))");
    await verifyCreativeMaterialSchema(tx);
    const found=(await tx.query<{ present: boolean }>("select to_regnamespace('material_storage') is not null present")).rows[0]?.present;
    if(found){await verifyMaterialProvenanceSchema(tx);return;}
    await tx.query(materialProvenanceSql);
    await tx.query("insert into material_storage.schema_version(version,checksum) values(1,$1)",[checksum]);
    await tx.query("update material_storage.schema_version set authority_sha256=$1 where version=1",[await authority(tx)]);
    await verifyMaterialProvenanceSchema(tx);
  });
}
