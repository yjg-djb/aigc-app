import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { createDesignerClient } from "../../shared/ai/designerClient/index.ts";
import { createDesignerWorkspaceClient, type DesignerDraftItem } from "../../shared/ai/designerWorkspaceClient.ts";
import type { CreateTemplate } from "./CreatePanels.tsx";
import { createDesignerDraftWorkspace, type DesignerDraftWorkspace } from "./designerDraftWorkspace.ts";

/** One authenticated CreateScreen owns these entries; account changes discard the namespace. */
export function createCreationWorkspaceRegistry(binding: string) {
  const transport = { requestWithMetadata: <T,>(path: string, options: Parameters<typeof mobileApi.requestWithMetadata>[1]) =>
    mobileApi.requestWithMetadata<T>(path, { ...options, expectedSessionBinding: binding }) };
  const client = createDesignerClient(transport, () => {}), storage = createDesignerWorkspaceClient(transport, mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : null);
  const entries = new Map<string, { template: CreateTemplate; workspace: DesignerDraftWorkspace }>();
  const confirmed = new Set<string>();
  return { storage,
    get(template: CreateTemplate, key: string, resumeId?: string) {
      const prior = entries.get(resumeId ?? key); if (prior) return prior.workspace;
      const workspace = createDesignerDraftWorkspace(binding, { id: template.id, title: template.title, productType: template.productType,
        ...(template.productId ? { productId: template.productId } : {}) }, client, storage, resumeId);
      const entry = { template, workspace }; entries.set(key, entry); entries.set(workspace.id, entry); return workspace;
    },
    template(id: string) { return entries.get(id)?.template; },
    confirm(id: string) { confirmed.add(id); },
    localDrafts(): DesignerDraftItem[] {
      return [...new Set(entries.values())].filter(({ workspace }) => !confirmed.has(workspace.id) && workspace.hasContent() && workspace.needsSync()).map(({ template, workspace }) => ({
        sessionId: workspace.id, template: workspace.template, storeName: template.source || null, coverUrl: template.image && typeof template.image === "object" && "uri" in template.image ? template.image.uri ?? null : null, summary: workspace.summary(), updatedAt: workspace.snapshot().updatedAt,
      }));
    },
    async retryPending() { await Promise.all([...new Set(entries.values())].filter(({ workspace }) => !confirmed.has(workspace.id)).map(({ workspace }) => workspace.flush())); },
    error(id: string) { return entries.get(id)?.workspace.snapshot().error; },
  };
}
export type CreationWorkspaceRegistry = ReturnType<typeof createCreationWorkspaceRegistry>;
