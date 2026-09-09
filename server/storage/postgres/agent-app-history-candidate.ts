import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

const sql = `
create index ai_agent_app_history_account on ai_agent_app_tasks(user_id,created_at desc,generation_id desc);
create index ai_agent_app_history_project on ai_agent_app_tasks(user_id,project_id,created_at desc,generation_id desc);
`;
/** Explicit candidate migration; the host verifies it and never creates indexes on startup. */
export const agentAppHistoryCandidateMigration: PostgresMigration = Object.freeze({
  id: "0114_agent_app_history_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});
