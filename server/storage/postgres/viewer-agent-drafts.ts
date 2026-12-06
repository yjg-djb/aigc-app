import type {Database,QueryExecutor} from "../../core/database.ts";
import type {AgentAppDraft,AgentAppDraftRepository} from "../../context/agent-app-draft.ts";
import {agentAppError} from "../../context/agent-app-task.ts";
import {privateResultId} from "../../context/ai-private-result.ts";

type Saved = {id:string;command_json:string;created_at:Date;expires_at:Date};
const draft = (row:Omit<Saved,"id">):AgentAppDraft => ({
  command:JSON.parse(row.command_json) as AgentAppDraft["command"],createdAt:row.created_at.toISOString(),expiresAt:row.expires_at.toISOString(),
});
const conflicts = new Set(["AI_AGENT_APP_IDEMPOTENCY_CONFLICT","AI_AGENT_DRAFT_EXPIRED","AI_WEARABLE_DRAFT_UNRESOLVED",
  "AI_VEHICLE_DRAFT_UNRESOLVED","AI_AGENT_DRAFT_LIMIT"]);

export function createViewerAgentDrafts(db:Database,scope:"legacy"|"wearable"|"vehicle_product"):Omit<AgentAppDraftRepository,"prune"> {
  async function asViewer<T>(user:string,operation:(tx:QueryExecutor)=>Promise<T>){
    try {
      return await db.run(async tx=>{
        await tx.query("select set_config('app.account_id',$1,true)",[privateResultId(user)]);
        if(!(await tx.query<{active:boolean}>("select ido_agent_runtime.viewer_active() active")).rows[0]?.active)
          throw agentAppError("AI_AGENT_APP_UNAVAILABLE",404);
        return operation(tx);
      });
    }catch(error){
      if(error instanceof Error && "code" in error && error.code==="P0001"){
        if(conflicts.has(error.message)) throw agentAppError(error.message,409);
        if(error.message==="AI_AGENT_APP_UNAVAILABLE") throw agentAppError(error.message,404);
        if(error.message==="AI_AGENT_DRAFT_INVALID") throw agentAppError();
      }
      throw error;
    }
  }
  return {
    async session(user){return asViewer(user,async()=>({accountId:user}));},
    async save(user,command,fingerprint){
      const serialized=JSON.stringify(command);
      if(Buffer.byteLength(serialized)>65536) throw agentAppError();
      return asViewer(user,async tx=>{
        const result=await tx.query<Saved>("select * from ido_agent_runtime.save_viewer_draft($1,$2,$3,$4)",
          [scope,privateResultId(command.body.idempotencyKey),fingerprint,serialized]);
        return draft(result.rows[0]!);
      });
    },
    async get(user,id){return asViewer(user,async tx=>{
      const row=(await tx.query<Saved>("select id,command_json,created_at,expires_at from ido_agent_runtime.viewer_drafts where scope=$1 and id=$2",[scope,privateResultId(id)])).rows[0];
      if(!row)throw agentAppError("AI_AGENT_DRAFT_UNAVAILABLE",404);
      return draft(row);
    });},
    async list(user,after){return asViewer(user,async tx=>{
      const cursor=after===undefined?null:privateResultId(after);
      if(cursor && !(await tx.query("select 1 from ido_agent_runtime.viewer_drafts where scope=$1 and id=$2",[scope,cursor])).rows.length)
        throw agentAppError("AI_AGENT_DRAFT_CURSOR_UNAVAILABLE",404);
      const {rows}=await tx.query<Saved>(`select id,command_json,created_at,expires_at from ido_agent_runtime.viewer_drafts
        where scope=$1 and not submitted and ($2::uuid is null or (created_at,id)<(select d.created_at,d.id from ido_agent_runtime.viewer_drafts d where d.id=$2 and d.scope=$1))
        order by created_at desc,id desc limit 51`,[scope,cursor]);
      return {items:rows.slice(0,50).map(draft),nextAfter:rows.length>50?rows[49]!.id:null};
    });},
    async retireUnadmitted(user,id){return asViewer(user,async tx=>{
      const {rows}=await tx.query<{result:"retired"|"admitted"|"unchanged"}>("select ido_agent_runtime.retire_viewer_draft($1,$2) result",[scope,privateResultId(id)]);
      return rows[0]!.result;
    });},
  };
}
