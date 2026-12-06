import type { QueryExecutor } from "../core/database.ts";

export type DeletionEnvironment = Readonly<Record<string, string | undefined>>;
export interface DeletionBinding {
  database: string;
  webRole: string;
  workerRole: string;
  identityRole: string;
  release: string;
  issuer: string;
  removalClientId: string;
}
const invalid = () => Error("DELETION_PROCESS_CONFIGURATION_INVALID");
const splitSettings = ["ACCOUNT_DELETION_DATABASE_NAME", "ACCOUNT_DELETION_WEB_ROLE", "ACCOUNT_DELETION_WORKER_ROLE",
  "ACCOUNT_DELETION_REMOVAL_CLIENT_ID", "ACCOUNT_DELETION_WORKER_DATABASE_URL_FILE", "ACCOUNT_DELETION_WORKER_IDENTITY_FILE",
  "ACCOUNT_DELETION_IDENTITY_ADMIN_BASE_URL", "ACCOUNT_DELETION_IDENTITY_ROLE", "NATIVE_IDENTITY_WEB_SOCKET", "NATIVE_IDENTITY_WORKER_SOCKET",
  "NATIVE_IDENTITY_WEB_TOKEN_FILE","NATIVE_IDENTITY_WORKER_TOKEN_FILE","NATIVE_IDENTITY_DATABASE_URL_FILE"];
const workerOnly = ["ACCOUNT_DELETION_WORKER_DATABASE_URL_FILE", "ACCOUNT_DELETION_WORKER_IDENTITY_FILE", "ACCOUNT_DELETION_IDENTITY_ADMIN_BASE_URL",
  "NATIVE_IDENTITY_DATABASE_URL_FILE","NATIVE_IDENTITY_WORKER_TOKEN_FILE","NATIVE_IDENTITY_WORKER_SOCKET","MOBILE_NATIVE_AUTH_CONFIG_PATH","MOBILE_NATIVE_ACCOUNTS_URL", "ACCOUNT_DELETION_JOURNAL_DIRECTORY", "ACCOUNT_DELETION_JOURNAL_KEY_PATH",
  "ACCOUNT_DELETION_JOURNAL_SCOPE", "ACCOUNT_DELETION_RECOVERY_REQUIRED"];

function binding(env: DeletionEnvironment): DeletionBinding {
  const db = env.ACCOUNT_DELETION_DATABASE_NAME ?? "", web = env.ACCOUNT_DELETION_WEB_ROLE ?? "", worker = env.ACCOUNT_DELETION_WORKER_ROLE ?? "";
  const identity = env.ACCOUNT_DELETION_IDENTITY_ROLE ?? "";
  const release = env.APP_RELEASE_SHA ?? "", issuer = (env.OIDC_ISSUER_URL ?? "").replace(/\/$/u,"");
  const clientId = env.ACCOUNT_DELETION_REMOVAL_CLIENT_ID ?? "";
  const role = /^[a-z_][a-z0-9_]{0,62}$/u;
  if (!/^[a-zA-Z0-9_]{1,63}$/u.test(db) || !role.test(web) || !role.test(worker) || !role.test(identity) || new Set([web,worker,identity]).size!==3
      || !/^[a-f0-9]{40}$/u.test(release) || !/^[a-zA-Z0-9_.-]{1,128}$/u.test(clientId)) throw invalid();
  const url = new URL(issuer);
  if (url.protocol!=="https:" || url.username || url.password || url.search || url.hash
      || !/\/realms\/[a-zA-Z0-9_-]+$/u.test(url.pathname) || ["master","ido-store","ido-platform"].includes(url.pathname.split("/").at(-1)!)) throw invalid();
  return {database:db,webRole:web,workerRole:worker,identityRole:identity,release,issuer,removalClientId:clientId};
}

/** Unconfigured historical deployments keep their existing executor. Partial split configuration is rejected. */
export function webDeletionBinding(env: DeletionEnvironment): DeletionBinding | null {
  if (env.ACCOUNT_DELETION_MODE === undefined || env.ACCOUNT_DELETION_MODE === "legacy") {
    if (splitSettings.some(key=>env[key]!==undefined)) throw invalid();
    return null;
  }
  if (env.ACCOUNT_DELETION_MODE!=="external" || workerOnly.some(key=>env[key]!==undefined) || !env.NATIVE_IDENTITY_WEB_SOCKET || !env.NATIVE_IDENTITY_WEB_TOKEN_FILE) throw invalid();
  return binding(env);
}

