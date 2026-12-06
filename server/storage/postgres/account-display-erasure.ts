import type { QueryExecutor } from "../../core/database.ts";
import { displaySourceErasureCandidate, displaySourceErasureFunctions } from "./display-source-erasure-candidate.ts";
import { displayPayloadErasureCandidate, displayPayloadErasureFunctions } from "./display-payload-erasure-candidate.ts";

const required = [displaySourceErasureCandidate, displayPayloadErasureCandidate];
const functions = [...displaySourceErasureFunctions, ...displayPayloadErasureFunctions];
const unavailable = () => Error("ACCOUNT_DELETION_DISPLAY_COVERAGE_REQUIRED");

/** No display extension on the accepted 0138 runtime. Partial installation, drift or missing
 * executor privileges must stop BEFORE identity removal, never silently skip new data. */
export async function assertDisplayErasureCoverage(
  tx: QueryExecutor,
  caller: "executor" | "isolated-web" = "executor",
): Promise<boolean> {
  const present = (await tx.query<{ items: boolean; grants: boolean; vehicle: boolean }>(`select
    to_regclass('public.ai_wearable_items') is not null items,
    to_regclass('public.ai_wearable_source_grants') is not null grants,
    to_regprocedure('public.vehicle_product_source_authorized(uuid,jsonb,text)') is not null vehicle`)).rows[0];
  if (!present) throw unavailable();
  if (!present.items && !present.grants && !present.vehicle) return false;
  if (!present.items || !present.grants || !present.vehicle) throw unavailable();
  const ledger = (await tx.query<{ id: string; checksum: string }>(
    "select id,checksum from public.app_schema_migrations where id=any($1::text[])", [required.map(m => m.id)])).rows;
  if (!required.every(m => ledger.some(row => row.id === m.id && row.checksum === m.checksum))) throw unavailable();
  const role = (await tx.query<{ safe: boolean }>(`select not(rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls) safe
    from pg_roles where rolname='ido_display_source_eraser_v1'`)).rows[0];
  if (!role?.safe) throw unavailable();
  const actual = (await tx.query<{ name: string; digest: string; definer: boolean; owner: string; callable: boolean; public_execute: boolean; config: string[] | null }>(`
    select p.proname name,encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') digest,p.prosecdef definer,
      pg_get_userbyid(p.proowner) owner,has_function_privilege(current_user,p.oid,'EXECUTE') callable,p.proconfig config,
      exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') public_execute
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=any($1::text[])`,
  [functions.map(f => f.name)])).rows;
  if (actual.length !== functions.length || !functions.every(f => actual.some(row => {
    const eraser = f.name.startsWith("erase_display_");
    const mustBeCallable = !eraser || caller === "executor";
    return row.name === f.name && row.digest === f.digest && row.callable === mustBeCallable && row.definer === eraser
      && (!eraser || (row.owner === "ido_display_source_eraser_v1" && !row.public_execute
        && row.config?.includes("search_path=pg_catalog, public")));
  }))) throw unavailable();
  return true;
}

/** Called with the account locked against every new display task/grant admission. */
export async function displayTasksPending(tx: QueryExecutor, userId: string): Promise<boolean> {
  return (await tx.query<{ pending: boolean }>(`select exists(select 1 from public.ai_generation_jobs
    where user_id=$1::uuid and input->'display_agent'->>'mode' in ('wearable_v1','vehicle_product_v1')
    and status not in ('completed','failed','cancelled')) pending`, [userId])).rows[0]?.pending !== false;
}

/** Both calls share the conventional eraser's transaction, including revocation and completion. */
export async function eraseDisplayData(tx: QueryExecutor, request: string, owner: string): Promise<Record<string, number>> {
  const payloads = (await tx.query<{ counts: Record<string, number> }>("select public.erase_display_payloads_v1($1::uuid,$2::uuid) counts", [request, owner])).rows[0]?.counts;
  const sources = (await tx.query<{ counts: Record<string, number> }>("select public.erase_display_sources_v1($1::uuid,$2::uuid) counts", [request, owner])).rows[0]?.counts;
  if (!payloads || !sources) throw unavailable();
  return Object.fromEntries(Object.entries({ ...payloads, ...sources }).map(([key, value]) => [`display.${key}`, value]));
}
