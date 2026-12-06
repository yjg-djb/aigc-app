import {createHash} from "node:crypto";
import {Client} from "pg";
import type {Database,QueryExecutor} from "../core/database.ts";
import {privateText} from "./private-local-channel.ts";

type Environment=Readonly<Record<string,string|undefined>>;
export type AgentProcessBinding={readonly mode:"external"|"worker";readonly database:string;readonly role:string;readonly release:string;readonly profile?:string};
const workers=new WeakSet<Database>();
const isolated=new WeakSet<Database>();
export const isIsolatedAgentDatabase=(db:Database)=>isolated.has(db);
export const isAgentSchedulerDatabase=(db:Database)=>workers.has(db);
function invalid(){return Error("AGENT_SCHEDULER_CONFIGURATION_INVALID");}
export function agentProcessBinding(env:Environment):AgentProcessBinding|null {
  const mode=env.AGENT_APP_PROCESS_MODE;
  const keys=["AGENT_APP_WORKER_DATABASE","AGENT_APP_WORKER_DB_ROLE","AGENT_APP_WORKER_DSN_FILE"];
  if(!mode || mode==="legacy"){
    if(keys.some(key=>env[key]!==undefined))throw invalid();
    return null;
  }
  if((mode!=="worker" && mode!=="external") || !/^[a-z][a-z0-9_]{0,62}$/u.test(env.AGENT_APP_WORKER_DB_ROLE??"")
    || !/^[a-z][a-z0-9_]{0,62}$/u.test(env.AGENT_APP_WORKER_DATABASE??"") || !/^[0-9a-f]{40}$/u.test(env.APP_RELEASE_SHA??"")
    || (mode==="external" && env.AGENT_APP_WORKER_DSN_FILE!==undefined) || (mode==="worker" && !env.AGENT_APP_WORKER_DSN_FILE))throw invalid();
  const sharedPublicFields=["APP_SCHEMA_VERSION","OIDC_ISSUER_URL","OIDC_AUDIENCE","AGENT_APP_POLICIES","AGENT_APP_STORAGE_IDENTITY",
    "CANDIDATE_DESIGNER_ORDER_HOST_PROFILE","AI_OPERATIONS_ENABLED","AI_SERVICE_MODE","AI_SERVICE_READINESS_SHA256",
    "AGENT_APP_REVIEW_MODE","AGENT_APP_REVIEW_ACCEPTANCE_ID","AGENT_APP_MEDIA_ORIGIN","AGENT_APP_DESIGNER_ENABLED",
    "AGENT_APP_DESIGNER_GENERATION_ENABLED","AGENT_APP_DESIGNER_GENERATION_FLOW_ENABLED","AGENT_APP_TRY_ON_ENABLED",
    "AGENT_APP_TRY_ON_V2_ENABLED","DISPLAY_PRODUCTS_ENABLED","CREATIVE_MATERIALS_ENABLED","VEHICLE_DISPLAY_ENABLED"];
  const profile=createHash("sha256").update(JSON.stringify(sharedPublicFields.map(key=>env[key]??null))).digest("hex");
  return {mode,database:env.AGENT_APP_WORKER_DATABASE!,role:env.AGENT_APP_WORKER_DB_ROLE!,release:env.APP_RELEASE_SHA!,profile};
}
export function schedulerConnection(env:Environment,binding:AgentProcessBinding){
  if(binding.mode!=="worker" || !env.AGENT_APP_WORKER_DSN_FILE || env.DATABASE_URL!==undefined ||
     ["ALIPAY_SERVER_CONFIG_PATH","PAYMENT_RUNTIME_DATABASE_URL_FILE","MANAGEMENT_READ_DATABASE_URL_FILE",
      "NATIVE_IDENTITY_DATABASE_URL_FILE","NATIVE_IDENTITY_WORKER_TOKEN_FILE","NATIVE_IDENTITY_WEB_TOKEN_FILE",
      "ACCOUNT_DELETION_WORKER_DATABASE_URL_FILE","ACCOUNT_DELETION_JOURNAL_KEY_PATH","MOBILE_NATIVE_AUTH_CONFIG_PATH"].some(k=>env[k]!==undefined))throw invalid();
  const connection=privateText(env.AGENT_APP_WORKER_DSN_FILE,8192),url=new URL(connection);
  if(!["postgres:","postgresql:"].includes(url.protocol) || decodeURIComponent(url.username)!==binding.role ||
     decodeURIComponent(url.pathname)!=="/"+binding.database || !url.password || !url.hostname || url.search || url.hash)throw invalid();
  return connection;
}
export async function verifyAgentProcessLogin(db:Database,binding:AgentProcessBinding){
  const {rows}=await db.query<{ok:boolean}>(`select session_user=current_user and current_database()=$1
    and (current_user=$2::name)=$3::boolean
    and not(rolsuper or rolcreaterole or rolcreatedb or rolbypassrls or rolreplication)
    and not exists(select from pg_auth_members where member=r.oid or roleid=r.oid)
    and not has_schema_privilege(current_user,'public','CREATE')
    and not has_any_column_privilege(current_user,'public.account_roles','INSERT,UPDATE')
    and not has_any_column_privilege(current_user,'public.profiles','INSERT,UPDATE')
    and has_function_privilege(current_user,'ido_agent_runtime.report_health(text,boolean)','EXECUTE')=$3
    and has_function_privilege(current_user,'ido_agent_runtime.health()','EXECUTE')<>$3
    as ok from pg_roles r where rolname=current_user`,[binding.database,binding.role,binding.mode==="worker"]);
  if(rows[0]?.ok!==true)throw Error("AGENT_SCHEDULER_DB_ROLE_INVALID");
  isolated.add(db);
  if(binding.mode==="worker")workers.add(db);
}
export async function currentAgentPass(db:QueryExecutor,binding:AgentProcessBinding,staleMs:number):Promise<number|null>{
  const {rows}=await db.query<{age:number}>(`select extract(epoch from (clock_timestamp()-checked_at))*1000 age
    from ido_agent_runtime.health() where healthy and release_sha=$1 and worker_role=$2 and profile_sha=$4
    and checked_at between clock_timestamp()-$3*interval '1 millisecond' and clock_timestamp()`,[binding.release,binding.role,staleMs,binding.profile]);
  const age=Number(rows[0]?.age);
  return Number.isFinite(age) && age>=0 ? Date.now()-age : null;
}
export async function acquireAgentScheduler(connectionString:string,binding:AgentProcessBinding,lost:()=>void){
  if(binding.mode!=="worker")throw invalid();
  const client=new Client({connectionString,application_name:"ido-agent-scheduler-owner",connectionTimeoutMillis:5000});
  let closed=false,connected=false;
  client.on("error",()=>{if(!closed)lost();});
  async function report(healthy:boolean){await client.query("select ido_agent_runtime.report_health($1,$2)",[binding.release,healthy]);}
  async function close(){
    if(closed)return;
    closed=true;try{if(connected)await report(false);}finally{await client.end();}
  }
  try{
    await client.connect();connected=true;
    const {rows}=await client.query(`select pg_try_advisory_lock(6296,14901) acquired
      where current_database()=$1 and current_user=session_user and current_user=$2::name`,[binding.database,binding.role]);
    if(rows[0]?.acquired!==true)throw Error("AGENT_SCHEDULER_OWNER_UNAVAILABLE");
    await client.query("select set_config('ido.ai_profile_sha',$1,false)",[binding.profile]);
    await report(false);
  }catch(error){closed=true;await client.end();throw error;}
  return {report,close};
}
