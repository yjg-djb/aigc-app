import type { AgentTask } from "../src/shared/ai/agentClient/types";
import type { DesignerDesign, DesignerSession } from "../src/shared/ai/designerClient/types";

export const designerUuid = (n: number) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const designerTemplate = { id: "lava", title: "熔岩雪脊滑雪服", productType: "滑雪服" };
export const readyDesign = (): DesignerDesign => ({ mode: "live", status: "ready_to_generate", reply: "保留现有廓形，按你的要求调整为灰色。",
  nextQuestion: "", missingFields: [], brief: { theme: "极简", style: "简洁", colors: ["灰色"], personalization: [], useCase: "日常", constraints: [], designElements: [] },
  concepts: [{ id: "a", title: "灰色设计", summary: "保留廓形", keywords: ["简洁"], palette: ["灰色"], designMoves: ["调整颜色"], generationPrompt: "灰色夹克" }], generationPrompt: "灰色夹克" });
export function designerSession(overrides: Partial<DesignerSession> = {}): DesignerSession {
  return { id: designerUuid(100), projectId: designerUuid(100), template: { ...designerTemplate, productId: null, storeId: null, storeName: null },
    attributes: {}, version: 1, status: "idle", messages: [], design: null, failureCode: null, latestGeneration: null, updatedAt: new Date().toISOString(), ...overrides };
}
export function designerTask(id: string, projectId = designerUuid(100)): AgentTask {
  return { id, projectId, agent: "creative", state: "queued", canCancel: true, dispatchExpiresAt: new Date(Date.now() + 300000).toISOString(),
    reason: null, submissionState: null, taskVersion: null, updatedAt: new Date().toISOString(), assets: [], design: null,
    billing: { priceVersion: "creative-v1", credits: 1, undeliveredPolicy: "release_undelivered_v1", state: "reserved" } };
}
