import {specialistIntent} from "./agent-specialist-media.ts";
import type { QueryExecutor } from "../../core/database.ts";
import { privateResultId } from "../../context/ai-private-result.ts";
import { agentAppError } from "../../context/agent-app-task.ts";
import { captureVehicleProductIntent } from "../../context/vehicle-product-display.ts";

/** Never expose the private snapshot stored alongside this intent. */
export async function readVehicleProductTaskSource(db: QueryExecutor, user: string, id: string) {
  const userId = privateResultId(user), generationId = privateResultId(id);
  const restricted=specialistIntent(db,userId,generationId,"vehicle_product_v1");
  const row = restricted ? await restricted : (await db.query<{ intent: unknown }>(`select j.input->'display_agent' intent
    from ai_agent_app_tasks t join ai_generation_jobs j on j.id=t.generation_id and j.user_id=t.user_id
    join profiles p on p.id=t.user_id and p.account_status='active'
    where t.generation_id=$1::uuid and t.user_id=$2::uuid and t.agent='display'
      and j.input->'display_agent'->>'mode'='vehicle_product_v1'`, [generationId, userId])).rows[0];
  if (!row?.intent) throw agentAppError("AI_AGENT_APP_TASK_NOT_FOUND", 404);
  return captureVehicleProductIntent(row.intent);
}
