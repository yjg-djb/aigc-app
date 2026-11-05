import type { QueryExecutor } from "../../core/database.ts";
import type { AgentDisplaySource } from "../../context/agent-app-task.ts";
import { privateResultId } from "../../context/ai-private-result.ts";
import { captureDisplayIntent, type ConfirmedDisplayAgentIntent } from "../../context/display-agent-submission.ts";
import { isTryOnIntent } from "../../context/display-try-on.ts";

/** No image URLs or fresh confirmations. Resolve only the original, owned admission. */
export async function readAgentDisplaySource(database: QueryExecutor, user: string, id: string): Promise<AgentDisplaySource | null> {
  const row = (await database.query<{ generation_id: string; project_id: string; input: { display_agent: ConfirmedDisplayAgentIntent }; work_id: string }>(`
    select a.generation_id,a.project_id,j.input,c.generation_id work_id
    from ai_agent_app_tasks a join ai_generation_jobs j on j.id=a.generation_id and j.user_id=a.user_id
    join profiles owner on owner.id=a.user_id and owner.account_status='active'
    join ai_design_confirmations c on c.id::text=j.input->'display_agent'->'selection'->>'confirmationId' and c.user_id=a.user_id
    join ai_confirmed_design_sources s on s.generation_id=c.generation_id and s.user_id=a.user_id and s.project_id=a.project_id
      and s.task_id::text=j.input->'display_agent'->'selection'->>'sourceTaskId'
      and s.task_version::text=j.input->'display_agent'->'selection'->>'sourceTaskVersion'
      and s.identity_sha256=j.input->'display_agent'->'selection'->>'identityFingerprintSha256'
    where a.user_id=$1::uuid and a.generation_id=$2::uuid and a.agent='display'`, [privateResultId(user), privateResultId(id)])).rows[0];
  if (!row || isTryOnIntent(row.input.display_agent)) return null;
  const input = captureDisplayIntent(row.input.display_agent);
  if (input.projectId !== row.project_id) return null;
  return { id: row.generation_id, projectId: row.project_id, workId: row.work_id,
    design: { taskId: input.selection.sourceTaskId, taskVersion: input.selection.sourceTaskVersion, identitySha256: input.selection.identityFingerprintSha256 },
    modelId: input.modelId, scene: input.selection.scene, ...(input.vehicle?{vehicle:input.vehicle}:{}) };
}
