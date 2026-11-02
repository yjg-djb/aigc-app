import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import { AccountErasureError } from "../../context/account-erasure.ts";
import { fullErasureRelationShape } from "./account-full-erasure-catalog.ts";

// These are candidate modules owned and fingerprinted by their respective installers. This
// allow-list grants no access and does not excuse their own authority/ACL/row checks.
const extensions=new Set([
 "account_erasure.admission_schema","account_erasure.admission",
 "account_erasure.proof_schema","account_erasure.proof_sweep",
 "account_erasure.case_schema","account_erasure.case_batches","account_erasure.case_sources","account_erasure.case_owners",
 "account_erasure.restore_schema","account_erasure.restore_owners","account_erasure.restore_objects",
 "account_erasure.operational_schema","account_erasure.operational_batches","account_erasure.operational_calls","account_erasure.operational_reviews","account_erasure.operational_safety_spend",
 "material_storage.bindings","material_storage.schema_version",
 "account_erasure.coordinator_completions","account_erasure.coordinator_schema","account_erasure.coordinator_reviews","account_erasure.security_schema","account_erasure.object_plan_schema",
 "account_erasure.jobs","account_erasure.photo_batches","account_erasure.photo_objects","account_erasure.photo_schema",
 "account_erasure.artifact_batches","account_erasure.artifact_objects","account_erasure.artifact_schema",
 "account_erasure.personal_batches","account_erasure.personal_schema","account_erasure.history_batches","account_erasure.history_schema",
 "account_erasure.content_batches","account_erasure.content_schema","account_erasure.database_batches","account_erasure.database_guard_bridges","account_erasure.database_schema",
 "account_erasure.auxiliary_batches","account_erasure.auxiliary_legacy_sources","account_erasure.auxiliary_schema",
 "account_erasure.purchase_independent_plans","account_erasure.purchase_batches","account_erasure.purchase_objects","account_erasure.purchase_schema",
 "account_erasure.purchase_retained_orders","account_erasure.purchase_retained_versions",
]);
const fail=(s:string)=>new AccountErasureError("ACCOUNT_ERASURE_FULL_CATALOG_"+s);
interface Shape {name:string;kind:string;columns:unknown;}
const hash=(x:unknown)=>createHash("sha256").update(JSON.stringify(x)).digest("hex");

/** Whole-database SHAPE check against the supplied 222-relation, zero-business-row observation.
 * It does not establish data deletion coverage or retention eligibility by itself. The assembled
 * worker must also run every owning module's authority, writer and per-account coverage checks.
 * Unknown tables/views/columns cannot be classified as harmless automatically. */
export async function verifyAccountFullSchemaShape(tx:QueryExecutor):Promise<void>{
 await tx.query("set local search_path=pg_catalog");
 try {
  const actual=(await tx.query<Shape>(`select n.nspname||'.'||c.relname name,c.relkind kind,
   coalesce((select json_agg(json_build_array(a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,
     case when d.oid is null then null else encode(sha256(convert_to(pg_get_expr(d.adbin,d.adrelid),'UTF8')),'hex') end) order by a.attnum)
    from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
    where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),'[]'::json) columns
   from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where c.relkind in('r','p','v','m','f') and n.nspname not in('pg_catalog','information_schema')
    and n.nspname not like 'pg_toast%' and n.nspname not like 'pg_temp_%' order by n.nspname,c.relname`)).rows;
  const expected=new Map<string,typeof fullErasureRelationShape[number]>(fullErasureRelationShape.map(r=>[r.name,r]));
  const seen=new Set<string>();
  for(const row of actual){
   if(seen.has(row.name))throw fail("DUPLICATE_RELATION");seen.add(row.name);
   const wanted=expected.get(row.name);if(!wanted){if(!extensions.has(row.name)||row.kind!=="r")throw fail("UNKNOWN_RELATION");continue;}
   if(row.kind!==wanted.kind||!Array.isArray(row.columns)||row.columns.length!==wanted.columnCount||hash(row.columns)!==wanted.columnsSha256)throw fail("COLUMN_OR_KIND_CHANGED");
  }
  if([...expected.keys()].some(name=>!seen.has(name)))throw fail("RELATION_MISSING");
 } finally {await tx.query("set local search_path=public,pg_catalog");}
}
