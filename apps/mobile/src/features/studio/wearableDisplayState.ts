import type { AgentTask } from "../../shared/ai/agentClient/types.ts";
import { decodeWearableInput, type WearableDetail, type WearableInput } from "../../shared/ai/agentClient/wearable.ts";
import { wearableViewChoices, type SelectableWearable } from "./wearableSelection.ts";

export interface WearableResult { readonly task: AgentTask; readonly intent: WearableInput }
/** The first item keeps its original position; only the product IDs and placements leave the device. */
export function wearablePrimaryIntent(projectId: string, modelId: string, scene: string, items: readonly SelectableWearable[]): WearableInput {
  const choices = wearableViewChoices(items);
  return decodeWearableInput({ mode: "wearable_v1", projectId, modelId, scene: scene.trim(), view: choices.primary,
    overallGenerationId: null, items: items.map(item => ({ source: item.source, id: item.id, slot: item.slot })) });
}
/** Selection changes immediately hide pixels generated for an earlier configuration. */
export function matchesWearableSelection(result: WearableResult | null, items: readonly SelectableWearable[], modelId: string | null, scene: string): boolean {
  if (!result || !modelId || result.task.agent !== "display" || result.task.projectId !== result.intent.projectId
    || result.intent.modelId !== modelId || result.intent.scene !== scene.trim() || result.intent.items.length !== items.length) return false;
  return result.intent.items.every((item, index) => item.source === items[index]?.source
    && item.id === items[index]?.id && item.slot === items[index]?.slot);
}
/** Only an owned, completed, unexpired overall result can anchor a separately generated detail. */
export function wearableDetailIntent(overall: WearableResult, items: readonly SelectableWearable[],
  modelId: string | null, scene: string, detail: WearableDetail, now: number): WearableInput {
  if (!Number.isFinite(now) || !matchesWearableSelection(overall, items, modelId, scene)
    || overall.task.state !== "completed" || overall.task.billing.state !== "charged"
    || overall.intent.view !== "overall" || overall.intent.overallGenerationId !== null
    || !overall.task.assets.some(asset => asset.kind === "model_display" && Date.parse(asset.expiresAt) > now)
    || !wearableViewChoices(items).details.includes(detail)) throw Error("AI_WEARABLE_ANCHOR_CHANGED");
  return decodeWearableInput({ ...overall.intent, view: detail, overallGenerationId: overall.task.id });
}
/** Detail results must name the visible overall as their original anchor. */
export function matchesWearableDetail(detail: WearableResult | null, overall: WearableResult | null,
  items: readonly SelectableWearable[], modelId: string | null, scene: string): boolean {
  return !!detail && !!overall && matchesWearableSelection(overall, items, modelId, scene)
    && matchesWearableSelection(detail, items, modelId, scene) && overall.intent.view === "overall"
    && detail.intent.view !== "overall" && detail.intent.overallGenerationId === overall.task.id
    && detail.intent.projectId === overall.intent.projectId;
}
