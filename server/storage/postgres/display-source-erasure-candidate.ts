import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

// Isolated candidate: deliberately not installed by the host or added to the release ledger.
// The full account eraser must also cover job/submission snapshots and generated objects.
const sql = `
do $$ begin
 if exists(select 1 from pg_roles where rolname='ido_display_source_eraser_v1') then
  raise exception 'DISPLAY_ERASER_ROLE_ALREADY_EXISTS';
 end if;
end $$;
create role ido_display_source_eraser_v1 nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
grant usage on schema public to ido_display_source_eraser_v1;
grant select on profiles,account_deletion_requests to ido_display_source_eraser_v1;
grant update(account_status) on profiles to ido_display_source_eraser_v1;
grant update(status) on account_deletion_requests to ido_display_source_eraser_v1;
grant select,delete on ai_wearable_items,ai_wearable_source_grants,ai_try_on_source_grants to ido_display_source_eraser_v1;

do $$ declare definition text; prior text; replacement text; begin
 prior:=$needle$ if TG_OP<>'INSERT' then raise exception 'AI_WEARABLE_SNAPSHOT_IMMUTABLE'; end if;$needle$;
 replacement:=$new$ if TG_OP='DELETE' and current_user='ido_display_source_eraser_v1' and exists(
  select 1 from public.profiles p join public.account_deletion_requests r on r.user_id=p.id
  where p.id=OLD.user_id and p.account_status='deletion_executing' and r.status='executing') then return OLD; end if;
 if TG_OP<>'INSERT' then raise exception 'AI_WEARABLE_SNAPSHOT_IMMUTABLE'; end if;$new$;
 definition:=pg_get_functiondef('public.guard_wearable_item()'::regprocedure);
 if length(definition)-length(replace(definition,prior,''))<>length(prior) then raise exception 'DISPLAY_ERASER_ITEM_GUARD_CHANGED'; end if;
 execute replace(definition,prior,replacement);

 prior:=$needle$ if TG_OP='DELETE' and OLD.expires_at<=clock_timestamp() then return OLD; end if;$needle$;
 replacement:=$new$ if TG_OP='DELETE' and (OLD.expires_at<=clock_timestamp() or (current_user='ido_display_source_eraser_v1' and exists(
  select 1 from public.profiles p join public.account_deletion_requests r on r.user_id=p.id
  where p.id=OLD.owner_id and p.account_status='deletion_executing' and r.status='executing'))) then return OLD; end if;$new$;
 definition:=pg_get_functiondef('public.guard_wearable_source_grant()'::regprocedure);
 if length(definition)-length(replace(definition,prior,''))<>length(prior) then raise exception 'DISPLAY_ERASER_WEARABLE_GRANT_GUARD_CHANGED'; end if;
 execute replace(definition,prior,replacement);

 prior:=$needle$ if TG_OP='DELETE' and OLD.expires_at<=clock_timestamp() then return OLD; end if;$needle$;
 replacement:=$new$ if TG_OP='DELETE' and (OLD.expires_at<=clock_timestamp() or (current_user='ido_display_source_eraser_v1'
  and OLD.snapshot_json::jsonb ? 'productKey' and not(OLD.snapshot_json::jsonb ? 'slot') and exists(
   select 1 from public.profiles p join public.account_deletion_requests r on r.user_id=p.id
   where p.id=OLD.owner_id and p.account_status='deletion_executing' and r.status='executing'))) then return OLD; end if;$new$;
 definition:=pg_get_functiondef('public.guard_try_on_source_grant()'::regprocedure);
 if length(definition)-length(replace(definition,prior,''))<>length(prior) then raise exception 'DISPLAY_ERASER_VEHICLE_GRANT_GUARD_CHANGED'; end if;
 execute replace(definition,prior,replacement);
end $$;

create function public.erase_display_sources_v1(request uuid, owner uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare wearable integer; wearable_grants integer; vehicle_grants integer; previous_account text:=current_setting('app.account_id',true);
begin
 if request is null or owner is null then raise exception 'DISPLAY_ERASER_REQUEST_INVALID'; end if;
 perform set_config('app.account_id',owner::text,true);
 if not exists(select 1 from public.profiles p join public.account_deletion_requests r on r.user_id=p.id
  where p.id=owner and r.id=request and p.account_status='deletion_executing' and r.status='executing' for update of p,r)
  then raise exception 'DISPLAY_ERASER_REQUEST_INVALID'; end if;
 delete from public.ai_wearable_source_grants where owner_id=owner; get diagnostics wearable_grants=row_count;
 delete from public.ai_try_on_source_grants where owner_id=owner and snapshot_json::jsonb ? 'productKey'
  and not(snapshot_json::jsonb ? 'slot'); get diagnostics vehicle_grants=row_count;
 delete from public.ai_wearable_items where user_id=owner; get diagnostics wearable=row_count;
 perform set_config('app.account_id',coalesce(previous_account,''),true);
 return jsonb_build_object('wearableItems',wearable,'wearableGrants',wearable_grants,'vehicleGrants',vehicle_grants);
end $$;
revoke all on function public.erase_display_sources_v1(uuid,uuid) from public;
grant create on schema public to ido_display_source_eraser_v1;
alter function public.erase_display_sources_v1(uuid,uuid) owner to ido_display_source_eraser_v1;
revoke create on schema public from ido_display_source_eraser_v1;
`;
export const displaySourceErasureCandidate: PostgresMigration = Object.freeze({
  id: "0147_display_source_erasure_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});

// Check deployed function bodies as well as migration receipts before deleting any identity.
export const displaySourceErasureFunctions = Object.freeze([...sql.matchAll(/create function public\.(\w+)\([\s\S]*? as \$\$([\s\S]*?)\$\$;/gu)]
  .map(match => Object.freeze({ name: match[1]!, digest: createHash("sha256").update(match[2]!).digest("hex") })));
