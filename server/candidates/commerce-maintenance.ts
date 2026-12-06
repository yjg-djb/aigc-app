import {Client} from "pg";
import type {QueryExecutor} from "../core/database.ts";
import {privateText} from "./private-local-channel.ts";

const releasePattern=/^[a-f0-9]{40}$/u;
const fail=(code:string)=>new Error("COMMERCE_MAINTENANCE_"+code);
const stages=["retired","transactional","content","reminded","confirmed"] as const;
type Heartbeat={ready:boolean;retired:number;transactional:number;content:number;reminded:number;confirmed:number;errors:{stage:string;code:string}[]};
type Events={ready?():void;unhealthy?(errors:Heartbeat["errors"]):void};

function readOutcome(value:unknown):Heartbeat {
  if(!value || typeof value!=="object")throw fail("INVALID_RESULT");
  const row=value as Partial<Heartbeat>;
  if(typeof row.ready!=="boolean" || !stages.every(k=>typeof row[k]==="number" && Number.isSafeInteger(row[k]) && row[k]!>=0) ||
    !Array.isArray(row.errors) || row.errors.some(e=>!e || typeof e.stage!=="string" || !/^[a-z][a-z0-9_]{0,63}$/u.test(e.stage) ||
      typeof e.code!=="string" || !/^[A-Z0-9]{5}$/u.test(e.code)) || row.ready!==!row.errors.length)throw fail("INVALID_RESULT");
  return row as Heartbeat;
}

export async function commerceMaintenanceReadiness(db:QueryExecutor,release:string){
  if(!releasePattern.test(release))return {ready:false};
  try{
    const {rows}=await db.query<{release_sha:string;ready:boolean}>("select * from ido_order_maintenance.health()");
    return {ready:rows.length===1 && rows[0]?.ready===true && rows[0].release_sha===release};
  }catch{return {ready:false};}
}

export async function startCommerceMaintenance(env:NodeJS.ProcessEnv,onFailure:()=>void,signal?:AbortSignal,events:Events={}){
  const role=env.COMMERCE_MAINTENANCE_DB_ROLE,database=env.COMMERCE_MAINTENANCE_DATABASE;
  const file=env.COMMERCE_MAINTENANCE_DB_FILE,release=env.APP_RELEASE_SHA,poll=Number(env.NOTIFICATION_OUTBOX_POLL_MS??2000);
  if(env.COMMERCE_MAINTENANCE_WORKER_MODE!=="isolated-v1" || env.COMMERCE_MAINTENANCE_INLINE_WORKER!=="false" ||
    env.DATABASE_URL || !file || !role || !database || !release || !releasePattern.test(release) ||
    !Number.isSafeInteger(poll) || poll<1000 || poll>=45000)throw fail("CONFIG_INVALID");
  const client=new Client({connectionString:privateText(file,8192),application_name:"ido-commerce-maintenance",
    connectionTimeoutMillis:5000,statement_timeout:30000,lock_timeout:15000});
  let timer:ReturnType<typeof setTimeout>|undefined,active:Promise<void>|undefined,closing:Promise<void>|undefined;
  let connected=false,leader=false,stopping=false,healthy=false,fatal=false;
  function lost(){if(!stopping && !fatal){fatal=true;onFailure();}}
  client.on("error",lost);client.on("end",lost);

  async function tick(){
    try{
      const {rows}=await client.query("select ido_order_maintenance.maintain($1) as result",[release]);
      const result=readOutcome(rows[0]?.result);
      if(result.ready){if(!healthy)events.ready?.();}
      else events.unhealthy?.(result.errors);
      healthy=result.ready;
    }catch(error){
      if(fatal||stopping)return;
      // No committed result is available: invalidate the previous success before retrying.
      await client.query("select ido_order_maintenance.stopped($1)",[release]);
      healthy=false;
      const code=(error as {code?:unknown})?.code;
      events.unhealthy?.([{stage:"maintenance",code:typeof code==="string" && /^[A-Z0-9]{5}$/u.test(code)?code:"XX000"}]);
    }
  }
  function schedule(){
    if(stopping||fatal||signal?.aborted)return;
    timer=setTimeout(()=>{
      active=tick().catch(lost).finally(()=>{active=undefined;schedule();});
    },poll);
  }
  function stop(){
    if(closing)return closing;
    stopping=true;if(timer)clearTimeout(timer);
    closing=(async()=>{try{
      await active;
      if(leader&&!fatal)await client.query("select ido_order_maintenance.stopped($1)",[release]);
    }finally{if(connected)await client.end();}})();
    return closing;
  }
  try{
    await client.connect();connected=true;
    const permission=await client.query<{ok:boolean}>(`select current_database()=$1 and current_user=$2 and current_user=session_user
      and r.rolcanlogin and not(r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication)
      and not exists(select from pg_auth_members where member=r.oid)
      and not has_database_privilege(current_user,current_database(),'CREATE') and not has_schema_privilege(current_user,'public','CREATE')
      and not exists(select from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in('r','p')
        and (has_any_column_privilege(current_user,c.oid,'INSERT,UPDATE') or has_table_privilege(current_user,c.oid,'DELETE,TRUNCATE,TRIGGER')))
      and not exists(select from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in('r','p') and
        c.relname in('orders','order_items','order_fulfillments','payments','notifications','profiles','payment_provider_events','commerce_outbox','after_sale_requests','notification_preferences')
        and has_any_column_privilege(current_user,c.oid,'SELECT'))
      and not has_function_privilege(current_user,'ido_order_maintenance.health()','EXECUTE')
      and has_function_privilege(current_user,'ido_order_maintenance.maintain(text)','EXECUTE')
      and has_function_privilege(current_user,'ido_order_maintenance.stopped(text)','EXECUTE') ok
      from pg_roles r where r.rolname=current_user`,[database,role]);
    if(permission.rows[0]?.ok!==true)throw fail("ROLE_INVALID");
    leader=(await client.query<{leader:boolean}>("select pg_try_advisory_lock(6296,14903) leader")).rows[0]?.leader===true;
    if(!leader)throw fail("ALREADY_RUNNING");
    if(signal?.aborted)throw fail("STOPPED");
    await tick();
    if(fatal)throw fail("CONNECTION_LOST");
    schedule();
    return {stop};
  }catch(error){await stop();throw error;}
}
