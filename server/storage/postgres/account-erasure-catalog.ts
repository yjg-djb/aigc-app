import {caseRelations,verifiedCaseBridge} from "./account-case-erasure-metadata.ts";
import { databaseOwnerSpec } from "./account-database-erasure-spec.ts";
import { readVerifiedDatabaseDeleteBridges } from "./account-erasure-trigger-bridge.ts";
import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";

const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object" && value !== null)
    return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b, "en")).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  return JSON.stringify(value);
};
export const erasureCatalogDigest = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");

/** Metadata only, normalized like the sealed catalog observer. No business values. */
export async function readErasureCatalog(tx: QueryExecutor, input: {
  readonly relations: readonly string[]; readonly referenceTargets: readonly string[];
  readonly omittedTriggers?: readonly { readonly relation: string; readonly name: string }[];
  readonly omittedPolicies?: readonly { readonly relation: string; readonly name: string }[];
  /** Only after the owning module's modified-function fingerprint has been verified. */
  readonly restoredTriggerFunctions?: readonly { readonly relation: string; readonly name: string; readonly sha256: string; readonly function?: string; readonly trigger_sha256?: string }[];
}): Promise<string> {
  const overrides=new Map((input.restoredTriggerFunctions??[]).map(p=>[p.relation+":"+p.name,p]));
  const cases=await verifiedCaseBridge(tx);
  if(cases)overrides.set('public.after_sale_events:after_sale_events_immutable',{relation:'public.after_sale_events',name:'after_sale_events_immutable',sha256:'d5f7f595a401c29a2b4c663ae4daf119b3170fcfab1b449123c9fe45d4fcf33c',function:'prevent_financial_evidence_mutation',trigger_sha256:'8921bf03942960906b50ba34f3d3d6381b4fe61cabe992f6bcb39b30ac804501'});
  const bridges=await readVerifiedDatabaseDeleteBridges(tx);
  for(const b of bridges){
    const key=b.relation+":"+b.name,previous=overrides.get(key);
    if(previous&&previous.sha256!==b.originalFunctionSha256)throw Error("ACCOUNT_ERASURE_BRIDGE_BASELINE_CONFLICT");
    overrides.set(key,{relation:b.relation,name:b.name,sha256:b.originalFunctionSha256,function:b.originalFunction,trigger_sha256:b.originalTriggerSha256});
  }
  await tx.query("set local search_path=pg_catalog");
  const row = (await tx.query<{ catalog: object }>(`
    with relations as (
      select c.oid,n.nspname schema,c.relname name,c.relkind kind,c.relrowsecurity rls,c.relforcerowsecurity force_rls
      from pg_class c join pg_namespace n on n.oid=c.relnamespace where (n.nspname||'.'||c.relname)=any($1::text[])
        and c.relkind in ('r','p','v','m')
    ), columns as (
      select r.schema,r.name relation,a.attnum position,a.attname name,format_type(a.atttypid,a.atttypmod) type,a.attnotnull required,
        case when d.oid is null then null else encode(sha256(convert_to(pg_get_expr(d.adbin,d.adrelid),'UTF8')),'hex') end default_sha256
      from relations r join pg_attribute a on a.attrelid=r.oid and a.attnum>0 and not a.attisdropped
      left join pg_attrdef d on d.adrelid=r.oid and d.adnum=a.attnum
    ), constraints as (
      select r.schema,r.name relation,k.conname name,k.contype type,k.conkey columns,k.confkey referenced_columns,
        k.confrelid::regclass::text referenced_relation,k.confdeltype on_delete,k.convalidated validated,
        encode(sha256(convert_to(pg_get_constraintdef(k.oid,true),'UTF8')),'hex') definition_sha256
      from pg_constraint k join relations r on r.oid=k.conrelid
    ), triggers as (
      select r.schema,r.name relation,t.tgname name,t.tgenabled enabled,coalesce((select x.function from jsonb_to_recordset($5::jsonb) x(relation text,name text,sha256 text,function text,trigger_sha256 text) where x.relation=r.schema||'.'||r.name and x.name=t.tgname),p.proname) function,p.prosecdef security_definer,
        coalesce((select x.sha256 from jsonb_to_recordset($5::jsonb) x(relation text,name text,sha256 text) where x.relation=r.schema||'.'||r.name and x.name=t.tgname),encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')) function_sha256,
        coalesce((select x.trigger_sha256 from jsonb_to_recordset($5::jsonb) x(relation text,name text,sha256 text,function text,trigger_sha256 text) where x.relation=r.schema||'.'||r.name and x.name=t.tgname),encode(sha256(convert_to(pg_get_triggerdef(t.oid,true),'UTF8')),'hex')) trigger_sha256
      from pg_trigger t join relations r on r.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid
      where not t.tgisinternal and not exists(select 1 from jsonb_to_recordset($3::jsonb) x(relation text,name text) where x.relation=r.schema||'.'||r.name and x.name=t.tgname)
    ), policies as (
      select r.schema,r.name relation,p.polname name,p.polcmd command,p.polpermissive permissive,p.polroles roles,
        encode(sha256(convert_to(coalesce(pg_get_expr(p.polqual,p.polrelid),'')||'|'||coalesce(pg_get_expr(p.polwithcheck,p.polrelid),''),'UTF8')),'hex') expression_sha256
      from pg_policy p join relations r on r.oid=p.polrelid
      where not exists(select 1 from jsonb_to_recordset($4::jsonb) x(relation text,name text) where x.relation=r.schema||'.'||r.name and x.name=p.polname)
    ), incoming as (
      select n.nspname schema,c.relname relation,k.conname name,k.contype type,k.conkey columns,k.confkey referenced_columns,
        k.confrelid::regclass::text referenced_relation,k.confdeltype on_delete,k.convalidated validated,
        encode(sha256(convert_to(pg_get_constraintdef(k.oid,true),'UTF8')),'hex') definition_sha256
      from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace
      where k.contype='f' and k.confrelid::regclass::text=any($2::text[])
    ) select jsonb_build_object(
      'relations',(select coalesce(jsonb_agg(to_jsonb(r)-'oid' order by schema,name),'[]'::jsonb) from relations r),
      'columns',(select coalesce(jsonb_agg(to_jsonb(r) order by schema,relation,position),'[]'::jsonb) from columns r),
      'constraints',(select coalesce(jsonb_agg(to_jsonb(r) order by schema,relation,name),'[]'::jsonb) from constraints r),
      'triggers',(select coalesce(jsonb_agg(to_jsonb(r) order by schema,relation,name),'[]'::jsonb) from triggers r),
      'policies',(select coalesce(jsonb_agg(to_jsonb(r) order by schema,relation,name),'[]'::jsonb) from policies r),
      'incoming',(select coalesce(jsonb_agg(to_jsonb(r) order by schema,relation,name),'[]'::jsonb) from incoming r)
    ) catalog`, [input.relations, input.referenceTargets, JSON.stringify([...(input.omittedTriggers??[]),...(cases?caseRelations.map(t=>({relation:"public."+t,name:"account_case_write_guard"})):[]),...(bridges.length?databaseOwnerSpec.map(s=>({relation:s.relation,name:"account_database_write_guard"})):[])]), JSON.stringify([...(input.omittedPolicies??[]),...(bridges.length?databaseOwnerSpec.flatMap(s=>["account_database_access","account_database_bound"].map(name=>({relation:s.relation,name}))):[])]), JSON.stringify([...overrides.values()])])).rows[0];
  await tx.query("set local search_path=public,pg_catalog");
  if (!row) throw Error("ACCOUNT_ERASURE_CATALOG_REQUIRED");
  // Proven by an actual PostgreSQL 16 pg_dump/pg_restore round trip. The engine's
  // varchar status CHECK is reparsed with per-element ::text instead of the array
  // ::text[] cast. These TWO exact definitions allow the same four values; no SQL
  // stripping, extra status, unknown constraint or default is normalized here.
  const catalog=row.catalog as {constraints?:unknown};
  if(Array.isArray(catalog.constraints))for(const item of catalog.constraints){
    if(item&&typeof item==='object'&&!Array.isArray(item)){
      const c=item as Record<string,unknown>;
      if(c.schema==='public'&&c.relation==='agent_runtime_tasks'&&c.name==='agent_runtime_tasks_status_check'&&c.type==='c'&&c.validated===true&&JSON.stringify(c.columns)==='[8]'&&c.definition_sha256==='46eee843abe2e5659f6784c727e907b18ba595b9a6a0399410ec91d4b29a5948')
        c.definition_sha256='886259d755e9cb4b16b1477a7d4f2fa99e37bf3faeac854a81c0998f9ceba967';
    }
  }
  return erasureCatalogDigest(row.catalog);
}
