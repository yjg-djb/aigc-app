import { databaseAuthoritySql } from "./account-database-erasure-authority.ts";
import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import { AccountErasureError } from "../../context/account-erasure.ts";
import { databaseOwnerSpec,databaseSourceCatalog,databasePurgeSpecSha256,databaseErasureRole } from "./account-database-erasure-spec.ts";

const digest=(value:string)=>createHash("sha256").update(value).digest("hex");
const fail=(code:string)=>new AccountErasureError("ACCOUNT_ERASURE_DATABASE_"+code);
const ident=(name:string)=>{if(!/^[a-z_][a-z0-9_]{0,62}$/u.test(name))throw fail("IDENTIFIER_INVALID");return '"'+name+'"';};
const relation=(name:string)=>{const parts=name.split(".");if(parts.length!==2)throw fail("IDENTIFIER_INVALID");return parts.map(ident).join(".");};
const literal=(s:string)=>"'"+s.replaceAll("'","''")+"'";
/** Accepted predecessor is the already committed history guard; no runtime function is adopted as a new baseline. */
const approvedPredecessors:Readonly<Record<string,string>>={"prevent_ai_evidence_delete": "b39f36d9bf871540918108c0a64e4f99fb551e4b7bbe2a676b909bd7aae9e9ac"};
export const databaseGuardPredecessorAllowed=(name:string,actual:string,baseline:string)=>actual===baseline||approvedPredecessors[name]===actual;
export const databaseDeleteContextBody=`
 select current_setting('role',true)='${databaseErasureRole}' and owner=nullif(current_setting('app.account_id',true),'')::uuid
 and exists(select 1 from public.profiles p join public.account_deletion_requests d on d.user_id=p.id
 join account_erasure.jobs j on j.request_id=d.id and j.user_id=p.id join account_erasure.database_batches b on b.request_id=j.request_id and b.owner_id=p.id
 where p.id=owner and p.account_domain='consumer' and p.account_status='deletion_executing' and d.status='executing'
 and j.next_step='database' and j.state='leased' and j.lease_until>clock_timestamp() and b.prepared_at is not null
 and b.spec_sha256='${databasePurgeSpecSha256}' and j.token=nullif(current_setting('app.erasure_token',true),'')::uuid
 and j.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid)
`;
export const databaseDeleteContextSql=`create function account_erasure.database_delete_allowed(owner uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$${databaseDeleteContextBody}$$;`;
type OwnerSpec=typeof databaseOwnerSpec[number];
export function databaseOwnerExpression(spec:OwnerSpec,alias:string,owner:string):string {
 const a=ident(alias);
 if(spec.owner.kind==="column")return `${a}.${ident(spec.owner.column)}`;
 if(spec.owner.kind==="anyColumn")return `case when ${a}.${ident(spec.owner.columns[0])}=${owner} then ${a}.${ident(spec.owner.columns[0])} else ${a}.${ident(spec.owner.columns[1])} end`;
 return `(select p.${ident(spec.owner.ownerColumn)} from ${relation(spec.owner.parent)} p where p.${ident(spec.owner.parentKey)}=${a}.${ident(spec.owner.column)})`;
}
function ownerTriggerExpression(spec:OwnerSpec):string {
 // OLD is a PL/pgSQL record, not an SQL table alias; quote column names but preserve the record name.
 return databaseOwnerExpression(spec,"old","nullif(current_setting('app.account_id',true),'')::uuid").replaceAll('"old".',"OLD.");
}
function prefix(spec:OwnerSpec):string {
 const [schema,table]=spec.relation.split(".");
 return `\n if TG_OP='DELETE' and current_setting('role',true)='${databaseErasureRole}' and TG_TABLE_SCHEMA=${literal(schema!)} and TG_TABLE_NAME=${literal(table!)} then\n  if account_erasure.database_delete_allowed(${ownerTriggerExpression(spec)}) then return OLD;end if;\n end if;`;
}
function wrapperName(table:string,trigger:string){return "database_guard_"+digest(table+":"+trigger).slice(0,24);}
/** Installs per-trigger copies, preserving the original function unchanged for every other table.
 * Replacement is transactional under caller-held table locks; original conditions, timing and deferral stay intact.
 * This is maintenance-only. It never disables a trigger, FK or RLS check. */
