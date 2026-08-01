import { requirePlatformPermission } from "../auth.mjs";
import { readJsonBody, send } from "../http.mjs";
import {
  getAiOperationsDashboard,
  transitionAiManualTask,
} from "../services/operations.mjs";

const AI_TASK_ACTIONS = new Set(["claim", "resolve", "dismiss", "retry_generation"]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function handleOperationsRoutes(req, res, url) {
  if (
    req.method === "GET"
    && url.pathname === "/api/admin/operations/ai"
  ) {
    await requirePlatformPermission(req, "platform.ai.read");
    return send(res, 200, await getAiOperationsDashboard());
  }
  const taskRoute = url.pathname.match(/^\/api\/admin\/operations\/ai\/tasks\/([^/]+)$/);
  if (req.method === "PATCH" && taskRoute) {
    const { user:actor } = await requirePlatformPermission(req, "platform.ai.manage");
    const taskId = decodeURIComponent(taskRoute[1]);
    const body = await readJsonBody(req);
    const action = String(body.action || "");
    const reason = String(body.reason || "").trim();
    const idempotencyKey = String(body.idempotency_key || "").trim();
    if (!UUID_PATTERN.test(taskId) || !AI_TASK_ACTIONS.has(action) || reason.length < 4 || reason.length > 500 || idempotencyKey.length < 8 || idempotencyKey.length > 200) {
      throw Object.assign(new Error("AI 人工任务、操作原因或幂等键不完整"), { statusCode:400 });
    }
    const task = await transitionAiManualTask({
      taskId,
      actorId:actor.id,
      action,
      reason,
      sourceEventKey:`ai-operations:${actor.id}:${idempotencyKey}`,
    });
    return send(res, 200, task);
  }
  return false;
}
