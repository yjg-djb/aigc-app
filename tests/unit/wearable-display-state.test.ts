import { describe, expect, it } from "vitest";
import { decodeWearableInput } from "../../apps/mobile/src/shared/ai/agentClient/wearable.ts";
import type { AgentTask } from "../../apps/mobile/src/shared/ai/agentClient/types.ts";
import { matchesWearableDetail, matchesWearableSelection, wearableDetailIntent, wearablePrimaryIntent } from "../../apps/mobile/src/features/studio/wearableDisplayState.ts";
import type { SelectableWearable } from "../../apps/mobile/src/features/studio/wearableSelection.ts";

const id = (n: number) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const items: SelectableWearable[] = [{ source: "favorite", id: id(1), productKey: id(8), slot: "top", unavailableReason: null },
  { source: "work", id: id(2), productKey: id(9), slot: "hand", unavailableReason: null }];
const intent = decodeWearableInput({ mode: "wearable_v1", projectId: id(3), modelId: id(4), scene: "自然光", view: "overall",
  overallGenerationId: null, items: items.map(({ source, id, slot }) => ({ source, id, slot })) });
const task: AgentTask = { id: id(5), agent: "display", projectId: id(3), state: "completed", dispatchExpiresAt: null, canCancel: false,
  reason: null, submissionState: "bound", taskVersion: 3, updatedAt: "2026-11-06T00:00:00.000Z", design: null,
  billing: { credits: 2, priceVersion: "v1", state: "charged", undeliveredPolicy: "release_undelivered_v1" },
  assets: [{ id: id(6), kind: "model_display", contentPath: "/private", expiresAt: "2026-11-06T01:00:00.000Z" }] };
const overall = { task, intent }, now = Date.parse("2026-11-06T00:30:00Z");
describe("wearable display result binding", () => {
  it("starts a single piece in its wearing area and keeps mixed selections overall", () => {
    expect(wearablePrimaryIntent(id(3), id(4), "自然光", [items[1]!]).view).toBe("hand");
    expect(wearablePrimaryIntent(id(3), id(4), "自然光", items)).toEqual(intent);
    expect(() => wearablePrimaryIntent(id(3), id(4), "自然光", [])).toThrow();
  });
  it("hides old output immediately when model, scene, product or selection order changes", () => {
    expect(matchesWearableSelection(overall, items, id(4), "自然光")).toBe(true);
    expect(matchesWearableSelection(overall, items, id(7), "自然光")).toBe(false);
    expect(matchesWearableSelection(overall, items, id(4), "夜景")).toBe(false);
    expect(matchesWearableSelection(overall, [...items].reverse(), id(4), "自然光")).toBe(false);
    expect(matchesWearableSelection(overall, items.slice(0, 1), id(4), "自然光")).toBe(false);
  });
  it("creates detail requests only from the matching completed overall result", () => {
    const detail = wearableDetailIntent(overall, items, id(4), "自然光", "hand", now);
    expect(detail.overallGenerationId).toBe(task.id); expect(detail.projectId).toBe(intent.projectId);
    expect(() => wearableDetailIntent(overall, items, id(4), "自然光", "ear", now)).toThrow();
    expect(() => wearableDetailIntent(overall, items, id(4), "自然光", "hand", now + 3600000)).toThrow();
    expect(() => wearableDetailIntent({ ...overall, task: { ...task, state: "failed" } }, items, id(4), "自然光", "hand", now)).toThrow();
  });
  it("does not associate a detail with a different overall result", () => {
    const detail = { task: { ...task, id: id(10) }, intent: wearableDetailIntent(overall, items, id(4), "自然光", "hand", now) };
    expect(matchesWearableDetail(detail, overall, items, id(4), "自然光")).toBe(true);
    expect(matchesWearableDetail(detail, { ...overall, task: { ...task, id: id(11) } }, items, id(4), "自然光")).toBe(false);
  });
});
