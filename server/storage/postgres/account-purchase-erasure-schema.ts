import {canonicalErasurePrivilegeSql} from "./account-erasure-privilege-sql.ts";
import { accountRetentionExpiryRole } from "./account-purchase-expiry-sql.ts";
import { accountPurchaseRetentionSql } from "./account-purchase-retention-sql.ts";
import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { AccountErasureError } from "../../context/account-erasure.ts";
import { readErasureCatalog, erasureCatalogDigest } from "./account-erasure-catalog.ts";
import { verifyAccountPersonalDataErasure } from "./account-personal-data-erasure.ts";
import { purchaseErasureSourceCatalog } from "./account-purchase-erasure-catalog.ts";
import { accountArtifactErasureSql } from "./account-artifact-erasure-schema.ts";
import { verifySavedWorkRetentionSchema } from "./saved-work-retention-schema.ts";

export const purchaseErasureRole = "ido_account_purchase_erasure_worker";
export const purchaseRelations = purchaseErasureSourceCatalog.relations.map(r => `${r.schema}.${r.name}`);
const mutated = ["public.designer_purchase_versions", "public.designer_delivery_jobs", "public.designer_order_intents"];
const references = [...mutated, "designer_cart.items", "designer_cart.receipts"];
const guards = purchaseErasureSourceCatalog.triggers.filter(t => ["guard_designer_purchase_version", "guard_designer_delivery_job", "guard_designer_order_intent", "guard_bound_designer_order_item", "guard_designer_order_delivery"].includes(t.function));
const expected = erasureCatalogDigest(purchaseErasureSourceCatalog);
const fail = (code: string) => new AccountErasureError("ACCOUNT_ERASURE_PURCHASE_" + code);
export async function verifyPurchaseSourceCatalog(tx: QueryExecutor, installed: boolean): Promise<void> {
  await verifySavedWorkRetentionSchema(tx);
  const personal = (await tx.query<{ present: boolean }>("select to_regclass('account_erasure.personal_schema') is not null present")).rows[0]?.present;
  if (personal) await verifyAccountPersonalDataErasure(tx);
  const personalCart = personal ? ["designer_cart.items", "designer_cart.receipts"] : [];
  // The earlier file eraser adds one read-only policy to this source table. Verify its
  // exact role, expression and non-definer context before removing it from the baseline comparison.
  const artifactContext = accountArtifactErasureSql.match(/create function account_erasure\.artifact_context\(owner uuid\)[\s\S]*?as \$\$([\s\S]*?)\$\$;/u)?.[1];
  if (!artifactContext) throw fail("BASELINE_REQUIRED");
  const overlays = (await tx.query<{ valid: boolean }>(`select p.polcmd='r' and p.polpermissive and p.polwithcheck is null
    and p.polroles=array[r.oid]::oid[] and not r.rolsuper and not r.rolcanlogin and not r.rolbypassrls
    and pg_get_expr(p.polqual,p.polrelid)='account_erasure.artifact_context(user_id)'
    and not f.prosecdef and f.provolatile='s' and f.prosrc=$1 valid
    from pg_policy p left join pg_roles r on r.rolname='ido_account_erasure_worker'
    left join pg_proc f on f.oid=to_regprocedure('account_erasure.artifact_context(uuid)')
    where p.polrelid='public.designer_purchase_versions'::regclass and p.polname='erasure_material_trade_read'`, [artifactContext])).rows;
  if (overlays.length > 1 || overlays.length === 1 && overlays[0]?.valid !== true) throw fail("CATALOG_CHANGED");
  const actual = await readErasureCatalog(tx, { relations: purchaseRelations, referenceTargets: references,
    omittedTriggers: [...(installed ? mutated.map(relation => ({ relation, name: "account_purchase_write_guard" })) : []),
      ...personalCart.map(relation => ({ relation, name: "account_personal_write_guard" }))],
    omittedPolicies: [...(installed ? mutated.flatMap(relation => ["account_purchase_access", "account_purchase_bound"].map(name => ({ relation, name }))) : []),
      ...(overlays.length ? [{ relation: "public.designer_purchase_versions", name: "erasure_material_trade_read" }] : []),
      ...personalCart.flatMap(relation => ["account_personal_access", "account_personal_bound"].map(name => ({ relation, name })))],
    restoredTriggerFunctions: installed ? guards.map(t => ({ relation: `${t.schema}.${t.relation}`, name: t.name, sha256: t.function_sha256 })) : [],
  });
  if (actual !== expected) throw fail("CATALOG_CHANGED");
}

