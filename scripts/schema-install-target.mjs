import {parseArgs} from "node:util";

/** The optional --database binds deployment to an exact database and its ordinary Web login.
 * Existing operator invocations without --database keep their original grant-role semantics. */
export function schemaInstallOptions(args=process.argv.slice(2)) {
  const {values}=parseArgs({args,options:{database:{type:"string"},"grant-role":{type:"string"}}});
  const grantRole=(values["grant-role"]??process.env.APP_DB_ROLE)?.trim()||undefined;
  if (values.database!==undefined && (!/^[A-Za-z0-9_]{1,63}$/u.test(values.database)
      || !/^[a-z_][a-z0-9_]{0,62}$/u.test(grantRole??"") || grantRole==="public")) {
    throw new Error("Expected --database EXACT_DATABASE_NAME and --grant-role ORDINARY_WEB_LOGIN");
  }
  return {expectedDatabase:values.database,grantRole};
}

export async function verifySchemaInstallTarget(database,{expectedDatabase,grantRole}) {
  if(expectedDatabase===undefined)return;
  const result=await database.query(
    "select current_database()::text=$1 and exists(select from pg_catalog.pg_roles r where r.rolname=$2 and r.rolcanlogin "+
    "and not (r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication) "+
    "and not has_database_privilege(r.oid,current_database(),'CREATE') and not has_schema_privilege(r.oid,'public','CREATE') "+
    "and not exists(select from pg_catalog.pg_auth_members m where m.member=r.oid or m.roleid=r.oid) "+
    "and not exists(select from pg_catalog.pg_class c where c.relkind in ('r','p') and c.relowner=r.oid)) valid",
    [expectedDatabase,grantRole]);
  if(result.rows[0]?.valid!==true)throw new Error("SCHEMA_INSTALL_TARGET_MISMATCH");
}
