import { isAgentSchedulerDatabase } from "../../candidates/agent-scheduler-binding.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { agentAppError } from "../../context/agent-app-task.ts";
import type { AgentAppTermination, AgentAppTerminationRepository } from "../../context/agent-app-termination.ts";
import { privateResultId } from "../../context/ai-private-result.ts";
import { requireAgentScope } from "../../context/creative-agent-submission.ts";

type Row = { generation_id: string; user_id: string; idempotency_key: string; reason: AgentAppTermination["reason"]; credits: number; resolved_at: Date };
const map = (r: Row): AgentAppTermination => ({ generationId: r.generation_id, reason: r.reason, releasedCredits: r.credits, resolvedAt: r.resolved_at.toISOString() });
async function insert(tx: QueryExecutor, user: string, id: string, key: string, reason: Row["reason"]) {
  // The database computes receipt facts and settles the original reservation in this single statement.
  return (await tx.query<Row>(`insert into ai_agent_app_terminations(generation_id,user_id,idempotency_key,reason)
   values($1::uuid,$2::uuid,$3::uuid,$4) returning *`, [id, user, key, reason])).rows[0]!;
}
function codeOf(cause: unknown) { return cause instanceof Error ? cause.message : ""; }
export function createPostgresAgentAppTerminationRepository(database: Database): AgentAppTerminationRepository {
  return {
    async cancel(user, target, requestKey) {
      const userId = privateResultId(user), id = privateResultId(target), key = privateResultId(requestKey);
      try {
        return await database.run(async tx => {
          await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`ai-agent-cancel:${userId}:${key}`]);
          await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`ai-private-result:${id}`]);
          if (!(await tx.query("select id from profiles where id=$1::uuid and account_status='active' for share", [userId])).rows.length) throw agentAppError("AI_AGENT_APP_TASK_NOT_FOUND", 404);
          if (!(await tx.query("select generation_id from ai_agent_app_tasks where generation_id=$1::uuid and user_id=$2::uuid", [id, userId])).rows.length) throw agentAppError("AI_AGENT_APP_TASK_NOT_FOUND", 404);
          const prior = (await tx.query<Row>("select * from ai_agent_app_terminations where user_id=$1::uuid and (generation_id=$2::uuid or reason='user_cancelled' and idempotency_key=$3::uuid)", [userId, id, key])).rows;
          if (prior.length) {
            const same = prior.length === 1 && prior[0]!.generation_id === id && prior[0]!.reason === "user_cancelled" && prior[0]!.idempotency_key === key;
            if (!same) throw agentAppError("AI_AGENT_CANCELLATION_CONFLICT", 409);
            return { resolution: map(prior[0]!), replayed: true };
          }
          return { resolution: map(await insert(tx, userId, id, key, "user_cancelled")), replayed: false };
        });
      } catch (cause) {
        const code = codeOf(cause);
        if (code === "AI_AGENT_APP_TASK_NOT_FOUND" || code === "AI_AGENT_ALREADY_DISPATCHED") throw agentAppError(code, code.endsWith("NOT_FOUND") ? 404 : 409);
        throw cause;
      }
    },
    async expireDue(agent, scope, signal) {
      if (agent !== "creative" && agent !== "display") throw agentAppError();
      signal.throwIfAborted();
      if (isAgentSchedulerDatabase(database)) {
        const result = await database.query<{count: number}>("select ido_agent_jobs.expire_dispatches($1,$2) as count", [agent, requireAgentScope(scope)]);
        return result.rows[0]!.count;
      }
      const rows = await database.query<{ generation_id: string; user_id: string }>(`select generation_id,user_id from ai_agent_app_tasks
       where agent=$1 and scope_hash=$2 and dispatch_expires_at<=clock_timestamp() and agent_app_can_cancel(generation_id)
       order by dispatch_expires_at,generation_id limit 25`, [agent, requireAgentScope(scope)]);
      let expired = 0;
      for (const row of rows.rows) {
        signal.throwIfAborted();
        expired += await database.run(async tx => {
          const lock = (await tx.query<{ ok: boolean }>("select pg_try_advisory_xact_lock(hashtextextended($1,0)) ok", [`ai-private-result:${row.generation_id}`])).rows[0];
          if (!lock?.ok) return 0;
          if ((await tx.query("select generation_id from ai_agent_app_terminations where generation_id=$1::uuid", [row.generation_id])).rows.length) return 0;
          await insert(tx, row.user_id, row.generation_id, row.generation_id, "dispatch_expired"); return 1;
        }).catch(cause => {
          // A dispatch that won the row lock keeps its original reservation and receipt recovery.
          if (codeOf(cause) === "AI_AGENT_ALREADY_DISPATCHED") return 0;
          throw cause;
        });
      }
      return expired;
    },
  };
}
