import { useLayoutEffect, useState } from "react";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import type { AgentImagePreview, TryOnSourceItem } from "../../shared/ai/agentClient/index.ts";
import { agentWorkspaceCopy as copy } from "../../shared/messages/agentWorkspace.ts";

/** Private source pixels belong only to the active canvas/card, never drafts or navigation state. */
export function useTryOnSourceImage(client: AgentWorkspaceClient | null, source?: TryOnSourceItem) {
  const [revision, setRevision] = useState(0);
  const [value, setValue] = useState<{ client: AgentWorkspaceClient; key: string; preview?: AgentImagePreview; error?: string } | null>(null);
  const key = source && !source.unavailableReason ? `${source.source}:${source.id}:${source.garmentKey}:${revision}` : "";
  const current = client && value?.client === client && value.key === key ? value : null;
  if (value && !current) setValue(null);
  useLayoutEffect(() => {
    if (!client || !source || !key) return;
    const controller = new AbortController(); let live = true, timer: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      try {
        const preview = await client.tryOnSourceImage(source, controller.signal);
        if (!live) return;
        const remaining = Date.parse(preview.expiresAt) - Date.now();
        if (remaining <= 0) throw Error("IMAGE_EXPIRED");
        setValue({ client, key, preview });
        timer = setTimeout(() => { setValue(null); setRevision(value => value + 1); }, remaining);
      } catch { if (live) setValue({ client, key, error: copy.previewError }); }
    })();
    return () => { live = false; controller.abort(); clearTimeout(timer); };
  }, [client, key, source]);
  return { preview: current?.preview, error: current?.error, loading: !!client && !!key && !current,
    onImageError: () => { if (client && key) setValue({ client, key, error: copy.previewError }); },
    retry: () => setRevision(value => value + 1) };
}
