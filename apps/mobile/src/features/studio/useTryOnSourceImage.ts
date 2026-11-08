import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import type { TryOnSourceItem, WearableSourceItem } from "../../shared/ai/agentClient/index.ts";
import { agentWorkspaceCopy as copy } from "../../shared/messages/agentWorkspace.ts";
import { usePrivatePreview } from "../agents/usePrivatePreview.ts";

export function useTryOnSourceImage(client: AgentWorkspaceClient | null, source?: TryOnSourceItem | WearableSourceItem) {
  const key = source && !source.unavailableReason
    ? `${source.source}:${source.id}:${"productKey" in source ? source.productKey : source.garmentKey}:${source.contentPath}` : "";
  return usePrivatePreview(client, key, signal => "productKey" in source! ? client!.wearableSourceImage(source!, signal)
    : client!.tryOnSourceImage(source!, signal), copy.previewError);
}
