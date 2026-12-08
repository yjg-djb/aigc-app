import {openManagementOperations} from "./candidates/management-operations-runtime.mjs";
import { createPostgresDatabase } from "./storage/postgres/database.ts";
import { createManagementIdentityProvider } from "./engines/management-identity.ts";
import { createManagementBookHandler } from "./candidates/management-book-reader.ts";
import { managementSocketPath } from "./candidates/management-book-proxy.ts";
import { bindPrivate,privateText } from "./candidates/private-local-channel.ts";
import { initializeRequestContext,send,sendError } from "./api/http.mjs";

const env=process.env;
const expectedDb=env.MANAGEMENT_READ_DATABASE;
const expectedRole=env.MANAGEMENT_READ_DB_ROLE;
let database;
let operationsDatabase;
let closeSocket;
let stopped=false;
async function stop() {
  stopped=true;
  if(closeSocket)await closeSocket();
  if(operationsDatabase)await operationsDatabase.close();
  if(database)await database.close();
}
process.once("SIGTERM",()=>{void stop();});process.once("SIGINT",()=>{void stop();});
try {
  if(!/^[a-z][a-z0-9_]{0,62}$/u.test(expectedRole??"") || !expectedDb || env.DATABASE_URL || env.PAYMENT_RUNTIME_DATABASE_URL_FILE || env.NATIVE_IDENTITY_DATABASE_URL_FILE)throw Error("MANAGEMENT_ROLE_CONFIG_INVALID");
  const url=new URL(privateText(env.MANAGEMENT_READ_DATABASE_URL_FILE??"",4096));
  if(!["postgres:","postgresql:"].includes(url.protocol)||decodeURIComponent(url.username)!==expectedRole||decodeURIComponent(url.pathname.slice(1))!==expectedDb)throw Error("MANAGEMENT_ROLE_CONFIG_INVALID");
  database=createPostgresDatabase({connectionString:url.href,applicationName:"ido-management-book",maxConnections:4});
  const facts=(await database.query(`select current_user as actor,current_database() db,r.rolsuper,r.rolbypassrls,r.rolcreatedb,r.rolcreaterole,r.rolreplication,
    exists(select 1 from pg_auth_members where member=r.oid) membership,
    has_function_privilege(current_user,'ido_management_book.capability(text)','EXECUTE') scope,
    coalesce(has_table_privilege(current_user,to_regclass('ido_platform_book.after_sale_cases'),'SELECT'),false) case_reads,
    exists(select 1 from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in('r','p','v')
      and (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER') or has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE'))) direct
    from pg_roles r where r.rolname=current_user`)).rows[0];
  if(!facts||facts.actor!==expectedRole||facts.db!==expectedDb||!facts.scope||!facts.case_reads||facts.rolsuper||facts.rolbypassrls||facts.rolcreatedb||facts.rolcreaterole||facts.rolreplication||facts.membership||facts.direct)throw Error("MANAGEMENT_RUNTIME_ROLE_INVALID");
  const providers={store:createManagementIdentityProvider(env,"store"),platform:createManagementIdentityProvider(env,"platform")};
  if(!providers.store||!providers.platform)throw Error("MANAGEMENT_REALMS_REQUIRED");
  operationsDatabase=await openManagementOperations(env,url,expectedRole);
  const handle=createManagementBookHandler(database,providers,operationsDatabase);
  if(!stopped)closeSocket=await bindPrivate(managementSocketPath(env.MANAGEMENT_READ_SOCKET),async(req,res)=>{
    initializeRequestContext(req,res);
    try { if(!await handle(req,res,new URL(req.url??"/","http://localhost")))send(res,404,{error:"NOT_FOUND"}); } catch(error){sendError(res,error);}
  });
  if(stopped)await stop();else console.log(JSON.stringify({code:"MANAGEMENT_BOOK_STARTED"}));
} catch {
  console.error(JSON.stringify({code:"MANAGEMENT_BOOK_START_FAILED"}));process.exitCode=1;await stop();
}

