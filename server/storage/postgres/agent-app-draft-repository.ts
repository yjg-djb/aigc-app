import { isAgentSchedulerDatabase,isIsolatedAgentDatabase } from "../../candidates/agent-scheduler-binding.ts";
import {createViewerAgentDrafts} from "./viewer-agent-drafts.ts";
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
/** Called under the generation advisory lock, after accepted-task replay handling. */
export async function assertAdmissionDraft(tx: QueryExecutor, userId: string, id: string, fingerprint: string, required: boolean) {
  const row = (await tx.query<{ user_id: string; fingerprint: string; usable: boolean }>(
    "select user_id,fingerprint,expires_at>clock_timestamp() usable from ai_agent_app_drafts where id=$1::uuid for share", [id])).rows[0];
  if (row ? row.user_id !== userId || row.fingerprint !== fingerprint || !row.usable : required)
    throw agentAppError("AI_AGENT_DRAFT_UNAVAILABLE", 404);
}
export function createPostgresAgentAppDraftRepository(database: Database, scope: "legacy" | "wearable" | "vehicle_product" = "legacy"): AgentAppDraftRepository {
  const viewer=createViewerAgentDrafts(database,scope);
  const isViewer=()=>isIsolatedAgentDatabase(database) && !isAgentSchedulerDatabase(database);
  const predicate = scope === "wearable" ? "d.command_json::jsonb->'body'->'input'->>'mode'='wearable_v1'"
    : scope === "vehicle_product" ? "d.command_json::jsonb->'body'->'input'->>'mode'='vehicle_product_v1'"
    : "d.command_json::jsonb->'body'->'input'->>'mode' is distinct from 'wearable_v1' and d.command_json::jsonb->'body'->'input'->>'mode' is distinct from 'vehicle_product_v1'";
  return {
    async session(userId) { if(isViewer())return viewer.session(userId); await active(database, userId); return { accountId: userId }; },
    async save(userId, command, fingerprint) {
      if(isViewer())return viewer.save(userId,command,fingerprint);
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
        const count = await tx.query<{ count: string }>(`select count(*) from ai_agent_app_drafts where user_id=$1::uuid
          and (expires_at>clock_timestamp() or (expires_at=created_at and created_at>clock_timestamp()-interval '7 days'))`, [userId]);
        if (Number(count.rows[0]!.count) >= 100) throw agentAppError("AI_AGENT_DRAFT_LIMIT", 409);
        const rows = await tx.query<Row>(`insert into ai_agent_app_drafts(id,user_id,fingerprint,command_json) values($1,$2,$3,$4)
          on conflict do nothing returning *`, [id, userId, fingerprint, serialized]);
        if (!rows.rows[0]) throw agentAppError("AI_AGENT_APP_IDEMPOTENCY_CONFLICT", 409);
        return view(rows.rows[0]);
      });
    },
    async get(userId, id) {
      if(isViewer())return viewer.get(userId,id);
      const row = (await database.query<Row>(`select d.* from ai_agent_app_drafts d join profiles p on p.id=d.user_id and p.account_status='active'
        where d.id=$1::uuid and d.user_id=$2::uuid and d.expires_at>clock_timestamp() and ${predicate}`, [privateResultId(id), privateResultId(userId)])).rows[0];
      if (!row) throw agentAppError("AI_AGENT_DRAFT_UNAVAILABLE", 404); return view(row);
    },
    async list(userId, after) {
      if(isViewer())return viewer.list(userId,after);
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
    async retireUnadmitted(userId, id) {
      if(isViewer())return viewer.retireUnadmitted(userId,id);
      return database.run(async tx => {
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`ai-generation:${privateResultId(id)}`]);
        await active(tx, userId);
        const job = (await tx.query<{ owned: boolean }>(`select exists(select 1 from ai_agent_app_tasks a
          join ai_agent_app_drafts d on d.id=a.generation_id and d.user_id=a.user_id
          where a.generation_id=j.id and a.user_id=$2::uuid and a.request_fingerprint=d.fingerprint) owned
          from ai_generation_jobs j where j.id=$1::uuid`, [id, userId])).rows[0];
        if (job) return job.owned ? "admitted" as const : "unchanged" as const;
        // Keep a rejected key until its original seven-day retention deadline so a
        // previously started direct-create request cannot revive it after pruning.
        await tx.query(`update ai_agent_app_drafts d set expires_at=created_at
          where d.id=$1::uuid and d.user_id=$2::uuid and ${predicate}`, [id, userId]);
        return "retired" as const;
      });
    },
    async prune() {
      if (isAgentSchedulerDatabase(database)) {
        const result = await database.query<{count: number}>("select ido_agent_jobs.prune_drafts() as count");
        return result.rows[0]!.count;
      }
      return (await database.query(`delete from ai_agent_app_drafts where (expires_at<=clock_timestamp()
          and (expires_at<>created_at or created_at<=clock_timestamp()-interval '7 days'))
        or exists(select 1 from profiles p where p.id=user_id and p.account_status in ('deletion_executing','deleted'))`)).rowCount;
    },
  };
}
