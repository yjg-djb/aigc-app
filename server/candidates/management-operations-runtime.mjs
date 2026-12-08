import {createPostgresDatabase} from "../storage/postgres/database.ts";
import {privateText} from "./private-local-channel.ts";

export async function openManagementOperations(env, readUrl, readerRole) {
  const role=env.MANAGEMENT_OPERATIONS_DB_ROLE;
  const file=env.MANAGEMENT_OPERATIONS_DATABASE_URL_FILE;
  if(!file && !role) return undefined;
  if(!file || !role || role===readerRole || !/^[a-z][a-z0-9_]{0,62}$/u.test(role)) throw Error("MANAGEMENT_OPERATIONS_CONFIG_INVALID");
  const url=new URL(privateText(file,4096));
  if(url.protocol!==readUrl.protocol || url.host!==readUrl.host || url.pathname!==readUrl.pathname ||
      decodeURIComponent(url.username)!==role) throw Error("MANAGEMENT_OPERATIONS_CONFIG_INVALID");
  const db=createPostgresDatabase({connectionString:url.href,applicationName:"ido-management-operations",maxConnections:2});
  try {
    const ok=(await db.query(`select 1 from pg_roles r join pg_namespace n on n.nspname='ido_management_ops'
      where current_user=$1 and current_database()=$2 and r.rolname=current_user and r.rolcanlogin
      and not(r.rolsuper or r.rolbypassrls or r.rolcreatedb or r.rolcreaterole or r.rolreplication)
      and obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid
      and not exists(select from pg_auth_members where r.oid in(member,roleid))
      and not has_database_privilege(r.oid,current_database(),'CREATE') and not has_schema_privilege(r.oid,'public','CREATE')
      and exists(select from pg_proc p where p.pronamespace=n.oid and p.proname='actor' and has_function_privilege(r.oid,p.oid,'EXECUTE'))
      and not exists(select from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in('r','p','v')
        and (has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE') or has_table_privilege(r.oid,c.oid,'DELETE,TRUNCATE,TRIGGER')))`,
    [role,decodeURIComponent(url.pathname.slice(1))])).rows.length===1;
    if(!ok)throw Error("MANAGEMENT_OPERATIONS_ROLE_INVALID");
    return db;
  }catch(error){await db.close();throw error;}
}
