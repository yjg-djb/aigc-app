import {canonicalErasurePrivilegeSql} from "./account-erasure-privilege-sql.ts";
import { databaseOwnerSpec,databaseErasureRole } from "./account-database-erasure-spec.ts";
/** Metadata fingerprint shared by privileged worker and read-only compatibility facade. */
export const databaseAuthoritySql=canonicalErasurePrivilegeSql(`select encode(sha256(convert_to(jsonb_build_object(
 'functions',(select jsonb_agg(jsonb_build_array(pg_get_functiondef(p.oid),p.proowner,p.proacl) order by p.oid::regprocedure::text) from pg_proc p
  where p.pronamespace='account_erasure'::regnamespace and p.proname like 'database_%' or p.oid=to_regprocedure('public.account_erasure_bridge_metadata()')),
 'bridges',(select jsonb_agg(to_jsonb(b) order by relation,trigger_name) from account_erasure.database_guard_bridges b),
 'triggers',(select jsonb_agg(jsonb_build_array(t.tgrelid::regclass::text,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,true)) order by t.tgrelid::regclass::text,t.tgname) from pg_trigger t
  where not t.tgisinternal and (t.tgname in ('account_database_write_guard','account_database_batch_guard') or t.tgrelid='account_erasure.database_batches'::regclass)),
 'policies',(select jsonb_agg(jsonb_build_array(p.polrelid::regclass::text,p.polname,p.polcmd,p.polroles,p.polpermissive,pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) order by p.polrelid::regclass::text,p.polname) from pg_policy p where p.polname in ('account_database_access','account_database_bound')),
 'access',(select jsonb_agg(jsonb_build_array(c.oid::regclass::text,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity) order by c.oid::regclass::text) from pg_class c
  where c.oid::regclass::text in(select jsonb_array_elements_text('${JSON.stringify([...databaseOwnerSpec.map(s=>s.relation),"account_erasure.database_batches","account_erasure.database_schema","account_erasure.database_guard_bridges"])}'::jsonb))),
 'batch_columns',(select jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attacl) order by a.attnum) from pg_attribute a where a.attrelid='account_erasure.database_batches'::regclass and a.attnum>0 and not a.attisdropped),
 'constraints',(select jsonb_agg(jsonb_build_array(k.conrelid::regclass::text,k.conname,pg_get_constraintdef(k.oid,true)) order by k.conrelid::regclass::text,k.conname) from pg_constraint k where k.conrelid in ('account_erasure.database_batches'::regclass,'account_erasure.jobs'::regclass)),
 'role',(select jsonb_build_array(rolcanlogin,rolsuper,rolbypassrls,rolinherit,rolcreatedb,rolcreaterole,rolreplication) from pg_roles where rolname='${databaseErasureRole}'),
 'role_parents',(select jsonb_agg(r.rolname order by r.rolname) from pg_auth_members m join pg_roles r on r.oid=m.roleid where m.member=(select oid from pg_roles where rolname='${databaseErasureRole}'))
 )::text,'UTF8')),'hex') sha`);