const role = purchaseErasureRole;
const metadataRoles=["ido_account_database_erasure_worker","ido_account_auxiliary_erasure_worker","ido_account_erasure_worker","ido_account_erasure_coordinator"] as const;
const metadataBody=`select version,checksum,authority from account_erasure.purchase_schema where current_setting('role',true) in (${metadataRoles.map(r=>"'"+r+"'").join(',')})`;

export const accountPurchaseErasureSql = `
create function account_erasure.purchase_context(owner uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select current_setting('role',true)='${role}' and owner=nullif(current_setting('app.account_id',true),'')::uuid
 and exists(select 1 from account_erasure.jobs j join public.account_deletion_requests d on d.id=j.request_id and d.user_id=j.user_id
  join public.profiles p on p.id=j.user_id where j.user_id=owner and p.account_domain='consumer' and p.account_status='deletion_executing'
  and d.status='executing' and j.next_step='private_data' and j.state='leased' and j.lease_until>clock_timestamp()
  and j.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and j.token=nullif(current_setting('app.erasure_token',true),'')::uuid)
$$;
create function account_erasure.purchase_copy(v public.designer_purchase_versions) returns jsonb language sql immutable as $$
 select jsonb_build_object('userId',v.user_id,'designVersionId',v.id,'sourceSha256',v.source_sha256,
  'storageIdentity',v.source_json::jsonb#>>'{asset,storageIdentity}','sha256',v.source_json::jsonb#>>'{asset,sha256}',
  'byteLength',v.source_json::jsonb#>'{asset,byteLength}','contentType',v.source_json::jsonb#>>'{asset,contentType}',
  'objectKey','designer-delivery-copies/'||v.user_id::text||'/'||v.id::text||'/'||(v.source_json::jsonb#>>'{asset,sha256}')||'.'||
    case v.source_json::jsonb#>>'{asset,contentType}' when 'image/png' then 'png' when 'image/jpeg' then 'jpg' when 'image/webp' then 'webp' end)
$$;
-- Read-only boolean across all owners, so RLS cannot hide a real trade or cross-owner hold.
create function account_erasure.purchase_trade_bound(version uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select exists(select 1 from public.designer_order_deliveries where design_version_id=$1)
 or exists(select 1 from public.order_items where jsonb_path_exists(customization,('$.** ? (@ like_regex "^'||$1::text||'$" flag "i")')::jsonpath))
 or exists(select 1 from public.orders where jsonb_path_exists(metadata,('$.** ? (@ like_regex "^'||$1::text||'$" flag "i")')::jsonpath))
$$;
-- Expose a boolean only; the worker must not receive general order-table read access.
create function account_erasure.purchase_intent_unbound(owner uuid,key uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select account_erasure.purchase_context(owner) and not exists(select 1 from public.orders where user_id=owner and idempotency_key=key)
$$;
create function account_erasure.purchase_preflight(owner uuid) returns void language plpgsql security definer set search_path=pg_catalog,public as $$begin
 if not account_erasure.purchase_context(owner) then raise exception 'ACCOUNT_ERASURE_PURCHASE_AUTHORITY_REQUIRED'; end if;
 if exists(select 1 from public.designer_purchase_versions v left join public.designer_delivery_jobs j on j.design_version_id=v.id
   where (v.user_id=owner or j.user_id=owner) and (j.user_id is not null and j.user_id<>v.user_id
    or v.source_json::jsonb->>'userId' is distinct from v.user_id::text
    or v.source_json::jsonb#>>'{asset,userId}' is distinct from v.user_id::text
    or v.source_json::jsonb#>>'{asset,generationId}' is distinct from v.generation_id::text
    or v.source_json::jsonb->>'confirmationId' is distinct from v.confirmation_id::text
    or v.source_json::jsonb#>>'{asset,storageIdentity}' is null
    or v.source_json::jsonb#>>'{asset,storageIdentity}' !~ '^(oss|s3)-v1:[a-f0-9]{64}$'
    or account_erasure.purchase_copy(v)->>'objectKey' is null
    or (j.copy_json is not null and j.copy_json::jsonb is distinct from account_erasure.purchase_copy(v))))
 then raise exception 'ACCOUNT_ERASURE_PURCHASE_BINDING_INVALID'; end if;
 if exists(select 1 from public.designer_purchase_versions v join public.designer_delivery_jobs j on j.design_version_id=v.id
    where v.user_id=owner and not account_erasure.purchase_trade_bound(v.id) and j.state<>'staged')
 then raise exception 'ACCOUNT_ERASURE_PURCHASE_WRITERS_UNCONFIRMED'; end if;
 if exists(select 1 from designer_cart.items i join public.designer_purchase_versions v on v.id=i.design_version_id
    where v.user_id=owner and i.user_id<>owner)
 then raise exception 'ACCOUNT_ERASURE_PURCHASE_FOREIGN_REFERENCE'; end if;
 if exists(select 1 from public.designer_order_intents i join public.orders o on o.user_id=i.user_id and o.idempotency_key=i.idempotency_key
    where i.user_id=owner and i.order_id is null)
  or exists(select 1 from public.designer_order_intents i where i.user_id=owner and i.state='resolved'
    and not exists(select 1 from public.designer_order_deliveries d where d.order_id=i.order_id and d.user_id=owner))
 then raise exception 'ACCOUNT_ERASURE_PURCHASE_TRADE_BINDING_UNPROVEN'; end if;
end $$;
${accountPurchaseRetentionSql(role)}
create table account_erasure.purchase_batches(
 request_id uuid primary key references account_erasure.jobs(request_id),owner_id uuid not null references public.profiles(id),
 planned_versions bigint not null check(planned_versions>=0),retained_versions bigint not null check(retained_versions>=0),
 removed_versions bigint not null default 0 check(removed_versions between 0 and planned_versions),completed_at timestamptz,
 unique(request_id,owner_id)
);
create table account_erasure.purchase_objects(
 request_id uuid not null,owner_id uuid not null,version_id uuid not null,source_sha256 text not null,
 copy_json text not null,job_sha256 text,first_at timestamptz,absent_at timestamptz,next_at timestamptz not null,
 primary key(request_id,version_id),foreign key(request_id,owner_id) references account_erasure.purchase_batches(request_id,owner_id),
 check(source_sha256 ~ '^[a-f0-9]{64}$'),check(octet_length(copy_json)<=4096 and jsonb_typeof(copy_json::jsonb)='object')
);
create function account_erasure.purchase_source_matches(o account_erasure.purchase_objects) returns boolean language sql stable as $$
 select exists(select 1 from public.designer_purchase_versions v left join public.designer_delivery_jobs j on j.design_version_id=v.id
  where v.id=o.version_id and v.user_id=o.owner_id and v.source_sha256=o.source_sha256
  and account_erasure.purchase_copy(v)=o.copy_json::jsonb and not account_erasure.purchase_trade_bound(v.id)
  and o.job_sha256 is not distinct from case when j.design_version_id is null then null else encode(sha256(convert_to(to_jsonb(j)::text,'UTF8')),'hex') end)
$$;
create function account_erasure.purchase_guard_object() returns trigger language plpgsql as $$declare at timestamptz:=clock_timestamp();begin
 if not account_erasure.purchase_context(case when TG_OP='DELETE' then OLD.owner_id else NEW.owner_id end) then
  raise exception 'ACCOUNT_ERASURE_PURCHASE_AUTHORITY_REQUIRED'; end if;
 if TG_OP='DELETE' then
  if not exists(select 1 from account_erasure.purchase_batches b where b.request_id=OLD.request_id and b.completed_at is not null) then
   raise exception 'ACCOUNT_ERASURE_PURCHASE_RECEIPT_REQUIRED'; end if;return OLD;
 end if;
 if NEW.request_id is distinct from nullif(current_setting('app.erasure_request',true),'')::uuid
  or not account_erasure.purchase_source_matches(NEW) then raise exception 'ACCOUNT_ERASURE_PURCHASE_SOURCE_CHANGED'; end if;
 if TG_OP='INSERT' then
  if NEW.first_at is not null or NEW.absent_at is not null then raise exception 'ACCOUNT_ERASURE_PURCHASE_PROOF_INVALID'; end if;
  NEW.next_at:=at;
 else
  if (to_jsonb(NEW)-array['first_at','absent_at','next_at']) is distinct from (to_jsonb(OLD)-array['first_at','absent_at','next_at'])
    or OLD.absent_at is not null or OLD.next_at>at then raise exception 'ACCOUNT_ERASURE_PURCHASE_PROOF_INVALID'; end if;
  NEW.first_at:=coalesce(OLD.first_at,at);
  NEW.absent_at:=case when OLD.first_at<=at-interval '5 minutes' then at else null end;
  NEW.next_at:=at+interval '5 minutes';
 end if;return NEW;
end $$;
create trigger account_purchase_object_guard before insert or update or delete on account_erasure.purchase_objects for each row execute function account_erasure.purchase_guard_object();
create function account_erasure.purchase_guard_batch() returns trigger language plpgsql as $$begin
 if TG_OP='DELETE' and current_setting('role',true)='ido_account_proof_retention_worker' then if to_regprocedure('account_erasure.proof_delete_allowed(uuid)') is not null then if account_erasure.proof_delete_allowed(OLD.request_id) then return OLD;end if;end if;end if;
 if TG_OP='DELETE' and current_setting('role',true)='ido_account_proof_retention_worker' then if to_regprocedure('account_erasure.proof_delete_allowed(uuid)') is not null then if account_erasure.proof_delete_allowed(OLD.request_id) then return OLD;end if;end if;end if;
 if TG_OP='DELETE' or not account_erasure.purchase_context(NEW.owner_id)
  or NEW.request_id is distinct from nullif(current_setting('app.erasure_request',true),'')::uuid then raise exception 'ACCOUNT_ERASURE_PURCHASE_AUTHORITY_REQUIRED'; end if;
 if TG_OP='INSERT' then
  if NEW.removed_versions<>0 or NEW.completed_at is not null
   or NEW.planned_versions<>(select count(*) from public.designer_purchase_versions v where v.user_id=NEW.owner_id and not account_erasure.purchase_trade_bound(v.id))
   or NEW.retained_versions<>(select count(*) from public.designer_purchase_versions v where v.user_id=NEW.owner_id and account_erasure.purchase_trade_bound(v.id))
  then raise exception 'ACCOUNT_ERASURE_PURCHASE_RECEIPT_INVALID'; end if;
 elsif (to_jsonb(NEW)-array['removed_versions','completed_at']) is distinct from (to_jsonb(OLD)-array['removed_versions','completed_at'])
  or OLD.completed_at is not null or NEW.removed_versions<OLD.removed_versions
  or NEW.planned_versions-NEW.removed_versions<>(select count(*) from public.designer_purchase_versions v where v.user_id=NEW.owner_id and not account_erasure.purchase_trade_bound(v.id))
  or NEW.retained_versions<>(select count(*) from public.designer_purchase_versions v where v.user_id=NEW.owner_id and account_erasure.purchase_trade_bound(v.id))
 then raise exception 'ACCOUNT_ERASURE_PURCHASE_RECEIPT_INVALID'; end if;
 if NEW.completed_at is not null then
  if NEW.removed_versions<>NEW.planned_versions
   or exists(select 1 from public.designer_order_intents where user_id=NEW.owner_id and order_id is null)
   or exists(select 1 from account_erasure.purchase_objects where request_id=NEW.request_id and absent_at is null)
  then raise exception 'ACCOUNT_ERASURE_PURCHASE_ROWS_REMAIN'; end if;NEW.completed_at:=clock_timestamp();
 end if;return NEW;
end $$;
create trigger account_purchase_batch_guard before insert or update or delete on account_erasure.purchase_batches for each row execute function account_erasure.purchase_guard_batch();
create function account_erasure.purchase_delete_allowed(owner uuid,version uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select account_erasure.purchase_context(owner) and exists(select 1 from account_erasure.purchase_objects o
   join public.designer_purchase_versions v on v.id=o.version_id and v.user_id=o.owner_id
   where o.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and o.owner_id=owner and o.version_id=version
    and o.source_sha256=v.source_sha256 and o.copy_json::jsonb=account_erasure.purchase_copy(v) and o.absent_at is not null
    and not account_erasure.purchase_trade_bound(v.id)
    and not exists(select 1 from designer_cart.items i where i.design_version_id=v.id))
 or account_erasure.purchase_retention_delete_allowed(owner,version)
$$;
create function account_erasure.purchase_guard_write() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare state text;owner uuid;begin
 if current_setting('role',true)='${role}' then raise exception 'ACCOUNT_ERASURE_PURCHASE_WRITE_FORBIDDEN'; end if;
 for owner in select distinct id from unnest(case when TG_OP='INSERT' then array[NEW.user_id] else array[OLD.user_id,NEW.user_id] end) id order by id loop
  select account_status into state from public.profiles where id=owner for key share;
  if state is null or state not in ('active','deletion_scheduled') then
   -- Keep only existing terminal bookkeeping valid; original immutable guards still validate every field.
   if TG_TABLE_NAME='designer_delivery_jobs' and TG_OP='UPDATE' then
    if OLD.state='copying' and NEW.state in ('failed','uncertain') then return NEW; end if;
   elsif TG_TABLE_NAME='designer_order_intents' and TG_OP='UPDATE' then
    if OLD.order_id is null and NEW.order_id is null and NEW.state in ('expired','invalidated') and NEW.payload is null then return NEW; end if;
   end if;
   raise exception 'ACCOUNT_ERASURE_PURCHASE_OWNER_FROZEN';
  end if;
 end loop;return NEW;
end $$;
create function public.account_erasure_purchase_item_check(order_id uuid,payload jsonb) returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare target record;buyer uuid;begin
 select user_id into buyer from public.orders where id=order_id;
 for target in select v.user_id,p.account_status from public.designer_purchase_versions v join public.profiles p on p.id=v.user_id
  where jsonb_path_exists(payload,('$.** ? (@ like_regex "^'||v.id::text||'$" flag "i")')::jsonpath) order by p.id,v.id for share of p,v loop
  if target.user_id is distinct from buyer or target.account_status<>'active' then raise exception 'ACCOUNT_ERASURE_PURCHASE_SOURCE_FROZEN'; end if;
 end loop;
end $$;
create function account_erasure.purchase_lock(owner uuid) returns void language plpgsql security definer set search_path=pg_catalog,public as $$begin
 if not account_erasure.purchase_context(owner) then raise exception 'ACCOUNT_ERASURE_PURCHASE_AUTHORITY_REQUIRED'; end if;
 lock table ${[...purchaseRelations].sort().join(",")} in row exclusive mode;
 perform v.id from public.designer_purchase_versions v where v.user_id=owner order by v.id for update;
end $$;
create function account_erasure.purchase_detach_cart(owner uuid) returns bigint language plpgsql security definer set search_path=pg_catalog,public as $$declare removed bigint;other bigint;begin
 if not account_erasure.purchase_context(owner) then raise exception 'ACCOUNT_ERASURE_PURCHASE_AUTHORITY_REQUIRED'; end if;
 perform account_erasure.purchase_preflight(owner);
 delete from designer_cart.items where id in(select i.id from designer_cart.items i join public.designer_purchase_versions v on v.id=i.design_version_id
  where i.user_id=owner and v.user_id=owner and not account_erasure.purchase_trade_bound(v.id) order by i.id limit 100);
 get diagnostics removed=row_count;
 delete from designer_cart.receipts where ctid in(select r.ctid from designer_cart.receipts r where r.user_id=owner order by r.ctid limit (100-removed));
 get diagnostics other=row_count;return removed+other;
end $$;
${guards.map(t => `do $guard$ declare body text;definition text;injected text;begin
 select p.prosrc,pg_get_functiondef(p.oid) into body,definition from pg_proc p where p.oid='public.${t.function}()'::regprocedure;
 if encode(sha256(convert_to(definition,'UTF8')),'hex')<>'${t.function_sha256}' then raise exception 'ACCOUNT_ERASURE_PURCHASE_GUARD_BASELINE_REQUIRED'; end if;
 injected:='begin'||chr(10)||${t.function === "guard_designer_order_delivery"
   ? `' if TG_OP=''DELETE'' and current_setting(''role'',true)=''${accountRetentionExpiryRole}'' and account_erasure.purchase_expiry_delivery_allowed(OLD.user_id,OLD.design_version_id) then return OLD;end if;'`
   : t.function === "guard_bound_designer_order_item"
   ? `' if TG_OP=''INSERT'' or (TG_OP=''UPDATE'' and (NEW.order_id,NEW.customization) is distinct from (OLD.order_id,OLD.customization)) then perform public.account_erasure_purchase_item_check(NEW.order_id,NEW.customization); end if;'`
   : t.function === "guard_designer_order_intent"
     ? `' if TG_OP=''DELETE'' and current_user=''${role}'' then if account_erasure.purchase_context(OLD.user_id) and OLD.order_id is null and OLD.state<>''resolved'' and OLD.expires_at<=clock_timestamp() and account_erasure.purchase_intent_unbound(OLD.user_id,OLD.idempotency_key) or account_erasure.purchase_retention_intent_allowed(OLD.user_id,OLD.order_id,OLD.idempotency_key) then return OLD; end if; end if;'`
     : `' if TG_OP=''DELETE'' and current_user=''${role}'' then if account_erasure.purchase_delete_allowed(OLD.user_id,OLD.${t.function === "guard_designer_purchase_version" ? "id" : "design_version_id"}) then return OLD; end if; end if;'`};
 execute regexp_replace(definition,'\\mbegin\\M',injected,'i');