export function workerDeletionBinding(env: DeletionEnvironment): DeletionBinding {
  if (env.ACCOUNT_DELETION_MODE!=="worker" || env.DATABASE_URL!==undefined || env.MOBILE_NATIVE_AUTH_CONFIG_PATH!==undefined
      || !env.ACCOUNT_DELETION_WORKER_DATABASE_URL_FILE || !env.NATIVE_IDENTITY_WORKER_SOCKET || !env.NATIVE_IDENTITY_WORKER_TOKEN_FILE
      || ["ACCOUNT_DELETION_WORKER_IDENTITY_FILE","MOBILE_NATIVE_ACCOUNTS_URL","ACCOUNT_DELETION_IDENTITY_ADMIN_BASE_URL","NATIVE_IDENTITY_WEB_SOCKET","NATIVE_IDENTITY_WEB_TOKEN_FILE","NATIVE_IDENTITY_DATABASE_URL_FILE"].some(key=>env[key]!==undefined)
      || env.ACCOUNT_DELETION_RECOVERY_REQUIRED!=="true") throw invalid();
  return binding(env);
}

export function identityDeletionBinding(env: DeletionEnvironment): DeletionBinding {
  if (env.ACCOUNT_DELETION_MODE!=="identity" || !env.MOBILE_NATIVE_AUTH_CONFIG_PATH || !env.NATIVE_IDENTITY_DATABASE_URL_FILE ||
      !env.NATIVE_IDENTITY_WORKER_SOCKET || !env.NATIVE_IDENTITY_WORKER_TOKEN_FILE || !env.NATIVE_IDENTITY_WEB_SOCKET || !env.NATIVE_IDENTITY_WEB_TOKEN_FILE ||
      ["DATABASE_URL","ACCOUNT_DELETION_WORKER_DATABASE_URL_FILE","ACCOUNT_DELETION_WORKER_IDENTITY_FILE","ACCOUNT_DELETION_JOURNAL_KEY_PATH"].some(key=>env[key]!==undefined)) throw invalid();
  return binding(env);
}

export async function verifyDeletionLogin(db: QueryExecutor, expected: DeletionBinding, worker: boolean) {
  const {rows} = await db.query<{ok:boolean}>(`select current_database()=$1 and current_user=$2 and session_user=current_user
     and not (r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication)
     and not pg_has_role(current_user,$3::text,'MEMBER') and row_security_active('public.account_deletion_requests')
     and not has_schema_privilege(current_user,'public','CREATE') as ok
     from pg_catalog.pg_roles r where r.rolname=current_user`,
    [expected.database,worker?expected.workerRole:expected.webRole,worker?expected.webRole:expected.workerRole]);
  if(rows[0]?.ok!==true) throw Error("DELETION_PROCESS_DATABASE_ROLE_MISMATCH");
  const workerFunctions = ["ready()","claim()","erase(uuid,uuid)","defer(uuid)","inspect(uuid,uuid)","report_health(text,text,boolean)"];
  const { rows: acl } = await db.query<{ok:boolean}>(`select
    has_function_privilege(current_user,'account_deletion_runtime.health()','EXECUTE')=$1
    and bool_and(has_function_privilege(current_user,('account_deletion_runtime.' || f)::regprocedure,'EXECUTE')=$2) as ok
    from unnest($3::text[]) f`,[!worker,worker,workerFunctions]);
  const boundary=await db.query<{ok:boolean}>(`select not pg_has_role(current_user,$1::text,'MEMBER')
    and not has_function_privilege(current_user,'account_deletion_runtime.identity_for_removal(uuid,uuid)','EXECUTE')
    and not has_function_privilege(current_user,'account_deletion_runtime.identity_removed(uuid,uuid,text)','EXECUTE')
    and not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='mobile_auth' and c.relkind in ('r','p') and
        (has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE') or has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE'))) as ok`,[expected.identityRole]);
  if(acl[0]?.ok!==true || boundary.rows[0]?.ok!==true) throw Error("DELETION_PROCESS_DATABASE_GRANTS_MISMATCH");
}

/** Both timestamps come from the same database clock. A missing or stale worker cannot open deletion admission. */
export async function externalDeletionAvailable(db: QueryExecutor, expected: DeletionBinding): Promise<boolean> {
  try {
    const {rows}=await db.query<{ready:boolean}>(`select exists(select 1 from account_deletion_runtime.health()
      where release_sha=$1 and issuer=$2 and healthy
      and checked_at between clock_timestamp()-interval '45 seconds' and clock_timestamp()) ready`,[expected.release,expected.issuer]);
    return rows[0]?.ready===true;
  } catch {
    return false;
  }
}
