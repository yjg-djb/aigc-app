import {createHash} from 'node:crypto';
import type {QueryExecutor} from '../../core/database.ts';
import {canonicalErasurePrivilegeSql} from './account-erasure-privilege-sql.ts';
import {accountCaseSql} from './account-case-erasure-sql.ts';
export const caseChecksum=createHash('sha256').update(accountCaseSql).digest('hex');
export const caseRelations=['after_sale_requests','after_sale_events','after_sale_messages','after_sale_idempotency','after_sale_message_reads','after_sale_message_read_authority','content_reports','content_moderation_appeals','content_moderation_events'] as const;
const names=caseRelations.map(t=>"'public."+t+"'").join(',');
export const caseAuthoritySql=canonicalErasurePrivilegeSql(`select encode(sha256(convert_to(jsonb_build_object(
 'functions',(select jsonb_agg(jsonb_build_array(pg_get_functiondef(p.oid),p.proowner,p.proacl) order by p.oid::regprocedure::text) from pg_proc p where p.pronamespace='account_erasure'::regnamespace and p.proname like 'case_%'),
 'tables',(select jsonb_agg(jsonb_build_array(c.oid::regclass::text,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity,
  (select jsonb_agg(jsonb_build_array(a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attacl,pg_get_expr(d.adbin,d.adrelid)) order by a.attnum) from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),
  (select jsonb_agg(pg_get_constraintdef(k.oid,true) order by k.conname) from pg_constraint k where k.conrelid=c.oid),
  (select jsonb_agg(jsonb_build_array(t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,true),pg_get_functiondef(t.tgfoid)) order by t.tgname) from pg_trigger t where t.tgrelid=c.oid and not t.tgisinternal),
  (select jsonb_agg(jsonb_build_array(p.polname,p.polcmd,p.polroles,p.polpermissive,pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) order by p.polname) from pg_policy p where p.polrelid=c.oid)) order by c.oid::regclass::text) from pg_class c where c.oid::regclass::text in(${names},'account_erasure.case_schema','account_erasure.case_sources','account_erasure.case_batches','account_erasure.case_owners')),
 'roles',(select jsonb_agg(jsonb_build_array(rolname,rolsuper,rolcanlogin,rolinherit,rolbypassrls,rolcreatedb,rolcreaterole,rolreplication,(select jsonb_agg(p.rolname order by p.rolname) from pg_auth_members m join pg_roles p on p.oid=m.roleid where m.member=r.oid)) order by rolname) from pg_roles r where rolname='ido_account_case_retention_worker')
 )::text,'UTF8')),'hex') sha`);
export const caseMetadataBody=`select jsonb_build_object('checksum',s.checksum,'saved',s.authority,'actual',a.sha) from account_erasure.case_schema s cross join lateral (${caseAuthoritySql}) a where s.version=1`;
export const caseMetadataSql=`create function public.account_case_erasure_metadata() returns jsonb language sql stable security definer set search_path=pg_catalog as $body$${caseMetadataBody}$body$;`;
/** Pure metadata facade, exact compiled body + installer authority fingerprint. No caller SQL or user records. */
export async function verifiedCaseBridge(tx:QueryExecutor):Promise<boolean>{
 const r=(await tx.query<{body:string;safe:boolean}>(`select p.prosrc body,p.prosecdef and p.proconfig=array['search_path=pg_catalog']::text[] and p.proowner=n.nspowner safe from pg_proc p join pg_namespace n on n.nspname='account_erasure' where p.oid=to_regprocedure('public.account_case_erasure_metadata()')`)).rows[0];
 if(!r)return false;
 if(r.body!==caseMetadataBody||r.safe!==true)throw Error('ACCOUNT_ERASURE_CASE_AUTHORITY_CHANGED');
 const m=(await tx.query<{data:{checksum:string;saved:string;actual:string}}>('select public.account_case_erasure_metadata() data')).rows[0]?.data;
 if(!m||m.checksum!==caseChecksum||m.saved!==m.actual)throw Error('ACCOUNT_ERASURE_CASE_AUTHORITY_CHANGED');
 return true;
}