end $guard$;`).join("\n")}
${mutated.map(table => `create trigger account_purchase_write_guard before insert or update on ${table} for each row execute function account_erasure.purchase_guard_write();
 create policy account_purchase_access on ${table} for all to ${role} using(account_erasure.purchase_context(user_id)) with check(account_erasure.purchase_context(user_id));
 create policy account_purchase_bound on ${table} as restrictive for all to ${role} using(account_erasure.purchase_context(user_id)) with check(account_erasure.purchase_context(user_id));
 grant select,delete on ${table} to ${role};`).join("\n")}
revoke all on account_erasure.purchase_batches,account_erasure.purchase_objects from public;
grant usage on schema public,account_erasure to ${role};
-- Existing owner RLS expands the retained-source view even when our bound policy admits the frozen row.
-- These are reads only; no saved-source or private-result mutation privilege is added.
grant usage on schema saved_work to ${role};
grant select on saved_work.schema_version,saved_work.private_results,saved_work.assets,public.ai_private_results to ${role};
grant select(id,identity_issuer,identity_subject,account_status),update(updated_at) on public.profiles to ${role};
grant select,insert,update on account_erasure.purchase_batches to ${role};
grant select,insert,delete,update(first_at) on account_erasure.purchase_objects to ${role};
do $$declare f record;begin for f in select p.oid::regprocedure signature from pg_proc p where p.pronamespace='account_erasure'::regnamespace and p.proname like 'purchase_%' loop
 execute format('revoke all on function %s from public',f.signature);
 execute format('grant execute on function %s to ${role}',f.signature);
end loop;end $$;
grant execute on function account_erasure.purchase_record_independent_plan(uuid,uuid,text,integer),account_erasure.purchase_independent_plan_ready(uuid,uuid),account_erasure.purchase_retention_request(uuid),account_erasure.purchase_retention_reviewed(uuid),account_erasure.purchase_retention_ready(uuid) to public;
grant usage on schema public,account_erasure to ${accountRetentionExpiryRole};
grant execute on function account_erasure.purchase_expiry_lock(),account_erasure.purchase_expiry_claim(),account_erasure.purchase_expiry_ack(uuid,uuid,uuid,text),account_erasure.purchase_expiry_finish(uuid,uuid,uuid),account_erasure.purchase_expiry_failure(uuid,uuid,uuid),account_erasure.purchase_expiry_contacts(),account_erasure.purchase_expiry_status() to ${accountRetentionExpiryRole};
create table account_erasure.purchase_schema(version integer primary key check(version=1),checksum text not null,authority text not null);
revoke all on account_erasure.purchase_schema from public;
grant select on account_erasure.purchase_schema to ${role},${accountRetentionExpiryRole};
-- Read-only checksums for sibling erasers, never access to retained contact payloads.
create function public.account_purchase_erasure_metadata() returns table(version integer,checksum text,authority text)
 language sql stable security definer set search_path=pg_catalog,account_erasure as $metadata$${metadataBody}$metadata$;

`;
const checksum = createHash("sha256").update(accountPurchaseErasureSql).digest("hex");
export async function purchaseAuthority(tx: QueryExecutor): Promise<string> {
  const row = (await tx.query<{ sha: string }>(canonicalErasurePrivilegeSql(`select encode(sha256(convert_to(jsonb_build_object(
   'functions',(select jsonb_agg(jsonb_build_array(pg_get_functiondef(p.oid),p.proacl,p.proowner) order by p.oid::regprocedure::text) from pg_proc p
     where (p.pronamespace='account_erasure'::regnamespace and p.proname like 'purchase_%') or p.oid=any(array[
      'public.guard_designer_purchase_version()'::regprocedure,'public.guard_designer_delivery_job()'::regprocedure,
      'public.guard_designer_order_intent()'::regprocedure,'public.guard_bound_designer_order_item()'::regprocedure,
      'public.account_erasure_purchase_item_check(uuid,jsonb)'::regprocedure,'public.guard_designer_order_delivery()'::regprocedure,'public.account_purchase_erasure_metadata()'::regprocedure])),
   'triggers',(select jsonb_agg(jsonb_build_array(t.tgrelid::regclass::text,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,true)) order by t.tgrelid::regclass::text,t.tgname)
      from pg_trigger t where not t.tgisinternal and (t.tgname in ('account_purchase_write_guard','account_purchase_object_guard','account_purchase_batch_guard')
       or t.tgrelid in ('account_erasure.purchase_objects'::regclass,'account_erasure.purchase_batches'::regclass,'account_erasure.purchase_retained_orders'::regclass,'account_erasure.purchase_retained_versions'::regclass,'account_erasure.purchase_independent_plans'::regclass))),
   'policies',(select jsonb_agg(jsonb_build_array(p.polrelid::regclass::text,p.polname,p.polcmd,p.polroles,p.polpermissive,pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid))
      order by p.polrelid::regclass::text,p.polname) from pg_policy p where p.polname in ('account_purchase_access','account_purchase_bound')),
   'columns',(select jsonb_agg(jsonb_build_array(c.relname,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attacl) order by c.relname,a.attnum)
      from pg_attribute a join pg_class c on c.oid=a.attrelid where a.attnum>0 and not a.attisdropped and c.oid in
      ('account_erasure.purchase_objects'::regclass,'account_erasure.purchase_batches'::regclass,'account_erasure.purchase_retained_orders'::regclass,'account_erasure.purchase_retained_versions'::regclass,'account_erasure.purchase_independent_plans'::regclass)),
   'constraints',(select jsonb_agg(jsonb_build_array(k.conrelid::regclass::text,k.conname,pg_get_constraintdef(k.oid,true)) order by k.conrelid::regclass::text,k.conname)
      from pg_constraint k where k.conrelid in ('account_erasure.purchase_objects'::regclass,'account_erasure.purchase_batches'::regclass,'account_erasure.purchase_retained_orders'::regclass,'account_erasure.purchase_retained_versions'::regclass,'account_erasure.purchase_independent_plans'::regclass,'account_erasure.jobs'::regclass)),
   'access',(select jsonb_agg(jsonb_build_array(c.oid::regclass::text,c.relacl,c.relrowsecurity,c.relforcerowsecurity) order by c.oid::regclass::text)
      from pg_class c where c.oid in ('account_erasure.purchase_objects'::regclass,'account_erasure.purchase_batches'::regclass,'account_erasure.purchase_schema'::regclass,'account_erasure.purchase_retained_orders'::regclass,'account_erasure.purchase_retained_versions'::regclass,'account_erasure.purchase_independent_plans'::regclass)),
   'role',(select jsonb_build_array(rolsuper,rolcanlogin,rolbypassrls,rolinherit,rolcreatedb,rolcreaterole,rolreplication) from pg_roles where rolname=$1),
   'expiry_role',(select jsonb_build_array(rolsuper,rolcanlogin,rolbypassrls,rolinherit,rolcreatedb,rolcreaterole,rolreplication) from pg_roles where rolname='${accountRetentionExpiryRole}'),
   'expiry_parents',(select jsonb_agg(r.rolname order by r.rolname) from pg_auth_members m join pg_roles r on r.oid=m.roleid where m.member=(select oid from pg_roles where rolname='${accountRetentionExpiryRole}')),
   'role_parents',(select jsonb_agg(r.rolname order by r.rolname) from pg_auth_members m join pg_roles r on r.oid=m.roleid where m.member=(select oid from pg_roles where rolname=$1))
  )::text,'UTF8')),'hex') sha`), [role])).rows[0];
  if (!row?.sha) throw fail("SCHEMA_REQUIRED"); return row.sha;
}
export async function verifyPurchaseAuthority(tx: QueryExecutor): Promise<void> {
  const current=(await tx.query<{role:string}>("select current_setting('role',true) role")).rows[0]?.role;
  let statement="select version,checksum,authority from account_erasure.purchase_schema";
  if(metadataRoles.some(role=>role===current)){
   const proof=(await tx.query<{body:string;safe:boolean}>(`select p.prosrc body,p.prosecdef and p.provolatile='s' and p.proconfig=array['search_path=pg_catalog, account_erasure']
    and p.proowner=(select relowner from pg_class where oid='account_erasure.purchase_schema'::regclass) and l.lanname='sql' safe
    from pg_proc p join pg_language l on l.oid=p.prolang where p.oid=to_regprocedure('public.account_purchase_erasure_metadata()')`)).rows;
   if(proof.length!==1||proof[0]?.safe!==true||proof[0]?.body!==metadataBody)throw fail("METADATA_GUARD_CHANGED");
   statement="select * from public.account_purchase_erasure_metadata()";
  }
  const rows = (await tx.query<{ version: number; checksum: string; authority: string }>(statement)).rows;
  if (rows.length !== 1 || rows[0]?.version !== 1 || rows[0]?.checksum !== checksum || rows[0]?.authority !== await purchaseAuthority(tx)) throw fail("SCHEMA_CHANGED");
}
export async function installAccountPurchaseErasure(db: Database): Promise<void> {
  await db.run(async tx => {
    await tx.query("set local search_path=public,pg_catalog;set local lock_timeout='3s';set local statement_timeout='20s'");
    await tx.query("select pg_advisory_xact_lock(hashtextextended('account-purchase-erasure-v1',0))");
    await tx.query(`lock table ${[...purchaseRelations].sort().join(",")} in share row exclusive mode`);
    if ((await tx.query<{ present: boolean }>("select to_regclass('account_erasure.purchase_schema') is not null present")).rows[0]?.present) {
      await verifyPurchaseAuthority(tx); await verifyPurchaseSourceCatalog(tx, true); return;
    }
    await verifyPurchaseSourceCatalog(tx, false);
    const roles = (await tx.query<{ safe: boolean }>(`select not(rolsuper or rolcanlogin or rolbypassrls or rolinherit or rolcreatedb or rolcreaterole or rolreplication)
      and not exists(select 1 from pg_auth_members m where m.member=r.oid) safe from pg_roles r where rolname=$1`, [role])).rows;
    if (roles.length && roles[0]?.safe !== true) throw fail("ROLE_UNSAFE");
    if (!roles.length) await tx.query(`create role ${role} nologin noinherit`);
    await tx.query(accountPurchaseErasureSql);
    await tx.query("insert into account_erasure.purchase_schema values(1,$1,$2)", [checksum, await purchaseAuthority(tx)]);
    await verifyPurchaseAuthority(tx); await verifyPurchaseSourceCatalog(tx, true);
  });
}
