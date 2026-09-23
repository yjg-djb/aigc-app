import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import type { TryOnSourceItem } from "../../shared/ai/agentClient/index.ts";
import { agentWorkspaceCopy as copy } from "../../shared/messages/agentWorkspace.ts";
import { usePrivatePreview } from "../agents/usePrivatePreview.ts";

export function useTryOnSourceImage(client: AgentWorkspaceClient | null, source?: TryOnSourceItem) {
  const key = source && !source.unavailableReason
    ? `${source.source}:${source.id}:${source.garmentKey}:${source.contentPath}` : "";
  return usePrivatePreview(client, key, signal => client!.tryOnSourceImage(source!, signal), copy.previewError);
}
