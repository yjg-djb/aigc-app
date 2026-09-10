import { useLayoutEffect, useState } from "react";
import type { AgentImagePreview, AgentTask, SystemModel } from "../../shared/ai/agentClient/index.ts";
import type { AgentWorkspaceClient } from "./useAgentWorkspace.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";

/** Visible-view memory only. Expiry, account replacement and blur discard private bytes. */
export function useCanvasImage(client: AgentWorkspaceClient | null, task?: AgentTask | null, assetId?: string, model?: SystemModel) {
  const [revision, setRevision] = useState(0);
  const [value, setValue] = useState<{ client: AgentWorkspaceClient; key: string; revision: number; preview?: AgentImagePreview; error?: string } | null>(null);
  const asset = task?.state === "completed" ? task.assets.find(item => item.id === assetId) : undefined;
  const key = asset && task ? `${task.id}:${task.taskVersion}:${asset.id}:${asset.expiresAt}` : model ? `model:${model.id}` : "";
  const projectId = task?.projectId, agent = task?.agent, taskId = task?.id;
  const modelPath = model?.contentPath, modelTitle = model?.title, modelId = model?.id;
  const current = value?.client === client && value.key === key && value.revision === revision ? value : null;
  if (value && !current) setValue(null);
  useLayoutEffect(() => {
    if (!client || !key) return;
    const abort = new AbortController();
    let alive = true, timer: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      try {
        const preview = assetId && taskId && projectId && agent && !key.startsWith("model:")
          ? await client.taskImage({ version: 1, accountId: client.accountId, id: taskId, projectId, agent }, assetId, abort.signal)
          : await client.modelImage({ id: modelId!, contentPath: modelPath!, title: modelTitle! }, abort.signal);
        if (!alive) return;
        const remaining = Date.parse(preview.expiresAt) - Date.now();
        if (remaining <= 0) throw Error("IMAGE_EXPIRED");
        setValue({ client, key, revision, preview });
        timer = setTimeout(() => { setValue(null); setRevision(current => current + 1); }, remaining);
      } catch { if (alive) setValue({ client, key, revision, error: copy.imageError }); }
    })();
    return () => { alive = false; abort.abort(); clearTimeout(timer); };
  }, [client, key, revision, assetId, taskId, projectId, agent, modelId, modelPath, modelTitle]);
  return { preview: current?.preview, error: current?.error, loading: !!client && !!key && !current,
    retry: () => setRevision(current => current + 1),
    onImageError: () => {
      if (!current?.preview) return;
      setValue(previous => previous === current ? { client: current.client, key, revision, error: copy.imageError } : previous);
    } };
}
