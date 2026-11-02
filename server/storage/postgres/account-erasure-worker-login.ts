import type {Database} from '../../core/database.ts';
import {AccountErasureError} from '../../context/account-erasure.ts';
export const accountErasureWorkerCapabilities=[
 'ido_account_erasure_coordinator','ido_account_erasure_worker','ido_account_object_plan_worker',
 'ido_account_purchase_erasure_worker','ido_account_retention_expiry_worker',
 'ido_account_history_erasure_worker','ido_account_personal_erasure_worker','ido_account_content_erasure_worker',
 'ido_account_database_erasure_worker','ido_account_auxiliary_erasure_worker',
 'ido_account_security_retention_worker','ido_account_operational_retention_worker',
 'ido_account_case_retention_worker','ido_account_proof_retention_worker',
] as const;
/** Read metadata before creating native/cloud resources. The API/DB owner login must
 * never gain this combined capability set. NOINHERIT + explicit SET ROLE only. */
export async function assertAccountErasureWorkerLogin(db:Database,mode:'normal'|'restore'='normal'){
 const expected:string[]=[...accountErasureWorkerCapabilities,...(mode==='restore'?['ido_account_erasure_restore_worker']:[])];
 const result=await db.query<{safe:boolean}>(`select not(r.rolsuper or r.rolinherit or r.rolbypassrls or r.rolcreatedb or r.rolcreaterole or r.rolreplication) and r.rolcanlogin
 and current_user=session_user and r.oid<>(select datdba from pg_database where datname=current_database())
 and (select array_agg(p.rolname::text order by p.rolname) from pg_auth_members m join pg_roles p on p.oid=m.roleid where m.member=r.oid)=(select array_agg(x order by x) from unnest($1::text[]) x)
 and not exists(select 1 from pg_auth_members m join pg_roles p on p.oid=m.roleid where m.member=r.oid and (m.admin_option or m.inherit_option or not m.set_option or p.rolsuper or p.rolcanlogin or p.rolbypassrls or p.rolcreatedb or p.rolcreaterole or p.rolreplication or exists(select 1 from pg_auth_members parent where parent.member=p.oid)))
 and not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in('r','p','v','m') and n.nspname not in('pg_catalog','information_schema') and n.nspname not like 'pg_toast%' and n.nspname not like 'pg_temp_%'
  and (c.relowner=r.oid or has_table_privilege(r.oid,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(r.oid,c.oid,'INSERT,UPDATE,REFERENCES')
   or ((has_table_privilege(r.oid,c.oid,'SELECT') or has_any_column_privilege(r.oid,c.oid,'SELECT')) and not(
    c.oid=to_regclass('account_erasure.personal_schema') and (select array_agg(a.attname::text order by a.attnum) from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped)=array['version','checksum','authority']::text[]))))
 and not exists(select 1 from pg_namespace n where n.nspname not in('pg_catalog','information_schema') and n.nspname not like 'pg_temp_%' and n.nspname not like 'pg_toast%' and has_schema_privilege(r.oid,n.oid,'CREATE')) safe
 from pg_roles r where r.rolname=session_user`,[expected]);
 if(result.rows.length!==1||result.rows[0]?.safe!==true)throw new AccountErasureError('ACCOUNT_ERASURE_WORKER_LOGIN_UNSAFE');
}
