import type {Database,QueryExecutor} from "../../core/database.ts";
import {isAgentSchedulerDatabase,isIsolatedAgentDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {agentExecutionLease} from "../../candidates/agent-execution-lease.ts";
import {readSpecialistLibrary} from "./agent-specialist-read.ts";

export async function specialistPhoto<T extends Record<string,unknown>>(db:Database,user:string,id:string,digest?:string,deadline?:string){
  const worker=isAgentSchedulerDatabase(db);
  const read=(tx:QueryExecutor)=>tx.query<{entry:T|null}>("select ido_agent_runtime.specialist_photo($1,$2,$3::jsonb,$4,$5) entry",
    [id,user,worker?JSON.stringify(agentExecutionLease(user)):null,digest??null,deadline??null]);
  const out=worker?await read(db):await readSpecialistLibrary(db,user,read);
  return out.rows[0]?.entry??undefined;
}

export function specialistIntent(db:QueryExecutor,user:string,id:string,mode:string){
  if(!("run" in db) || !isIsolatedAgentDatabase(db as Database) || isAgentSchedulerDatabase(db as Database))return null;
  return readSpecialistLibrary(db as Database,user,async tx=>(await tx.query<{intent:unknown}>("select ido_agent_runtime.specialist_intent($1,$2) intent",[id,mode])).rows[0]);
}
