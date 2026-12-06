import {Client} from "pg";
import type {QueryExecutor} from "../core/database.ts";
import {privateText} from "./private-local-channel.ts";

const releaseId=/^[a-f0-9]{40}([a-f0-9]{24})?$/u;
const workerMode="isolated-v1";
const invalid=(detail:string)=>Error("CROWDFUNDING_SETTLER_"+detail);

export function crowdfundingWebWorkerMode(env:NodeJS.ProcessEnv):"disabled"|"inline"|"isolated" {
  if(env.CROWDFUNDING_ENABLED!=="true")return "disabled";
  if(env.CROWDFUNDING_WORKER_MODE===workerMode){
    if(env.CROWDFUNDING_INLINE_WORKER!=="false" || env.CROWDFUNDING_SETTLER_DATABASE_URL_FILE
      || !releaseId.test(env.APP_RELEASE_SHA??""))throw invalid("WEB_CONFIG_INVALID");
    return "isolated";
  }
  if(env.WEB_CONSUMER_IDENTITY_SYNC==="restricted-v1" || env.CROWDFUNDING_WORKER_MODE)throw invalid("WEB_CONFIG_INVALID");
  return (env.CROWDFUNDING_INLINE_WORKER??"true").toLowerCase()==="false"?"disabled":"inline";
}

export async function crowdfundingSettlementReadiness(db:QueryExecutor,release:string) {
  try{
    const result=(await db.query<{release_sha:string;ready:boolean}>("select * from ido_crowdfunding_settlement.health()")).rows[0];
    return {ready:result?.ready===true && result.release_sha===release};
  }catch{return {ready:false};}
}

export async function startCrowdfundingSettler(env:NodeJS.ProcessEnv,onFailure:()=>void,signal?:AbortSignal) {
  const database=env.CROWDFUNDING_SETTLER_DATABASE,role=env.CROWDFUNDING_SETTLER_DB_ROLE;
  const release=env.APP_RELEASE_SHA,file=env.CROWDFUNDING_SETTLER_DATABASE_URL_FILE;
  const period=Number(env.CROWDFUNDING_SETTLE_POLL_MS??60000);
  if(env.CROWDFUNDING_WORKER_MODE!==workerMode || env.CROWDFUNDING_INLINE_WORKER!=="false" || env.DATABASE_URL ||
    !file || !database || !role || !release || !releaseId.test(release)||
    !Number.isInteger(period)||period<10000||period>60000)throw invalid("CONFIG_INVALID");
  const connectionString=privateText(file,8192);
  const client=new Client({connectionString,application_name:"ido-crowdfunding-settler",connectionTimeoutMillis:5000,
    statement_timeout:30000,lock_timeout:15000});
  let closing:Promise<void>|undefined,stopping=false,connected=false,ownsLeader=false;
  let timer:ReturnType<typeof setInterval>|undefined,active:Promise<void>|undefined;
  const lost=()=>{if(!stopping)onFailure();};
  client.on("error",lost);
  client.on("end",lost);
  async function tick(){
    const {rows}=await client.query<{succeeded:number;failed:number}>("select * from ido_crowdfunding_settlement.tick($1)",[release]);
    if(!rows[0]||![rows[0].succeeded,rows[0].failed].every(value=>Number.isSafeInteger(value)&&value>=0))throw invalid("RESULT_INVALID");
  }
  function stop() {
    if(closing)return closing;
    stopping=true;if(timer)clearInterval(timer);
    closing=(async()=>{
      try{
        try{await active;}finally{if(ownsLeader)await client.query("select ido_crowdfunding_settlement.stopped()");}
      }finally{if(connected)await client.end();}
    })();
    return closing;
  }
  try{
    await client.connect();connected=true;
    const permission=await client.query<{ok:boolean}>(`select current_database()=$1 and current_user=$2 and session_user=current_user
     and not(r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication)
     and not exists(select from pg_auth_members where member=r.oid)
     and not has_schema_privilege(current_user,'public','CREATE') and not has_database_privilege(current_user,current_database(),'CREATE')
     and not has_any_column_privilege(current_user,'public.crowdfunding_reservations','SELECT,INSERT,UPDATE')
     and not has_any_column_privilege(current_user,'public.crowdfunding_campaigns','SELECT,INSERT,UPDATE')
     and not has_any_column_privilege(current_user,'public.crowdfunding_events','SELECT,INSERT,UPDATE')
     and not exists(select from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in('r','p')
       and (has_any_column_privilege(current_user,c.oid,'INSERT,UPDATE') or has_table_privilege(current_user,c.oid,'DELETE,TRUNCATE,TRIGGER')))
     and not exists(select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='ido_crowdfunding_consumer' and p.proname='reserve' and has_function_privilege(current_user,p.oid,'EXECUTE'))
     and not has_function_privilege(current_user,'ido_crowdfunding_settlement.health()','EXECUTE')
     and has_function_privilege(current_user,'ido_crowdfunding_settlement.tick(text)','EXECUTE')
     and has_function_privilege(current_user,'ido_crowdfunding_settlement.stopped()','EXECUTE') ok from pg_roles r where rolname=current_user`,[database,role]);
    if(permission.rows[0]?.ok!==true)throw invalid("ROLE_INVALID");
    const lock=await client.query<{owned:boolean}>("select pg_try_advisory_lock(hashtextextended('ido-crowdfunding-settlement-leader-v1',0)) owned");
    ownsLeader=lock.rows[0]?.owned===true;
    if(!ownsLeader)throw invalid("ALREADY_RUNNING");
    if(signal?.aborted)throw invalid("STOPPED");
    await tick();
    timer=setInterval(()=>{
      if(stopping||active)return;
      active=tick().catch(lost).finally(()=>{active=undefined;});
    },period);
    return {stop};
  }catch(error){await stop();throw error;}
}

