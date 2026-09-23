import type { AgentTask, SystemModel } from "../../shared/ai/agentClient/index.ts";
import type { AgentWorkspaceClient } from "./useAgentWorkspace.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";
import { usePrivatePreview } from "./usePrivatePreview.ts";

export function useCanvasImage(client: AgentWorkspaceClient | null, task?: AgentTask | null, assetId?: string, model?: SystemModel) {
  const asset = task?.state === "completed" ? task.assets.find(item => item.id === assetId) : undefined;
  const key = asset && task ? `${task.id}:${task.taskVersion}:${asset.id}:${asset.expiresAt}`
    : model ? `model:${model.id}:${model.contentPath}` : "";
  return usePrivatePreview(client, key, signal => asset && task
    ? client!.taskImage({ version: 1, accountId: client!.accountId, id: task.id, projectId: task.projectId, agent: task.agent }, asset.id, signal)
    : client!.modelImage(model!, signal), copy.imageError);
}
