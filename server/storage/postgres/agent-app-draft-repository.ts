import type { Database, QueryExecutor } from "../../core/database.ts";
import type { AgentAppDraft, AgentAppDraftRepository } from "../../context/agent-app-draft.ts";
import { agentAppError } from "../../context/agent-app-task.ts";
import { privateResultId } from "../../context/ai-private-result.ts";

type Row = { id: string; user_id: string; fingerprint: string; command_json: string; created_at: Date; expires_at: Date };
const view = (row: Row): AgentAppDraft => ({ command: JSON.parse(row.command_json) as AgentAppDraft["command"],
  createdAt: row.created_at.toISOString(), expiresAt: row.expires_at.toISOString() });
async function active(tx: QueryExecutor, userId: string) {
  if (!(await tx.query("select id from profiles where id=$1::uuid and account_status='active' for share", [privateResultId(userId)])).rows.length)
    throw agentAppError("AI_AGENT_APP_UNAVAILABLE", 404);
}
export function createPostgresAgentAppDraftRepository(database: Database, scope: "legacy" | "wearable" | "vehicle_product" = "legacy"): AgentAppDraftRepository {
  const predicate = scope === "wearable" ? "d.command_json::jsonb->'body'->'input'->>'mode'='wearable_v1'"
    : scope === "vehicle_product" ? "d.command_json::jsonb->'body'->'input'->>'mode'='vehicle_product_v1'"
    : "d.command_json::jsonb->'body'->'input'->>'mode' is distinct from 'wearable_v1' and d.command_json::jsonb->'body'->'input'->>'mode' is distinct from 'vehicle_product_v1'";
  return {
    async session(userId) { await active(database, userId); return { accountId: userId }; },
    async save(userId, command, fingerprint) {
      const id = privateResultId(command.body.idempotencyKey), serialized = JSON.stringify(command);
      if (Buffer.byteLength(serialized) > 65536) throw agentAppError();
      return database.run(async tx => {
        await active(tx, userId);
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`agent-draft:${userId}`]);
        const prior = (await tx.query<Row>("select * from ai_agent_app_drafts where id=$1::uuid", [id])).rows[0];
        if (prior) {
          if (prior.user_id !== userId || prior.fingerprint !== fingerprint || JSON.stringify(view(prior).command.terms) !== JSON.stringify(command.terms))
            throw agentAppError("AI_AGENT_APP_IDEMPOTENCY_CONFLICT", 409);
          if (prior.expires_at.getTime() <= Date.now()) throw agentAppError("AI_AGENT_DRAFT_EXPIRED", 409);
          return view(prior);
        }
        if (scope !== "legacy" && (await tx.query(`select 1 from ai_agent_app_drafts d
          where d.user_id=$1::uuid and d.expires_at>clock_timestamp() and ${predicate}
            and not exists(select 1 from ai_agent_app_tasks a where a.generation_id=d.id and a.user_id=d.user_id) limit 1`, [userId])).rows.length)
          throw agentAppError(scope === "wearable" ? "AI_WEARABLE_DRAFT_UNRESOLVED" : "AI_VEHICLE_DRAFT_UNRESOLVED", 409);
        const count = await tx.query<{ count: string }>("select count(*) from ai_agent_app_drafts where user_id=$1::uuid and expires_at>clock_timestamp()", [userId]);
        if (Number(count.rows[0]!.count) >= 100) throw agentAppError("AI_AGENT_DRAFT_LIMIT", 409);
        const rows = await tx.query<Row>(`insert into ai_agent_app_drafts(id,user_id,fingerprint,command_json) values($1,$2,$3,$4)
          on conflict do nothing returning *`, [id, userId, fingerprint, serialized]);
        if (!rows.rows[0]) throw agentAppError("AI_AGENT_APP_IDEMPOTENCY_CONFLICT", 409);
        return view(rows.rows[0]);
      });
    },
    async get(userId, id) {
      const row = (await database.query<Row>(`select d.* from ai_agent_app_drafts d join profiles p on p.id=d.user_id and p.account_status='active'
        where d.id=$1::uuid and d.user_id=$2::uuid and d.expires_at>clock_timestamp() and ${predicate}`, [privateResultId(id), privateResultId(userId)])).rows[0];
      if (!row) throw agentAppError("AI_AGENT_DRAFT_UNAVAILABLE", 404); return view(row);
    },
    async list(userId, after) {
      if (after !== undefined) privateResultId(after);
      return database.run(async tx => {
        await active(tx, userId);
        if (after && !(await tx.query(`select d.id from ai_agent_app_drafts d where d.id=$1::uuid and d.user_id=$2::uuid and d.expires_at>clock_timestamp() and ${predicate}`, [privateResultId(after), userId])).rows.length)
          throw agentAppError("AI_AGENT_DRAFT_CURSOR_UNAVAILABLE", 404);
        const rows = (await tx.query<Row>(`select d.* from ai_agent_app_drafts d where d.user_id=$1::uuid and d.expires_at>clock_timestamp() and ${predicate}
          and not exists(select 1 from ai_agent_app_tasks a where a.generation_id=d.id and a.user_id=d.user_id)
          and ($2::uuid is null or (d.created_at,d.id)<(select created_at,id from ai_agent_app_drafts where id=$2::uuid and user_id=$1::uuid))
          order by d.created_at desc,d.id desc limit 51`, [userId, after ?? null])).rows;
        return { items: rows.slice(0, 50).map(view), nextAfter: rows.length > 50 ? rows[49]!.id : null };
      });
    },
    async prune() {
      return (await database.query(`delete from ai_agent_app_drafts where expires_at<=clock_timestamp()
        or exists(select 1 from profiles p where p.id=user_id and p.account_status in ('deletion_executing','deleted'))`)).rowCount;
    },
  };
}