export async function installDatabaseDeleteBridges(tx:QueryExecutor):Promise<void> {
 await tx.query("set local search_path=pg_catalog");
 await tx.query(`create table account_erasure.database_guard_bridges(
  relation text not null,trigger_name text not null,original_function text not null,original_function_sha256 text not null,
  installed_function_sha256 text not null,original_trigger_sha256 text not null,wrapper_function text not null,wrapper_sha256 text not null,
  prefix text not null,owner_sha256 text not null,spec_sha256 text not null,primary key(relation,trigger_name));
  revoke all on account_erasure.database_guard_bridges from public;`);
 for(const spec of databaseOwnerSpec){
  const rows=(await tx.query<{name:string;signature:string;definition:string;trigger_definition:string;definer:boolean;language:string;function_owner:string}>(`select t.tgname name,p.oid::regprocedure::text signature,pg_get_functiondef(p.oid) definition,
   pg_get_triggerdef(t.oid,true) trigger_definition,p.prosecdef definer,l.lanname language,r.rolname function_owner
   from pg_trigger t join pg_proc p on p.oid=t.tgfoid join pg_language l on l.oid=p.prolang join pg_roles r on r.oid=p.proowner
   where t.tgrelid=$1::regclass and not t.tgisinternal and (t.tgtype&8)<>0 order by t.tgname`,[spec.relation])).rows;
  for(const row of rows){
   const baseline=databaseSourceCatalog.triggers.find(t=>`${t.schema}.${t.relation}`===spec.relation&&t.name===row.name);
   if(!baseline||row.language!=="plpgsql"||row.definer!==baseline.security_definer||digest(row.trigger_definition)!==baseline.trigger_sha256)throw fail("GUARD_BASELINE_REQUIRED");
   const sourceSha=digest(row.definition);
   if(sourceSha!==baseline.function_sha256&&sourceSha!==approvedPredecessors[baseline.function])throw fail("GUARD_BASELINE_REQUIRED");
   const name=wrapperName(spec.relation,row.name),target=`account_erasure.${name}`,branch=prefix(spec);
   const fnHeader=/^(CREATE OR REPLACE FUNCTION )[^\n(]+\(/u;
   if(!fnHeader.test(row.definition)||!/^CREATE (?:CONSTRAINT )?TRIGGER /u.test(row.trigger_definition)||!row.trigger_definition.includes(" EXECUTE FUNCTION "))throw fail("GUARD_SHAPE_REQUIRED");
   const changed=row.definition.replace(fnHeader,`$1${target}(`).replace(/\bbegin\b/iu,match=>match+branch);
   if(changed===row.definition||!changed.includes(branch))throw fail("GUARD_SHAPE_REQUIRED");
   await tx.query("set local search_path=public,pg_catalog");await tx.query(changed);await tx.query("set local search_path=pg_catalog");await tx.query(`alter function ${target}() owner to ${ident(row.function_owner)};revoke all on function ${target}() from public`);
   const updated=row.trigger_definition.replace(/( EXECUTE FUNCTION )[^ (]+\(/u,`$1${target}(`);
   await tx.query(`drop trigger ${ident(row.name)} on ${relation(spec.relation)}`);await tx.query(updated);
   const installed=(await tx.query<{d:string}>("select pg_get_functiondef($1::regprocedure) d",[target+"()"])) .rows[0]!.d;
   await tx.query(`insert into account_erasure.database_guard_bridges values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [spec.relation,row.name,row.signature,baseline.function_sha256,sourceSha,baseline.trigger_sha256,target+"()",digest(installed),branch,digest(JSON.stringify(spec.owner)),databasePurgeSpecSha256]);
  }
 }
}
export interface VerifiedDeleteBridge {readonly relation:string;readonly name:string;readonly originalFunction:string;readonly originalFunctionSha256:string;readonly originalSecurityDefiner:boolean;readonly wrapperFunction:string;readonly originalTriggerSha256:string;}
export const databaseBridgeMetadataBody=`
 select jsonb_build_object(
 'installation_valid',(select count(*)=1 and bool_and(version=1 and authority=(${databaseAuthoritySql})) from account_erasure.database_schema),
 'registry_locked',not exists(select 1 from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
   where c.oid='account_erasure.database_guard_bridges'::regclass and a.grantee<>c.relowner and a.privilege_type in ('INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER')),
 'schema_locked',not exists(select 1 from pg_namespace n cross join lateral aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
   where n.oid='account_erasure'::regnamespace and a.grantee<>n.nspowner and a.privilege_type='CREATE'),
 'saved_work_policy_valid',(select count(*)=2 and bool_and(p.polcmd='*' and p.polroles=array[r.oid]::oid[]
  and pg_get_expr(p.polqual,p.polrelid)='account_erasure.database_base_context(user_id)' and pg_get_expr(p.polwithcheck,p.polrelid)='false'
  and p.polpermissive=(p.polname='account_database_access')) from pg_policy p join pg_roles r on r.rolname='${databaseErasureRole}'
  where p.polrelid='saved_work.assets'::regclass and p.polname in ('account_database_access','account_database_bound')),
 'context',(select jsonb_build_object('body',p.prosrc,'definer',p.prosecdef,'settings',p.proconfig,
   'safe',not(r.rolcanlogin or r.rolsuper or r.rolbypassrls or r.rolinherit or r.rolcreatedb or r.rolcreaterole or r.rolreplication)
     and not exists(select 1 from pg_auth_members where member=r.oid))
   from pg_proc p join pg_roles r on r.rolname='${databaseErasureRole}' where p.oid=to_regprocedure('account_erasure.database_delete_allowed(uuid)')),
 'bridges',(select coalesce(jsonb_agg(to_jsonb(x) order by relation,trigger_name),'[]'::jsonb) from (
  select b.*,pg_get_functiondef(p.oid) definition,pg_get_functiondef(o.oid) original_definition,pg_get_triggerdef(t.oid,true) trigger_definition,
   p.prosecdef definer,l.lanname language,t.tgenabled enabled,
   p.proowner=o.proowner and p.prosecdef=o.prosecdef and p.proconfig is not distinct from o.proconfig
    and p.provolatile=o.provolatile and p.prorettype=o.prorettype same_shape
  from account_erasure.database_guard_bridges b left join pg_proc p on p.oid=to_regprocedure(b.wrapper_function)
  left join pg_proc o on o.oid=to_regprocedure(b.original_function) left join pg_language l on l.oid=p.prolang
  left join pg_trigger t on t.tgrelid=to_regclass(b.relation) and t.tgname=b.trigger_name and t.tgfoid=p.oid
 ) x))
`;
export const databaseBridgeMetadataSql=`create function public.account_erasure_bridge_metadata() returns jsonb language sql stable security definer set search_path=pg_catalog as $$${databaseBridgeMetadataBody}$$;`;
interface BridgeProof {
 relation:string;trigger_name:string;original_function:string;original_function_sha256:string;installed_function_sha256:string;original_trigger_sha256:string;
 wrapper_function:string;wrapper_sha256:string;prefix:string;owner_sha256:string;spec_sha256:string;definition:string;original_definition:string;
 trigger_definition:string;definer:boolean;language:string;enabled:string;same_shape:boolean;
}
/** Metadata only. The verified facade cannot read user records or execute caller-supplied SQL. */
export async function readVerifiedDatabaseDeleteBridges(tx:QueryExecutor):Promise<readonly VerifiedDeleteBridge[]> {
 const facade=(await tx.query<{body:string;definer:boolean;settings:readonly string[]}>(`select prosrc body,prosecdef definer,proconfig settings from pg_proc where oid=to_regprocedure('public.account_erasure_bridge_metadata()')`)).rows[0];
 if(!facade)return [];
 if(facade.body!==databaseBridgeMetadataBody||facade.definer!==true||facade.settings?.join()!=="search_path=pg_catalog")throw fail("BRIDGE_AUTHORITY_CHANGED");
 const metadata=(await tx.query<{data:{installation_valid:boolean;registry_locked:boolean;schema_locked:boolean;context:{body:string;definer:boolean;settings:readonly string[];safe:boolean}|null;saved_work_policy_valid:boolean;bridges:readonly BridgeProof[]}}>("select public.account_erasure_bridge_metadata() data")).rows[0]?.data;
 if(!metadata||metadata.installation_valid!==true||metadata.registry_locked!==true||metadata.schema_locked!==true||!Array.isArray(metadata.bridges))throw fail("BRIDGE_AUTHORITY_CHANGED");
 const proofs=metadata.bridges,context=metadata.context;
 if(proofs.some(p=>p.relation==="saved_work.assets")&&metadata.saved_work_policy_valid!==true)throw fail("BRIDGE_AUTHORITY_CHANGED");
 if(!context||context.body!==databaseDeleteContextBody||context.definer!==true||context.settings?.join()!=="search_path=pg_catalog, public"||context.safe!==true)throw fail("BRIDGE_AUTHORITY_CHANGED");
 const result:VerifiedDeleteBridge[]=[];
 for(const row of proofs){
  const spec=databaseOwnerSpec.find(s=>s.relation===row.relation),baseline=databaseSourceCatalog.triggers.find(t=>`${t.schema}.${t.relation}`===row.relation&&t.name===row.trigger_name);
  if(!spec||!baseline||row.spec_sha256!==databasePurgeSpecSha256||row.owner_sha256!==digest(JSON.stringify(spec.owner))||row.prefix!==prefix(spec)
   ||row.original_function_sha256!==baseline.function_sha256||row.original_trigger_sha256!==baseline.trigger_sha256
   ||row.language!=="plpgsql"||row.definer!==baseline.security_definer||row.enabled!==baseline.enabled||row.same_shape!==true||!row.definition||!row.original_definition||!row.trigger_definition
   ||row.wrapper_function!==`account_erasure.${wrapperName(row.relation,row.trigger_name)}()`||digest(row.definition)!==row.wrapper_sha256
   ||digest(row.original_definition)!==row.installed_function_sha256
   ||(row.installed_function_sha256!==baseline.function_sha256&&row.installed_function_sha256!==approvedPredecessors[baseline.function]))throw fail("BRIDGE_CHANGED");
  const originalHeader=row.original_definition.match(/^(CREATE OR REPLACE FUNCTION )[^\n(]+\(/u)?.[0];
  if(!originalHeader)throw fail("BRIDGE_CHANGED");
  const restored=row.definition.replace(/^(CREATE OR REPLACE FUNCTION )[^\n(]+\(/u,originalHeader).replace(row.prefix,"");
  const originalCall=row.original_function.replace(/\(\)$/u,"");
  const restoredTrigger=row.trigger_definition.replace(/( EXECUTE FUNCTION )[^ (]+\(/u,`$1${originalCall}(`);
  if(digest(restored)!==row.installed_function_sha256||digest(restoredTrigger)!==baseline.trigger_sha256)throw fail("BRIDGE_CHANGED");
  result.push({relation:row.relation,name:row.trigger_name,originalFunction:baseline.function,originalFunctionSha256:baseline.function_sha256,originalSecurityDefiner:baseline.security_definer,wrapperFunction:row.wrapper_function,originalTriggerSha256:baseline.trigger_sha256});
 }
 return result;
}
