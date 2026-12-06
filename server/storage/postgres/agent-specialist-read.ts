import type {Database,QueryExecutor} from "../../core/database.ts";
import {isAgentSchedulerDatabase,isIsolatedAgentDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {privateResultId} from "../../context/ai-private-result.ts";
import {tryOnError,type TryOnSource} from "../../context/display-try-on.ts";
import {savedWorkRetentionChecksum} from "./saved-work-retention-schema.ts";

const libraryTransactions = new WeakSet<QueryExecutor>();
export const isSpecialistLibraryRead = (tx:QueryExecutor) => libraryTransactions.has(tx);

export function readSpecialistLibrary<T>(db:Database,user:string,operation:(tx:QueryExecutor)=>Promise<T>):Promise<T> {
  if (!isIsolatedAgentDatabase(db) || isAgentSchedulerDatabase(db)) return db.run(operation);
  return db.run(async tx=>{
    await tx.query("select set_config('app.account_id',$1,true)",[privateResultId(user)]);
    if ((await tx.query<{active:boolean}>("select ido_agent_runtime.viewer_active() active")).rows[0]?.active!==true)
      throw tryOnError("AI_TRY_ON_SOURCE_UNAVAILABLE",404);
    libraryTransactions.add(tx);
    try {return await operation(tx);} finally {libraryTransactions.delete(tx);}
  });
}

export async function specialistWork(tx:QueryExecutor,id:string) {
  return (await tx.query<{source:Record<string,unknown>|null}>("select ido_agent_runtime.saved_display_source($1,$2) source",[id,savedWorkRetentionChecksum])).rows[0]?.source;
}
export async function specialistProduct(tx:QueryExecutor,kind:TryOnSource,id:string) {
  return (await tx.query<{source:Record<string,unknown>|null}>("select ido_agent_runtime.owned_catalog_source($1,$2) source",[kind,id])).rows[0]?.source;
}
export function specialistListing(kind:TryOnSource) {
  // Only these three internal literals can reach this call. The second argument stays a bound account UUID.
  if(kind!=="work" && kind!=="favorite" && kind!=="cart")throw tryOnError();
  return "select id,sort_time from ido_agent_runtime.source_members('"+kind+"',$1::uuid)";
}
